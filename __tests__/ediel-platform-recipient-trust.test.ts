// Riktiga, lokalt utfärdade provcertifikat. Endast offentliga original når provdatabasen.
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
import { A, B, C, ADMIN, PERSON, id, seed } from './helpers/alarmMailDatabase'
import { SVK_EDIEL_POLICY_OID } from '@/lib/ediel/security/certificatePolicy'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
import { verifyEdielCertificateTrust, type EdielCertificateTrustAuthority } from '@/lib/ediel/security/certificateTrust'
import { parseCrl } from '@/lib/ediel/security/crl/derCrl'

const other = id(14), actor = id(15), owner = id(16), route = id(17)
const receiver = '39901', address = 'nat@example.invalid'
const first = id(20), second = id(21), alternate = 'other@example.invalid'
const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')
const original = Buffer.from('synthetic public register')
const fingerprint = (pem: string) => sha(new X509Certificate(pem).raw)
const date = (delta: number) => new Date(Date.now() + delta * 1000).toISOString()

function publicOriginals() {
  const cwd = mkdtempSync(join(tmpdir(), 'platform-recipient-test-'))
  const openssl = (...args: string[]) => execFileSync('openssl', args, { cwd, stdio: 'pipe', encoding: 'utf8' })
  const read = (file: string) => readFileSync(join(cwd, file), 'utf8')
  try {
    openssl('req', '-new', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '7', '-subj', '/CN=Unit CA',
      '-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign','-keyout','issuer.key','-out','issuer.pem')
    for (const [file, text] of [['index', ''], ['serial','1000'], ['crlnumber','1000'], ['ca.cnf', `[ca]
default_ca=main
[main]
database=index
new_certs_dir=.
certificate=issuer.pem
private_key=issuer.key
serial=serial
crlnumber=crlnumber
default_days=5
default_crl_days=1
default_md=sha256
policy=policy
x509_extensions=recipient
[policy]
commonName=supplied
[recipient]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=emailProtection
subjectAltName=email:${address},email:${alternate}
certificatePolicies=${SVK_EDIEL_POLICY_OID}
`]]) writeFileSync(join(cwd, file), text)
    const issue = (name: string) => {
      openssl('req','-new','-newkey','rsa:2048','-nodes','-keyout',name+'.key','-out',name+'.csr','-subj','/CN=Test '+name)
      openssl('ca','-config','ca.cnf','-batch','-notext','-in',name+'.csr','-out',name+'.pem')
      return read(name+'.pem')
    }
    const crl = (start: number, end: number) => {
      const utc = (n: number) => date(n).slice(0,19).replace(/\D/g,'') + 'Z'
      openssl('ca','-config','ca.cnf','-gencrl','-crl_lastupdate',utc(start),'-crl_nextupdate',utc(end),'-out','test.crl')
      return read('test.crl')
    }
    const one = issue('one'), two = issue('two')
    const stale = crl(-900,-700), clean = crl(-600,7200)
    openssl('ca','-config','ca.cnf','-revoke','one.pem')
    return { ca: read('issuer.pem'), one, two, stale, clean, revoked: crl(0,7200) }
  } finally { rmSync(cwd, { force: true, recursive: true }) }
}

type Review = {
  id: string; proposedBy: string; originalSha256: string; originalSize: number; reviewSha256: string
  scope: Record<string,unknown>; materials: Record<string,unknown>; recipientFingerprints: string[]; recipientCertificateIds: string[]
  recipients: Array<{id: string; fingerprintSha256: string; addresses: string[]; businessCode: string|null; publicCertificatePem: string}>
}
type Authority = EdielCertificateTrustAuthority & { platformShared: true; recipientCertificateIds: string[]; revokedRecipientFingerprints: string[] }
let db: PGlite
let cert: ReturnType<typeof publicOriginals>
let scope: Record<string,unknown>, materials: Record<string,unknown>
const sql = async <T>(statement: string, args: unknown[] = []) => (await db.query<{v:T}>(statement,args)).rows[0].v
async function service<T>(statement: string, args: unknown[] = []) {
  await db.exec('savepoint call_rpc; set local role service_role')
  try {
    const value = await sql<T>('select public.' + statement + ' as v', args)
    await db.exec('reset role; release savepoint call_rpc')
    return value
  } catch (error) {
    await db.exec('rollback to savepoint call_rpc; release savepoint call_rpc')
    throw error
  }
}
const prefix = 'gridex_ediel_platform_recipient_trust_'
const propose = (by = ADMIN, s = scope, m = materials, bytes = original) =>
  service<string>(prefix + 'propose_v1($1,$2,$3,$4)',[by, JSON.stringify(s), bytes, JSON.stringify(m)])
