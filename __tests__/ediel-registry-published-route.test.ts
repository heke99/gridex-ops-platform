// Isolated post-import state. Real market capture, source, company binding and plan controls.
// The import and decision receipts are synthetic. No network, publication or sending RPC.
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { functionDdl, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

const db = new PGlite()
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, other, owner, actor, admin, prodat, utilts, plan, run, ui] = Array.from({length:10}, (_,i)=>id(i+1))
const namespace = 'gridex_registry_import.'
const fn = namespace+'published_route_hold_v1'
const receiver = '77777'
const address = 'receiver@example.invalid'
const xml = '<companies><actor id="77777"/></companies>'
const hash = (value:string)=>createHash('sha256').update(value).digest('hex')
const digest = hash(xml)
const routes = ['PRODAT','UTILTS'].map((family,i)=>({
  edielId:receiver, family, status:'candidate', reason:null,
  routeSha256:hash(JSON.stringify(['gridex/registry-route/v1',receiver,'EL','production',family,'SMTP',address,
    i ? null : 'SCH',receiver,'160','SVK',receiver,'ZZ',i ? null : '23-DDQ-PRODAT','UNOC','3'])),
}))
const source = {
  edielId:receiver, countryCode:'SE', name:'Sjö Elnät', market:'EL', roles:['grid_owner'],
  routes:routes.map(({family},i)=>({
    market:'EL', environment:'production', messageFamily:family, status:'active', isVerified:true,
    communicationType:'SMTP', communicationAddress:address, subaddress:i ? null : 'SCH',
    partyId:receiver, partyIdQualifier:'160', partyIdResponsible:'SVK', interchangePartyId:receiver,
    interchangeIdQualifier:'ZZ', applicationReference:i ? null : '23-DDQ-PRODAT', ediCharset:'UNOC', ediSyntax:'3',
  })),
}
const publication = {version:1, entries:[{edielId:receiver,role:'grid_owner',status:'candidate',reasons:[]}],routes}

async function hold(c:string|null=company, route=prodat, target=owner, pinned=plan) {
  const result = await db.query<{reason:string|null}>(`SELECT ${fn}($1,$2,$3,$4) AS reason`,[c,route,target,pinned])
  return result.rows[0].reason
}

