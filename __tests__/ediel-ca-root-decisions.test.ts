// Generated public test certificates. No server, customer data or private material in SQL.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { devNull } from 'node:os'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const admin = '00000000-0000-4000-8000-000000000001'
const second = '00000000-0000-4000-8000-000000000002'
const other = '00000000-0000-4000-8000-000000000003'
const source = 'Separat bekräftelse från utfärdaren, ärende 123'
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex')
function candidate(version: 'v2' | 'v3') {
  const org = version === 'v2' ? 'Steria AB' : 'Expisoft AB'
  const certificatePem = execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','4','-keyout',devNull,
    '-subj','/C=SE/O='+org+'/CN=EDIEL CA '+version,'-addext','basicConstraints=critical,CA:TRUE',
    '-addext','keyUsage=critical,keyCertSign,cRLSign'], {encoding:'utf8',stdio:'pipe'})
  const x = new X509Certificate(certificatePem)
  expect(x.ca && x.verify(x.publicKey)).toBe(true)
  return {version, certificatePem, subject:x.subject, issuer:x.issuer, sha256:hash(x.raw), rootDerBase64:x.raw.toString('base64'),
    validFrom:new Date(x.validFrom).toISOString(), validTo:new Date(x.validTo).toISOString()}
}

const migration = (name:string) => readFileSync('supabase/migrations/'+name+'.sql','utf8')
function section(name:string, start:string, end:string) {
  const sql=migration(name), from=sql.indexOf(start), to=sql.indexOf(end,from)
  if (from<0 || to<=from) throw Error('Missing fixture dependency '+name)
  return sql.slice(from,to)
}
const table = 'gridex_certificate_trust.ca_root_decisions'
const revoked = 'gridex_certificate_trust.ca_root_revocations'
const recordArgs='uuid,text,text,text,text,timestamptz,boolean,jsonb'
const revokeArgs='uuid,text,text,uuid,text,text'
type Receipt = {decisionId:string; verifiedAt:string; approvedAt:string; revokedAt:string|null}
let db:PGlite, root:ReturnType<typeof candidate>, replacement:typeof root, v2:typeof root, at:string

