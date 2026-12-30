// Isolated preview only. SQL from 79093 executes unchanged for routes and the complete recipient set.
// Synthetic archive, snapshot, existing register verification and revocation input. No CA or XML decision here.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { devNull } from 'node:os'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { functionDdl, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

const db=new PGlite()
const admin='00000000-0000-4000-8000-000000000001'
const actor='00000000-0000-4000-8000-000000000002'
const owner='00000000-0000-4000-8000-000000000003'
const receiver='77777'
const mail='recipient@example.invalid'
const hash=(b:string|Buffer)=>createHash('sha256').update(b).digest('hex')
const routeSha=hash(JSON.stringify(['gridex/registry-route/v1',receiver,'EL','production','PRODAT','SMTP',mail,'SCH',
  receiver,'160','SVK',receiver,'ZZ','23-DDQ-PRODAT','UNOC','3']))
const table='gridex_registry_import.xml_previews'
const archive='gridex_registry_import.xml_file_decisions'
const source='20270120679093_platform_recipient_trust.sql'
const ddl=(name:string)=>functionDdl('gridex_certificate_trust.'+name,readMigration(source))
const rpc='public.ediel_ca_recipient_review_v1'
let leaf:X509Certificate, second:X509Certificate, fingerprint:string

function makePublicFixture() {
  return new X509Certificate(execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','4',
    '-keyout',devNull,'-subj','/CN=Synthetic recipient/emailAddress='+mail],{stdio:'pipe'}))
}
beforeAll(async()=>{
  leaf=makePublicFixture()
  second=makePublicFixture()
  fingerprint=hash(leaf.raw)
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA gridex_ediel_readiness; CREATE SCHEMA gridex_certificate_trust;
    CREATE SCHEMA gridex_registry_import;
    CREATE TABLE auth.users(id uuid,deleted_at timestamptz,banned_until timestamptz,raw_app_meta_data jsonb);
    CREATE TABLE public.admin_users(user_id uuid);
    CREATE TABLE public.user_roles(user_id uuid,role_id uuid,company_id uuid);
    CREATE TABLE public.roles(id uuid);
    INSERT INTO auth.users(id) VALUES('${admin}');
    INSERT INTO public.admin_users VALUES('${admin}');
    CREATE FUNCTION gridex_ediel_readiness.actor_is_super_admin_v1(uuid) RETURNS boolean LANGUAGE sql AS $$
      SELECT EXISTS(SELECT FROM public.admin_users WHERE user_id=$1)$$;
    CREATE TABLE public.platform_market_actors(id uuid,status text,match_status text,country_code text,metadata jsonb);
    CREATE TABLE public.platform_actor_identifiers(actor_id uuid,identifier_type text,identifier_value text,
      is_verified boolean,valid_from date,valid_to date);
    CREATE TABLE public.platform_actor_roles(actor_id uuid,actor_role text,is_active boolean);
    CREATE TABLE public.grid_owners(id uuid,platform_market_actor_id uuid,ediel_id text,environment text,company_id uuid);
    CREATE TABLE public.ediel_parties(id uuid,ediel_id text,status text);
    ${tableDdl('public.platform_actor_routes')}
    ${tableDdl('public.ediel_certificates')}
    CREATE TABLE gate(snapshot text,verified boolean,revoked boolean);
    INSERT INTO gate VALUES(repeat('a',64),true,false);
    CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid) RETURNS boolean
      LANGUAGE sql AS $$SELECT verified AND $1 IS NULL AND $3='${owner}' FROM public.gate$$;
    CREATE FUNCTION gridex_certificate_trust.recipient_revocation_known_v1(uuid,public.ediel_certificates)
      RETURNS boolean LANGUAGE sql AS $$SELECT revoked OR $1 IS NOT NULL FROM public.gate$$;
    CREATE FUNCTION public.ediel_registry_review_snapshot_v1(uuid) RETURNS jsonb
      LANGUAGE sql AS $$SELECT jsonb_build_object('snapshotHash',snapshot) FROM public.gate$$;
    CREATE TABLE ${table}(id uuid DEFAULT gen_random_uuid(),actor_user_id uuid,source_bytes bytea,source_sha256 text,
      snapshot_sha256 text,plan_sha256 text,review_plan jsonb,generated_at timestamptz,received_at timestamptz);
    CREATE TABLE ${archive}(id uuid DEFAULT gen_random_uuid(),preview_id uuid,actor_user_id uuid,source_sha256 text,
      snapshot_sha256 text,plan_sha256 text,generated_at timestamptz,approved_at timestamptz);
    CREATE TABLE gridex_registry_import.batches(source_sha256 text,created_at timestamptz);
    ${functionDdl('gridex_registry_import.validate_publication_plan_v1',readMigration('20270120679242_registry_publication.sql'))}
    ${functionDdl('gridex_ediel_readiness.certificate_is_fetched_v1')}
    ${['immutable_v1','der_header_v1','certificate_serial_v1','certificate_fingerprint_v1','crl_issuer_v1']
      .map(name=>functionDdl('gridex_certificate_trust.'+name)).join('\n')}
    ${ddl('platform_public_pem_v1')}
    ${ddl('platform_recipient_routes_v1')}
    ${ddl('platform_recipient_binding_v1')}
  `)
  await db.exec(readMigration('20270120679243_ca_root_decisions.sql'))
  await db.exec(readMigration('20270120679245_ca_recipient_review.sql'))
},60000)

async function installPlan(sha:string|null=routeSha,held=false) {
  const plan={version:1,rows:[{id:receiver}],publication:{version:1,
    entries:[{edielId:receiver,role:'grid_owner',status:held?'held':'candidate',reasons:held?['gas_only']:[]}],
    routes:[{edielId:receiver,family:'PRODAT',status:sha?'candidate':'held',reason:sha?null:'missing_route',routeSha256:sha},
      {edielId:receiver,family:'UTILTS',status:'held',reason:'missing_route',routeSha256:null}]}}
  await db.query(`UPDATE ${table} SET review_plan=$1::jsonb,plan_sha256=encode(sha256(convert_to($1::jsonb::text,'UTF8')),'hex')`,[JSON.stringify(plan)])
  await db.exec(`UPDATE ${archive} SET plan_sha256=(SELECT plan_sha256 FROM ${table})`)
}
beforeEach(async()=>{
  await db.exec(`BEGIN;
    INSERT INTO public.platform_market_actors VALUES('${actor}','active','verified','SE','{"market":"EL"}');
    INSERT INTO public.platform_actor_identifiers VALUES('${actor}','EdielId','${receiver}',true,NULL,NULL);
    INSERT INTO public.platform_actor_roles VALUES('${actor}','grid_owner',true);
    INSERT INTO public.grid_owners VALUES('${owner}','${actor}','${receiver}','production',NULL);
    INSERT INTO public.platform_actor_routes(actor_id,message_family,environment,communication_type,communication_address,
      party_id,interchange_party_id,is_verified,status,registry_market,subaddress,party_id_qualifier,party_id_responsible,
      interchange_id_qualifier,application_reference,edi_charset,edi_syntax)
    VALUES('${actor}','PRODAT','production','SMTP','${mail}','${receiver}','${receiver}',true,'active','EL','SCH',
      '160','SVK','ZZ','23-DDQ-PRODAT','UNOC','3');
    INSERT INTO ${table}(actor_user_id,source_bytes,source_sha256,snapshot_sha256,generated_at,received_at)
      VALUES('${admin}','<fixture/>','${hash('<fixture/>')}',repeat('a',64),now()-interval '1 hour',now());
    INSERT INTO ${archive}(actor_user_id,preview_id,source_sha256,snapshot_sha256,generated_at,approved_at)
      SELECT actor_user_id,id,source_sha256,snapshot_sha256,generated_at,now() FROM ${table};
    INSERT INTO gridex_certificate_trust.ca_root_decisions(environment,version,root_der,root_sha256,
      source_reference,valid_from,valid_to,verified_by,verified_at)
      VALUES('production','v2','synthetic','${hash('synthetic')}','Synthetic evidence',
        now()-interval '1 day',now()+interval '1 day','${admin}',now());
  `)
  await installPlan()
  await addLeaf(leaf)
})
async function addLeaf(cert:X509Certificate) {
  await db.query(`INSERT INTO public.ediel_certificates(owner_ediel_id,environment,usage,purpose,valid_from,valid_to,
    certificate_fingerprint,public_certificate_pem,secret_reference,message_family)
    VALUES($1,'production','outbound_recipient','encryption',now()-interval '1 day',now()+interval '1 day',$2,$3,'','PRODAT')`,
  [receiver,hash(cert.raw),cert.toString()])
}
afterEach(async()=>{ await db.exec('ROLLBACK') })
afterAll(async()=>{ await db.close() })

type Preview={roots:unknown[],binding:{recipients:unknown[]},reviewSha256:string}
async function preview(id=receiver,role:'service_role'|'authenticated'='service_role') {
  await db.exec('SAVEPOINT one; SET LOCAL ROLE '+role)
  try {
    return (await db.query<{r:Preview}>('SELECT '+rpc+'(p_actor_user_id=>$1,p_receiver=>$2) AS r',[admin,id])).rows[0].r
  } finally { await db.exec('ROLLBACK TO SAVEPOINT one; RELEASE SAVEPOINT one') }
}

it('returns a server-only preview of a complete public set and never authorizes a send',async()=>{
  await expect(preview(receiver,'authenticated')).rejects.toThrow('permission denied')
  const result=await preview()
  expect(result).toEqual({receiverEdielId:receiver,environment:'production',previewOnly:true,sendAuthorized:false,
    roots:[{version:'v2',decisionId:expect.any(String),rootSha256:hash('synthetic')}],fileDecisionId:expect.any(String),
    sourceSha256:hash('<fixture/>'),snapshotSha256:'a'.repeat(64),planSha256:expect.any(String),generatedAt:expect.any(String),
    binding:expect.objectContaining({actorId:actor,ownerId:owner,recipients:[expect.objectContaining({
      fingerprintSha256:fingerprint,publicCertificatePem:leaf.toString(),addresses:[mail]})]}),reviewSha256:expect.stringMatching(/^[0-9a-f]{64}$/)})
  await db.exec(`INSERT INTO public.ediel_certificates(company_id,owner_ediel_id,environment,usage,purpose,valid_from,valid_to,
    certificate_fingerprint,secret_reference) VALUES(gen_random_uuid(),'${receiver}','production','outbound_recipient',
    'encryption',now(),now()+interval '1 day','ignored','ignored')`)
  expect(await preview()).toEqual(result)
  await db.exec("UPDATE public.ediel_certificates SET owner_subaddress='SCH' WHERE company_id IS NULL")
  expect((await preview()).reviewSha256).not.toEqual(result.reviewSha256)
  await db.exec('DELETE FROM public.admin_users')
  await expect(preview()).rejects.toThrow('ca_root_super_admin_required')
})

it('rejects a stale or absent source, swapped actor, invalid certificate, incorrect route or revoked root',async()=>{
  for(const sql of [
    'DELETE FROM '+archive,'DELETE FROM '+table,'UPDATE '+table+" SET source_bytes='altered'",
    'UPDATE '+archive+" SET source_sha256=repeat('a',64)",'UPDATE '+table+" SET generated_at='2026-06-15'",
    'INSERT INTO '+table+'(generated_at) VALUES(now())',
    "UPDATE gate SET snapshot=repeat('b',64)","INSERT INTO gridex_registry_import.batches VALUES('new',now())",
    "UPDATE public.platform_market_actors SET metadata=jsonb_build_object('market','GAS')",
    'INSERT INTO public.platform_actor_identifiers SELECT * FROM public.platform_actor_identifiers',
    'UPDATE public.platform_actor_roles SET is_active=false','UPDATE public.grid_owners SET company_id=gen_random_uuid()',
    'UPDATE public.platform_market_actors SET id=gen_random_uuid()','UPDATE public.platform_actor_routes SET is_verified=false',
    "UPDATE public.platform_actor_routes SET registry_market='GAS'","UPDATE public.platform_actor_routes SET subaddress='ABC'",
    "UPDATE public.platform_actor_routes SET communication_address='other@example.invalid'",'UPDATE gate SET verified=false',
    'UPDATE public.ediel_certificates SET company_id=gen_random_uuid()', 'UPDATE public.ediel_certificates SET needs_verification=true',
    'UPDATE public.ediel_certificates SET valid_to=now()', 'UPDATE public.ediel_certificates SET has_private_material=true',
    "UPDATE public.ediel_certificates SET status='revoked'", "UPDATE gate SET revoked=true",
    `INSERT INTO gridex_certificate_trust.ca_root_revocations(decision_id,verified_by,reason)
       SELECT id,'${admin}','fixture' FROM gridex_certificate_trust.ca_root_decisions`,
  ]) {
    await db.exec('SAVEPOINT invalid; '+sql)
    await expect(preview(),sql).rejects.toThrow(/^ca_recipient_/)
    await db.exec('ROLLBACK TO SAVEPOINT invalid; RELEASE SAVEPOINT invalid')
  }
})
it('fails closed on held XML roles and routes, a conflicting digest or a missing plan validator',async()=>{
  await installPlan(null,true)
  await expect(preview()).rejects.toThrow(/^ca_recipient_/)
  await installPlan(null)
  await expect(preview()).rejects.toThrow(/^ca_recipient_/)
  await installPlan('b'.repeat(64))
  await expect(preview()).rejects.toThrow(/^ca_recipient_/)
  await installPlan()
  await db.exec('DROP FUNCTION gridex_registry_import.validate_publication_plan_v1(jsonb)')
  await expect(preview()).rejects.toThrow(/^ca_recipient_/)
})

it('checks every current platform leaf together and rejects duplicates and partial verification',async()=>{
  const first=await preview()
  await addLeaf(second)
  const both=await preview()
  expect(both.reviewSha256).not.toEqual(first.reviewSha256)
  expect(both.binding.recipients).toHaveLength(2)
  expect(both.binding.recipients).toEqual(expect.arrayContaining([leaf,second].map(cert=>
    expect.objectContaining({fingerprintSha256:hash(cert.raw)}))))
  await db.query('UPDATE public.ediel_certificates SET needs_verification=true WHERE certificate_fingerprint=$1',[hash(second.raw)])
  await expect(preview()).rejects.toThrow('ca_recipient_binding_required')
  await db.exec('UPDATE public.ediel_certificates SET needs_verification=false')
  await addLeaf(second)
  await expect(preview()).rejects.toThrow('ca_recipient_binding_required')
})
