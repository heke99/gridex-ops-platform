// Riktig lokalt utfärdad v2- och v3-kedja mot hela schemat. Katalogen är alltid
// ersatt. Inget prov når en utfärdare och inget meddelande sänds.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { A, B, ADMIN, PERSON, id, seed } from './helpers/alarmMailDatabase'

const { rpc, guard, network } = vi.hoisted(() => ({ rpc: vi.fn(), guard: vi.fn(), network: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('ldapts', () => ({ Client: class { constructor() { network(); throw Error('no network in tests') } } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: guard }))
import { verifyEdielCertificateTrust, type EdielCertificateTrustAuthority } from '@/lib/ediel/security/certificateTrust'
import { fetchIssuerLists, readIssuerLists } from '@/lib/ediel/security/crl/issuerLists'
import { crlTransportDecision, refreshCrlSources, supabaseCrlSnapshotStore } from '@/lib/ediel/security/crl/crlRefresh'
import { effectiveCrlTimeLimit } from '@/lib/ediel/security/crl/crlSendGate'
import type { CrlLdapPort } from '@/lib/ediel/security/crl/crlFetch'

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
    write('ext', ['basicConstraints=critical,CA:FALSE', 'keyUsage=critical,keyEncipherment', 'extendedKeyUsage=emailProtection', 'certificatePolicies=1.2.752.54.9.2.16.1'].join('\n'))
    run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', `/CN=Prov ${v}/emailAddress=${address}`)
    run('ca', '-config', 'ca.cnf', '-batch', '-in', 'leaf.csr', '-out', 'leaf.pem', '-notext', '-extfile', 'ext')
    // En lista får inte vara äldre än roten. Tiderna räknas därför från rotens start.
    const start = Date.parse(new X509Certificate(readFileSync(join(cwd, 'issuer.pem'))).validFrom)
    const utc = (n: number) => new Date(start + n * 1000).toISOString().slice(0, 19).replace(/\D/g, '') + 'Z'
    const list = (from: number, to: number) => {
      run('ca', '-config', 'ca.cnf', '-gencrl', '-crl_lastupdate', utc(from), '-crl_nextupdate', utc(to), '-out', 'list')
      return run('crl', '-in', 'list', '-outform', 'DER')
    }
    const clean = list(0, 7200), later = list(1, 25 * 3600)
    const index = readFileSync(join(cwd, 'index'), 'utf8')
    run('ca', '-config', 'ca.cnf', '-revoke', 'leaf.pem')
    const pem = (file: string) => new X509Certificate(readFileSync(join(cwd, file)))
    return { root: pem('issuer.pem'), leaf: pem('leaf.pem'), clean, later, revoked: list(2, 7200), make: (from: number, to: number) => { write('index', index); return list(from, to) }, remove: () => rmSync(cwd, { recursive: true, force: true }) }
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
const ready = () => one<boolean>('select gridex_certificate_trust.issuer_lists_ready_v1() v')
// Godkännandet anropas av en databasfunktion som körs åt tjänsterollen. Här används samma form.
const approve = (digest: string, who = ADMIN, approval = id(60)) =>
  scoped(() => one<string>('select public.test_approve($1,$2,$3,$4) v', [who, approval, route, digest]))
async function approved() { await fetchIssuerLists(directory()); await approve((await evidence()).digest) }

beforeAll(async () => {
  certs = { v2: chain('v2'), v3: chain('v3') }
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  for (const m of ['20270120679800_registry_recipient_receipt', '20270120679801_registry_recipient_row', '20270120679802_recipient_call_timeout',
    '20270120679803_empty_certificate_rows']) await applyForwardMigration(db, m)
  const fp = (v: Version) => sha(certs[v].leaf.raw), time = (s: string) => new Date(s).toISOString()
  await seed(db, `
    ${[ADMIN, PERSON].map((u, i) => `insert into auth.users(id) values('${u}');
      insert into user_profiles(id,email,user_status) values('${u}','user${i}@example.invalid','active');
      insert into admin_users(user_id,role,is_active) values('${u}','${i ? 'platform_admin' : 'super_admin'}',true);`).join('')}
    insert into companies(id,name,status,is_active) values('${A}','Prov A','active',true),('${B}','Prov B','active',true);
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
  // Rött före ändringen: allt annat finns, men läsningen saknar den tredje källan.
  expect(await one('select gridex_certificate_trust.read_v1($1,$2,$3) v', [A, 'production', receiver])).toBeNull()
  expect(await one(`select to_regprocedure('gridex_certificate_trust.registered_read_v1(uuid,text)') v`)).toBeNull()
  for (const m of ['20270120680220_issuer_crl_lists', '20270120680221_registered_recipient_trust', '20270120680222_existing_recipient_receipts']) await applyForwardMigration(db, m)
  await db.exec(`create function public.test_approve(uuid,uuid,uuid,text) returns uuid language sql security definer as $$
    select gridex_certificate_trust.approve_registered_recipient_v1($1,$2,$3,$4) $$; grant execute on function public.test_approve(uuid,uuid,uuid,text) to service_role`)
}, 240_000)
beforeEach(async () => {
  await db.exec('begin')
  vi.stubEnv('EDIEL_CRL_ALLOWED_HOSTS', host)
  rpc.mockReset().mockImplementation(viaRpc)
  guard.mockReset().mockResolvedValue({ isAdmin: true, isPlatformAdmin: true, userId: ADMIN })
})
afterEach(async () => { await db.exec('rollback'); vi.unstubAllEnvs(); expect(network).not.toHaveBeenCalled() })
afterAll(async () => { for (const v of versions) certs?.[v].remove(); await db?.close() })

it('trusts the exact registered certificates of both issuers only after lists and approval', async () => {
  expect(await read()).toBeNull()
  expect(await evidence()).toEqual({ status: 'held', reason: 'crl_missing' })
  expect((await fetchIssuerLists(directory())).map(r => r.ok)).toEqual([true, true])
  const shown = await evidence()
  expect(shown).toMatchObject({ status: 'ready', evidence: [{ registrationId: receipt, evidenceSha256: '1'.repeat(64),
    certificateIds: [leafIds.v2, leafIds.v3], fingerprints: versions.map(v => sha(certs[v].leaf.raw)) }] })
  expect(shown.digest).toMatch(/^[0-9a-f]{64}$/)
  expect(await read()).toBeNull()
  await approve(shown.digest)
  for (const company of [A, B]) for (const v of versions) {
    const authority = (await read(company))!
    expect(authority).toMatchObject({ companyId: company, platformShared: true, registrationId: receipt, recipientCertificateIds: [leafIds.v2, leafIds.v3] })
    expect(await verifyEdielCertificateTrust({ scope: { companyId: company, environment: 'production', receiverEdielId: receiver },
      leafPem: certs[v].leaf.toString(), authority })).toMatchObject({ verified: true })
  }
  expect(await read(A, 'test')).toBeNull()
  expect(await read(A, 'production', '39902')).toBeNull()
  expect(await read(id(777))).toBeNull()
})
it('refuses another digest and anyone but a super administrator', async () => {
  await fetchIssuerLists(directory())
  const { digest } = await evidence()
  await expect(approve('0'.repeat(64))).rejects.toThrow('registered_recipient_evidence_changed')
  await expect(approve(digest, PERSON)).rejects.toThrow('ca_root_super_admin_required')
  expect(await read()).toBeNull()
})
it.each<[string, string, string | null]>([
  ['revoked root', `insert into gridex_certificate_trust.ca_root_revocations(decision_id,verified_by,reason) values('${roots.v3}','${ADMIN}','prov')`, 'issuer_not_approved'],
  ['blocked certificate', `update ediel_certificates set status='revoked' where id='${leafIds.v2}'`, 'certificate_revoked'],
  ['certificate marked revoked in its list status', `update ediel_certificates set metadata=metadata||'{"crlStatus":"revoked"}' where id='${leafIds.v2}'`, 'certificate_revoked'],
  ['changed address', `update platform_actor_routes set communication_address='ny@example.invalid' where id='${route}'`, 'route_changed'],
  ['route taken out of use', `update platform_actor_routes set status='inactive' where id='${route}'`, 'route_changed'],
  ['removed certificate', `update ediel_certificates set status='archived' where id='${leafIds.v2}'`, 'registration_missing'],
  ['paused company', `update companies set is_paused=true where id='${A}'`, null],
])('stops at once on a %s', async (_label, sql, reason) => {
  await approved()
  expect(await read()).not.toBeNull()
  await seed(db, sql)
  expect(await read()).toBeNull()
  if (reason) expect(await evidence()).toEqual({ status: 'held', reason })
  else expect(await read(B)).not.toBeNull()
})
it('stops at once when a fetched list revokes the certificate', async () => {
  await approved()
  expect((await fetchIssuerLists(directory({ v2: certs.v2.revoked }))).map(r => r.ok)).toEqual([true, true])
  expect(await read()).toBeNull()
  expect(await evidence()).toEqual({ status: 'held', reason: 'certificate_revoked' })
})
const ends = (v: Version, when: string) => seed(db, `update ediel_certificates set valid_to=${when},certificate_valid_to=${when} where id='${leafIds[v]}'`)
const certificateAlarms = () => db.query<{ kind: string; certificate_id: string }>(`select kind,certificate_id from gridex_certificate_trust.certificate_alarms_v1()`).then(r => r.rows)
/** Ett certifikat som har kommit till efter kontrollen. Roten används som ett främmande certifikat. */
const added = (over = '{}') => seed(db, `insert into ediel_certificates select (jsonb_populate_record(null::ediel_certificates,to_jsonb(c)||jsonb_build_object('id','${id(91)}',
  'certificate_fingerprint','${sha(certs.v3.root.raw)}','fingerprint_sha256','${sha(certs.v3.root.raw)}','thumbprint_sha256',null,'public_certificate_pem',$x$${certs.v3.root}$x$)||'${over}')).*
  from ediel_certificates c where id='${leafIds.v3}'`)
it('drops an approved certificate that has run out and keeps the other in use', async () => {
  await approved()
  await ends('v2', `now()-interval '1 minute'`)
  const authority = (await read())!
  expect(authority).toMatchObject({ registrationId: receipt, recipientCertificateIds: [leafIds.v3], recipientFingerprints: [sha(certs.v3.leaf.raw)] })
  expect(authority.recipientRoutes![0].recipientCertificateIds).toEqual([leafIds.v3])
  expect(authority.anchors).toHaveLength(1)
  expect(await verifyEdielCertificateTrust({ scope: { companyId: A, environment: 'production', receiverEdielId: receiver },
    leafPem: certs.v3.leaf.toString(), authority })).toMatchObject({ verified: true })
  // Roten och raden för det utgångna certifikatet behövs inte längre.
  await seed(db, `insert into gridex_certificate_trust.ca_root_revocations(decision_id,verified_by,reason) values('${roots.v2}','${ADMIN}','prov');
    update ediel_certificates set status='archived' where id='${leafIds.v2}'`)
  expect(await read()).not.toBeNull()
  await ends('v3', `now()-interval '1 second'`)
  expect(await read()).toBeNull()
})
it('never uses an added certificate, and lets neither it nor a newer receipt stop the approved ones', async () => {
  await approved()
  await added()
  expect((await read())!.recipientCertificateIds).toEqual([leafIds.v2, leafIds.v3])
  expect(await evidence()).toEqual({ status: 'held', reason: 'registration_missing' })
  await seed(db, `insert into gridex_certificate_trust.registry_recipient_registrations select (jsonb_populate_record(null::gridex_certificate_trust.registry_recipient_registrations,
    to_jsonb(r)||jsonb_build_object('id','${id(41)}','plan_id','${id(73)}','search_id','${id(74)}','evidence_sha256',repeat('4',64),'recorded_at',now()+interval '1 second',
    'leaves',r.leaves||jsonb_build_array(jsonb_build_object('id','${id(91)}','fingerprintSha256','${sha(certs.v3.root.raw)}','decisionId','${roots.v3}','version','v3','rootSha256','${sha(certs.v3.root.raw)}'))))).*
    from gridex_certificate_trust.registry_recipient_registrations r where id='${receipt}'`)
  expect(await read()).toMatchObject({ registrationId: receipt, recipientCertificateIds: [leafIds.v2, leafIds.v3] })
  // När de godkända har gått ut tar det nya inte över.
  for (const v of versions) await ends(v, `now()-interval '1 minute'`)
  expect(await read()).toBeNull()
})
it('still stops when an added certificate is blocked or an approved row is changed', async () => {
  await approved()
  await seed(db, `update ediel_certificates set message_type='Z03' where id='${leafIds.v2}'`)
  expect(await read()).toBeNull()
  await seed(db, `update ediel_certificates set message_type='PRODAT' where id='${leafIds.v2}'`)
  expect(await read()).not.toBeNull()
  await added('{"status":"revoked"}')
  expect(await read()).toBeNull()
})
it('warns before the last approved certificate runs out, and again when it has', async () => {
  await approved()
  await ends('v2', `now()+interval '1 day'`)
  await ends('v3', `now()+interval '15 days'`)
  expect(await certificateAlarms()).toEqual([])
  await ends('v3', `now()+interval '14 days'`)
  expect(await certificateAlarms()).toEqual([{ kind: 'certificate_recipient_expiring', certificate_id: leafIds.v3 }])
  await ends('v3', `now()-interval '1 minute'`)
  await ends('v2', `now()-interval '1 day'`)
  expect(await certificateAlarms()).toEqual([{ kind: 'certificate_recipient_expired', certificate_id: leafIds.v3 }])
})
it('keeps the company\'s own stop for that company alone', async () => {
  await approved()
  await seed(db, `insert into ediel_certificates select (jsonb_populate_record(null::ediel_certificates,to_jsonb(c)||'{"id":"${id(90)}","company_id":"${A}","scope":"company_specific","status":"suspended"}')).*
    from ediel_certificates c where id='${leafIds.v3}'`)
  expect(await read(A)).toBeNull()
  expect(await read(B)).not.toBeNull()
})
it('lets an older edition decide alone, also when it says no', async () => {
  await approved()
  // En utgåva som ännu inte har börjat gälla. Den nya källan får inte ta över i förtid.
  await seed(db, `insert into gridex_certificate_trust.authority_versions(company_id,environment,receiver_ediel_id,register_version,original_reference,original_sha256,
    legal_authority_reference,process_authority_reference,owner_register_reference,valid_from,valid_to,recipient_fingerprints,anchors,intermediates,crls,publisher_role)
    values('${A}','production','${receiver}','v','o',repeat('a',64),'l','p','r',now()+interval '1 hour',now()+interval '2 hours','["x"]','["x"]','[]','["x"]','prov')`)
  expect(await read()).toBeNull()
  expect(await read(B)).not.toBeNull()
})
const alarms = () => db.query<{ kind: string }>('select kind from gridex_certificate_trust.crl_alarms_v1() order by kind').then(r => r.rows.map(row => row.kind))
const job = (over: Parameters<typeof directory>[0] = {}, now?: Date) => refreshCrlSources({ store: supabaseCrlSnapshotStore(), allowedHosts: [host],
  fetch: async () => { throw Error('ldap only') }, ldap: directory(over), now })
const saved = (v: Version, set: string) => seed(db, `update gridex_certificate_trust.issuer_crl_snapshots set ${set} where decision_id='${roots[v]}'`)
// SV.03: en lista som har gått ut används vidare, med larm. En spärr i den stoppar ändå.
it('keeps sending with the previous list after its time, with an alarm at once, and starts over with the next list', async () => {
  // En verklig lista som går ut om några sekunder. Utgången prövas i databasen och i OpenSSL.
  const short = certs.v3.make(0, Math.ceil((Date.now() - Date.parse(certs.v3.root.validFrom)) / 1000) + 4)
  await fetchIssuerLists(directory({ v3: short }))
  await approve((await evidence()).digest)
  expect(await alarms()).toEqual([])
  await new Promise(done => setTimeout(done, 5000))
  const authority = (await read())!
  expect(authority).toMatchObject({ registrationId: receipt })
  const scope = { companyId: A, environment: 'production' as const, receiverEdielId: receiver }
  expect(await verifyEdielCertificateTrust({ scope, leafPem: certs.v3.leaf.toString(), authority })).toMatchObject({ verified: true, previousCrl: true })
  expect(crlTransportDecision({ snapshot: effectiveCrlTimeLimit(authority.crls), now: new Date(), family: 'PRODAT' })).toEqual({ action: 'encrypt', previousCrl: true })
  // En ny väg godkänns bara med listor som gäller.
  expect(await ready()).toBe(false)
  expect(await evidence()).toEqual({ status: 'held', reason: 'crl_missing' })
  expect((await readIssuerLists(ADMIN)).lists[1]).toMatchObject({ current: false, problem: expect.stringContaining('Systemet använder den fortfarande när det skickar krypterade meddelanden.') })
  // now() är transaktionens start. Larmet prövas därför med listans sparade tid flyttad bakåt.
  await saved('v3', `this_update=now()-interval '1 hour',next_update=now()-interval '1 second'`)
  expect(await alarms()).toEqual(['crl_overdue'])
  // Påminnelsen följer driftens inställning, som är 24 timmar från början.
  await seed(db, `insert into ops_alarm_mail_settings(recipient_email,sending_company_id,updated_by) values('drift@example.invalid','${A}','${ADMIN}')`)
  await saved('v3', `this_update=now()-interval '27 hours',next_update=now()-interval '25 hours'`)
  expect(await alarms()).toEqual(['crl_overdue_reminder'])
  // Det ordinarie hämtjobbet tar samma källor. En källa utan svar slår inte ut listan.
  const minute = new Date(Math.ceil((Date.now() + 1) / 600_000) * 600_000 - 25 * 3_600_000)
  await saved('v3', `next_update='${minute.toISOString()}'`)
  const turn = new Date(minute.getTime() + 25 * 3_600_000)
  expect(await job({ v3: Error('down') }, turn)).toMatchObject({ refreshed: 0, failed: 1, notDue: 1 })
  expect(await read()).not.toBeNull()
  await saved('v3', `next_update=now()-interval '5 minutes'`)
  expect(await job({ v3: certs.v3.later })).toMatchObject({ refreshed: 1, failed: 0, notDue: 1 })
  expect(await read()).not.toBeNull()
  expect(await alarms()).toEqual([])
}, 30_000)
it('still stops on a revocation in a list whose time has passed', async () => {
  await approved()
  await fetchIssuerLists(directory({ v2: certs.v2.revoked }))
  await saved('v2', `this_update=this_update-interval '1 hour',next_update=now()-interval '1 minute'`)
  expect(await read()).toBeNull()
  expect(await evidence()).toEqual({ status: 'held', reason: 'certificate_revoked' })
})
it('stops when the list has never been fetched or has not started', async () => {
  await approved()
  await saved('v3', `this_update=clock_timestamp()+interval '1 hour',next_update=now()+interval '3 hours'`)
  expect(await read()).toBeNull()
  await seed(db, `delete from gridex_certificate_trust.issuer_crl_snapshots where decision_id='${roots.v3}'`)
  expect(await read()).toBeNull()
  expect(await evidence()).toEqual({ status: 'held', reason: 'crl_missing' })
})
it('fetches a long-lived list once a day, also an unchanged one, and a new revocation then stops', async () => {
  await approved()
  expect(await job()).toEqual({ refreshed: 0, failed: 0, notDue: 2 })
  for (const v of versions) await saved(v, `fetched_at=now()-interval '24 hours',next_update=now()+interval '6 days'`)
  // Samma lista: bara kontrolltiden är ny, och nästa körning väntar ett dygn. Det är inget fel.
  expect(await job()).toEqual({ refreshed: 0, failed: 0, unchanged: 2 })
  expect(await job()).toEqual({ refreshed: 0, failed: 0, notDue: 2 })
  const [v2] = (await readIssuerLists(ADMIN)).lists
  expect(v2.problem).toBeNull()
  expect(Date.parse(v2.checkedAt!) - Date.parse(v2.fetchedAt!)).toBeGreaterThan(23 * 3_600_000)
  await seed(db, `update gridex_certificate_trust.issuer_crl_checks set checked_at=now()-interval '24 hours'`)
  expect(await job({ v2: certs.v2.revoked })).toMatchObject({ failed: 0 })
  expect(await read()).toBeNull()
  expect(await evidence()).toEqual({ status: 'held', reason: 'certificate_revoked' })
})
it('keeps a list that still applies when an early fetch fails, and tries again after an hour', async () => {
  await approved()
  await saved('v3', `fetched_at=now()-interval '24 hours',next_update=now()+interval '6 days'`)
  const now = new Date()
  expect(await job({ v3: Error('down') }, now)).toEqual({ refreshed: 0, failed: 1, notDue: 1 })
  expect(await read()).not.toBeNull()
  expect(await ready()).toBe(true)
  expect(await alarms()).toEqual([])
  expect((await readIssuerLists(ADMIN)).lists[1]).toMatchObject({ current: true, problem: expect.stringMatching(/svarade inte.*Den sparade listan gäller fortfarande/) })
  expect(await job({}, new Date(now.getTime() + 59 * 60_000))).toEqual({ refreshed: 0, failed: 0, notDue: 2 })
  await fetchIssuerLists(directory())
  expect((await readIssuerLists(ADMIN)).lists[1]).toMatchObject({ current: true, problem: null })
})
it('raises an alarm an hour after approval when a list was never fetched', async () => {
  const kinds = async () => (await db.query('select kind from gridex_certificate_trust.crl_alarms_v1()')).rows
  expect(await kinds()).toEqual([])
  // Provets rot är nyss skapad. Villkoret om ordningen släpps bara i den här transaktionen.
  await seed(db, `alter table gridex_certificate_trust.ca_root_decisions drop constraint ca_root_decisions_check1;
    update gridex_certificate_trust.ca_root_decisions set approved_at=now()-interval '2 hours'`)
  expect((await db.query('select kind from gridex_certificate_trust.crl_alarms_v1()')).rows).toEqual([{ kind: 'crl_issuer_missing' }, { kind: 'crl_issuer_missing' }])
})
it('says exactly why a list is missing and keeps approval closed until both are verified', async () => {
  expect((await readIssuerLists(ADMIN)).lists.map(l => l.problem)).toEqual(['Listan har inte hämtats ännu.', 'Listan har inte hämtats ännu.'])
  vi.stubEnv('EDIEL_CRL_ALLOWED_HOSTS', 'annan.example.invalid')
  const refused = await fetchIssuerLists(directory())
  expect(refused.map(r => r.ok)).toEqual([false, false])
  expect((await readIssuerLists(ADMIN)).lists[0].problem).toMatch(/^Systemet får inte hämta från utfärdarens katalog ännu/)
  expect((await readIssuerLists(ADMIN)).lists[0].problem).not.toMatch(/EDIEL_|port|sodir/)
  expect((await readIssuerLists(ADMIN)).lists[0].operations).toContain('EDIEL_CRL_ALLOWED_HOSTS')
  vi.stubEnv('EDIEL_CRL_ALLOWED_HOSTS', host)
  // Ett svar från fel utfärdare och ett uteblivet svar visas direkt, trots felet nyss.
  expect((await fetchIssuerLists(directory({ v2: certs.v3.clean, v3: Error('down') }))).map(r => r.message)).toEqual([
    expect.stringContaining('underskrift'), expect.stringContaining('svarade inte')])
  const view = await readIssuerLists(ADMIN)
  expect(view.ready).toBe(false)
  expect(view.lists[1].problem).toContain('svarade inte')
  await fetchIssuerLists(directory({ v3: Error('down') }))
  expect(await ready()).toBe(false)
  expect(await evidence()).toEqual({ status: 'held', reason: 'crl_missing' })
  await fetchIssuerLists(directory())
  const done = await readIssuerLists(ADMIN)
  expect(done).toMatchObject({ ready: true, lists: [{ current: true, problem: null }, { current: true, problem: null }] })
  expect(JSON.stringify(done)).not.toMatch(/BEGIN|sourceId|0000-4000/)
})
it('gives the list status to a super administrator only and keeps everything else private', async () => {
  await expect(scoped(() => one('select public.ediel_issuer_crl_status_v1($1) v', [PERSON]))).rejects.toThrow('ca_root_super_admin_required')
  await expect(readIssuerLists(PERSON)).rejects.toThrow('issuer_list_status_unavailable')
  rpc.mockClear()
  guard.mockResolvedValue({ isAdmin: true, isPlatformAdmin: false, userId: ADMIN })
  await expect(fetchIssuerLists(directory())).rejects.toThrow()
  expect(rpc).not.toHaveBeenCalled()
  for (const role of ['anon', 'authenticated', 'service_role']) {
    expect(await one(`select coalesce(jsonb_agg(p.proname),'[]') v from pg_proc p where p.pronamespace='gridex_certificate_trust'::regnamespace
      and p.proname ~ '^(issuer_|current_issuers|root_pem|registered_re|approve_registered|existing_|require_existing|current_receipt)' and has_function_privilege('${role}',p.oid,'execute')`)).toEqual([])
    expect(await one(`select has_function_privilege('${role}','public.ediel_issuer_crl_status_v1(uuid)','execute') v`)).toBe(role === 'service_role')
    for (const table of ['issuer_crl_snapshots', 'issuer_crl_failures', 'issuer_crl_checks', 'registered_recipient_approvals'])
      expect(await one(`select has_table_privilege('${role}','gridex_certificate_trust.${table}','select,insert,update,delete,truncate')
        or not (select relrowsecurity and relforcerowsecurity from pg_class where oid='gridex_certificate_trust.${table}'::regclass) v`)).toBe(false)
  }
  guard.mockResolvedValue({ isAdmin: true, isPlatformAdmin: true, userId: ADMIN })
  await approved()
  await fetchIssuerLists(directory())
  for (const table of ['issuer_crl_snapshots', 'issuer_crl_checks', 'registered_recipient_approvals'])
    await expect(scoped(() => db.exec(`delete from gridex_certificate_trust.${table}`), 'postgres')).rejects.toThrow(/immutable/)
})
