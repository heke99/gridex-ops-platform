import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db=new PGlite()
const admin='00000000-0000-4000-8000-000000000001'
const other='00000000-0000-4000-8000-000000000002'
const sql=(name:string)=>readFileSync('supabase/migrations/202701206792'+name+'.sql','utf8')
function section(name:string, first:string, end:string) {
  const full=sql(name), a=full.indexOf(first), b=full.indexOf(end,a)
  if (a<0 || b<=a) throw Error('missing SQL dependency')
  return full.slice(a,b)
}
const route={messageFamily:'PRODAT',partyId:'70101',interchangePartyId:'70101',communicationType:'SMTP',
  communicationAddress:'prov@example.invalid',environment:'production',status:'active',market:'EL',isVerified:true,
  metadata:{source:'xml_import',sourceFragment:'<Route/>'}}
const fragment='<Company><Route/></Company>'
const records=[{edielId:'70101',name:'Provnät',roles:['grid_owner'],market:'EL',countryCode:'SE',
  routes:[route],certificates:[],raw:{sourceFragment:fragment}}]
const effects=[{edielId:'70101',action:'review',family:'PRODAT'}]
const hash=createHash('sha256').update(JSON.stringify(['gridex/registry-route/v1','70101','EL','production',
  'PRODAT','SMTP',route.communicationAddress,null,'70101',null,null,'70101',null,null,null,null])).digest('hex')
const plan={version:1,rows:[{id:'70101'}],publication:{version:1,
  entries:[{edielId:'70101',role:'grid_owner',status:'candidate',reasons:[]}],
  routes:[{edielId:'70101',family:'PRODAT',status:'candidate',reason:null,routeSha256:hash},
    {edielId:'70101',family:'UTILTS',status:'held',reason:'missing_route',routeSha256:null}]}}