const review = (p: string, by = other) => service<Review>(prefix + 'review_v1($1,$2)', [by,p])
const decide = (r: Review, by = other, choice = 'approve') =>
  service<string>(prefix + 'decide_v1($1,$2,$3,$4)', [by, r.id, choice, r.reviewSha256])
const overview = (by = other) => service<{ proposals: Review[]; editions: Review[]; crlAlarms: Record<string,unknown>[] }>(prefix + 'overview_v1($1)',[by])
const read = (company = A, env = 'production', target = receiver) =>
  service<Authority|null>('gridex_ediel_certificate_trust_read_v1($1,$2,$3)',[company,env,target])
const sources = () => service<Array<{sourceId:string;url:string;caPems:string[]}>>('gridex_ediel_crl_sources_v1()')
async function publish() {
  const r = await review(await propose())
  await decide(r)
  return r
}

beforeAll(async () => {
  cert = publicOriginals()
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  for (const migration of ['20270120679084_verified_grid_owner_routes', '20270120679085_optional_attested_system',
    '20270120679086_verified_grid_owner_source','20270120679087_verified_grid_owner_link',
    '20270120679088_verified_grid_owner_switch','20270120679089_verify_imported_grid_owners',
    '20270120679090_verified_intake_grid_owners','20270120679092_verified_manual_contact']) await applyForwardMigration(db, migration)
  await seed(db, `
    ${[ADMIN,other,PERSON].map((u,i) => `insert into auth.users(id) values ('${u}');
      insert into user_profiles(id,email,user_status) values ('${u}','user${i}@example.invalid','active');
      insert into admin_users(user_id,role,is_active) values ('${u}','${i === 2 ? 'platform_admin' : 'super_admin'}',true);`).join('')}
    insert into companies(id,name,status,is_active) values ('${A}','Prov A','active',true),('${B}','Prov B','active',true);
    insert into platform_market_actors(id,name,status,match_status) values ('${actor}','Provnät','active','verified');
    insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${actor}','grid_owner',true);
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${actor}','EdielId','${receiver}',true);
    insert into grid_owners(id,name,owner_code,ediel_id,platform_market_actor_id,actor_registry_status,
      verified_for_customer_flow,supplier_switch_ready,prodat_ready_for_customer_flow)
      values ('${owner}','Provnät','${receiver}','${receiver}','${actor}','verified',true,true,true);
    insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,
      party_id,interchange_party_id,registry_market,subaddress,metadata)
      values ('${route}','${actor}','production','PRODAT','active',true,true,'smtp','${address}','${receiver}','${receiver}','EL','PRODAT','{"subaddress_status":"known"}');
    insert into platform_actor_certificates(actor_id,ediel_id,status,fingerprint_sha256,valid_from,valid_to,raw_certificate_pem)
      values ('${actor}','${receiver}','valid','${fingerprint(cert.one)}',now()-interval '1 day',now()+interval '5 days','${cert.one}');
    ${[cert.one,cert.two].map((pem,i) => `insert into ediel_certificates(id,certificate_fingerprint,fingerprint_sha256,secret_reference,scope,environment,
      usage,purpose,owner_ediel_id,owner_subaddress,message_family,message_type,status,encryption_status,source,valid_from,valid_to,public_certificate_pem,metadata)
      values ('${[first,second][i]}','${fingerprint(pem).toUpperCase()}','${fingerprint(pem)}','public://ediel-certificates/${fingerprint(pem)}',
      'platform_shared','production','outbound_recipient','encryption','${receiver}','PRODAT','PRODAT','PRODAT','active','valid','expisoft_ldap',
      now()-interval '1 day',now()+interval '5 days','${pem}','{"lookupMail":"${address}"}');`).join('')}
    with rec as (select jsonb_build_object('edielId','${receiver}','market','EL','countryCode','SE','roles',jsonb_build_array('grid_owner')) as record),
    src as (select '${sha('proof')}' as sha,encode(sha256(convert_to(record::text,'UTF8')),'hex') as h, record,jsonb_build_array(record) records from rec),
    b as (insert into gridex_registry_import.batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
      select sha,encode(sha256(convert_to(records::text,'UTF8')),'hex'),'proof'::bytea,'csv','${ADMIN}','${id(50)}','${id(51)}','{}' from src),
    z as (insert into gridex_registry_import.normalized_batches(source_sha256,records) select sha,records from src),
    m as (insert into gridex_registry_import.market_records(actor_id,market,source_sha256,record_sha256,record) select '${actor}','EL',sha,h,record from src),
    c as (insert into gridex_registry_import.market_current(actor_id,market,source_sha256) select '${actor}','EL',sha from src),
    s as (insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
      select r.id,r.actor_id,'EL',sha,h,gridex_registry_import.route_tuple_v1(r) from src,public.platform_actor_routes r where r.actor_id='${actor}' returning route_id,source_sha256)
    insert into gridex_registry_import.route_market_current(route_id,source_sha256) select route_id,source_sha256 from s;`)
  await applyForwardMigration(db, '20270120679093_platform_recipient_trust')
}, 240_000)
beforeEach(async () => {
  await db.exec('begin')
  scope = { platformShared:true, environment:'production', receiverEdielId:receiver, registerVersion:'first',
    originalReference:'synthetic://original',legalAuthorityReference:'Law',processAuthorityReference:'Process',ownerRegisterReference:'Owner',
    validFrom:date(-120),validTo:date(3600) }
  materials = { recipientFingerprints:[fingerprint(cert.two),fingerprint(cert.one)], anchors:[cert.ca],intermediates:[],
    crls:[cert.clean],crlDistributionPoints:['https://crl.example.invalid/list'] }
})
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

