// Isolated post-import state. Real market capture, source, company binding and plan controls.
// Synthetic prior messages, approval and import receipts. Real 79247 guard, both final journal
// wrappers, original market, UNB, NAD and route checks. Unrelated business and provider gates
// are replaced with a controlled proceed flag. Nothing in this test contacts a provider.
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { canonicalSchema, functionDdl, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, other, owner, actor, admin, prodat, utilts, plan, run, ui] = Array.from({length:10}, (_,i)=>id(i+1))
const namespace = 'gridex_registry_import.'
const journals = ['gridex_ediel_transport','gridex_outbound_dispatch'] as const
const migration = '20270120679259_registry_dispatch.sql'
const [prodatMessage, utiltsMessage] = [id(121),id(122)]
const receiver = '77777'
const address = 'receiver@example.invalid'
const xml = '<companies><actor id="77777"/></companies>'
const hash = (value:string)=>createHash('sha256').update(value).digest('hex')
const digest = hash(xml)
// Replay the two historical migrations, never the latest dumped journal wrappers:
// the latter already contain the guard after a fresh schema export.
const business = readMigration('20261226400000_company_new_business_gate.sql')
const requeue = readMigration('20270120665001_ediel_requeue_keeps_origin.sql')
const requeueTargets = journals.map(j=>{
  const marker = `('${j}.mutate_v1(jsonb)',`
  const start = requeue.indexOf(marker)
  const end = requeue.indexOf('),\n', start)
  if (start<0 || end<0) throw Error('missing requeue patch for '+j)
  return requeue.slice(start,end+1)
})
const requeuePatch = requeue.slice(requeue.indexOf('DO $patch$'),requeue.indexOf('END $patch$;')+'END $patch$;'.length)
  .replace(/(FOR item IN SELECT \* FROM \(VALUES)[\s\S]*?(?=\) AS patches\()/,(_,start:string)=>start+requeueTargets.join(',\n'))

// An explicit XML application is binding. When absent, the profile and wire must
// still agree. Exercise both cases, with only one isolated database open at a time.
describe.sequential.each(['23-DDQ-PRODAT',null])('PRODAT registry APP %s',registryApp=>{
let db: PGlite
const routes = ['PRODAT','UTILTS'].map((family,i)=>({
  edielId:receiver, family, status:'candidate', reason:null,
  routeSha256:hash(JSON.stringify(['gridex/registry-route/v1',receiver,'EL','production',family,'SMTP',address,
    i ? null : 'SCH',receiver,'160','SVK',receiver,'ZZ',i ? null : registryApp,'UNOC','3'])),
}))
const source = {
  edielId:receiver, countryCode:'SE', name:'Sjö Elnät', market:'EL', roles:['grid_owner'],
  routes:routes.map(({family},i)=>({
    market:'EL', environment:'production', messageFamily:family, status:'active', isVerified:true,
    communicationType:'SMTP', communicationAddress:address, subaddress:i ? null : 'SCH',
    partyId:receiver, partyIdQualifier:'160', partyIdResponsible:'SVK', interchangePartyId:receiver,
    interchangeIdQualifier:'ZZ', applicationReference:i ? null : registryApp, ediCharset:'UNOC', ediSyntax:'3',
  })),
}
const publication = {version:1, entries:[{edielId:receiver,role:'grid_owner',status:'candidate',reasons:[]}],routes}

beforeAll(async()=>{
  db = new PGlite()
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
  for (const migration of ['42_registry_publication','46_registry_approved_source','47_registry_published_route','49_registry_write_preview']) {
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
      FROM (VALUES('${prodat}'::uuid,'PRODAT','SCH',${registryApp ? `'${registryApp}'` : 'NULL'}),('${utilts}'::uuid,'UTILTS',null,null)) t(rid,family,sub,app);
    SELECT validate_publication_plan_v1('${JSON.stringify(publication)}');
    INSERT INTO xml_previews(actor_user_id,source_bytes,source_sha256,generated_at,received_at,snapshot_sha256,review_plan,plan_sha256)
      SELECT '${admin}',convert_to('${xml}','UTF8'),'${digest}','2026-12-27 16:52:55+00',now()-interval '3 minutes',
        repeat('a',64),p,encode(sha256(convert_to(p::text,'UTF8')),'hex')
      FROM (SELECT '${JSON.stringify({version:1,rows:[source],publication})}'::jsonb p) x;
    INSERT INTO xml_file_decisions(preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at,approved_at)
      SELECT id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at,now()-interval '2 minutes' FROM xml_previews;
    INSERT INTO publication_plans(id,decision_id,publication,publication_sha256)
      SELECT '${plan}',d.id,p,encode(sha256(convert_to(p::text,'UTF8')),'hex')
      FROM xml_file_decisions d CROSS JOIN (SELECT '${JSON.stringify(publication)}'::jsonb p) x;

    INSERT INTO normalized_batches VALUES('${digest}','${JSON.stringify([source])}');
    INSERT INTO batches(source_sha256,normalized_sha256,source_bytes,source_kind,actor_user_id,import_run_id,ui_run_id,result)
      SELECT source_sha256,encode(sha256(convert_to(records::text,'UTF8')),'hex'),convert_to('${xml}','UTF8'),'companies_xml',
        '${admin}','${run}','${ui}','${JSON.stringify({importRunId:run,uiRunId:ui,routeIds:[prodat,utilts]})}'
      FROM normalized_batches;
    SELECT capture_actor_market_v1('${actor}','EL',source_sha256,records->0) FROM normalized_batches;
    SELECT capture_route_market_v1(r.id,r.actor_id,'EL',b.source_sha256,b.records->0)
      FROM platform_actor_routes r CROSS JOIN normalized_batches b;
  `)
  const classification = canonicalSchema.match(/^CREATE VIEW public\.actor_electricity_scope_classification_v [\s\S]*?;$/m)?.[0]
  if (!classification) throw Error('missing canonical actor classification')
  await db.exec(`
    ${classification}
    CREATE SCHEMA gridex_utilts_binding;
    CREATE TABLE public.audit_logs(company_id uuid,actor_user_id uuid,entity_type text,
      entity_id text,action text,metadata jsonb);
    CREATE TABLE public.communication_routes(id uuid PRIMARY KEY,company_id uuid,grid_owner_id uuid,route_type text,
      route_group text,market_party_role text,counterparty_ediel_id text,endpoint text,target_email text,
      environment_type text,is_active boolean,auth_config jsonb);
    CREATE TABLE public.ediel_route_profiles(id uuid PRIMARY KEY,company_id uuid,communication_route_id uuid,
      environment text,message_family text,application_reference text,receiver_ediel_id text,counterparty_ediel_id text,
      receiver_subaddress text,receiver_sub_address text,receiver_email text,smtp_to text,transport_type text,
      is_active boolean,is_enabled boolean,is_production_ready boolean,is_production_route boolean,
      is_test_route boolean,production_mode text,route_version integer,metadata jsonb);
    CREATE TABLE public.company_market_party_routes(company_id uuid,communication_route_id uuid,
      route_profile_id uuid,platform_actor_route_id uuid,market_party_id uuid,message_family text,message_code text,
      active boolean,environment text);
    CREATE TABLE public.ediel_messages(id uuid PRIMARY KEY,company_id uuid,communication_route_id uuid,
      route_profile_id uuid,grid_owner_id uuid,resolved_grid_owner_id uuid,route_version integer,
      environment text,direction text,message_family text,message_code text,receiver_ediel_id text,
      receiver_email text,receiver_sub_address text,unb_receiver_id text,unb_receiver_subaddress text,
      transport_type text,application_reference text,raw_payload text,created_at timestamptz NOT NULL DEFAULT now());
    ${functionDdl('gridex_utilts_binding.wire_tokens_by_split_v1')}
    ${functionDdl('gridex_utilts_binding.wire_tokens_v1')}
    ${['utilts_request_application_v1','require_el_route_v1','dispatch_source_v1','require_message_market_v1']
      .map(f=>functionDdl(namespace+f)).join('\n')}
    ${journals.map(j=>`
      CREATE SCHEMA ${j};
      CREATE TABLE ${j}.attempts(id uuid,company_id uuid,message_id uuid,binding jsonb);
      CREATE FUNCTION ${j}.mutate_before_new_business_v1(p_input jsonb) RETURNS jsonb
        LANGUAGE sql AS $$ SELECT jsonb_build_object('proceed',p_input->'proceed') $$;
      ${functionDdl(j+'.mutate_v1',business)}
    `).join('\n')}
    CREATE FUNCTION gridex_ediel_transport.require_requeue_unanswered_v1(uuid,uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION gridex_ediel_readiness.require_new_business_v1(uuid,uuid,text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    UPDATE public.platform_actor_routes SET auto_send_allowed=true;
  `)
  for(const [index, family] of ['PRODAT','UTILTS'].entries()) {
    const message = index ? utiltsMessage : prodatMessage
    const code = index ? 'E73' : 'Z03'
    const application = index ? '23-DDQ-E66-T' : '23-DDQ-PRODAT'
    const sub = index ? null : 'SCH'
    const channel = id(41+index), profile = id(51+index)
    const registry = index ? utilts : prodat
    const payload = `UNB+UNOC:3+70001:ZZ+${receiver}:ZZ${sub?':'+sub:''}+261227:1500+12++${application}'UNH+1+${family}:D:96A:UN'BGM+${code}'NAD+${index?'MR':'DO'}+${receiver}'UNT+4+1'UNZ+1+12'`
    await db.query(`INSERT INTO public.communication_routes VALUES
      ($1,$2,$3,'ediel_partner','grid_owner','grid_owner',$4,$5,$5,'production',true,jsonb_build_object('platform_actor_route_id',$6::text))`,
      [channel,company,owner,receiver,address,registry])
    await db.query(`INSERT INTO public.ediel_route_profiles VALUES
      ($1,$2,$3,'production',$4,$5,$6,$6,$7,$7,$8,$8,'smtp',true,true,true,true,false,'live',2,jsonb_build_object('platform_actor_route_id',$9::text))`,
      [profile,company,channel,family,index?null:application,receiver,sub,address,registry])
    await db.query(`INSERT INTO public.company_market_party_routes VALUES ($1,$2,$3,$4,$5,$6,NULL,true,'production')`,
      [company,channel,profile,registry,actor,family])
    await db.query(`INSERT INTO public.ediel_messages VALUES
      ($1,$2,$3,$4,$5,NULL,2,'production','outbound',$6,$7,$8,$9,$10,$8,$10,'smtp',$11,$12)`,
      [message,company,channel,profile,owner,family,code,receiver,address,sub,application,payload])
  }
  // Existing queued messages predate both installation of the guard and installation of a source.
  await db.exec(requeuePatch)
  const journalBodies = async () => (await db.query<{body:string}>(`SELECT prosrc AS body FROM pg_proc
    WHERE oid IN ('${journals[0]}.mutate_v1(jsonb)'::regprocedure,'${journals[1]}.mutate_v1(jsonb)'::regprocedure)
    ORDER BY oid`)).rows.map(x=>x.body)
  const before = await journalBodies()
  expect(before).toHaveLength(2)
  for(const body of before) {
    expect(body).toContain('require_requeue_unanswered_v1')
    expect(body).toContain('require_new_business_v1')
    expect(body).not.toContain('require_published_dispatch_v1')
  }
  const ddl = readMigration(migration)
  await db.exec(ddl)
  const after = await journalBodies()
  expect(after).toHaveLength(2)
  for(const body of after) expect(body.match(/require_published_dispatch_v1/g)).toHaveLength(1)
  // Replaying the migration's wrapper step against the post-export state must be a no-op.
  await db.exec(ddl.slice(ddl.indexOf('DO $guard$'),ddl.lastIndexOf('COMMIT;')))
  expect(await journalBodies()).toEqual(after)
},60000)

// Synthetic immutable pre-commit evidence. Deliberately bind even the negative cases
// to their exact effect hash so a matching source alone cannot make them pass.
const oldHold = {
  routeId:id(90),actorId:actor,edielId:receiver,family:'PRODAT',address,subaddress:'SCH',reference:registryApp,
  reason:'legacy_market_unverified',roleSha256:'c'.repeat(64),rowSha256:'d'.repeat(64),
  before:{status:'active',autoSend:true,verified:true},after:{status:'needs_review',autoSend:false,verified:false},
}
const firstFile = {priorPlanId:null,previousSha256:null,newSha256:digest,stops:[],results:[]}
const install = async (version=4, reason:string|null=null, party=receiver,
  families=['PRODAT','UTILTS'], wires=routes.map(row=>row.routeSha256),
  holds:{legacyAutoHolds?:unknown}={legacyAutoHolds:[]}, previousElectricityHolds:unknown=firstFile) => {
  const effects = [{version, ...holds, previousElectricityHolds, actors:[{id:receiver}], ownerResults:{baseline:'b'.repeat(64), owners:{
    [receiver]:{reason,families,after:[{actor:party,edielId:party,routes:wires}]},
  }}}]
  await db.query(`INSERT INTO write_previews(preview_id,records_sha256,effects,binding_sha256,shown_at)
    SELECT d.preview_id,b.normalized_sha256,$1::jsonb,
      encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',d.actor_user_id,d.preview_id,
        d.source_sha256,d.snapshot_sha256,d.plan_sha256,b.normalized_sha256,$1::jsonb)::text,'UTF8')),'hex'),
      d.approved_at-interval '10 seconds'
    FROM xml_file_decisions d JOIN batches b USING(source_sha256)`,[JSON.stringify(effects)])
  await db.exec(`
    INSERT INTO write_decisions(decision_id,proposal_id,actor_user_id,confirmed_at)
      SELECT d.id,w.id,d.actor_user_id,d.approved_at+interval '10 seconds' FROM xml_file_decisions d
        JOIN write_previews w ON w.preview_id=d.preview_id;
    INSERT INTO electricity_sources(plan_id,file_time,installed_by)
      SELECT '${plan}',generated_at,actor_user_id FROM xml_file_decisions;
    INSERT INTO public.audit_logs SELECT NULL,d.actor_user_id,'platform_actor_import_run',b.ui_run_id::text,
      'registry_electricity_source_committed',jsonb_build_object('previewId',d.preview_id,'decisionId',d.id,
       'planId','${plan}','bindingSha256',w.binding_sha256,'sourceSha256',d.source_sha256,
       'recordsSha256',w.records_sha256,'importRunId',b.import_run_id)
      FROM xml_file_decisions d JOIN batches b USING(source_sha256)
        JOIN write_previews w ON w.preview_id=d.preview_id;
  `)
}
const dispatch = async (journal:string, action:string, messageId=prodatMessage, proceed=true, companyId=company) =>
  (await db.query<{res:{proceed:boolean}}>(`SELECT ${journal}.mutate_v1($1::jsonb) AS res`,
    [JSON.stringify({companyId,messageId,action,proceed})])).rows[0].res
beforeEach(async()=>{ await db.exec('BEGIN') })
afterEach(async()=>{ await db.exec('ROLLBACK') })
afterAll(async()=>{ await db.close() })

// The upstream business decision is stubbed. These assertions isolate publication
// and delivery routing, not legal authorisation or full EDIFACT validation.
it.each([
  ['Z01','23-DDQ-PRODAT'],['Z03','23-DDQ-PRODAT'],['Z08','23-DDQ-PRODAT'],
  ['Z09','23-DDQ-PRODAT'],['Z13','23-DGI-PRODAT'],['Z18','23-DGI-PRODAT'],
])('revalidates %s (%s) at its own journal before handoff',async (code,application)=>{
  const journal = code==='Z08' ? journals[1] : journals[0]
  await install()
  await db.query("UPDATE ediel_route_profiles SET application_reference=$1 WHERE message_family='PRODAT'",[application])
  await db.query(`UPDATE ediel_messages SET message_code=$1,application_reference=$2,
    raw_payload=replace(replace(raw_payload,'BGM+Z03','BGM+'||$1),'23-DDQ-PRODAT',$2) WHERE id=$3`,
    [code,application,prodatMessage])
  if (registryApp && application!==registryApp) {
    await expect(dispatch(journal,'prepare')).rejects.toThrow('ediel_registry_route_dispatch_source_mismatch')
    return
  }
  expect(await dispatch(journal,'prepare')).toEqual({proceed:true})
  expect(await dispatch(journal,'enter')).toEqual({proceed:true})
  await db.exec("UPDATE platform_actor_routes SET auto_send_allowed=false WHERE message_family='PRODAT'")
  await expect(dispatch(journal,'enter')).rejects.toThrow('ediel_registry_publication_route_required')
})

it.each(journals)('rechecks the queued recipient in %s even when the file changes between prepare and enter', async journal=>{
  await install()
  for (const msg of [prodatMessage,utiltsMessage]) {
    expect(await dispatch(journal,'prepare',msg)).toEqual({proceed:true})
    expect(await dispatch(journal,'enter',msg)).toEqual({proceed:true})
  }
  await db.exec(`INSERT INTO xml_file_decisions(id,preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at)
      VALUES('${id(20)}',gen_random_uuid(),'${admin}',repeat('2',64),repeat('3',64),repeat('4',64),'2026-12-28');
    INSERT INTO publication_plans(id,decision_id,publication,publication_sha256)
      SELECT '${id(21)}','${id(20)}',p,encode(sha256(convert_to(p::text,'UTF8')),'hex')
      FROM (SELECT '{"version":1,"entries":[],"routes":[]}'::jsonb p) x;
    INSERT INTO electricity_sources(plan_id,file_time,installed_by) VALUES('${id(21)}','2026-12-28','${admin}')`)
  await expect(dispatch(journal,'enter')).rejects.toThrow('ediel_registry_publication_held')
})

it.each(journals)('preserves technical responses, observation and prior refusals through %s',async journal=>{
  await install()
  await db.exec('UPDATE platform_actor_routes SET auto_send_allowed=false')
  for(const action of ['prepare','enter']) {
    expect(await dispatch(journal,action,prodatMessage,false)).toEqual({proceed:false})
  }
  for(const action of ['release','observe','witness']) expect(await dispatch(journal,action)).toEqual({proceed:true})
  for(const [family,code] of [['CONTRL','CONTRL'],['APERAK','APERAK'],['UTILTS_ERR','ERR'],['UTILTS','ERR']]) {
    await db.query('UPDATE ediel_messages SET message_family=$1,message_code=$2,route_profile_id=null WHERE id=$3',[family,code,prodatMessage])
    expect(await dispatch(journal,'enter')).toEqual({proceed:true})
  }
})

it('has no effect before installation, then stops missing binding for an older queued item',async()=>{
  await db.exec("UPDATE ediel_route_profiles SET metadata='{}'; UPDATE communication_routes SET auth_config='{}'")
  expect(await dispatch(journals[0],'prepare')).toEqual({proceed:true})
  await install()
  await expect(dispatch(journals[0],'enter')).rejects.toThrow('ediel_registry_publication_recipient_required')
})

it('never accepts a message belonging to another company',async()=>{
  await install()
  await expect(dispatch(journals[1],'prepare',prodatMessage,true,other)).rejects.toThrow('ediel_registry_message_scope_required')
})

it('also refuses an unapproved recipient for a new message after installation',async()=>{
  await install()
  await db.exec(`INSERT INTO ediel_messages SELECT (jsonb_populate_record(NULL::ediel_messages,
    to_jsonb(m)||jsonb_build_object('id','${id(222)}'))).* FROM ediel_messages m WHERE id='${prodatMessage}';
    UPDATE platform_actor_routes SET is_verified=false`)
  await expect(dispatch(journals[1],'prepare',id(222))).rejects.toThrow('ediel_registry_publication_held')
})

it.each([
  ["UPDATE platform_actor_routes SET registry_market='GAS'",'current_el_route_source_required'],
  ["UPDATE platform_actor_routes SET environment='test'",'current_el_route_source_required'],
  ["UPDATE platform_actor_routes SET communication_address='other@example.invalid'",'current_el_route_source_required'],
  ["UPDATE platform_actor_routes SET party_id='91999'",'current_el_route_source_required'],
  ["UPDATE platform_actor_routes SET subaddress=null",'current_el_route_source_required'],
  ["UPDATE platform_actor_routes SET auto_send_allowed=false",'publication_route_required'],
  // Nätägaren har bytt adress: bara registerradens läge är ändrat, bolagets väg är fortfarande öppen.
  ["UPDATE platform_actor_routes SET is_verified=false",'publication_held'],
  ["UPDATE platform_actor_routes SET status='needs_review'",'publication_held'],
  ["UPDATE platform_actor_routes SET is_verified=false,status='needs_review',auto_send_allowed=false",'publication_route_required'],
  ["UPDATE grid_owners SET manual_review_required=true",'publication_held'],
  ["UPDATE platform_actor_roles SET is_active=false",'publication_route_required'],
  ["UPDATE ediel_messages SET receiver_email='changed@example.invalid'",'message_dispatch_source_mismatch'],
  ["UPDATE ediel_messages SET raw_payload=replace(raw_payload,'DO+77777','DO+91999')",'message_legal_receiver_source_mismatch'],
  ["UPDATE ediel_messages SET grid_owner_id=gen_random_uuid()",'publication_route_required'],
  ["UPDATE ediel_messages SET unb_receiver_id='91999'",'publication_recipient_required'],
  ["UPDATE company_market_party_routes SET active=false",'publication_route_required'],
  ["UPDATE company_market_party_routes SET company_id=gen_random_uuid()",'publication_route_required'],
  ["INSERT INTO company_market_party_routes SELECT * FROM company_market_party_routes",'publication_route_required'],
  ["UPDATE ediel_route_profiles SET is_test_route=true",'publication_route_required'],
  ["UPDATE ediel_route_profiles SET production_mode='disabled'",'publication_route_required'],
  ["UPDATE ediel_route_profiles SET route_version=3",'publication_route_required'],
])('stops at the current handoff for %s', async (sql, failure)=>{
  await install()
  await db.exec(sql)
  await expect(dispatch(journals[0],'prepare')).rejects.toThrow('ediel_registry_'+failure)
})

const rejectedDecisions: {name:string;args:Parameters<typeof install>}[] = [
  {name:'v3 without separate electricity review',args:[3]},
  {name:'obsolete actor-only evidence',args:[1]},
  {name:'v2 confirmation even with a list of holds',args:[2]},
  {name:'owner held at review despite later activation',args:[4,'certificate']},
  {name:'other legal recipient',args:[4,null,'77778']},
  {name:'only UTILTS was reviewed',args:[4,null,receiver,['UTILTS']]},
  {name:'different reviewed route',args:[4,null,receiver,['PRODAT'],[routes[1].routeSha256]]},
]
it.each(rejectedDecisions)('rejects $name',async ({args})=>{
  await install(...args)
  await expect(dispatch(journals[1],'enter')).rejects.toThrow('ediel_registry_dispatch_decision_required')
})

it.each([
  {name:'missing',fields:{}},
  {name:'null',fields:{legacyAutoHolds:null}},
  {name:'wrong shape',fields:{legacyAutoHolds:{}}},
  {name:'invalid element',fields:{legacyAutoHolds:[null]}},
  {name:'unknown reason',fields:{legacyAutoHolds:[{...oldHold,reason:'other'}]}},
  {name:'automatic sending left enabled',fields:{legacyAutoHolds:[{...oldHold,after:{...oldHold.after,autoSend:true}}]}},
  {name:'selected route held',fields:{legacyAutoHolds:[{...oldHold,routeId:prodat}]}},
])('rejects v4 legacy evidence with $name even when the binding matches',async ({fields})=>{
  await install(4,null,receiver,undefined,undefined,fields)
  await expect(dispatch(journals[0],'enter')).rejects.toThrow('ediel_registry_dispatch_decision_required')
})

it('does not confuse a held legacy route with the reviewed replacement for the same recipient',async()=>{
  await install(4,null,receiver,undefined,undefined,{legacyAutoHolds:[oldHold]})
  expect(await dispatch(journals[0],'enter')).toEqual({proceed:true})
})

it('requires the commit audit of this import and this binding',async()=>{
  await install()
  await db.exec(`UPDATE public.audit_logs SET metadata=metadata||jsonb_build_object('bindingSha256',repeat('0',64))`)
  await expect(dispatch(journals[1],'prepare')).rejects.toThrow('ediel_registry_dispatch_decision_required')
})

it('adds no callable access to the private guard',async()=>{
  expect((await db.query(`SELECT role FROM unnest(ARRAY['anon','authenticated','service_role']) t(role)
    WHERE has_function_privilege(role,'${namespace}require_published_dispatch_v1(uuid,uuid)','EXECUTE')`)).rows).toEqual([])
})


const previous = { ...firstFile, priorPlanId: id(310), previousSha256: hash('prior-file') }
const changed = {
  routeId:prodat,actorId:actor,edielId:receiver,family:'PRODAT',address:'old@example.invalid',subaddress:'SCH',
  reference:registryApp,reason:'changed_wire',oldWireSha256:'c'.repeat(64),candidateWireSha256:routes[0].routeSha256,
  before:oldHold.before,held:oldHold.after,rowSha256:'c'.repeat(64),
}
const result = {
  routeId:prodat,oldRightRetained:false,disposition:'same_id_new_wire',
  replacement:{address,subaddress:'SCH',reference:registryApp,wireSha256:routes[0].routeSha256,
    autoSend:false,status:'active',verified:true},
}
async function secondFile(input:object|null, addPrevious=true) {
  await install(4,null,receiver,undefined,undefined,undefined,input)
  if (addPrevious) await db.exec(`
    INSERT INTO xml_previews(id,actor_user_id,source_bytes,source_sha256,generated_at,received_at,snapshot_sha256,review_plan,plan_sha256)
      SELECT '${id(312)}','${admin}',convert_to('prior-file','UTF8'),'${previous.previousSha256}',
        '2026-12-27 15:52:55+00',now()-interval '4 hours',repeat('2',64),p,encode(sha256(convert_to(p::text,'UTF8')),'hex')
      FROM (SELECT '{"version":1}'::jsonb p) x;
    INSERT INTO xml_file_decisions(id,preview_id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at,approved_at)
      SELECT '${id(311)}',id,actor_user_id,source_sha256,snapshot_sha256,plan_sha256,generated_at,now()-interval '2 hours'
      FROM xml_previews WHERE id='${id(312)}';
    INSERT INTO publication_plans(id,decision_id,publication,publication_sha256)
      SELECT '${previous.priorPlanId}','${id(311)}',p,encode(sha256(convert_to(p::text,'UTF8')),'hex')
      FROM (SELECT '{"version":1}'::jsonb p) x;
    INSERT INTO electricity_sources(plan_id,file_time,installed_at,installed_by)
      SELECT '${previous.priorPlanId}',generated_at,now()-interval '1 hour',actor_user_id
      FROM xml_file_decisions WHERE id='${id(311)}'`)
}
const changedFile = { ...previous, stops:[changed], results:[result] }
const resetClock = () => db.exec("UPDATE ediel_messages SET created_at=clock_timestamp()+interval '1 second'")
it.each([
  {name:'absent transition',input:null}, {name:'absent prior source',input:firstFile},
  {name:'different previous file',input:{...changedFile,previousSha256:'0'.repeat(64)}},
  {name:'different new file',input:{...changedFile,newSha256:'0'.repeat(64)}},
  {name:'unpaired result',input:{...changedFile,results:[]}},
  {name:'wrong route id',input:{...changedFile,results:[{...result,routeId:utilts}]}},
  {name:'retained permission',input:{...changedFile,results:[{...result,oldRightRetained:true}]}},
  {name:'duplicate stop',input:{...changedFile,stops:[changed,changed],results:[result,result]}},
  {name:'retired without replacement',input:{...changedFile,
    stops:[{...changed,reason:'missing_owner',candidateWireSha256:null}],
    results:[{...result,disposition:'no_replacement',replacement:null}]}},
  ...[{autoSend:true},{address:'old@example.invalid'},{verified:false},{wireSha256:changed.oldWireSha256}]
    .map(patch=>({name:'invalid replacement '+Object.keys(patch)[0],input:{...changedFile,
      results:[{...result,replacement:{...result.replacement,...patch}}]}})),
])('blocks a bound transition with $name',async({input})=>{
  await secondFile(input)
  await resetClock()
  await expect(dispatch(journals[0],'enter')).rejects.toThrow('ediel_registry_dispatch_decision_required')
})

it.each(journals)('does not reauthorize a queued message on a reused route in %s',async journal=>{
  await secondFile(changedFile)
  expect(await dispatch(journal,'enter',utiltsMessage)).toEqual({proceed:true})
  await expect(dispatch(journal,'enter')).rejects.toThrow('ediel_registry_dispatch_decision_required')
})
it('prevents a message from an earlier file from passing after another file left the replacement unchanged',async()=>{
  await secondFile(previous)
  await db.query(`INSERT INTO write_previews(id,preview_id,records_sha256,effects,binding_sha256,shown_at)
    VALUES($1,$2,repeat('7',64),$3::jsonb,repeat('8',64),now()-interval '4 hours')`,
    [id(313),id(312),JSON.stringify([{version:4,previousElectricityHolds:changedFile}])])
  await db.exec(`INSERT INTO write_decisions(decision_id,proposal_id,actor_user_id,confirmed_at)
    VALUES('${id(311)}','${id(313)}','${admin}',now()-interval '2 hours');
    UPDATE ediel_messages SET created_at=now()-interval '3 hours'`)
  await expect(dispatch(journals[0],'prepare')).rejects.toThrow('ediel_registry_dispatch_decision_required')
})
it('stops the old address even on a message created after the replacement',async()=>{
  await secondFile(changedFile)
  await resetClock()
  await db.exec(`UPDATE ediel_messages SET receiver_email='${changed.address}'`)
  await expect(dispatch(journals[0],'enter')).rejects.toThrow('ediel_registry_message_dispatch_source_mismatch')
})
it.each(['same_id_new_wire','separate_route'])('requires the current reviewed address and independent permission for %s',async disposition=>{
  const routeId = disposition==='same_id_new_wire' ? prodat : id(555)
  await secondFile({...previous,stops:[{...changed,routeId}],results:[{...result,routeId,disposition}]})
  await resetClock()
  // The fixture grants independent current permission. The old file itself confers no permission.
  expect(await dispatch(journals[0],'prepare')).toEqual({proceed:true})
  await db.exec('UPDATE platform_actor_routes SET auto_send_allowed=false')
  await expect(dispatch(journals[0],'enter')).rejects.toThrow('ediel_registry_publication_route_required')
})
})
