// Privat SQL-prov med verkliga 79260 och 79262. Syntetiska tillstånd, inga nätanrop eller CA-beslut.
// PKIX, spärrlistornas signaturer och 79247 ersätts här av kontrollerade
// provförutsättningar. De måste även provas tillsammans före inkoppling.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'

const db = new PGlite()
const migration = readFileSync(new URL('../supabase/migrations/20270120679260_registry_ca_guard.sql', import.meta.url), 'utf8')
const evidence = readFileSync(new URL('../supabase/migrations/20270120679262_registry_ca_evidence.sql', import.meta.url), 'utf8')
const comparison = readFileSync(new URL('../supabase/migrations/20270120679268_registry_recipient_comparison.sql', import.meta.url), 'utf8')
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, owner, actor, route, plan, primary, second, root] = Array.from({length: 8}, (_, n) => id(n + 1))
const address = 'shared@example.invalid'
const wire = 'a'.repeat(64)
const rootSha256 = createHash('sha256').update('synthetic-root').digest('hex')
const leaves = [primary, second].map((key,i) => ({
  id: key, fingerprintSha256: String(i + 1).repeat(64), decisionId: root, version: 'v3', rootSha256,
}))
const binding = {
  ownerId: owner, actorId: actor, recipientCertificateIds: [primary, second],
  routes: [{registryId:route, family:'PRODAT', address, subaddress:'SCH'}],
  recipients: leaves.map(({ id, fingerprintSha256 }) => ({ id, fingerprintSha256, registryIds:[route], addresses:[address] })),
}
const expected = {
  companyId:company, ownerId:owner, planId:plan, routeId:route, receiverEdielId:'70101',
  environment:'production', routeSha256:wire, leaves, binding,
}
const held = { previewOnly:true, approved:false, sendAuthorized:false, comparison:'held' }