it('keeps the original and the exact ordered receiver set under two independent super admins', async () => {
  expect(await read()).toBeNull()
  const p = await propose()
  expect(await read()).toBeNull()
  const r = await review(p)
  expect(r).toMatchObject({id:p,proposedBy:ADMIN,originalSha256:sha(original),originalSize:original.byteLength,
    scope,materials,recipientFingerprints:materials.recipientFingerprints,recipientCertificateIds:[second,first],
    recipients:[{id:second,fingerprintSha256:fingerprint(cert.two),addresses:[address],publicCertificatePem:cert.two},
      {id:first,fingerprintSha256:fingerprint(cert.one),addresses:[address],publicCertificatePem:cert.one}]})
  expect(Object.keys(r).sort()).toEqual(['id','proposedBy','proposedAt','registerVersion','validFrom','validTo',
    'receiverEdielId','environment','originalSha256','originalSize','reviewSha256','scope','materials',
    'recipientFingerprints','recipientCertificateIds','recipients'].sort())
  expect(Object.keys(r.recipients[0]).sort()).toEqual(['addresses','id','fingerprintSha256','publicCertificatePem','businessCode'].sort())
  expect(r.reviewSha256).toMatch(/^[a-f0-9]{64}$/)
  expect((await overview()).proposals.map(v=>v.id)).toEqual([p])
  await expect(decide(r,ADMIN)).rejects.toThrow()
  await expect(decide(r,PERSON)).rejects.toThrow()
  await expect(decide({...r,reviewSha256:'0'.repeat(64)})).rejects.toThrow()
  await expect(decide(r,other,'other')).rejects.toThrow()
  const published = await decide(r)
  expect((await overview()).editions).toMatchObject([{id:published,recipientCertificateIds:[second,first]}])
  await expect(decide(r)).rejects.toThrow()
  await seed(db, `insert into companies(id,name,status,is_active) values ('${C}','Ny','active',true)`)
  for (const companyId of [A,B,C]) {
    const authority = (await read(companyId))!
    expect(authority).toMatchObject({ registrationId:published,companyId,platformShared:true,environment:'production',receiverEdielId:receiver,
      originalSha256:sha(original),recipientFingerprints:materials.recipientFingerprints,recipientCertificateIds:[second,first],
      crls:[cert.clean],revokedRecipientFingerprints:[] })
    const checked = await verifyEdielCertificateTrust({ scope:{companyId,environment:'production',receiverEdielId:receiver},leafPem:cert.one,authority })
    expect(checked).toMatchObject({verified:true,registrationId:published})
  }
  expect(await read(A,'test')).toBeNull()
  expect(await read(A,'production','39902')).toBeNull()
  expect(await read(id(777))).toBeNull()
  expect(await sql('select count(*)::int v from gridex_certificate_trust.authority_versions')).toBe(0)
})


