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
type Receipt = {decisionId:string; verifiedAt:string; approvedAt:string; revokedAt:string|null}
type Caller = 'service_role'|'authenticated'|'anon'
const recordName = 'public.ediel_record_ca_root_decision_v1'
const listName = 'public.ediel_list_ca_root_decisions_v1'
const revokeName = 'public.ediel_revoke_ca_root_decision_v1'
let db:PGlite, root:ReturnType<typeof candidate>, at:string

beforeAll(async()=>{
  root=candidate('v2')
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
  await db.exec(migration('20270120679244_ca_root_decision_rpc'))
},60000)
beforeEach(async()=>{ await db.exec('BEGIN'); at=new Date().toISOString() })
afterEach(async()=>{ await db.exec('ROLLBACK') })
afterAll(async()=>{ await db?.close() })

async function query<T>(sql:string,args:unknown[]=[],role:Caller|null='service_role') {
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
function record(actor=admin,env='production',reference=source,role:Caller='service_role') {
  return query<Receipt>('SELECT '+recordName+'(p_actor_user_id=>$1,p_environment=>$2,p_version=>$3,p_verified_sha256=>$4,'+
    'p_source_reference=>$5,p_verified_at=>$6,p_independent=>$7,p_candidates=>$8) AS r',
    [actor,env,root.version,root.sha256,reference,at,true,JSON.stringify([root])],role)
}
function list(actor=admin,env='production',role:Caller='service_role') {
  return query<Receipt[]>('SELECT '+listName+'(p_actor_user_id=>$1,p_environment=>$2) AS r',[actor,env],role)
}
function revoke(id:string,actor=admin,env='production',role:Caller='service_role') {
  return query<Receipt>('SELECT '+revokeName+'(p_actor_user_id=>$1,p_environment=>$2,p_version=>$3,'+
    'p_decision_id=>$4,p_root_sha256=>$5,p_reason=>$6) AS r',[actor,env,root.version,id,root.sha256,'Utgåvan är återkallad'],role)
}

it('returns only the exact UTC receipt, including revocations and separated by environment',async()=>{
  expect(await list()).toEqual([])
  await expect(list(admin,'staging')).rejects.toThrow('ca_root_environment_invalid')
  const result=await record()
  const utc=expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?\+00:00$/)
  expect(result).toEqual({decisionId:expect.any(String),verifiedBy:admin,environment:'production',version:root.version,
    rootSha256:root.sha256,sourceReference:source,validFrom:utc,validTo:utc,verifiedAt:utc,approvedAt:utc,
    revokedAt:null,revokedBy:null,revocationReason:null})
  expect(await record()).toEqual(result)
  expect(await list(second)).toEqual([result])
  expect(await list(second,'test')).toEqual([])
  const isolated=await record(admin,'test')
  await expect(revoke(result.decisionId,second,'test')).rejects.toThrow('ca_root_revocation_invalid')
  const dead=await revoke(result.decisionId,second)
  expect(dead).toEqual({...result,revokedAt:utc,revokedBy:second,revocationReason:'Utgåvan är återkallad'})
  expect(await list()).toEqual([dead])
  expect(await list(admin,'test')).toEqual([isolated])
  await expect(record()).rejects.toThrow('ca_root_decision_conflict')
})

it('rejects a bare fingerprint as independent evidence even with a prefix, uppercase letters, spaces or colons',async()=>{
  const colon=root.sha256.toUpperCase().match(/../g)!.join(':')
  for(const reference of [root.sha256,colon,'  '+colon+'  ','SHA-256: '+colon,colon.replaceAll(':',' : '),'0'.repeat(64)]) {
    await expect(record(admin,'production',reference)).rejects.toThrow('ca_root_independent_evidence_required')
  }
  expect(await list()).toEqual([])
})

it('rechecks the actor for every call and denies a previously privileged user after deactivation',async()=>{
  const {decisionId}=await record()
  await query('UPDATE public.admin_users SET is_active=false WHERE user_id=$1',[admin],null)
  for(const who of [admin,other]) {
    await expect(record(who)).rejects.toThrow('ca_root_super_admin_required')
    await expect(list(who)).rejects.toThrow('ca_root_super_admin_required')
    await expect(revoke(decisionId,who)).rejects.toThrow('ca_root_super_admin_required')
  }
  expect(await list(second)).toMatchObject([{decisionId,revokedAt:null}])
})

it('reserves the RPCs for service_role without opening private tables or private functions',async()=>{
  const {decisionId}=await record()
  for(const role of ['anon','authenticated'] as const) {
    await expect(record(admin,'production',source,role)).rejects.toThrow('permission denied')
    await expect(list(admin,'production',role)).rejects.toThrow('permission denied')
    await expect(revoke(decisionId,admin,'production',role)).rejects.toThrow('permission denied')
  }
  for(const role of ['anon','authenticated','service_role'] as const) {
    for(const table of ['ca_root_decisions','ca_root_revocations'])
      expect(await query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AS r",
        [role,'gridex_certificate_trust.'+table],null)).toBe(false)
    expect(await query("SELECT count(*)::int AS r FROM pg_proc WHERE pronamespace='gridex_certificate_trust'::regnamespace "+
      "AND proname LIKE '%ca_root%' AND has_function_privilege($1,oid,'EXECUTE')",[role],null)).toBe(0)
  }
  expect(await list()).toMatchObject([{decisionId,revokedAt:null}])
})