beforeAll(async()=>{
  await db.exec(`
   CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
   CREATE SCHEMA gridex_ediel_readiness; CREATE SCHEMA gridex_registry_import;
   CREATE SCHEMA gridex_certificate_trust; CREATE SCHEMA gridex_ediel_ack_replay;
   -- No other database clients in this test. Only the unrelated global lock graph is omitted.
   CREATE FUNCTION gridex_ediel_ack_replay.lock_current_graph_v2() RETURNS void LANGUAGE sql AS $$ SELECT $$;
   CREATE TABLE public.companies(id uuid PRIMARY KEY);
   CREATE TABLE public.grid_owner_verification_reviews(platform_market_actor_id uuid,grid_owner_id uuid,severity text,status text);
   CREATE TABLE public.actor_registry_conflicts(actor_id uuid,grid_owner_id uuid,company_id uuid,severity text,status text);
   CREATE TABLE public.platform_actor_import_issues(actor_id uuid,severity text,status text);
   ${['grid_owners','platform_market_actors','platform_actor_identifiers','platform_actor_roles','platform_actor_routes',
      'platform_actor_certificates'].map(t=>tableDdl('public.'+t)).join('\n')}
   ${['batches','normalized_batches','market_records','market_current','route_market_sources','route_market_current',
      'xml_previews','xml_file_decisions'].map(t=>tableDdl(namespace+t)).join('\n')}
   ${functionDdl('public.gridex_grid_owner_name_key')}
   ${['immutable_v1','capture_actor_market_v1','route_tuple_v1','capture_route_market_v1','route_source_v1',
      'grid_owner_utilts_tls_v1','verified_grid_owner_group_v1','distinct_grid_owner_identities_v1']
      .map(f=>functionDdl(namespace+f)).join('\n')}
   ${functionDdl('gridex_ediel_readiness.verified_grid_owner_binding_v1')}
   ${functionDdl('gridex_certificate_trust.platform_recipient_routes_v1')}
   ${functionDdl('gridex_certificate_trust.ca_route_digest_v1',readMigration('20270120679245_ca_recipient_review.sql'))}
  `)
  for (const migration of ['42_registry_publication','46_registry_approved_source','47_registry_published_route']) {
    await db.exec(readMigration('202701206792'+migration+'.sql'))
  }
  await db.exec(`
    SET search_path=gridex_registry_import,public;
    INSERT INTO public.companies VALUES('${company}'),('${other}');
    INSERT INTO platform_market_actors(id,name,legal_name,match_status) VALUES('${actor}','Sjö Elnät','Sjö Elnät','verified');
    INSERT INTO platform_actor_roles(actor_id,actor_role) VALUES('${actor}','grid_owner');
    INSERT INTO platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
      VALUES('${actor}','EdielId','${receiver}',true);
    INSERT INTO platform_actor_certificates(actor_id,status,raw_certificate_pem,fingerprint_sha256,valid_to)
      VALUES('${actor}','valid','synthetic',repeat('a',64),now()+interval '1 day');
    INSERT INTO grid_owners(id,name,owner_code,platform_market_actor_id,ediel_id,actor_registry_status,
      verified_for_customer_flow,supplier_switch_ready,prodat_ready_for_customer_flow,utilts_ready_for_metering_flow)
      VALUES('${owner}','Sjö Elnät','A','${actor}','${receiver}','verified',true,true,true,true);
    INSERT INTO platform_actor_routes(id,actor_id,message_family,communication_type,communication_address,subaddress,
      party_id,party_id_qualifier,party_id_responsible,interchange_party_id,interchange_id_qualifier,application_reference,
      edi_charset,edi_syntax,registry_market,is_verified,status,metadata)
      SELECT rid,'${actor}',family,'SMTP','${address}',sub,'${receiver}','160','SVK','${receiver}','ZZ',app,
        'UNOC','3','EL',true,'active','{"subaddress_status":"not_required_confirmed","tlsRequired":true}'
      FROM (VALUES('${prodat}'::uuid,'PRODAT','SCH','23-DDQ-PRODAT'),('${utilts}'::uuid,'UTILTS',null,null)) t(rid,family,sub,app);
    SELECT validate_publication_plan_v1('${JSON.stringify(publication)}');
    INSERT INTO xml_previews(actor_user_id,source_bytes,source_sha256,generated_at,received_at,snapshot_sha256,review_plan,plan_sha256)
      SELECT '${admin}',convert_to('${xml}','UTF8'),'${digest}','2026-12-27 15:52:55+00',now()-interval '3 minutes',
        repeat('a',64),p,encode(sha256(convert_to(p::text,'UTF8')),'hex')
      FROM (SELECT '${JSON.stringify({version:1,rows:[source],publication})}'::jsonb p) x;
    INSERT INTO xml_file_decisions(preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at,approved_at)
      SELECT id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at,now()-interval '2 minutes' FROM xml_previews;
    INSERT INTO publication_plans(id,decision_id,publication,publication_sha256)
      SELECT '${plan}',d.id,p,encode(sha256(convert_to(p::text,'UTF8')),'hex')
      FROM xml_file_decisions d CROSS JOIN (SELECT '${JSON.stringify(publication)}'::jsonb p) x;
    INSERT INTO electricity_sources(plan_id,file_time,installed_by)
      SELECT '${plan}',generated_at,actor_user_id FROM xml_file_decisions;
    INSERT INTO normalized_batches VALUES('${digest}','${JSON.stringify([source])}');
    INSERT INTO batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
      SELECT source_sha256,encode(sha256(convert_to(records::text,'UTF8')),'hex'),convert_to('${xml}','UTF8'),'companies_xml',
        '${admin}','${run}','${ui}','${JSON.stringify({importRunId:run,uiRunId:ui,routeIds:[prodat,utilts]})}'
      FROM normalized_batches;
    SELECT capture_actor_market_v1('${actor}','EL',source_sha256,records->0) FROM normalized_batches;
    SELECT capture_route_market_v1(r.id,r.actor_id,'EL',b.source_sha256,b.records->0)
      FROM platform_actor_routes r CROSS JOIN normalized_batches b;
  `)
},60000)
beforeEach(async()=>{ await db.exec('BEGIN') })
afterEach(async()=>{ await db.exec('ROLLBACK') })
afterAll(async()=>{ await db.close() })

it('checks the actual post-import records for both families without changing the send locks',async()=>{
  expect(await hold()).toBeNull()
  expect(await hold(other,utilts)).toBeNull()
  expect((await db.query('SELECT bool_or(auto_send_allowed) AS enabled FROM platform_actor_routes')).rows).toEqual([{enabled:false}])
  expect(await hold(null)).toBe('current_scope_required')
  expect(await hold(id(14))).toBe('verified_public_owner_required')
  expect(await hold(company,prodat,id(15))).toBe('verified_public_owner_required')
  expect(await hold(company,prodat,owner,id(16))).toBe('source_changed')
})