it('only exposes the service RPCs and keeps the original and the decisions immutable', async () => {
  expect(await sql(`select jsonb_object_agg(proname,proargnames) v from pg_proc
    where pronamespace='public'::regnamespace and proname like '${prefix}%'`)).toEqual({
    [prefix+'propose_v1']: ['p_actor_user_id','p_scope','p_original_register','p_materials'],
    [prefix+'review_v1']: ['p_actor_user_id','p_proposal_id'],
    [prefix+'decide_v1']: ['p_actor_user_id','p_proposal_id','p_decision','p_review_sha256'],
    [prefix+'overview_v1']: ['p_actor_user_id'],
  })
  for (const role of ['anon','authenticated','service_role']) {
    const direct = await sql<number>(`select count(*)::int v from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='gridex_certificate_trust' and c.relname like 'platform_%' and c.relkind in ('r','v')
      and (has_table_privilege('${role}',c.oid,'select,insert,update,delete,truncate')
        or (c.relkind='r' and not(c.relrowsecurity and c.relforcerowsecurity)))`)
    expect(direct).toBe(0)
    const rpc = await sql<number>(`select count(*)::int v from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname like '${prefix}%' and has_function_privilege('${role}',p.oid,'execute')`)
    expect(rpc).toBe(role==='service_role' ? 4 : 0)
  }
  await publish()
  for (const statement of ['update gridex_certificate_trust.platform_recipient_proposals set materials=null',
    'delete from gridex_certificate_trust.platform_recipient_decisions','truncate gridex_certificate_trust.platform_crl_sources cascade']) {
    await db.exec('savepoint check_immutable')
    await expect(db.exec(statement)).rejects.toThrow(/immutable/)
    await db.exec('rollback to check_immutable')
  }
})

it('rejects unauthorized actions and a proposal that lost its proposer or its verified owner before approval', async () => {
  await expect(propose(PERSON)).rejects.toThrow()
  const p = await propose()
  await expect(review(p,PERSON)).rejects.toThrow()
  await expect(overview(PERSON)).rejects.toThrow()
  const r = await review(p)
  for (const change of [`update admin_users set is_active=false where user_id='${ADMIN}'`,
    `update user_profiles set user_status='disabled' where id='${other}'`,
    'update platform_actor_identifiers set is_verified=false',
    'update grid_owners set is_active=false',
    "update platform_actor_routes set communication_address='other@example.invalid'",
    `update ediel_certificates set valid_to=valid_to+interval '1 day' where id='${first}'`,
    `update ediel_certificates set id='${id(999)}' where id='${first}'`]) {
    await db.exec('savepoint before_change')
    await seed(db,change)
    await expect(decide(r)).rejects.toThrow()
    await db.exec('rollback to before_change')
  }
  await decide(r,other,'reject')
  expect(await read()).toBeNull()
  expect(await sources()).toEqual([])
  await expect(decide(r)).rejects.toThrow()
})

it('refuses mismatched, partial, missing, private or non-public proof before any proposal is saved', async () => {
  const privateHeader = ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ')
  for (const patch of [{companyId:A},{platformShared:false},{environment:'test'}, {receiverEdielId:'39902'},
    {legalAuthorityReference:''},{processAuthorityReference:'  '},{ownerRegisterReference:null},
    {originalReference:'https://synthetic:dummy@example.invalid/x'},{ownerRegisterReference:'env:OTHER_VALUE'},
    {ownerRegisterReference:'password=value'},{originalReference:'https://example.invalid/x?token=sample'},
    {registerVersion:privateHeader},{validTo:date(-1)}]) {
    await expect(propose(ADMIN,{...scope,...patch})).rejects.toThrow()
  }
  await expect(propose(ADMIN,scope,materials,Buffer.alloc(0))).rejects.toThrow()
  for (const patch of [{anchors:[]},{recipientFingerprints:[]},{recipientFingerprints:[fingerprint(cert.one)]},
    {recipientFingerprints:[fingerprint(cert.two),fingerprint(cert.two)]},{recipientFingerprints:[fingerprint(cert.one),'f'.repeat(64)]},
    {crls:[]},{crls:[cert.ca]},{intermediates:[cert.clean]},{anchors:[cert.ca+privateHeader]},
    {crlDistributionPoints:[]},{crlDistributionPoints:['https://example.invalid/list?token=sample']},
    {crlDistributionPoints:['https://synthetic:dummy@example.invalid/x']},{other:'unexpected'}]) {
    await expect(propose(ADMIN,scope,{...materials,...patch})).rejects.toThrow()
  }
  expect((await overview()).proposals).toEqual([])
})

