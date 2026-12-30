// Synthetic SQL projection. Tests exercise rollback, exact actor ownership
// and directory membership. PKIX and both lists have separate signed fixtures.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const db = new PGlite()
const migration = readFileSync(new URL('../supabase/migrations/20270120679269_registry_recipient_candidates.sql',import.meta.url),'utf8')
const id = (n:number) => '00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const [admin,company,route,owner,plan,actor,search] = [1,2,3,4,5,6,7].map(id)
const address = 'shared@example.invalid'
const leaves = ['public alpha','public beta'].map((v,i)=>({
  id:id(i+10), fp:createHash('sha256').update(v).digest('hex'),
  body:Buffer.from(v).toString('base64'),
}))
const projection = {searchId:search,fingerprints:leaves.map(x=>x.fp)}
const snapshot = {ids:leaves.map(x=>x.id)}
const reply = {projection,snapshot}
const proof = { synthetic:true }
const comparison = {comparison:'matches',previewOnly:true,approved:false,sendAuthorized:false}
const args = [admin,company,route,'70101','PRODAT',null,null]
const finish = [...args.slice(0,5),JSON.stringify(reply),JSON.stringify(proof)]
async function call(input=args) {
  const {rows}=await db.query<{r:unknown}>('select public.ediel_registry_recipient_candidates_v1($1,$2,$3,$4,$5,$6,$7) r',input)
  return rows[0].r
}
async function untouched(){
  await db.exec('reset role')
  expect((await db.query('select owner_ediel_id,id from public.ediel_certificates')).rows)
    .toEqual([{owner_ediel_id:'70202',id:id(70)}])
  expect((await db.query('select * from public.trigger_effects')).rows).toEqual([])
  await db.exec('set local role service_role')
}
beforeAll(async()=>{
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gridex_certificate_trust; create schema gridex_registry_import;
    create table public.actor_electricity_scope_classification_v(platform_market_actor_id uuid,ediel_id text,
      is_electricity_grid_owner_scope boolean,has_grid_owner_role boolean,is_dummy_or_test_actor boolean,is_gas_actor boolean);
    create table public.platform_actor_certificates(id uuid primary key, actor_id uuid, ediel_id text, environment text,
      purpose text, valid_from timestamptz,valid_to timestamptz,certificate_type text,source text,status text,
      metadata jsonb,raw_certificate_pem text,fingerprint_sha256 text);
    create table public.ediel_certificates(id uuid primary key,company_id uuid,scope text,environment text,usage text,
      purpose text,owner_ediel_id text,owner_subaddress text,certificate_type text,message_family text,
      message_type text,source text,certificate_fingerprint text,fingerprint_sha256 text,public_certificate_pem text,
      valid_from timestamptz,valid_to timestamptz,certificate_valid_from timestamptz,certificate_valid_to timestamptz,
      status text,encryption_status text,secret_reference text,metadata jsonb);
    create table public.trigger_effects(id uuid);
    create function public.mark_projection() returns trigger language plpgsql as $$
     begin insert into public.trigger_effects values (new.id); return new; end $$;
    create trigger projection_effect after insert on public.ediel_certificates for each row
      when (new.owner_ediel_id='70101') execute function public.mark_projection();
    create table gridex_registry_import.electricity_sources(plan_id uuid,file_time timestamptz);
    create table gridex_certificate_trust.directory_searches(id uuid,certificates jsonb,requested_at timestamptz,
      address text,answered_by uuid,result text,company_id uuid,completed_at timestamptz);
    create function gridex_certificate_trust.lock_ca_root_v1(uuid)
      returns void language plpgsql as $$
      begin
        if current_setting('role') <> 'service_role' or $1 is distinct from '${admin}'::uuid
          then raise exception 'admin_missing' using errcode='42501'; end if;
      end $$;
    create function gridex_certificate_trust.platform_recipient_routes_v1(text,uuid)
      returns table(owner_id uuid,actor_id uuid,route_id uuid,family text,address text,subaddress text)
      language sql as $$ select '${owner}'::uuid,'${actor}'::uuid,'${route}'::uuid,'PRODAT'::text,'${address}'::text,'SCH'::text
      where $1='70101' and $2='${company}'::uuid $$;
    create function gridex_registry_import.published_route_hold_v1(uuid,uuid,uuid,uuid)
      returns text language sql as $$ select case when $4='${plan}' then null else 'wrong_plan' end $$;
    create function gridex_certificate_trust.platform_public_pem_v1(text,boolean)
      returns boolean language sql as $$ select $1 like '-----BEGIN CERTIFICATE-----%-----END CERTIFICATE-----' $$;
    create function public.ediel_registry_recipient_comparison_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)
      returns jsonb language sql as $$
      select case when $6 is null and $7 is null then jsonb_build_object('ids',jsonb_agg(id order by id))
       when $6='${JSON.stringify(snapshot)}'::jsonb and $7='${JSON.stringify(proof)}'::jsonb
       then '${JSON.stringify(comparison)}'::jsonb end
      from public.ediel_certificates
      where owner_ediel_id=$4 and company_id is null and scope='platform_shared' and owner_subaddress='SCH'
        and usage='outbound_recipient' and message_family=$5 and metadata->>'lookupMail'='${address}'
        and metadata->>'ownerEdielId'=$4 and metadata->>'publicCertificateOnly'='true'
      having count(*)=2 $$;
    ${migration}
  `)
},30_000)
beforeEach(async()=>{
  await db.exec(`begin;
    insert into public.actor_electricity_scope_classification_v values ('${actor}','70101',true,true,false,false);
    insert into gridex_registry_import.electricity_sources values ('${plan}',now());
    insert into public.ediel_certificates(id,owner_ediel_id,environment,usage,fingerprint_sha256)
      values ('${id(70)}','70202','production','outbound_recipient','${leaves[0].fp}');
    insert into gridex_certificate_trust.directory_searches values ('${search}',
      '${JSON.stringify(leaves.map(v=>v.body))}',now()-interval '10 minutes','${address}',null,'found',null,now());
    ${leaves.map(x=>`insert into public.platform_actor_certificates values ('${x.id}','${actor}','70101','production','encryption',
      now()-interval '1 day',now()+interval '1 day','smime','expisoft_ldap','valid',
      '{"lookupEmail":"${address}","certificateId":"${id(70)}"}',
      '-----BEGIN CERTIFICATE-----${x.body}-----END CERTIFICATE-----','${x.fp}');`).join('\n')}
    set local role service_role;
  `)
})
afterEach(async()=>{ await db.exec('rollback') })
afterAll(async()=>{ await db.close() })
it('derives both ids only from the chosen actor and rolls back every row and trigger after each call',async()=>{
  for (let i=0;i<2;i++) {
    expect(await call()).toEqual(reply)
    await untouched()
    expect(await call(finish)).toEqual(comparison)
    await untouched()
  }
})
it.each(['anon','authenticated'])('blocks %s even with the whole comparison known',async role=>{
  await db.exec('set local role '+role)
  await expect(call(finish)).rejects.toMatchObject({code:'42501'})
})
it('refuses a service caller without the required administrator',async()=>{
  await expect(call([id(22),...args.slice(1)])).rejects.toMatchObject({code:'42501'})
})
it.each([
  [1,id(51)], [2,id(52)], [3,'91999'], [3,'91100'], [3,'70202'], [4,'UTILTS'], [4,'UNKNOWN'],
  [5,'{}'],[6,'{}'],[5,'null'],[6,'null'],[5,JSON.stringify(reply)],[6,JSON.stringify(proof)],
] as Array<[number,string]>)('does not accept an unrelated scope or one-sided proof %#',async (i,v)=>{
  expect(await call(args.map((e,j)=>i===j?v:e))).toBeNull()
  await untouched()
})
it.each([
  'update public.actor_electricity_scope_classification_v set is_gas_actor=true',
  'update public.actor_electricity_scope_classification_v set is_dummy_or_test_actor=true',
  'update public.actor_electricity_scope_classification_v set has_grid_owner_role=false',
  "update public.actor_electricity_scope_classification_v set ediel_id='70202'",
  "update gridex_certificate_trust.directory_searches set address='other@example.invalid'",
  "update gridex_certificate_trust.directory_searches set requested_at=now()-interval '1 hour'",
  'update gridex_certificate_trust.directory_searches set company_id=gen_random_uuid()',
  "update gridex_certificate_trust.directory_searches set result='pending'",
  "update gridex_certificate_trust.directory_searches set certificates=certificates-0",
  "update gridex_certificate_trust.directory_searches set certificates=certificates||certificates",
  "update gridex_certificate_trust.directory_searches set certificates=certificates||'[\"Zm9v\"]'::jsonb",
  "update gridex_certificate_trust.directory_searches set certificates='[\"***\"]'",
  'update gridex_registry_import.electricity_sources set plan_id=gen_random_uuid()',
  ...[
    "ediel_id='70202'","ediel_id=null","actor_id=gen_random_uuid()","certificate_type='unknown'",
    "metadata='{}'","metadata=metadata||'{\"crlStatus\":\"revoked\"}'::jsonb",
    "raw_certificate_pem=null","source='other'","status='invalid'",
    "valid_to=now()","valid_from=now()+interval '1 day'","fingerprint_sha256=repeat('a',64)",
    "id='"+id(70)+"'",
  ].map(change=>"update public.platform_actor_certificates set "+change+" where id='"+leaves[1].id+"'"),
])('holds the complete set on a discrepancy, including partial projection rollback %#',async change=>{
  await db.exec('reset role; '+change+'; set local role service_role')
  expect(await call()).toBeNull()
  await untouched()
  expect(await call(finish)).toBeNull()
  await untouched()
})
it('refuses a new directory receipt during PKIX even with the same leaf set',async()=>{
  expect(await call()).toEqual(reply)
  await db.exec('reset role; update gridex_certificate_trust.directory_searches set id=gen_random_uuid(); set local role service_role')
  expect(await call(finish)).toBeNull()
  await untouched()
})
it('leaves old production restrictions for the receiver in place',async()=>{
  await db.exec("reset role; update public.ediel_certificates set owner_ediel_id='70101',status='suspended'; set local role service_role")
  expect(await call()).toBeNull()
  await db.exec('reset role')
  expect((await db.query('select id,status from public.ediel_certificates')).rows).toEqual([{id:id(70),status:'suspended'}])
})

const reuse = id(83)
const reusePublic = `reset role;
  update gridex_certificate_trust.directory_searches set company_id='${id(84)}';
  insert into gridex_certificate_trust.directory_searches values
    ('${reuse}','[]',now(),'${address}','${search}','reused',null,now());
  set local role service_role;`
it('uses only the platform receipt for a reused public answer and still requires its own actor and Ediel-id',async()=>{
  await db.exec(reusePublic)
  const projected={...reply,projection:{...projection,searchId:reuse}}
  expect(await call()).toEqual(projected)
  expect(await call(finish)).toBeNull()
  expect(await call([...finish.slice(0,5),JSON.stringify(projected),JSON.stringify(proof)])).toEqual(comparison)
  await untouched()
  await db.exec("reset role; update public.platform_actor_certificates set ediel_id='70202'; set local role service_role")
  expect(await call()).toBeNull()
  await untouched()
})
it.each([
  "company_id=gen_random_uuid()", "address='other@example.invalid'", "requested_at=now()-interval '2 hours'",
  "completed_at=null", "answered_by=gen_random_uuid()", "result='found'", "certificates='[\"Zm9v\"]'",
])('rejects a wrong reuse receipt at a shared address %#',async patch=>{
  await db.exec(reusePublic)
  await db.exec("reset role; update gridex_certificate_trust.directory_searches set "+patch+" where id='"+reuse+"'; set local role service_role")
  expect(await call()).toBeNull()
  await untouched()
})