it('preserves local conflicts without affecting the other company and rejects private owner rows',async()=>{
  await db.exec(`INSERT INTO actor_registry_conflicts VALUES('${actor}',null,'${other}','blocking','open')`)
  expect(await hold()).toBeNull()
  expect(await hold(other)).toBe('verified_public_owner_required')
  await db.exec(`UPDATE grid_owners SET company_id='${company}'`)
  expect(await hold()).toBe('verified_public_owner_required')
})

it.each([
  "UPDATE batches SET source_kind='csv'",
  "UPDATE batches SET actor_user_id=gen_random_uuid()",
  "UPDATE batches SET result=result-'routeIds'",
  "UPDATE xml_file_decisions SET snapshot_sha256=repeat('b',64)",
  "UPDATE batches SET source_bytes=convert_to('other','UTF8')",
  "UPDATE normalized_batches SET records='[]'",
  "UPDATE market_current SET source_sha256=repeat('b',64)",
  "UPDATE route_market_current SET source_sha256=repeat('b',64)",
  "UPDATE platform_actor_routes SET registry_market='GAS'",
  "UPDATE platform_actor_routes SET environment='test'",
  "UPDATE platform_actor_routes SET party_id='91999'",
  "UPDATE platform_actor_routes SET interchange_party_id='91999'",
  "UPDATE platform_actor_routes SET subaddress=null",
  "UPDATE platform_actor_routes SET edi_charset='UNOA'",
  "UPDATE platform_actor_routes SET is_verified=false",
  "UPDATE platform_actor_roles SET is_active=false",
  "UPDATE platform_actor_identifiers SET is_verified=false",
  "UPDATE platform_actor_certificates SET valid_to=now()-interval '1 minute'",
  "UPDATE platform_market_actors SET name='test'",
  "UPDATE grid_owners SET manual_review_required=true",
  "INSERT INTO platform_actor_identifiers(actor_id,identifier_type,identifier_value) VALUES(gen_random_uuid(),'ediel_id','77777')",
])('holds a missing or inconsistent binding — %s',async change=>{
  await db.exec(change)
  expect(await hold()).toEqual(expect.any(String))
})

it('requires the full approved digest even if the current registry tuple changed too',async()=>{
  await db.exec(`UPDATE platform_actor_routes SET party_id_qualifier='999' WHERE id='${prodat}';
    UPDATE route_market_sources s SET wire_tuple=route_tuple_v1(r) FROM platform_actor_routes r WHERE s.route_id=r.id`)
  expect(await hold()).toBe('route_changed')
})

it('requires a matching route in the normalized actor record even if all internal links agree',async()=>{
  await db.exec(`UPDATE normalized_batches SET records=jsonb_set(records,'{0,routes,0,subaddress}','"OTHER"');
    UPDATE batches SET normalized_sha256=(SELECT encode(sha256(convert_to(records::text,'UTF8')),'hex') FROM normalized_batches);
    UPDATE market_records SET record=n.records->0, record_sha256=encode(sha256(convert_to((n.records->0)::text,'UTF8')),'hex')
      FROM normalized_batches n;
    UPDATE route_market_sources SET record_sha256=(SELECT record_sha256 FROM market_records)`)
  expect(await hold()).toBe('normalized_route_required')
  expect(await hold(company,utilts)).toBeNull()
})

it('never searches back to an older file when a later source omitted this party',async()=>{
  await db.exec(`INSERT INTO xml_file_decisions(id,preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at)
      VALUES('${id(20)}',gen_random_uuid(),'${admin}',repeat('2',64),repeat('3',64),repeat('4',64),'2026-12-28');
    INSERT INTO publication_plans(id,decision_id,publication,publication_sha256)
      SELECT '${id(21)}','${id(20)}',p,encode(sha256(convert_to(p::text,'UTF8')),'hex')
      FROM (SELECT '{"version":1,"entries":[],"routes":[]}'::jsonb p) x;
    INSERT INTO electricity_sources(plan_id,file_time,installed_by) VALUES('${id(21)}','2026-12-28','${admin}')`)
  expect(await hold()).toBe('source_changed')
  expect(await hold(company,prodat,owner,id(21))).toBe('publication_binding_required')
})

it('is private even for service_role and grants no implicit execute privilege',async()=>{
  const privileges=await db.query(`SELECT role FROM unnest(ARRAY['anon','authenticated','service_role']) t(role)
    WHERE has_function_privilege(role,'${fn}(uuid,uuid,uuid,uuid)','EXECUTE')`)
  expect(privileges.rows).toEqual([])
})
