// 125. Lokal PGlite. Nätägarens två vägar och utfärdarnas båda beslut är
// plattformshistorik innan B skapas. Inga anrop lämnar provet.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { currentStaffRoleProfile } from './helpers/currentStaffRoleProfile'
import { applyForwardMigration } from './helpers/forwardMigration'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { A, B, ADMIN, PERSON, id, seed } from './helpers/alarmMailDatabase'
import { fetchIssuerLists } from '@/lib/ediel/security/crl/issuerLists'
import type { CrlLdapPort } from '@/lib/ediel/security/crl/crlFetch'
import { verifyEdielCertificateTrust, type EdielCertificateTrustAuthority } from '@/lib/ediel/security/certificateTrust'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('ldapts', () => ({ Client: class { constructor() { throw Error('Katalogen ska vara lokal') } } }))

// Samma lokala utgåvor som i ediel-registered-recipient-trust.
const actor = id(15), owner = id(16), route = id(17), receiver = '39901', address = 'nat@example.invalid'
const leafIds = { v2: id(20), v3: id(21) }, roots = { v2: id(30), v3: id(31) }, receipt = id(40)
const host = 'sodir01.expisoft.se', versions = ['v2', 'v3'] as const
type Version = typeof versions[number]
const sha = (x: string | Buffer) => createHash('sha256').update(x).digest('hex')