it('does not silently replace a platform leaf or use a private, unverified, blocked, or out-of-scope recipient', async () => {
  await publish()
  for (const change of ["company_id='"+B+"'", "scope='route_specific'", "environment='test'", "usage='inbound_private'",
    "secret_reference='env:SYNTHETIC'", "p12_secret_reference='env:SYNTHETIC'","private_key_secret_ref='env:SYNTHETIC'",
    "metadata=metadata||'{\"isPrivateMaterialAvailable\":true}'", "needs_verification=true",
    "is_private_material_available=true","has_private_material=true", "owner_ediel_id='99998'",
    "owner_subaddress='OTHER'", "message_family='UTILTS'", "status='suspended'", "purpose='signing'",
    "public_certificate_pem='not a certificate'","fingerprint_sha256=repeat('a',64)",
    `owner_party_id='${id(345)}'`,"metadata=metadata||'{\"edifactPartyId\":\"39904\"}'",
    "metadata=metadata||'{\"ownerEdielId\":\"39904\"}'","metadata=metadata||'{\"ownerSubaddress\":\"OTHER\"}'",
    "metadata=metadata||'{\"message_family\":\"UTILTS\"}'","metadata=metadata||'{\"messageType\":\"Z04\"}'",
    "metadata=metadata||'{\"secretReference\":\"env:SYNTHETIC\"}'","metadata=metadata||'{\"publicCertificateOnly\":false}'",
    "metadata=metadata||'{\"lookupMail\":\"wrong@example.invalid\"}'",`id='${id(891)}'`]) {
    await db.exec('savepoint changed')
    await seed(db, `update ediel_certificates set ${change} where id='${first}'`)
    expect(await read()).toBeNull()
    if (!change.startsWith('id=')) await expect(propose()).rejects.toThrow()
    await db.exec('rollback to changed')
  }
  await seed(db, `insert into ediel_certificates select (jsonb_populate_record(c,jsonb_build_object('id','${id(543)}'))).*
    from ediel_certificates c where c.id='${first}'`)
  await expect(propose()).rejects.toThrow()
  expect(await read()).toBeNull()
},30_000)

it.each([
  `message_type='Z03'`,
  `message_type=null,metadata=metadata||'{"messageType":"Z03"}'`,
  `message_type=null,metadata=metadata||'{"message_type":"Z03"}'`,
  `metadata=metadata||'{"businessCode":"Z03"}'`,
  `metadata=metadata||'{"business_code":" z03 "}'`,
  `message_type='Z03',metadata=metadata||'{"messageType":"z03","message_type":"Z03","businessCode":"Z03","business_code":"Z03"}'`,
])('binds the reviewed code to the right leaf across both companies for %s', async change => {
  await seed(db, `update ediel_certificates set ${change} where id='${first}'`)
  const r = await publish()
  expect(r.recipients.map(c => [c.id, c.businessCode])).toEqual([[second, null], [first, 'Z03']])
  for (const company of [A, B])
    expect((await read(company))?.recipientBusinessCodes).toEqual({ [first]: 'Z03', [second]: null })
  await seed(db, `update ediel_certificates set metadata=metadata||'{"business_code":"Z01"}' where id='${first}'`)
  expect(await read()).toBeNull()
})

it('rejects conflicting code aliases before proposal and rechecks them before approval', async () => {
  const r = await review(await propose())
  for (const change of [
    `message_type='Z03',metadata=metadata||'{"business_code":"Z01"}'`,
    `message_type=null,metadata=metadata||'{"message_type":"Z03","businessCode":"Z01"}'`,
    `metadata=metadata||'{"businessCode":"Z03","business_code":"Z01"}'`,
    `message_type=null,metadata=metadata||'{"message_type":"Z03","messageType":"Z01"}'`,
    `metadata=metadata||'{"business_code":["Z03"]}'`,
  ]) {
    await db.exec('savepoint changed')
    await seed(db, `update ediel_certificates set ${change} where id='${first}'`)
    await expect(propose()).rejects.toThrow()
    await expect(decide(r)).rejects.toThrow()
    await db.exec('rollback to changed')
  }
})