const [admin, previewId, fileDecisionId, proposal, run, ui] = [9,10,11,12,13,14].map(id)
const sourceSha256 = 'c'.repeat(64)
const scope = {
  companyId:company, ownerId:owner, planId:plan, routeId:route, receiverEdielId:'70101',
  environment:'production', routeSha256:wire, family:'PRODAT', address, subaddress:'SCH',
}
const snapshot = {
  scope, fileDecisionId, sourceSha256, binding, roots:[{decisionId:root,version:'v3',rootSha256}],
}
const reviewed = { reason:null, families:['PRODAT'], after:[{actor:'70101',edielId:'70101',routes:[wire]}] }
const legacy = {routeId:id(15),reason:'legacy_market_unverified',after:{autoSend:false}}
const previous = { priorPlanId:null, previousSha256:null, newSha256:sourceSha256, stops:[], results:[] }
const effects = {
  version:4, previousElectricityHolds:previous, legacyAutoHolds:[legacy], actors:{}, ownerResults:{owners:{'70101':reviewed}},
}
const commitment = `
  update gridex_registry_import.write_previews w set binding_sha256=encode(sha256(convert_to(
    jsonb_build_array('gridex/registry-write/v1',d.actor_user_id,d.preview_id,d.source_sha256,
      d.snapshot_sha256,d.plan_sha256,w.records_sha256,w.effects)::text,'UTF8')),'hex')
    from gridex_registry_import.xml_file_decisions d;
  update public.audit_logs set metadata=jsonb_build_object('previewId',d.preview_id,'decisionId',d.id,
      'planId','${plan}','bindingSha256',w.binding_sha256,'sourceSha256',d.source_sha256,
      'recordsSha256',w.records_sha256,'importRunId','${run}')
    from gridex_registry_import.xml_file_decisions d cross join gridex_registry_import.write_previews w;
`
async function read(request:unknown=scope) {
  const { rows }=await db.query<{r:unknown}>('select gridex_certificate_trust.registry_ca_evidence_v1($1) r',
    [JSON.stringify(request)])
  return rows[0].r
}
async function check(first:unknown=snapshot, proof:unknown=expected) {
  const { rows }=await db.query<{r:unknown}>('select gridex_certificate_trust.registry_ca_compare_v1($1,$2) r',
    [JSON.stringify(first),JSON.stringify(proof)])
  return rows[0].r
}
beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gridex_certificate_trust; create schema gridex_registry_import;
    create table public.companies(id uuid, status text, is_active boolean, is_paused boolean,
      lifecycle_status text, archived_at timestamptz, closed_at timestamptz, suspended_at timestamptz);
    create table public.platform_actor_routes(id uuid,actor_id uuid,party_id text,interchange_party_id text,wire text,
      communication_address text,subaddress text,application_reference text,
      message_family text default 'PRODAT', environment text default 'production',
      registry_market text default 'EL', status text default 'active', is_verified boolean default true);
    create table public.ediel_certificates(id uuid,fp text,owner_ediel_id text,company_id uuid,
      scope text default 'platform_shared',environment text default 'production',usage text default 'outbound_recipient',
      purpose text default 'encryption',status text default 'valid',encryption_status text,metadata jsonb default '{}',
      valid_from timestamptz default now()-interval '1 hour',valid_to timestamptz default now()+interval '1 hour',
      certificate_valid_from timestamptz,certificate_valid_to timestamptz,revoked boolean default false);
    create table gridex_certificate_trust.ca_root_decisions(id uuid,version text,environment text,
      approved_at timestamptz,valid_from timestamptz,valid_to timestamptz,root_der bytea,root_sha256 text);
    create table gridex_certificate_trust.ca_root_revocations(decision_id uuid);
    create table public.proof(b jsonb, hold text);
    create function gridex_registry_import.published_route_hold_v1(uuid,uuid,uuid,uuid)
      returns text language sql as $$ select hold from public.proof $$;
    create function gridex_certificate_trust.platform_recipient_routes_v1(text,uuid)
      returns table(owner_id uuid,actor_id uuid,route_id uuid,family text,address text,subaddress text)
      language sql as $$ select '${owner}'::uuid,'${actor}'::uuid,'${route}'::uuid,'PRODAT'::text,'${address}'::text,'SCH'::text $$;
    create function gridex_certificate_trust.ca_route_digest_v1(text,public.platform_actor_routes)
      returns text language sql as $$ select ($2).wire $$;
    create function gridex_certificate_trust.certificate_fingerprint_v1(public.ediel_certificates)
      returns text language sql as $$ select ($1).fp $$;
    create function gridex_certificate_trust.recipient_revocation_known_v1(uuid,public.ediel_certificates)
      returns boolean language sql as $$ select ($2).revoked $$;
    create function gridex_certificate_trust.platform_recipient_binding_v1(text,jsonb,boolean)
      returns jsonb language sql as $$ select b from public.proof where $3 is false $$;
    create function gridex_certificate_trust.ca_root_fields_v1(bytea,timestamptz,timestamptz,text)
      returns boolean language sql as $$ select $4='v3' and $1=convert_to('synthetic-root','UTF8') $$;

    create table public.grid_owners(id uuid);
    create table public.actor_registry_conflicts(id uuid);
    create table public.grid_owner_verification_reviews(id uuid);
    create table public.ediel_parties(id uuid);
    create table gridex_certificate_trust.recipient_revocations(id uuid);
    create table gridex_certificate_trust.authority_versions(id uuid);
    create table gridex_certificate_trust.platform_recipient_proposals(id uuid);
    create table gridex_certificate_trust.platform_recipient_decisions(id uuid);
    create table gridex_certificate_trust.crl_sources(id uuid);
    create table gridex_certificate_trust.crl_snapshots(id uuid);
    create table gridex_certificate_trust.platform_crl_sources(id uuid);
    create table gridex_certificate_trust.platform_crl_snapshots(id uuid);
    create table gridex_registry_import.electricity_sources(plan_id uuid, installed_by uuid, installed_at timestamptz,
      file_time timestamptz default now());
    create table gridex_registry_import.previous_electricity_stops(prior_plan uuid,route_id uuid,actor_id uuid,
      previous_sha256 text,incoming_sha256 text,old_wire text,old_address text,reason text);
    create table gridex_registry_import.publication_plans(id uuid, decision_id uuid);
    create table gridex_registry_import.xml_file_decisions(id uuid,actor_user_id uuid,preview_id uuid,
      source_sha256 text, snapshot_sha256 text, plan_sha256 text, approved_at timestamptz);
    create table gridex_registry_import.write_decisions(decision_id uuid,actor_user_id uuid,proposal_id uuid,confirmed_at timestamptz);
    create table gridex_registry_import.write_previews(id uuid,preview_id uuid,shown_at timestamptz,
      records_sha256 text,effects jsonb,binding_sha256 text);
    create table gridex_registry_import.batches(source_sha256 text,normalized_sha256 text,actor_user_id uuid,
      source_kind text,ui_run_id uuid,import_run_id uuid,created_at timestamptz,result jsonb);
    create table public.audit_logs(company_id uuid,actor_user_id uuid,entity_type text,
      entity_id text,action text,metadata jsonb);
    create table public.permitted(uid uuid);
    create function gridex_certificate_trust.lock_ca_root_v1(uuid)
      returns void language plpgsql as $$
      begin
        if current_setting('role') <> 'service_role' or not exists(select from public.permitted where uid=$1)
          then raise exception 'admin_missing' using errcode='42501'; end if;
      end $$;
    ${migration}
    ${evidence}
    ${comparison}
  `)
},30_000)
beforeEach(async () => {
  await db.exec(`begin;
    insert into public.permitted values ('${admin}');
    insert into public.companies values ('${company}','active',true,false,'active',null,null,null);
    insert into public.platform_actor_routes values ('${route}','${actor}','70101','70101','${wire}','${address}','SCH',null);
    insert into public.ediel_certificates(id,fp,owner_ediel_id) values
      ('${primary}',repeat('1',64),'70101'),('${second}',repeat('2',64),'70101');
    insert into gridex_certificate_trust.ca_root_decisions values ('${root}','v3','production',
      now()-interval '1 hour',now()-interval '1 day',now()+interval '1 day',convert_to('synthetic-root','UTF8'),'${rootSha256}');

    insert into gridex_registry_import.electricity_sources values ('${plan}','${admin}',now());
    insert into gridex_registry_import.publication_plans values ('${plan}','${fileDecisionId}');
    insert into gridex_registry_import.xml_file_decisions values ('${fileDecisionId}','${admin}','${previewId}',
      '${sourceSha256}',repeat('d',64),repeat('e',64),now()-interval '10 minutes');
    insert into gridex_registry_import.write_decisions values ('${fileDecisionId}','${admin}','${proposal}',now()-interval '2 minutes');
    insert into gridex_registry_import.write_previews values ('${proposal}','${previewId}',now()-interval '5 minutes',
      repeat('f',64),'${JSON.stringify([effects])}',null);
    insert into gridex_registry_import.batches values ('${sourceSha256}',repeat('f',64),'${admin}','companies_xml','${ui}','${run}',now(),
      '{"errors":0,"conflicts":0,"reusedExistingRun":false,"routeIds":["${route}"]}');
    insert into public.audit_logs values (null,'${admin}','platform_actor_import_run','${ui}','registry_electricity_source_committed',null);
    ${commitment}
  `)
  await db.query('insert into public.proof values ($1,null)', [JSON.stringify(binding)])
})
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db.close() })

it('reads only the private committed evidence and compares the complete set without granting trust',async()=>{
  expect(await read()).toEqual(snapshot)
  expect(await check()).toEqual({...held,comparison:'matches'})
  expect(evidence).not.toMatch(/\b(?:grant|insert|update|delete|truncate)\b|security\s+definer/i)
  const access=await db.query(`select rolname,proname from pg_roles cross join pg_proc p
    where rolname in ('anon','authenticated','service_role')
      and proname in ('registry_ca_evidence_v1','registry_ca_compare_v1')
      and (p.prosecdef or has_function_privilege(pg_roles.oid,p.oid,'execute'))`)
  expect(access.rows).toEqual([])
})
it.each(['anon','authenticated','service_role'])('denies both calls to %s even with schema visibility',async role=>{
  await db.exec(`grant usage on schema gridex_certificate_trust to ${role}; set local role ${role};`)
  for (const invoke of [()=>read(),()=>check()]) {
    await db.exec('savepoint denied')
    await expect(invoke()).rejects.toMatchObject({code:'42501'})
    await db.exec('rollback to savepoint denied')
  }
})
it.each([
  {companyId:id(16)},{ownerId:id(17)},{routeId:id(18)},{planId:id(19)},{companyId:'x'},
  {receiverEdielId:'70202'},{receiverEdielId:70101},{family:'UTILTS'},{environment:'test'},
  {address:'different@example.invalid'},{subaddress:null},{routeSha256:'b'.repeat(64)},{approved:true},
])('rejects a wrong scope including a different legal party at a shared address %#',async patch=>{
  expect(await read({...scope,...patch})).toBeNull()
  expect(await check({...snapshot,scope:{...scope,...patch}})).toEqual(held)
})
it.each([
  'delete from public.audit_logs',
  "update public.audit_logs set metadata=metadata-'importRunId'",
  'insert into public.audit_logs select * from public.audit_logs',
  "update public.audit_logs set company_id=gen_random_uuid()",
  "update gridex_registry_import.write_previews set binding_sha256=repeat('a',64)",
  'update gridex_registry_import.write_decisions set confirmed_at=now()',
  "update gridex_registry_import.write_decisions set confirmed_at=now()-interval '7 minutes'",
  'update gridex_registry_import.write_decisions set actor_user_id=gen_random_uuid()',
  "update gridex_registry_import.batches set result=result||'{\"routeIds\":[]}'::jsonb",
  "update gridex_registry_import.batches set result=result||'{\"errors\":1}'::jsonb",
  "update gridex_registry_import.batches set normalized_sha256=repeat('b',64)",
  "update public.proof set hold='source_changed'",
  "update public.platform_actor_routes set interchange_party_id='70202'",
  "update public.companies set is_paused=true",
  "update public.ediel_certificates set owner_ediel_id='70202' where fp=repeat('1',64)",
  "update public.ediel_certificates set certificate_valid_to=now() where fp=repeat('2',64)",
  "update public.ediel_certificates set revoked=true where fp=repeat('1',64)",
  `insert into public.ediel_certificates(id,fp,owner_ediel_id,company_id,status)
    values (gen_random_uuid(),repeat('3',64),'70101','${company}','suspended')`,
  "update gridex_certificate_trust.ca_root_decisions set valid_to=now()",
  "update gridex_certificate_trust.ca_root_decisions set environment='test'",
  "update gridex_certificate_trust.ca_root_decisions set root_sha256=repeat('7',64)",
  "insert into gridex_certificate_trust.ca_root_decisions select * from gridex_certificate_trust.ca_root_decisions",
  "insert into gridex_certificate_trust.ca_root_revocations select id from gridex_certificate_trust.ca_root_decisions",
])('invalidates an earlier read immediately when current evidence changes %#',async sql=>{
  expect(await read()).toEqual(snapshot)
  await db.exec(sql)
  expect(await read()).toBeNull()
  expect(await check()).toEqual(held)
})
it.each([
  {...effects,version:2}, {...effects,version:3},
  {...effects,previousElectricityHolds:null},
  {...effects,previousElectricityHolds:{...previous,newSha256:'0'.repeat(64)}},
  {...effects,previousElectricityHolds:{...previous,priorPlanId:id(50)}},
  {...effects,previousElectricityHolds:{...previous,results:[{routeId:route}]}},
   {...effects,legacyAutoHolds:null},
  {...effects,legacyAutoHolds:[{...legacy,routeId:route}]},
  {...effects,legacyAutoHolds:[{...legacy,after:{autoSend:true}}]},
  {...effects,legacyAutoHolds:[{...legacy,reason:'other'}]},
  {...effects,legacyAutoHolds:[{...legacy,routeId:null}]},
  ...[
    {...reviewed,reason:'needs_review'}, {...reviewed,families:['UTILTS']},
    {...reviewed,families:['PRODAT','UTILTS']}, {...reviewed,after:[]},
    {...reviewed,after:[{...reviewed.after[0],actor:'70202'}]},
    {...reviewed,after:[{...reviewed.after[0],routes:[wire,'d'.repeat(64)]}]},
  ].map(item=>({...effects,ownerResults:{owners:{'70101':item}}})),
])('rejects incompatible, blocked or incomplete effects even when their hash and receipt agree %#',async value=>{
  await db.query('update gridex_registry_import.write_previews set effects=$1',[JSON.stringify([value])])
  await db.exec(commitment)
  expect(await read()).toBeNull()
  expect(await check()).toEqual(held)
})
it('rebinds the entire first read and all leaves after PKIX in the final comparison',async()=>{
  expect(await check({...snapshot,roots:[]})).toEqual(held)
  expect(await check({...snapshot,fileDecisionId:id(30)})).toEqual(held)
  expect(await check({...snapshot,sourceSha256:'8'.repeat(64)})).toEqual(held)
  expect(await check(snapshot,{...expected,leaves:[leaves[0]]})).toEqual(held)
  expect(await check(snapshot,{...expected,leaves:leaves.map(x=>({...x,decisionId:id(31)}))})).toEqual(held)
  expect(await check(snapshot,{...expected,binding:{...binding,actorId:id(32)}})).toEqual(held)
})

const priorPlanId = id(51)
const previousSha256 = '6'.repeat(64)
const oldWire = '7'.repeat(64)
const stop = {
  routeId:route, actorId:actor, edielId:'70101', family:'PRODAT', address:'old@example.invalid',
  reason:'changed_wire', oldWireSha256:oldWire, candidateWireSha256:wire,
  held:{status:'needs_review',autoSend:false,verified:false},
}
const replacement = {status:'active',verified:true,autoSend:false,wireSha256:wire,address,subaddress:'SCH',reference:null}
const outcome = {routeId:route,disposition:'same_id_new_wire',replacement,oldRightRetained:false}
async function transition(stops:unknown[],results:unknown[],oldId=route) {
  await db.exec(`
    insert into gridex_registry_import.electricity_sources values
      ('${priorPlanId}','${admin}',now()-interval '2 days',now()-interval '3 days');
    insert into gridex_registry_import.publication_plans values ('${priorPlanId}','${id(52)}');
    insert into gridex_registry_import.xml_file_decisions values ('${id(52)}','${admin}','${id(53)}',
      '${previousSha256}',repeat('2',64),repeat('3',64),now()-interval '4 days');
    insert into gridex_registry_import.previous_electricity_stops values
      ('${priorPlanId}','${oldId}','${actor}','${previousSha256}','${sourceSha256}','${oldWire}','${stop.address}','changed_wire');
  `)
  const changed = {...effects,previousElectricityHolds:{priorPlanId,previousSha256,newSha256:sourceSha256,stops,results}}
  await db.query('update gridex_registry_import.write_previews set effects=$1',[JSON.stringify([changed])])
  await db.exec(commitment)
}
it.each([route,id(54)])('rechecks the replacement with the same or separate registry id %s',async oldId=>{
  await transition([{...stop,routeId:oldId}],[{...outcome,routeId:oldId,
    disposition:oldId===route?'same_id_new_wire':'separate_route'}],oldId)
  expect(await read()).toEqual(snapshot)
  expect(await check()).toEqual({...held,comparison:'matches'})
  await db.exec("update gridex_registry_import.previous_electricity_stops set old_wire=repeat('0',64)")
  expect(await check()).toEqual(held)
})
it.each([
  {stops:[],results:[]}, {stops:[stop],results:[]},
  {stops:[stop],results:[{...outcome,oldRightRetained:true}]},
  {stops:[stop],results:[{...outcome,disposition:'separate_route'}]},
  {stops:[stop],results:[{...outcome,disposition:'no_replacement',replacement:null}]},
  {stops:[{...stop,candidateWireSha256:oldWire}],results:[outcome]},
  {stops:[{...stop,edielId:'70202'}],results:[outcome]},
  {stops:[{...stop,held:{...stop.held,autoSend:true}}],results:[outcome]},
  ...[{address:stop.address},{verified:false},{autoSend:true},{subaddress:null},{reference:'other'}]
    .map(patch=>({stops:[stop],results:[{...outcome,replacement:{...replacement,...patch}}]})),
])('holds a missing or inconsistent prior wire and replacement %#',async ({stops,results})=>{
  await transition(stops,results)
  expect(await read()).toBeNull()
  expect(await check()).toEqual(held)
})

const params = [admin,company,route,scope.receiverEdielId,scope.family,null,null]
const finish = [...params.slice(0,5),JSON.stringify(snapshot),JSON.stringify(expected)]
async function call(input=params) {
  const {rows}=await db.query<{r:unknown}>('select public.ediel_registry_recipient_comparison_v1($1,$2,$3,$4,$5,$6,$7) r',input)
  return rows[0].r
}
it('derives exact evidence under service role only and obtains no rights from its comparison',async()=>{
  await db.exec('set local role service_role')
  expect(await call()).toEqual(snapshot)
  expect(await call(finish)).toEqual({...held,comparison:'matches'})
  expect(comparison).not.toMatch(/\b(?:insert|update|delete|truncate)\b/i)
})
it.each(['anon','authenticated'])('blocks %s even with the whole comparison known',async role=>{
  await db.exec('set local role '+role)
  await expect(call(finish)).rejects.toMatchObject({code:'42501'})
})
it('blocks missing superadmin rights between calls',async()=>{
  await db.exec('set local role service_role')
  expect(await call()).toEqual(snapshot)
  await db.exec('reset role; delete from public.permitted; set local role service_role')
  await expect(call(finish)).rejects.toMatchObject({code:'42501'})
})
it.each([
  [1,id(10)], [2,id(11)], [3,'91999'], [3,'91100'], [3,'70202'], [4,'UTILTS'], [4,'UNKNOWN'],
  [5,'{}'],[6,'{}'],[5,'null'],[6,'null'],[5,JSON.stringify(snapshot)],[6,JSON.stringify(expected)],
] as Array<[number,string]>)('does not accept an unrelated scope or one-sided proof %#',async (i,v)=>{
  await db.exec('set local role service_role')
  expect(await call(params.map((e,j)=>i===j?v:e))).toBeNull()
})
it.each([
  'update public.companies set is_paused=true',
  'update public.companies set is_active=false',
  "update public.companies set archived_at=now()",
  "update public.platform_actor_routes set party_id='70202'",
  "update public.platform_actor_routes set interchange_party_id='70202'",
  "update public.platform_actor_routes set communication_address='other@example.invalid'",
  "update public.platform_actor_routes set subaddress='ABC'",
  "update public.platform_actor_routes set wire=repeat('a',64)||'a'",
  "update public.platform_actor_routes set registry_market='GAS'",
  "update public.platform_actor_routes set environment='test'",
  "update public.platform_actor_routes set message_family='UTILTS'",
  "update public.platform_actor_routes set status='needs_review'",
  'update public.platform_actor_routes set is_verified=false',
  'update public.platform_actor_routes set actor_id=gen_random_uuid()',
  'insert into gridex_registry_import.electricity_sources values (gen_random_uuid(),gen_random_uuid(),now(),now())',
  "insert into gridex_registry_import.electricity_sources values (gen_random_uuid(),gen_random_uuid(),now(),now()+interval '1 minute')",
])('stops a stale comparison even when an older proof was valid %#',async change=>{
  await db.exec('set local role service_role')
  expect(await call()).toEqual(snapshot)
  await db.exec('reset role; '+change+'; set local role service_role')
  expect(await call()).toBeNull()
  expect(await call(finish)).toBeNull()
})