function chain(v: Version) {
  const org = v === 'v2' ? 'Steria AB' : 'Expisoft AB', cwd = mkdtempSync(join(tmpdir(), 'registered-trust-'))
  const run = (...args: string[]) => execFileSync('openssl', args, { cwd, stdio: 'pipe', timeout: 30_000 })
  const write = (file: string, text: string) => writeFileSync(join(cwd, file), text, { mode: 0o600 })
  try {
    run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'issuer.key', '-out', 'issuer.pem', '-days', '30', v === 'v2' ? '-sha1' : '-sha256',
      '-subj', `/C=SE/O=${org}/CN=EDIEL CA ${v}`, '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
    write('serial', '1000\n'); write('index', '')
    write('ca.cnf', ['[ca]', 'default_ca=main', '[main]', 'database=index', 'new_certs_dir=.', 'certificate=issuer.pem', 'private_key=issuer.key',
      'serial=serial', 'default_days=10', 'default_crl_days=1', 'default_md=sha256', 'policy=policy', '[policy]', 'commonName=supplied', 'emailAddress=supplied'].join('\n'))
    write('ext', ['basicConstraints=critical,CA:FALSE', 'keyUsage=critical,keyEncipherment', 'extendedKeyUsage=emailProtection', `certificatePolicies=1.2.752.54.9.2.16.${v === 'v3' ? 2 : 1}`].join('\n'))
    run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', `/CN=Prov ${v}/emailAddress=${address}`)
    run('ca', '-config', 'ca.cnf', '-batch', '-in', 'leaf.csr', '-out', 'leaf.pem', '-notext', '-extfile', 'ext')
    // En lista får inte vara äldre än roten. Tiderna räknas därför från rotens start.
    const start = Date.parse(new X509Certificate(readFileSync(join(cwd, 'issuer.pem'))).validFrom)
    const utc = (n: number) => new Date(start + n * 1000).toISOString().slice(0, 19).replace(/\D/g, '') + 'Z'
    const list = (from: number, to: number) => {
      run('ca', '-config', 'ca.cnf', '-gencrl', '-crl_lastupdate', utc(from), '-crl_nextupdate', utc(to), '-out', 'list')
      return run('crl', '-in', 'list', '-outform', 'DER')
    }
    const clean = list(0, 7200)
    const pem = (file: string) => new X509Certificate(readFileSync(join(cwd, file)))
    return { root: pem('issuer.pem'), leaf: pem('leaf.pem'), clean, remove: () => rmSync(cwd, { recursive: true, force: true }) }
  } catch (error) { rmSync(cwd, { recursive: true, force: true }); throw error }
}
let db: PGlite, certs: Record<Version, ReturnType<typeof chain>>
const one = async <T>(sql: string, args: unknown[] = []) => (await db.query<{ v: T }>(sql, args)).rows[0]?.v
async function scoped<T>(work: () => Promise<T>, role = 'service_role') {
  await db.exec(`savepoint s; set local role ${role}`)
  try { const value = await work(); await db.exec('reset role; release savepoint s'); return value }
  catch (error) { await db.exec('rollback to savepoint s; release savepoint s'); throw error }
}
// Ett anrop i taget, eftersom provet delar en transaktion mellan parallella hämtningar.
let queue: Promise<unknown> = Promise.resolve()
const viaRpc = (name: string, args: Record<string, unknown> = {}) => {
  if (!/^(ediel|gridex_ediel)_[a-z0-9_]+$/.test(name)) throw Error('unapproved RPC')
  const next = queue.then(async () => {
    try {
      const keys = Object.keys(args)
      const data = await scoped(() => one(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(',')}) v`, Object.values(args)))
      return { data, error: null }
    } catch (error) { return { data: null, error } }
  })
  queue = next
  return next
}
const directory = (over: Partial<Record<Version, Buffer | Error>> = {}): CrlLdapPort => async ({ dn, host: asked }) => {
  expect(asked).toBe(host)
  const v = dn.includes('v2') ? 'v2' : 'v3', value = over[v] ?? certs[v].clean
  if (value instanceof Error) throw value
  return [value]
}
type Authority = EdielCertificateTrustAuthority & Record<string, unknown>
const read = (company = A, env = 'production', to = receiver) =>
  scoped(() => one<Authority | null>('select public.gridex_ediel_certificate_trust_read_v1($1,$2,$3) v', [company, env, to]))
type Evidence = { status: string; reason?: string; digest: string; evidence: unknown[]; validTo: string }
const evidence = () => one<Evidence>('select gridex_certificate_trust.registered_recipient_evidence_v1($1) v', [route])

// Godkännandet anropas av en databasfunktion som körs åt tjänsterollen. Här används samma form.
const approve = (digest: string, who = ADMIN, approval = id(60)) =>
  scoped(() => one<string>('select public.test_approve($1,$2,$3,$4) v', [who, approval, route, digest]))
async function approved() { await fetchIssuerLists(directory()); await approve((await evidence()).digest) }

async function installTrust() {
  const fp = (v: Version) => sha(certs[v].leaf.raw), time = (s: string) => new Date(s).toISOString()
  await seed(db, `
    ${[ADMIN, PERSON].map((u, i) => `insert into auth.users(id) values('${u}');
      insert into user_profiles(id,email,user_status) values('${u}','user${i}@example.invalid','active');
      insert into admin_users(user_id,role,is_active) values('${u}','${i ? 'platform_admin' : 'super_admin'}',true);`).join('')}
    insert into companies(id,name,status,is_active) values('${A}','Prov A','active',true);
    insert into platform_market_actors(id,name,status,match_status) values('${actor}','Provnät','active','verified');
    insert into platform_actor_roles(actor_id,actor_role,is_active) values('${actor}','grid_owner',true);
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values('${actor}','EdielId','${receiver}',true);
    insert into grid_owners(id,name,owner_code,ediel_id,platform_market_actor_id,actor_registry_status,verified_for_customer_flow,supplier_switch_ready,prodat_ready_for_customer_flow)
      values('${owner}','Provnät','${receiver}','${receiver}','${actor}','verified',true,true,true);
    insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,
      party_id,interchange_party_id,registry_market,subaddress,metadata)
      values('${route}','${actor}','production','PRODAT','active',true,true,'smtp','${address}','${receiver}','${receiver}','EL','PRODAT','{"subaddress_status":"known"}');
    ${versions.map(v => `insert into platform_actor_certificates(actor_id,ediel_id,status,certificate_type,source,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
      values('${actor}','${receiver}','valid','smime','expisoft_ldap','${fp(v)}','${time(certs[v].leaf.validFrom)}','${time(certs[v].leaf.validTo)}','${certs[v].leaf}');
    insert into ediel_certificates(id,certificate_fingerprint,fingerprint_sha256,secret_reference,scope,environment,usage,purpose,owner_ediel_id,owner_subaddress,
      message_family,message_type,status,encryption_status,source,valid_from,valid_to,certificate_valid_from,certificate_valid_to,public_certificate_pem,metadata)
      values('${leafIds[v]}','${fp(v).toUpperCase()}','${fp(v)}','public://ediel-certificates/${fp(v)}','platform_shared','production','outbound_recipient','encryption',
      '${receiver}','PRODAT','PRODAT','PRODAT','active','valid','expisoft_ldap','${time(certs[v].leaf.validFrom)}','${time(certs[v].leaf.validTo)}',
      '${time(certs[v].leaf.validFrom)}','${time(certs[v].leaf.validTo)}','${certs[v].leaf}','{"lookupMail":"${address}"}');
    insert into gridex_certificate_trust.ca_root_decisions(id,environment,version,root_der,root_sha256,source_reference,valid_from,valid_to,verified_by,verified_at,approved_at)
      values('${roots[v]}','production','${v}',decode('${certs[v].root.raw.toString('base64')}','base64'),'${sha(certs[v].root.raw)}','synthetic',
      '${time(certs[v].root.validFrom)}','${time(certs[v].root.validTo)}','${ADMIN}',now(),now());`).join('')}
    with rec as (select jsonb_build_object('edielId','${receiver}','market','EL','countryCode','SE','roles',jsonb_build_array('grid_owner')) record),
    src as (select '${sha('proof')}' sha,encode(sha256(convert_to(record::text,'UTF8')),'hex') h,record,jsonb_build_array(record) records from rec),
    b as (insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
      select sha,encode(sha256(convert_to(records::text,'UTF8')),'hex'),'proof'::bytea,'csv','${ADMIN}','${id(50)}','${id(51)}','{}' from src),
    z as (insert into gridex_registry_import.normalized_batches(source_sha256,records) select sha,records from src),
    m as (insert into gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record) select '${actor}','EL',sha,h,record from src),
    c as (insert into gridex_registry_import.market_current(actor_id,market,source_sha256) select '${actor}','EL',sha from src),
    s as (insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
      select r.id,r.actor_id,'EL',sha,h,gridex_registry_import.route_tuple_v1(r) from src,public.platform_actor_routes r returning route_id,source_sha256)
    insert into gridex_registry_import.route_market_current(route_id,source_sha256) select route_id,source_sha256 from s;
    insert into gridex_certificate_trust.registry_recipient_registrations(id,receiver_ediel_id,actor_id,company_id,route_id,plan_id,registered_by,recorded_at,checked_at,
      evidence_sha256,source_sha256,wire_sha256,search_id,file_decision_id,leaves,lists,binding_sha256)
    select '${receipt}','${receiver}','${actor}','${A}','${route}','${id(70)}','${ADMIN}',now(),now(),repeat('1',64),repeat('2',64),
      gridex_certificate_trust.ca_route_digest_v1('${receiver}',r),'${id(71)}','${id(72)}',
      '${JSON.stringify(versions.map(v => ({ id: leafIds[v], fingerprintSha256: fp(v), decisionId: roots[v], version: v, rootSha256: sha(certs[v].root.raw) })))}',
      '${JSON.stringify(versions.map(v => ({ decisionId: roots[v], version: v })))}',repeat('3',64) from platform_actor_routes r where r.id='${route}';`)
  await db.exec(`create function public.test_approve(uuid,uuid,uuid,text) returns uuid language sql security definer as $$
    select gridex_certificate_trust.approve_registered_recipient_v1($1,$2,$3,$4) $$; grant execute on function public.test_approve(uuid,uuid,uuid,text) to service_role`)
}

// Ett redan godkänt gemensamt nät i produktionsregistret. Följer
// ediel-verified-grid-owner-link, inklusive ordinarie omräkning och dubblettkontroll.
const network = '96001', networkActor = id(200), networkOwner = id(201)
async function installIntakeOwner() {
  const actor = networkActor, owner = networkOwner, id = network
  await db.exec(`insert into platform_market_actors(id,name,match_status,org_number)
        values ('${actor}','Äldre nät','verified','555555-5553');
      insert into platform_actor_roles(actor_id,actor_role) values ('${actor}','grid_owner');
      insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
        values ('${actor}','EdielId','${id}',true),('${actor}','OrgNo','5555555553',true);
      insert into grid_owners(id,platform_market_actor_id,name,owner_code,ediel_id,org_number,actor_registry_status,verified_for_customer_flow)
        values ('${owner}','${actor}','Äldre nät','${id}','${id}','5555555553','verified',true);
      insert into platform_actor_certificates(actor_id,ediel_id,purpose,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
        values ('${actor}','${id}','encryption','valid',repeat('c',64),now()-interval '1 day',now()+interval '1 day','syntetiskt prov');
      insert into platform_actor_routes(actor_id,message_family,subaddress,communication_type,communication_address,party_id,
        interchange_party_id,is_verified,auto_send_allowed,status,metadata)
        values ('${actor}','PRODAT','ABC','SMTP','tidigare@nat.test','${id}','${id}',true,true,'active','{}'),
          ('${actor}','UTILTS',null,'SMTP','tidigare@nat.test','${id}','${id}',true,false,'active','{"subaddress_status":"not_required_confirmed"}')`)
  await db.query(`update grid_owners g set duplicate_count=v.duplicate_count,duplicate_group_key=v.duplicate_key
    from gridex_grid_owner_duplicate_v v where g.id=v.grid_owner_id and g.company_id is null and g.ediel_id=$1`, [network])
  await scoped(() => db.query('select public.gridex_recalculate_actor_readiness(p_platform_market_actor_id => $1)', [actor]))
}

const choices = (company: string, selected: string | null = null) =>
  scoped(() => one('select public.ediel_verified_intake_grid_owners_v1($1,$2) v', [company,selected]))
const issuerIds = () => db.query('select id,version from gridex_certificate_trust.current_issuers_v1() order by version').then(r => r.rows)
const approvals = () => db.query('select id,registration_id from gridex_certificate_trust.registered_recipient_approvals').then(r => r.rows)
const expected = [{id:networkOwner, name:'Äldre nät', edielId:network}]

async function shared(company: string) {
  expect(await choices(company)).toEqual(expected)
  expect(await choices(company,networkOwner)).toEqual(expected)
  const authority = (await read(company))!
  expect(authority).toMatchObject({ companyId: company, platformShared: true, registrationId: receipt, recipientCertificateIds: [leafIds.v2,leafIds.v3] })
  for (const v of versions) {
    expect(await verifyEdielCertificateTrust({ scope: { companyId: company, environment: 'production', receiverEdielId: receiver },
      leafPem: certs[v].leaf.toString(), authority })).toMatchObject({ verified: true })
  }
  expect(await read(company,'test')).toBeNull()
}

async function prepareRegistration() {
  await prepareServiceRole(db)
  await db.exec(currentStaffRoleProfile)
  await loadRetentionCatalogs(db)
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs'], name => name.startsWith('20260924073337'))
  const price = readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8')
  await db.exec(price.match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
  await applyForwardMigration(db, '20270120680646_company_start_defaults.sql')
  const mapping = readFileSync('supabase/migrations/20260802203000_canonical_runtime_consistency_hardening.sql', 'utf8')
    .match(/insert into public\.canonical_tenant_access_role_mapping[\s\S]*?;/i)
  if (!mapping) throw Error('Rollernas koppling till medlemskap saknas')
  await db.exec(mapping[0])
  await db.exec(readFileSync('scripts/sql/staff-native-role-catalog-fixture.sql', 'utf8'))
}

it('125 kräver aktivt bolag men inget nytt nätägar- eller utfärdarbeslut för B', async () => {
  db = await createFullCanonicalDatabase()
  try {
    await prepareRegistration()
    certs = { v2: chain('v2'), v3: chain('v3') }
    vi.stubEnv('EDIEL_CRL_ALLOWED_HOSTS', host)
    rpc.mockImplementation(viaRpc)
    await db.exec(`begin; set local request.jwt.claims = '{"role":"service_role"}'`)
    await installTrust()
    await installIntakeOwner()
    await approved()
    await shared(A)
    const decisions = await approvals()
    expect(decisions).toEqual([{id:expect.any(String),registration_id:receipt}])
    const issuers = versions.map(version => ({id:roots[version],version}))
    expect(await issuerIds()).toEqual(issuers)
    expect(await choices(B)).toEqual([])
    expect(await read(B)).toBeNull()

    // B skapas efter besluten. Inbjudan till bolagets administratör ligger kvar i provdatabasen.
    const registration = await scoped(() => one<{company_id:string}>('select public.canonical_provision_company($1) v', [JSON.stringify({
      actor_user_id: ADMIN, company_id: B, name: 'Syntetisk el', slug: 'syntetisk-el',
      organization_number: '999990-1235', industry: 'electricity_supplier', idempotency_key: 'registrera-125',
      primary_contact_email: 'bolag@example.invalid', initial_admin_email: 'bolag@example.invalid',
    })]))
    expect(registration.company_id).toBe(B)
    expect(await one('select status v from companies where id=$1',[B])).toBe('onboarding')
    expect(await choices(B)).toEqual([])
    expect(await read(B)).toBeNull()
    await shared(A)

    // Andra etableringssteg prövas i r4456-new-principal-lifecycle. Här förbereds
    // enbart det aktiva bolagsläget, aldrig lokala nätägare, certifikat eller godkännanden.
    await seed(db,`update companies set status='active', is_active=true, is_paused=false where id='${B}'`)
    await shared(B)
    expect(await issuerIds()).toEqual(issuers)
    expect(await approvals()).toEqual(decisions)
    expect(await one('select count(*)::int v from grid_owners where company_id=$1',[B])).toBe(0)
    expect(await one('select count(*)::int v from ediel_certificates where company_id=$1',[B])).toBe(0)

    // Privata invändningar i B går före gemensam status. A behåller samma val och båda kedjorna.
    await db.query(`insert into actor_registry_conflicts(company_id,grid_owner_id,conflict_type,title,message)
      values ($1,$2,'manual','Prov','Prov')`,[B,networkOwner])
    await seed(db,`insert into ediel_certificates select (jsonb_populate_record(null::ediel_certificates,
        to_jsonb(c)||'{"id":"${id(90)}","company_id":"${B}","scope":"company_specific","status":"suspended"}')).*
      from ediel_certificates c where id='${leafIds.v3}'`)
    expect(await choices(B)).toEqual([])
    expect(await choices(B,networkOwner)).toEqual([])
    expect(await read(B)).toBeNull()
    await shared(A)
    expect(await issuerIds()).toEqual(issuers)
    expect(await approvals()).toEqual(decisions)
  } finally {
    for (const v of versions) certs?.[v]?.remove()
    vi.unstubAllEnvs()
    await db.close()
  }
}, 300_000)