it('binds directory metadata to the verified owner and never shares local revocations', async () => {
  await seed(db, `update public.ediel_certificates set owner_party_id='${actor}',
    metadata=metadata||jsonb_build_object('ownerEdielId',owner_ediel_id,'owner_ediel_id',owner_ediel_id,'edifactPartyId','${actor}',
      'messageFamily',message_family,'message_family',message_family,'messageType',message_type,'message_type',message_type,
      'ownerSubaddress',owner_subaddress,'owner_subaddress',owner_subaddress,'secretReference',secret_reference,
      'publicCertificateOnly',true,'isPrivateMaterialAvailable',false,'privateMaterialStoredAsSecretReferenceOnly',false,
      'usage',usage,'purpose',purpose,'crlStatus','not_checked') where id='${first}'`)
  await publish()
  await db.query('select gridex_certificate_trust.recipient_revocations_record_v1($1,$2)',[A,JSON.stringify([fingerprint(cert.one)])])
  expect((await read(A))?.revokedRecipientFingerprints).toEqual([fingerprint(cert.one)])
  expect((await read(B))?.revokedRecipientFingerprints).toEqual([])
})

it('keeps company decisions and explicit local restrictions isolated through a change of edition', async () => {
  const localId = id(903)
  await seed(db, `insert into gridex_certificate_trust.authority_versions
    (id,company_id,environment,receiver_ediel_id,register_version,original_reference,original_sha256,legal_authority_reference,
     process_authority_reference,owner_register_reference,valid_from,valid_to,recipient_fingerprints,anchors,intermediates,crls,publisher_role)
    values ('${localId}','${A}','production','${receiver}','own','local-reference',repeat('1',64),'L','P','O',
      now()-interval '1 day',now()+interval '1 day','["${fingerprint(cert.one)}"]','["local-anchor"]','[]','["invalid-own-crl"]','local')`)
  expect(await read(B)).toBeNull()
  await publish()
  expect(await read()).toMatchObject({ registrationId:localId,companyId:A,originalReference:'local-reference',crls:['invalid-own-crl'] })
  expect(JSON.stringify(await read(B))).not.toContain('local-')
  await seed(db,`insert into ediel_certificates select (jsonb_populate_record(c,jsonb_build_object('id','${id(510)}','company_id','${B}'))).*
    from ediel_certificates c where c.id='${first}'`)
  expect((await read(B))?.recipientCertificateIds).toEqual([second,first])
  await seed(db,`update ediel_certificates set status='suspended' where company_id='${B}'`)
  expect(await read(B)).toBeNull()
  await seed(db,`update ediel_certificates set status='revoked' where company_id='${B}'`)
  expect((await read(B))?.revokedRecipientFingerprints).toEqual([fingerprint(cert.one)])
  expect((await read(A))?.registrationId).toBe(localId)
})

it('never selects a previous or overlapping edition, an unverified route, or a stale actor', async () => {
  await publish()
  const next = await review(await propose(ADMIN,{...scope,registerVersion:'next'}))
  await expect(decide(next)).rejects.toThrow(/overlap/)
  for (const change of ['update grid_owners set manual_review_required=true','update platform_actor_identifiers set is_verified=false',
    'update platform_actor_roles set is_active=false','update platform_actor_routes set is_verified=false',
    "update platform_actor_routes set registry_market='GAS'","update platform_market_actors set not_seen_in_latest_import=true",
    'delete from gridex_registry_import.route_market_current']) {
    await db.exec('savepoint changed')
    await seed(db,change)
    expect(await read(B)).toBeNull()
    await expect(propose()).rejects.toThrow()
    await db.exec('rollback to changed')
  }
})