beforeAll(async()=>{
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
   CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_certificate_trust;
   CREATE TABLE gridex_registry_import.batches(source_sha256 text,created_at timestamptz);
   CREATE TABLE fixture(admin uuid, snapshot text);
   INSERT INTO fixture VALUES('${admin}',repeat('b',64));
   CREATE FUNCTION gridex_registry_import.require_preview_admin_v1(actor uuid) RETURNS void LANGUAGE plpgsql AS $$
   BEGIN IF NOT EXISTS(SELECT FROM public.fixture WHERE admin=actor) THEN RAISE EXCEPTION 'fixture_denied'; END IF; END $$;
   CREATE FUNCTION gridex_registry_import.immutable_v1() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN RAISE EXCEPTION 'immutable'; END $$;
   CREATE FUNCTION public.ediel_registry_review_snapshot_v1(actor uuid) RETURNS jsonb LANGUAGE sql AS $$
     SELECT jsonb_build_object('snapshotHash',snapshot) FROM public.fixture WHERE admin=actor $$;
   CREATE TABLE public.platform_actor_routes (
     registry_market text, environment text, message_family text, communication_type text, communication_address text,
     subaddress text, party_id text, party_id_qualifier text, party_id_responsible text, interchange_party_id text,
     interchange_id_qualifier text, application_reference text, edi_charset text, edi_syntax text
   );
   ${section('40_registry_review_archive','CREATE TABLE gridex_registry_import.xml_previews','CREATE FUNCTION gridex_registry_import.require_preview_admin_v1')}
   BEGIN;
   ${sql('41_registry_file_decision').slice(sql('41_registry_file_decision').indexOf('CREATE TABLE gridex_registry_import.xml_file_decisions'))}
   ${sql('42_registry_publication')}
   ${section('45_ca_recipient_review','CREATE FUNCTION gridex_certificate_trust.ca_route_digest_v1','CREATE FUNCTION gridex_certificate_trust.ca_recipient_preview_v1')}
   ${sql('48_registry_write_binding')}
   ${sql('49_registry_write_preview')}
  `)
},30000)
afterAll(()=>db.close())

async function setup() {
  const result=await db.query<{id:string}>(`INSERT INTO gridex_registry_import.xml_previews(actor_user_id,
    source_bytes,source_sha256,generated_at,snapshot_sha256,review_plan,plan_sha256)
    SELECT $1,body,encode(sha256(body),'hex'),clock_timestamp(),repeat('b',64),p,
      encode(sha256(convert_to(p::text,'UTF8')),'hex')
    FROM (SELECT convert_to($2 || gen_random_uuid()::text,'UTF8') body,$3::jsonb p) s RETURNING id`,
    [admin,fragment,JSON.stringify(plan)])
  const id=result.rows[0].id
  async function check(mode:string,binding:string|null=null,changes:unknown=effects,rows:unknown=records,actor=admin,recomputed:unknown=plan) {
    const res=await db.query<{value:{decisionId:string|null;bindingSha256:string;published:boolean}}>(
      'SELECT gridex_registry_import.write_preview_v1($1,$2,$3,$4,$5,$6,$7) AS value',
      [actor,id,JSON.stringify(recomputed),JSON.stringify(rows),JSON.stringify(changes),mode,binding])
    return res.rows[0].value
  }
  return {check,id}
}
it('requires a prior preview, an explicit bound decision and a later transaction',async()=>{
  const {check}=await setup()
  const first=await check('preview')
  expect(first).toMatchObject({decisionId:null,published:false})
  expect(await check('preview')).toEqual(first)
  const key=first.bindingSha256
  await expect(check('require',key)).rejects.toThrow('confirmation_required')
  await db.exec('BEGIN')
  try {
    await check('confirm',key)
    await expect(check('require',key)).rejects.toThrow('confirmation_required')
  } finally { await db.exec('ROLLBACK') }
  const confirmed=await check('confirm',key)
  expect(confirmed.decisionId).toBeTruthy()
  expect(await check('confirm',key)).toEqual(confirmed)
  expect(await check('require',key)).toEqual(confirmed)
  expect(confirmed.published).toBe(false)
  expect((await db.query('SELECT * FROM gridex_registry_import.batches')).rows).toHaveLength(0)
})
it('never promotes an earlier file decision on preview or read',async()=>{
  const {check,id}=await setup()
  await db.query(`SELECT public.ediel_approve_registry_preview_v1(actor_user_id,id,source_sha256,snapshot_sha256,plan_sha256,review_plan)
    FROM gridex_registry_import.xml_previews WHERE id=$1`,[id])
  const p=await check('preview')
  await expect(check('require',p.bindingSha256)).rejects.toThrow('confirmation_required')
})
it('rejects scope changes and stale approvals, even with a genuine file',async()=>{
  const {check}=await setup()
  const key=(await check('preview')).bindingSha256
  await expect(check('confirm',key,effects,records,admin,{...plan,rows:[]})).rejects.toThrow('preview_changed')
  await expect(check('confirm',key,effects,records,other)).rejects.toThrow('fixture_denied')
  await expect(check('confirm',key,[{action:'enable'}])).rejects.toThrow('binding_changed')
  await expect(check('confirm',key,effects,[{...records[0],name:'Annat'}])).rejects.toThrow('binding_changed')
  await expect(check('confirm','a'.repeat(64))).rejects.toThrow('binding_changed')
  await check('confirm',key)
  await db.exec("UPDATE fixture SET snapshot=repeat('c',64)")
  try { await expect(check('require',key)).rejects.toThrow('preview_changed') }
  finally { await db.exec("UPDATE fixture SET snapshot=repeat('b',64)") }
})

it('refuses empty effects and a decision made before the preview was committed',async()=>{
  const {check}=await setup()
  for (const effects of [[null],[{}],['enable']]) {
    await expect(check('preview',null,effects)).rejects.toThrow('effects_required')
  }
  await db.exec('BEGIN')
  try {
    const preview=await check('preview')
    await expect(check('confirm',preview.bindingSha256)).rejects.toThrow('committed_preview_required')
  } finally { await db.exec('ROLLBACK') }
})