beforeAll(async()=>{
  root=candidate('v3')
  replacement=candidate('v3')
  v2=candidate('v2')
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA gridex_ediel_readiness; CREATE SCHEMA gridex_certificate_trust;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,deleted_at timestamptz,banned_until timestamptz,raw_app_meta_data jsonb);
    CREATE TABLE public.admin_users(user_id uuid,role text,is_active boolean);
    CREATE TABLE public.roles(id uuid,key text,name text);
    CREATE TABLE public.user_roles(user_id uuid,role_id uuid,company_id uuid,is_active boolean,status text,role text);
    CREATE FUNCTION public.canonical_actor_is_platform_admin(uuid) RETURNS boolean LANGUAGE sql AS $$
      SELECT EXISTS(SELECT FROM public.admin_users WHERE is_active AND user_id=$1)$$;
    CREATE FUNCTION public.gridex_normalize_platform_role(text) RETURNS text LANGUAGE sql AS $$SELECT lower($1)$$;
    INSERT INTO auth.users(id) VALUES('${admin}'),('${second}'),('${other}');
    INSERT INTO public.admin_users VALUES('${admin}','super_admin',true),('${second}','super_admin',true),('${other}','platform_admin',true);
  `)
  await db.exec(section('20261231870000_ediel_portal_proof_super_admin_approval',
    'CREATE OR REPLACE FUNCTION gridex_ediel_readiness.actor_is_super_admin_v1','-- Godkännandet'))
  await db.exec(section('20260930163734_ediel_versioned_certificate_trust_authority_v1',
    'CREATE FUNCTION gridex_certificate_trust.immutable_v1','CREATE TRIGGER certificate_trust_authority_immutable'))
  await db.exec(section('20261213310000_ediel_crl_sources_ldap_cdp',
    'CREATE FUNCTION gridex_certificate_trust.der_header_v1','REVOKE ALL ON FUNCTION gridex_certificate_trust.der_header_v1'))
  await db.exec(section('20270102201000_ediel_recipient_certificate_expired_and_directory_searches',
    'CREATE FUNCTION gridex_certificate_trust.certificate_serial_v1','REVOKE ALL ON FUNCTION gridex_certificate_trust.certificate_serial_v1'))
  await db.exec(section('20270120679093_platform_recipient_trust',
    'CREATE FUNCTION gridex_certificate_trust.platform_public_pem_v1','REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_public_pem_v1'))
  await db.exec(migration('20270120679243_ca_root_decisions'))
  // Only this isolated fixture connects the private functions to a caller.
  await db.exec(`
    CREATE SCHEMA fixture;
    CREATE FUNCTION fixture.record(${recordArgs}) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
      SELECT gridex_certificate_trust.record_ca_root_v1($1,$2,$3,$4,$5,$6,$7,$8) $$;
    CREATE FUNCTION fixture.revoke_root(${revokeArgs}) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
      SELECT gridex_certificate_trust.revoke_ca_root_v1($1,$2,$3,$4,$5,$6) $$;
    GRANT USAGE ON SCHEMA fixture TO service_role,authenticated;
  `)
},60000)
beforeEach(async()=>{ await db.exec('BEGIN'); at=new Date().toISOString() })
afterEach(async()=>{ await db.exec('ROLLBACK') })
afterAll(async()=>{ await db?.close() })

async function query<T>(sql:string,args:unknown[]=[],role:'service_role'|'authenticated'|null=null) {
  await db.exec('SAVEPOINT single_call')
  try {
    if(role) await db.exec('SET LOCAL ROLE '+role)
    const result=await db.query<{r:T}>(sql,args)
    await db.exec('RESET ROLE; RELEASE SAVEPOINT single_call')
    return result.rows[0]?.r
  } catch(error) {
    await db.exec('ROLLBACK TO SAVEPOINT single_call; RELEASE SAVEPOINT single_call')
    throw error
  }
}
function record(changes:Record<string,unknown>={},role:'service_role'|'authenticated'='service_role') {
  const x={actor:admin,env:'production',version:'v3',typed:root.sha256,source,at,independent:true,candidates:[root],...changes}
  return query<Receipt>('SELECT fixture.record($1,$2,$3,$4,$5,$6,$7,$8) AS r',
    [x.actor,x.env,x.version,x.typed,x.source,x.at,x.independent,JSON.stringify(x.candidates)],role)
}
function revoke(id:string,changes:Record<string,unknown>={}) {
  const x={actor:admin,env:'production',version:'v3',sha:root.sha256,reason:'Utgåvan är återkallad',...changes}
  return query<Receipt>('SELECT fixture.revoke_root($1,$2,$3,$4,$5,$6) AS r',[x.actor,x.env,x.version,id,x.sha,x.reason],'service_role')
}
const count=(name=table)=>query<number>('SELECT count(*)::int AS r FROM '+name)

it('binds one superadmin, version, public bytes, independent digest, time and reference without authorizing transport',async()=>{
  const result=await record()
  expect(result).toEqual({decisionId:expect.any(String),verifiedBy:admin,environment:'production',version:'v3',
    rootSha256:root.sha256,sourceReference:source,validFrom:expect.any(String),validTo:expect.any(String),
    verifiedAt:expect.any(String),approvedAt:expect.any(String),revokedAt:null,revokedBy:null,revocationReason:null})
  expect(Date.parse(result.verifiedAt)).toBe(Date.parse(at))
  expect(Date.parse(result.approvedAt)).toBeGreaterThanOrEqual(Date.parse(at))
  expect(await record()).toEqual(result)
  expect(await count()).toBe(1)
  expect(await query("SELECT replace(encode(root_der,'base64'),chr(10),'') AS r FROM "+table)).toBe(root.rootDerBase64)
  await expect(record({source:'Nytt underlag'})).rejects.toThrow('decision_conflict')
  await expect(record({actor:second})).rejects.toThrow('decision_conflict')
  await expect(record({typed:replacement.sha256,candidates:[replacement]})).rejects.toThrow('decision_conflict')
  expect(await record({env:'test'})).toMatchObject({environment:'test'})
  expect(await record({version:'v2',typed:v2.sha256,candidates:[v2]})).toMatchObject({version:'v2'})
})

it('rejects ambiguous, mismatched and malformed public material even with matching submitted strings',async()=>{
  const der=Buffer.from(root.rootDerBase64,'base64')
  const doubled=Buffer.concat([der,der])
  for(const changes of [
    {typed:root.sha256.slice(0,63)}, {typed:null}, {typed:replacement.sha256}, {version:'v2'}, {version:null}, {env:'dev'},
    {independent:false}, {independent:null}, {source:' '}, {source:' '.repeat(500)+'x'}, {source:'ldap://directory.invalid'}, {source:null},
    {at:'infinity'}, {at:'1990-01-01'}, {at:'2999-01-01'}, {candidates:[]}, {candidates:[root,root]}, {candidates:[null]}, {candidates:['']}, {candidates:[root,replacement]},
    {candidates:[{...root,sha256:replacement.sha256}]}, {candidates:[{...root,rootDerBase64:replacement.rootDerBase64}]},
    {candidates:[{...root,certificatePem:replacement.certificatePem}]}, {candidates:[{...root,issuer:v2.issuer}]},
    {candidates:[{...root,subject:v2.subject,issuer:v2.issuer}]}, {candidates:[{...root,validFrom:'1990-01-01T00:00:00.000Z'}]},
    {candidates:[{...root,validTo:'1998-01-01T00:00:00.000Z'}]}, {candidates:[{...root,validTo:'2999-01-01T00:00:00.000Z'}]},
    {candidates:[{...root,companyId:other}]}, {candidates:[{...root,certificatePem:root.certificatePem+root.certificatePem}]},
    {typed:hash(doubled),candidates:[{...root,sha256:hash(doubled),rootDerBase64:doubled.toString('base64'),
      certificatePem:'-----BEGIN CERTIFICATE-----\n'+doubled.toString('base64')+'\n-----END CERTIFICATE-----'}]},
  ]) await expect(record(changes)).rejects.toThrow('ca_root_')
  expect(await count()).toBe(0)
})

it('rejects a root relabelled as a different issuer even with a matching digest',async()=>{
  const mislabeled={...v2,version:root.version,issuer:root.issuer,subject:root.subject}
  await expect(record({typed:v2.sha256,candidates:[mislabeled]})).rejects.toThrow('ca_root_candidate_invalid')
  expect(await count()).toBe(0)
})

it('requires an independent reference beyond the hash in either environment',async()=>{
  const colon=root.sha256.match(/../g)!.join(':')
  for(const env of ['test','production']) {
    for(const reference of [root.sha256,colon,'SHA-256: '+colon.toUpperCase(),colon.replaceAll(':',' : '),replacement.sha256])
      await expect(record({env,source:reference})).rejects.toThrow('ca_root_independent_evidence_required')
  }
  expect(await count()).toBe(0)
})

it('checks superadmin rights for both actions and denies internal accounts',async()=>{
  await expect(record({},'authenticated')).rejects.toThrow('super_admin_required')
  await expect(record({actor:other})).rejects.toThrow('super_admin_required')
  const {decisionId}=await record()
  await query("UPDATE auth.users SET banned_until='infinity' WHERE id=$1",[admin])
  await expect(revoke(decisionId)).rejects.toThrow('super_admin_required')
  await query("UPDATE auth.users SET banned_until=null, raw_app_meta_data='{\"system_account\":true}' WHERE id=$1",[admin])
  await expect(record()).rejects.toThrow('super_admin_required')
  await expect(revoke(decisionId)).rejects.toThrow('super_admin_required')
  await query('UPDATE public.admin_users SET is_active=false WHERE user_id=$1',[second])
  await expect(revoke(decisionId,{actor:second})).rejects.toThrow('super_admin_required')
  expect(await count(revoked)).toBe(0)
})

it('revokes the exact decision once, keeps history, and never revives a revoked fingerprint',async()=>{
  const {decisionId}=await record()
  for(const changes of [{env:'test'},{version:'v2'},{sha:replacement.sha256},{reason:' '},{actor:other}])
    await expect(revoke(decisionId,changes)).rejects.toThrow('ca_root_')
  expect(await count(revoked)).toBe(0)
  const receipt=await revoke(decisionId)
  expect(receipt).toMatchObject({decisionId,revokedBy:admin,revokedAt:expect.any(String),revocationReason:'Utgåvan är återkallad'})
  expect(await revoke(decisionId)).toEqual(receipt)
  await expect(revoke(decisionId,{reason:'annan anledning'})).rejects.toThrow('revocation_conflict')
  await expect(record()).rejects.toThrow('decision_conflict')
  expect(await record({typed:replacement.sha256,candidates:[replacement]})).toMatchObject({rootSha256:replacement.sha256})
  expect(await count()).toBe(2)
  expect(await count(revoked)).toBe(1)
})

it('keeps decisions private, append-only and absent from the public API',async()=>{
  const {decisionId}=await record()
  await revoke(decisionId)
  for(const name of [table,revoked]) {
    expect(await query('SELECT relrowsecurity AND relforcerowsecurity AS r FROM pg_class WHERE oid=$1::regclass',[name])).toBe(true)
    for(const sql of ['UPDATE '+name+' SET verified_by=verified_by','DELETE FROM '+name,'TRUNCATE '+name+' CASCADE'])
      await expect(query(sql)).rejects.toThrow('immutable')
    for(const role of ['anon','authenticated','service_role']) {
      expect(await query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS r",[role,name])).toBe(false)
    }
  }
  for(const sig of ['record_ca_root_v1('+recordArgs+')','revoke_ca_root_v1('+revokeArgs+')']) {
    expect(await query('SELECT to_regprocedure($1) AS r',['public.'+sig])).toBeNull()
    for(const role of ['anon','authenticated','service_role'])
      expect(await query("SELECT has_function_privilege($1,$2,'EXECUTE') AS r",[role,'gridex_certificate_trust.'+sig])).toBe(false)
  }
})