it('refreshes one platform CRL for every company, preserves signed previous lists and alarms and holds a revoked leaf', async () => {
  materials = {...materials,crls:[cert.stale]}
  await publish()
  const list = await sources()
  expect(list).toHaveLength(1)
  const {sourceId} = list[0]
  expect(list[0]).toMatchObject({url:'https://crl.example.invalid/list',caPems:[cert.ca]})
  expect(list[0]).not.toHaveProperty('companyId')
  const countOverdue = () => sql<number>(`select count(*)::int v from gridex_certificate_trust.crl_alarms_v1() where environment='production'`)
  expect(await countOverdue()).toBe(1)
  const trust = async (companyId: string, leafPem: string) => verifyEdielCertificateTrust({
    scope:{companyId,environment:'production',receiverEdielId:receiver},leafPem,authority:(await read(companyId))! })
  expect(await trust(A,cert.one)).toMatchObject({ verified:true,previousCrl:true })
  const record = (pem: string, hash = sha(pem)) => {
    const crl = parseCrl(Buffer.from(pem))
    return service('gridex_ediel_crl_snapshot_record_v1($1,$2,$3,$4,$5,$6)',
      [sourceId,pem,hash,crl.thisUpdate.toISOString(),crl.nextUpdate!.toISOString(),date(0)])
  }
  await expect(record(cert.clean,'0'.repeat(64))).rejects.toThrow()
  await record(cert.clean)
  await record(cert.clean)
  expect(await countOverdue()).toBe(0)
  expect((await read(B))?.crls).toEqual([cert.clean])
  await expect(record(cert.stale)).rejects.toThrow()
  const alarm = () => service('gridex_ediel_crl_fetch_failure_record_v1($1,$2,$3)',[sourceId,'crl_fetch_failed',date(0)])
  expect(await alarm()).toEqual(await alarm())
  expect((await overview()).crlAlarms).toMatchObject([{environment:'production',receiverEdielId:receiver,code:'crl_fetch_failed'}])
  expect((await read(B))?.crls).toEqual([cert.clean])
  expect(await sql('select count(*)::int v from gridex_certificate_trust.crl_fetch_alarms')).toEqual(0)
  expect(await sql('select count(*)::int v from gridex_certificate_trust.crl_snapshots')).toEqual(0)
  await record(cert.revoked)
  for(const company of [A,B]) {
    expect(await trust(company,cert.one)).toMatchObject({verified:false,revoked:true})
    expect(await trust(company,cert.two)).toMatchObject({verified:true})
    expect((await read(company))?.revokedRecipientFingerprints).toEqual([fingerprint(cert.one)])
    expect(await sql(`select array_agg(v)::text[] v from gridex_certificate_trust.valid_recipient_certificates_v1($1,'production',$2) v`,
      [company,receiver])).toEqual([second])
  }
  await expect(record(cert.clean)).rejects.toThrow()
  const previous = (await read(A))!.registrationId
  await decide(await review(await propose(ADMIN,{...scope,registerVersion:'second',replacesEditionId:previous},{...materials,crls:[cert.clean]})))
  // Även om ett äldre underlag lämnats in för en senare utgåva får det
  // inte göra det tidigare spärrade bladet tillåtet igen.
  expect((await read(B))?.revokedRecipientFingerprints).toEqual([fingerprint(cert.one)])
},30_000)


it.each([address,alternate])('binds only the eligible leaves for each route with UTILTS at %s', async (mail) => {
  const meter = id(112)
  await seed(db, `update public.grid_owners set utilts_ready_for_metering_flow=true;
    insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,
      party_id,interchange_party_id,registry_market,subaddress,metadata)
      values ('${meter}','${actor}','production','UTILTS','active',true,true,'smtp','${mail}','${receiver}','${receiver}','EL',null,'{"subaddress_status":"not_required_confirmed"}');
    with src as (
      insert into gridex_registry_import.route_market_sources(route_id,actor_id,market,source_sha256,record_sha256,wire_tuple)
      select r.id,r.actor_id,'EL',z.source_sha256,z.record_sha256,gridex_registry_import.route_tuple_v1(r)
      from public.platform_actor_routes r join gridex_registry_import.route_market_sources z on z.route_id='${route}' where r.id='${meter}'
      returning route_id,source_sha256)
    insert into gridex_registry_import.route_market_current(route_id,source_sha256) select * from src;`)
  if (mail !== address) {
    await seed(db, `update public.ediel_certificates set message_family='UTILTS',message_type='UTILTS',
      owner_subaddress=null,metadata='{"lookupMail":"${mail}"}' where id='${second}'`)
  }
  await expect(propose(ADMIN,scope,{...materials,recipientFingerprints:[fingerprint(cert.one)]})).rejects.toThrow()
  const r = await publish()
  expect(r.recipients.map(c=>c.addresses)).toEqual([[mail],[address]])
  expect(new X509Certificate(r.recipients[0].publicCertificatePem).checkEmail(mail)).toBe(mail)
  const expected = [
    {family:'PRODAT',address,subaddress:'PRODAT',recipientCertificateIds: mail === address ? [second,first] : [first]},
    {family:'UTILTS',address:mail,subaddress:null,recipientCertificateIds: mail === address ? [second,first] : [second]},
  ]
  for (const c of [A,B]) {
    const current = await read(c)
    expect(current).toHaveProperty('recipientRoutes',expected)
    expect(Object.keys(current!).sort()).toEqual(['registrationId','companyId','environment','platformShared','receiverEdielId','registerVersion',
      'originalReference','originalSha256','authorizationReference','validFrom','validTo','recipientFingerprints','recipientCertificateIds',
      'recipientBusinessCodes','recipientRoutes','revokedRecipientFingerprints','anchors','intermediates','crls'].sort())
  }
})

it('only replaces the exact current edition on its own receiver once after two explicit approvals', async () => {
  const previous = await publish()
  const wanted = {...scope, replacesEditionId:previous.id,registerVersion:'next'}
  for (const invalid of [{replacesEditionId:null},{replacesEditionId:id(464)},{receiverEdielId:'39902'},
    {validFrom:date(300)},{registerVersion:'first'}]) {
    await expect(propose(ADMIN,{...wanted,...invalid})).rejects.toThrow()
  }
  const r = await review(await propose(ADMIN,wanted))
  const otherReplacement = await review(await propose(ADMIN,{...wanted,registerVersion:'third'}))
  expect(r.scope.replacesEditionId).toBe(previous.id)
  expect((await read())?.registrationId).toBe(previous.id)
  await expect(decide({...r,reviewSha256:otherReplacement.reviewSha256})).rejects.toThrow()
  await expect(decide(r,ADMIN)).rejects.toThrow()
  await decide(r)
  await expect(decide(otherReplacement)).rejects.toThrow()
  expect((await overview()).editions.map(e=>e.id)).toEqual([r.id])
  expect((await read(B))?.registrationId).toBe(r.id)
  expect((await read(A))?.registrationId).toBe(r.id)
  expect(await sources()).toHaveLength(1)
  expect(await review(previous.id)).toEqual(previous)
})

it('prevents certificate-missing exceptions on a published edition and checks its exact previous CRL against the caller', async () => {
  materials = {...materials,crls:[cert.stale]}
  const r = await publish()
  const check = async (choice: string, details: object, company = A) => {
    await db.exec('savepoint check_exception')
    try {
      return await sql(`select gridex_transport_exception.case_v1(
        jsonb_populate_record(null::public.ediel_messages,$1::jsonb), $2::jsonb) v`,
      [JSON.stringify({company_id:company,environment:'production',receiver_ediel_id:receiver}),
        JSON.stringify({case:choice,incident:details})])
    } finally { await db.exec('rollback to check_exception; release savepoint check_exception') }
  }
  await expect(check('recipient_certificate_unavailable',{directorySearchCompleted:true,resultCount:0,originalSha256:sha(original)}))
    .rejects.toThrow(/no_certificate_search/)
  const incident = {allCertificateCdpsAttempted:true,nearestPreviousCachedCrl:true,
    cdpResults:[{cdp:'https://crl.example.invalid/list',result:'failed',originalSha256:sha(original)}],
    certificateAuthorityId:r.id,priorCrlSha256:[sha(cert.stale)]}
  expect(await check('crl_refresh_failure',incident)).toEqual(incident.priorCrlSha256)
  await expect(check('crl_refresh_failure',{...incident,priorCrlSha256:[sha(cert.clean)]})).rejects.toThrow()
  await expect(check('crl_refresh_failure',{...incident,certificateAuthorityId:id(490)})).rejects.toThrow()
  await expect(check('crl_refresh_failure',{...incident,cdpResults:[{...incident.cdpResults[0],cdp:'https://wrong.example.invalid/list'}]})).rejects.toThrow()
  await expect(check('crl_refresh_failure',incident,id(377))).rejects.toThrow()
})
