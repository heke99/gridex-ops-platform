// AT-Z04C-SUPPLIER correlation: bounded actual SQL regression of the captured
// Z04/Z24 branch of gridex_received_sources.other_supply_scope_effect_v1.
// The captured owner, its wire parsers, admission, sent-original predicate and
// actual company-permission resolution run in one PGlite database. Tenant rows,
// canonical facets, the provider-acceptance journal and the current network
// registry owner output are declared synthetic ports (the actual registry owner
// is exercised by ediel-z05c-current-sender-sql-regression.mjs); the global
// graph lock is a finite no-op. The forward migration
// 20261018100000_ediel_z04c_current_sender_registry.sql is applied on top of the
// captured predecessor unless EDIEL_Z04C_ORIGINAL_CONTROL=1 (RED control). No native/public-entrypoint,
// ACK, concurrency, RLS or market claim; the owner caller writes transitions.
import {readFileSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const root=process.env.EDIEL_SQL_REPOSITORY??fileURLToPath(new URL('..',import.meta.url))
// Captured predecessor (postimage of 20261010101233) and this fix's postimage.
const capturedOwner='aab2d2f6dcbfe17e31f92c07a70c9f9346396a2c1435a5976b1d70c8e58cb2b7'
const fixedOwner='e2bba947e4ade9d3a1128cc826f6b43b336da0733ba35d90eb43b498f53e350e'
const forwardPath=process.env.EDIEL_Z04C_FORWARD_SQL??`${root}/supabase/migrations/20261018100000_ediel_z04c_current_sender_registry.sql`
// Executed-start compensation (20261019170000) splices this owner again; its
// postimage is the current deployed body and keeps every case below.
const compensationOwner='c30e7398338c7b0a39da7220ea62bffa4d8ae0134f1c7d8b272b09e07736e03e'
const compensationPath=`${root}/supabase/migrations/20261019170000_ediel_z04c_executed_start_compensation_receipt.sql`
// Six later migrations edit this owner again. Each step is pinned: the
// capture must equal the known compensation body plus exactly their own edits.
const receiptOwner='85c11bd0544d08117cf014de0cd010be1987d0cb0ca377fb37773ba095cab04e'
const scopeOwner='4216af347e4958fd7c7b3b5101575f21952e3f13953c4bb86892f5694e8de4dd'
const cancellationOwner='0c4ee55abb7e4bc861568a4bd169d5cb18226a4a2ba9ab71664dce1b69d76b0b'
const lateLinkOwner='a6b3a641ba8a819c1e6ef6dca1c1dfda58b7c5861d2fcaae49508b8cba0c9ad1'
const ownInstallationOwner='6dc2b36390c236f29828b1c5c91b0b6f84448236fcd229ac16a899eb10b9fe9a'
// The transport migration only adds its check of the party in UNB before the first effect.
const transportOwner='7d2565b73486c209f0eddd3b5d0d5b5049976cc7a35fc35c95815d2b0254ebdc'
const later=name=>readFileSync(`${root}/supabase/migrations/${name}.sql`,'utf8')
const receiptSql=later('20261229500000_ediel_production_receipt_obligation'),scopeSql=later('20270120250002_z05lk_effect_scope'),cancellationSql=later('20270120340000_cancel_received_production'),lateLinkSql=later('20270120541600_late_supply_ground'),ownInstallationSql=later('20270120602000_ediel_prodat_receive_every_subtype')
const transportSql=later('20270120679360_prodat_sender_transport_mandate')
const originalControl=process.env.EDIEL_Z04C_ORIGINAL_CONTROL==='1'
const schema=readFileSync(`${root}/supabase/schema.sql`,'utf8')
const {PGlite}=await import(pathToFileURL(process.env.EDIEL_PGLITE_MODULE??`${root}/node_modules/@electric-sql/pglite/dist/index.js`).href)
const db=new PGlite(),id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const hash=v=>createHash('sha256').update(v).digest('hex')
function actual(name){
 const start=schema.indexOf(`CREATE FUNCTION ${name}(`)
 if(start<0)throw Error(`Missing actual captured function ${name}`)
 const tail=schema.slice(start),match=tail.match(/\bAS (\$[A-Za-z_]*\$)/)
 if(!match)throw Error(`Missing dollar body ${name}`)
 const end=tail.indexOf(match[1]+';',match.index+match[0].length)
 if(end<0)throw Error(`Missing end body ${name}`)
 return tail.slice(0,end+match[1].length+1)
}
const once=(text,from,to,label)=>{assert.equal(text.split(from).length,2,label);return text.replace(from,()=>to)}
const between=(sql,open,close,label)=>{const at=sql.indexOf(open);assert.ok(at>=0,label);const end=sql.indexOf(close,at+open.length);assert.ok(end>=0,label);return sql.slice(at+open.length,end)}
// The late ground migration rewrites one approval check. Its texts are built in
// the migration from the alias, so read the alias and both text parts from there.
const lateLinkEdit=(()=>{
 const alias=between(lateLinkSql,"('gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)'::regprocedure,'","')",'z04c_late_link_alias')
 const marker=alias+between(lateLinkSql,"marker:=ground_alias||'","'",'z04c_late_link_marker')
 return[marker,`(${marker}${between(lateLinkSql,"'('||marker||'","'||ground_alias",'z04c_late_link_text')}${alias}${between(lateLinkSql,"m,own,'||ground_alias||'","'",'z04c_late_link_end')}`]
})()
// Every effect reads its own installation: one reader replaces another (20270120602000).
const ownInstallationEdit=(()=>{
 const from=between(ownInstallationSql,"SELECT pg_temp.swap_v1('gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)'::regprocedure,\n '","','",'z04c_own_installation_old')
 // The scoped branch for a Z04D already used the new reader and stands one step further in.
 return['\n '+from,'\n '+between(ownInstallationSql,`'${from}','`,"');",'z04c_own_installation_new')]
})()
// The transport check stands before one exact comment line in this owner.
const transportEdit=(()=>{
 const anchor=between(transportSql,"require_v1(m.company_id,m.id);'\n   ELSE '","' END;",'z04c_transport_anchor').replaceAll("''","'")
 return[anchor,between(transportSql,"EXECUTE replace(body,anchor,'","'||anchor)",'z04c_transport_check').replaceAll("''","'")+anchor]
})()
// The production receipt migration's own edits of this owner (target position 3).
const receiptEdits=[4,5,6,7].map(n=>[between(receiptSql,`(${n},3,$old${n}$`,`$old${n}$`,`z04c_receipt_old_${n}`),between(receiptSql,`$old${n}$,$new${n}$`,`$new${n}$`,`z04c_receipt_new_${n}`)])
// Remove the later edits from the capture, newest first. Every intermediate
// body must have the hash that the migrations themselves require or produce.
function compensationBody(captured){
 assert.equal(hash(captured),transportOwner,'z04c_unknown_captured_owner')
 let body=once(captured,transportEdit[1],transportEdit[0],'z04c_transport_edit')
 assert.equal(hash(body),ownInstallationOwner,'z04c_own_installation_body_required')
 body=once(body,ownInstallationEdit[1],ownInstallationEdit[0],'z04c_own_installation_edit')
 assert.equal(hash(body),lateLinkOwner,'z04c_late_link_body_required')
 body=once(body,lateLinkEdit[1],lateLinkEdit[0],'z04c_late_link_edit')
 assert.equal(hash(body),cancellationOwner,'z04c_cancellation_body_required')
 body=once(body,between(cancellationSql,'updated:=replace(src,registration,$r$','$r$||registration','z04c_registration'),'','z04c_registration_edit')
 body=once(body,between(cancellationSql,'updated:=replace(updated,missing,$c$','$c$||missing','z04c_missing'),'','z04c_missing_edit')
 assert.equal(hash(body),scopeOwner,'z04c_scope_body_required')
 body=once(body,between(scopeSql,'revised:=replace(original,needle,$a$','$a$||needle','z04c_scope'),'','z04c_scope_edit')
 assert.equal(hash(body),receiptOwner,'z04c_receipt_body_required')
 for(const [before,after] of receiptEdits.toReversed()){
  // One edit only removed a block; it stood right after the ground was read.
  const ground="   SELECT * INTO ground FROM gridex_received_sources.regulated_supply_ground_versions WHERE id=ids[1] FOR SHARE;\n"
  body=after===''?once(body,ground,ground+before,'z04c_receipt_removed_block'):once(body,after,before,'z04c_receipt_edit')
 }
 assert.equal(hash(body),compensationOwner,'z04c_compensation_body_required')
 return body
}
// Fixed synthetic identities.
const COMPANY=id(1),ACTOR=id(2),FOREIGN_ACTOR=id(3),SUPPLIER='12345',DSO='54321',FOREIGN_DSO='99999'
const CUSTOMER=id(90),POINT_ROW=id(91),DECOY_CUSTOMER=id(92),DECOY_POINT_ROW=id(93)
const P='735123456789012345',DECOY_P='735123456789012346'
const ORIGINAL=id(201),CONFIRMATION=id(202),DECOY_ORIGINAL=id(211),DECOY_CONFIRMATION=id(212)
const SWITCH=id(300),DECOY_SWITCH=id(301),PERIOD=id(400),DECOY_PERIOD=id(401)
const minute=days=>{const d=new Date(Date.now()+days*86400000);return d.toISOString().slice(0,10).replaceAll('-','')+'0000'}
const START=minute(30),PAST_START=minute(-2)
function wire({code='Z04',sender=DSO,receiver=SUPPLIER,point=P,reason='Z24',li='LI-A',customer='CA',start=START}={}){
 const body=[`BGM+${code}+DOC-${code}-${li}+9`,`NAD+FR+${sender}:160:SVK`,`NAD+DO+${receiver}:160:SVK`,`LIN+1++${point}:::9`,'CCI++Z13',`CAV+${reason}`,`RFF+LI:${li}`,'RFF+Z05:TES',`NAD+UD+${customer}:SE1:260`,`DTM+92:${start}:203`]
 return ["UNB+UNOC:3+"+sender+":14+"+receiver+":14+261018:1200+I++23-DDQ-PRODAT","UNH+M+PRODAT:D:97A:UN:E2SE6A",...body,`UNT+${body.length+2}+M`,"UNZ+1+I"].join("'")+"'"
}
const call=(source,cohort=[ORIGINAL],actor=ACTOR)=>db.query('select gridex_received_sources.other_supply_scope_effect_v1($1,$2,$3,$4,$5,$6) v',[COMPANY,source.id,actor,source.scope,cohort,source.canonical]).then(r=>r.rows[0].v)
const effects=()=>db.query(`select jsonb_build_object(
 'periods',(select coalesce(jsonb_agg(to_jsonb(p) order by id),'[]'::jsonb) from public.customer_supply_periods p),
 'switches',(select coalesce(jsonb_agg(to_jsonb(s) order by id),'[]'::jsonb) from public.supplier_switch_requests s),
 'originals',(select coalesce(jsonb_agg(to_jsonb(m) order by id),'[]'::jsonb) from public.ediel_messages m where direction='outbound'),
 'transitions',(select coalesce(jsonb_agg(to_jsonb(t) order by source_message_id),'[]'::jsonb) from gridex_received_sources.supply_source_transitions t),
 'receipts',(select coalesce(jsonb_agg(to_jsonb(r) order by id),'[]'::jsonb) from gridex_received_sources.supply_object_effect_receipts r)) state`).then(r=>r.rows[0].state)
const row=(table,key)=>db.query(`select to_jsonb(t) v from ${table} t where id=$1`,[key]).then(r=>r.rows[0]?.v)
let sequence=500
// One genuinely received C per case: own payload hash, own accepted canonical
// assessment and own accepted application object scope from the actual tokens.
async function received(spec={},{direction='inbound',customer=CUSTOMER,point=POINT_ROW}={}){
 const raw=wire(spec),source=id(++sequence),canonical=id(++sequence)
 await db.query("insert into public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,raw_payload,status,message_received_at,customer_id,metering_point_id) values($1,$2,'test',$3,'edifact','PRODAT',$4,$5,'received',now(),$6,$7)",[source,COMPANY,direction,spec.code??'Z04',raw,customer,point])
 const tokens=(await db.query('select gridex_received_sources.closure_wire_tokens_v2($1) v',[raw])).rows[0].v,lin=tokens.find(t=>t.tag==='LIN')
 const scope={messageIndex:0,messageReference:'M',objectId:lin.elements[3][0],identityAgency:lin.elements[3][3],registers:[{segmentIndex:lin.index,lineIndex:0,lineNumber:'1',registerIndex:null,registerPosition:1}]}
 await db.query('insert into gridex_received_sources.validation_assessments values($1,$2,$3,$4,$5,$6,null)',[canonical,source,COMPANY,'test',hash(raw),JSON.stringify({syntaxDecision:'accepted',functionalDecision:'accepted'})])
 await db.query('insert into gridex_received_sources.prodat_application_facets values($1,$2,$3,$4)',[canonical,source,COMPANY,JSON.stringify({headerDecision:'accepted',objects:[{...scope,applicationDecision:'accepted',reasonCodes:[]}]})])
 return {id:source,canonical,scope,raw}
}
async function refused(name,reason,source,options={}){
 const before=await effects(),result=await call(source,options.cohort,options.actor)
 assert.equal(result.applied,false,`${name}: wrong correlation applied a cancellation`)
 assert.equal(result.reason,reason,`${name}: ${JSON.stringify(result)}`)
 assert.deepEqual(await effects(),before,`${name}: refused C mutated business state`)
}
let failures=0,checks=0
const passedChecks=[]
async function check(name,body){await db.exec('begin');try{await body();checks++;passedChecks.push(name);console.log(`PASS ${name}`)}catch(e){failures++;console.error(`FAIL ${name}: ${e.message}`)}finally{await db.exec('rollback')}}
try{
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz,email_confirmed_at timestamptz);
 create table companies(id uuid primary key,status text,is_active bool,legal_name text,org_number text);
 create table user_profiles(id uuid primary key,user_status text);
 create table company_memberships(id uuid default gen_random_uuid(),company_id uuid,user_id uuid,status text,is_active bool,accepted_at timestamptz);
 create table permissions(id uuid primary key default gen_random_uuid(),key text unique,name text,category text,is_active bool);
 create table roles(id uuid primary key,key text,name text,is_active bool);
 create table admin_users(user_id uuid,is_active bool,role text);
 create table user_roles(id uuid primary key default gen_random_uuid(),user_id uuid,company_id uuid,role_id uuid,role text,is_active bool,status text);
 create table role_permissions(id uuid primary key default gen_random_uuid(),role_id uuid,permission_id uuid,permission_key text,effect text);
 create table user_permissions(id uuid primary key default gen_random_uuid(),user_id uuid,company_id uuid,permission_id uuid,permission_key text,is_active bool,status text,effect text);
 create table user_permission_overrides(id uuid primary key default gen_random_uuid(),company_id uuid,user_id uuid,permission_key text,effect text,valid_from timestamptz,valid_to timestamptz,is_active bool);
 create table tenant_actor_identifiers(id uuid primary key,company_id uuid,environment text,actor_id uuid,identifier_type text,identifier_value text,valid_from timestamptz,valid_to timestamptz);
 create table tenant_actor_roles(id uuid primary key,company_id uuid,environment text,actor_id uuid,role_code text,valid_from timestamptz,valid_to timestamptz);
 create table tenant_ediel_profiles(id uuid primary key,company_id uuid,environment text,market text,is_enabled bool,valid_from timestamptz,valid_to timestamptz);
 create table platform_market_actors(id uuid primary key,name text,status text,org_number text,legal_name text,country_code text default 'SE',not_seen_in_latest_import bool not null default false);
 create table platform_actor_identifiers(id uuid primary key,actor_id uuid,identifier_type text,identifier_value text,is_verified bool,valid_from date,valid_to date,metadata jsonb not null default '{}');
 create table platform_actor_roles(id uuid primary key,actor_id uuid,actor_role text,is_active bool,metadata jsonb not null default '{}');
 -- No national registry file has been approved in this finite database.
 create schema gridex_registry_import;create table gridex_registry_import.electricity_sources(plan_id uuid,file_time timestamptz);create table gridex_registry_import.publication_plans(id uuid,publication jsonb);
 create schema gridex_requested_changes;create schema gridex_received_sources;create schema gridex_ai_processing;create schema gridex_ai_purpose_sources;create schema gridex_ediel_ack_replay;create schema gridex_regulated_supply;create schema gridex_network_registry_sources;create schema gridex_ediel_transport;
 create function gridex_ediel_ack_replay.lock_current_graph_v2() returns void language plpgsql as $$begin null;end$$;
 create function gridex_regulated_supply.ground_current_v1(uuid,uuid,uuid,timestamptz) returns boolean language plpgsql as $$begin raise exception 'out_of_scope_regulated_ground_port_called';end$$;
 -- Declared current network registry owner output port (finite, synthetic).
 create table gridex_network_registry_sources.synthetic_current(company_id uuid,network_ediel_id text,environment text,status text,basis_company text,basis_environment text,basis_network text);
 create function gridex_network_registry_sources.network_for_company_v1(c uuid,network_id text,env text) returns jsonb language sql stable as $$select coalesce((select jsonb_build_object('status',s.status,'basis',jsonb_build_object('companyId',s.basis_company,'environment',s.basis_environment,'networkEdielId',s.basis_network)) from gridex_network_registry_sources.synthetic_current s where s.company_id=c and s.network_ediel_id=network_id and s.environment=env),jsonb_build_object('status','held'))$$;
 create table public.ediel_messages(id uuid primary key,company_id uuid,environment text,direction text,message_standard text,message_family text,message_code text,raw_payload text,status text,message_sent_at timestamptz,message_received_at timestamptz,immutable_rendered_at timestamptz,immutable_payload_hash text,customer_id uuid,metering_point_id uuid,created_at timestamptz default now());
 create table public.customer_supply_periods(id uuid primary key,company_id uuid,customer_id uuid,metering_point_id uuid,contract_id uuid,customer_contract_id uuid,start_date date,actual_start_date date,end_date date,market_start_at timestamptz,market_end_at timestamptz,source text,source_process text,source_message_id uuid,source_end_message_id uuid,source_switch_request_id uuid,status text,market_state_version bigint,metadata jsonb,updated_at timestamptz default now());
 create table public.supplier_switch_requests(id uuid primary key,company_id uuid,customer_id uuid,metering_point_id uuid,site_id uuid,customer_site_id uuid,contract_id uuid,customer_contract_id uuid,outbound_z03_message_id uuid,inbound_z04_message_id uuid,rff_li_reference text,status text,lifecycle_blocked bool,confirmed_start_date date,updated_at timestamptz,updated_by uuid,completed_at timestamptz);
 create table public.metering_points(id uuid primary key,company_id uuid,customer_id uuid,site_id uuid,ediel_metering_point_id text,grid_owner_ediel_id text,grid_area_code text,product_direction text);
 create table public.customers(id uuid primary key,company_id uuid,org_number text,personal_number text);
 create table gridex_received_sources.supply_source_transitions(source_message_id uuid primary key,company_id uuid,payload_hash text,source_code text,source_objects jsonb,previous_states jsonb,resulting_states jsonb,qualified_switch_ids uuid[],actor_user_id uuid);
 create table gridex_received_sources.validation_assessments(id uuid primary key,source_message_id uuid,company_id uuid,environment text,source_payload_hash text,facts_text text,previous_assessment_id uuid);
 create table gridex_received_sources.prodat_application_facets(assessment_id uuid,source_message_id uuid,company_id uuid,application_facts_text text);
 create table gridex_received_sources.regulated_supply_ground_versions(id uuid,company_id uuid,legal_actor_id uuid);
 create table gridex_received_sources.supply_object_effect_receipts(id uuid,source_message_id uuid,company_id uuid,environment text,payload_hash text,effect_text text,effect_hash text,object_scope jsonb);
 -- Own confirmation/activation receipts the executed-start compensation branch binds.
 create table gridex_received_sources.normal_switch_confirmations(source_message_id uuid,period_id uuid,company_id uuid,switch_id uuid,original_message_id uuid,original_payload_hash text,market_start_at timestamptz);
 create table gridex_received_sources.normal_supply_activations(period_id uuid,company_id uuid,source_message_id uuid);
 -- Declared provider-acceptance journal port (the real journal is native-only).
 create table gridex_ediel_transport.synthetic_provider_acceptances(message_id uuid primary key);
 create function gridex_ediel_transport.accepted_source_basis_v1(p_message public.ediel_messages) returns jsonb language sql stable as $$select jsonb_build_object('messageId',a.message_id) from gridex_ediel_transport.synthetic_provider_acceptances a where a.message_id=p_message.id$$;
 `)
 for(const name of ['public.gridex_normalize_platform_role','public.gridex_get_user_permissions_in_company','public.gridex_actor_has_company_permission','gridex_requested_changes.scoped_permission_v1','gridex_requested_changes.actor_v1','gridex_requested_changes.receipt_hmac_sha256_v1','gridex_ai_processing.native_profile_v1','gridex_ai_purpose_sources.legal_scope_v1','gridex_received_sources.permission_transition_immutable_v1'])await db.exec(actual(name))
 // Canonical facets are a finite source port, not a canonical-runtime approval.
 await db.exec(`create function gridex_received_sources.require_prodat_application_objects_v1(c uuid,source_id uuid) returns jsonb language plpgsql as $$declare f jsonb;begin select application_facts_text::jsonb||jsonb_build_object('assessmentId',assessment_id) into f from gridex_received_sources.prodat_application_facets where company_id=c and source_message_id=source_id;if f is null then raise exception 'declared_application_fixture_required';end if;return f;end$$;`)
 await db.exec('CREATE SCHEMA IF NOT EXISTS gridex_utilts_binding;CREATE SCHEMA IF NOT EXISTS gridex_ack_authority');await db.exec(actual('gridex_utilts_binding.wire_tokens_by_split_v1'))
 for(const name of ['gridex_received_sources.wire_tokens_bounded_v1','gridex_received_sources.closure_wire_tokens_v2','gridex_received_sources.supply_wire_v1','gridex_received_sources.normal_switch_wire_v1','gridex_received_sources.received_prodat_spacing_v1','gridex_received_sources.permission_date_v1','gridex_received_sources.permission_time_v1','gridex_received_sources.prodat_application_object_accepted_v1','gridex_received_sources.require_supply_scope_admission_v1','gridex_received_sources.supply_wire_for_scope_v1','gridex_received_sources.supply_wire_for_period_receipt_v1','gridex_received_sources.sent_source_is_current_v1','gridex_utilts_binding.wire_tokens_v1','gridex_received_sources.z02_readable_wire_v1','gridex_ack_authority.wire_v1','gridex_received_sources.prodat_sender_transport_v1','gridex_received_sources.other_supply_scope_effect_v1'])await db.exec(actual(name))
 // The capture ends after four later migrations. Go back to the compensation
 // body, then run them forward: the receipt and late ground edits here and the
 // two others as the complete, unchanged migration files. The result must be the captured body.
 const ownerId="'gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)'::regprocedure"
 const owner=async()=>(await db.query(`select p.prosrc,pg_get_functiondef(p.oid) d,to_jsonb(p)-'prosrc' m from pg_proc p where p.oid=${ownerId}`)).rows[0]
 const captured=await owner(),compensated=compensationBody(captured.prosrc)
 await db.exec(captured.d.replace(captured.prosrc,()=>compensated))
 if(!originalControl){
  const receipt=receiptEdits.reduce((body,[before,after])=>once(body,before,after,'z04c_receipt_forward_edit'),compensated)
  assert.equal(hash(receipt),receiptOwner)
  await db.exec(captured.d.replace(captured.prosrc,()=>receipt))
  await db.exec(scopeSql)
  // The graph lock is the same declared no-op as above; the receipt table is the captured one.
  await db.exec(`create function gridex_regulated_supply.lock_graph_v1() returns void language plpgsql as $$begin null;end$$;`)
  const tableAt=schema.indexOf('CREATE TABLE gridex_received_sources.supply_reception_receipts (');assert.ok(tableAt>=0)
  await db.exec(schema.slice(tableAt,schema.indexOf('\n);',tableAt)+3))
  await db.exec(cancellationSql)
  const cancelled=(await owner()).prosrc
  assert.equal(hash(cancelled),cancellationOwner,'z04c_cancellation_body_required')
  const lateLinked=once(cancelled,lateLinkEdit[0],lateLinkEdit[1],'z04c_late_link_forward_edit')
  const ownInstallation=once(lateLinked,ownInstallationEdit[0],ownInstallationEdit[1],'z04c_own_installation_forward_edit')
  assert.equal(hash(ownInstallation),ownInstallationOwner,'z04c_own_installation_body_required')
  await db.exec(captured.d.replace(captured.prosrc,()=>once(ownInstallation,transportEdit[0],transportEdit[1],'z04c_transport_forward_edit')))
  assert.deepEqual(await owner(),captured,'z04c_forward_postimage_must_equal_capture')
 }
 const installed=hash((await db.query("select prosrc from pg_proc where oid='gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)'::regprocedure")).rows[0].prosrc)
 console.log(`CAPTURED prosrc sha256=${installed}`)
 assert.ok(installed===capturedOwner||installed===fixedOwner||installed===compensationOwner||installed===transportOwner,'z04c_unknown_captured_owner')
 const metadata=async()=>(await db.query("select to_jsonb(p)-'prosrc' m from pg_proc p where p.oid='gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)'::regprocedure")).rows[0].m
 const beforeMetadata=await metadata()
 if(installed===capturedOwner){if(!originalControl)await db.exec(readFileSync(forwardPath,'utf8'))}
 else if(originalControl){
  // schema.sql already carries this fix: rebuild the exact predecessor with the
  // migration's own inverse (remove only its two guard texts) for the RED control.
  const forward=readFileSync(forwardPath,'utf8'),guard=name=>{const m=forward.match(new RegExp(` ${name} CONSTANT text:=\\$guard\\$([\\s\\S]*?)\\$guard\\$;`));assert.ok(m,`z04c_${name}_text_required`);return m[1]}
  const current=(await db.query("select prosrc,pg_get_functiondef(oid) d from pg_proc where oid='gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)'::regprocedure")).rows[0]
  // A compensation postimage is first reduced by that migration's own inverse.
  let source=current.prosrc
  if(installed===compensationOwner){
   const later=readFileSync(compensationPath,'utf8'),part=(name,tag)=>{const m=later.match(new RegExp(` ${name} CONSTANT text:=\\$${tag}\\$([\\s\\S]*?)\\$${tag}\\$;`));assert.ok(m,`z04c_${name}_text_required`);return m[1]}
   source=source.replace(part('compensation_branch','branch'),'').replace(part('case_apply','apply'),'')
   assert.equal(hash(source),fixedOwner,'z04c_compensation_inverse_required')
  }
  const predecessor=source.replace(guard('z04c_guard'),'').replace(guard('duplicate_guard'),'')
  assert.equal(hash(predecessor),capturedOwner,'z04c_inverse_predecessor_required')
  await db.exec(current.d.replace(current.prosrc,predecessor))
 }
 const effective=hash((await db.query("select prosrc from pg_proc where oid='gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)'::regprocedure")).rows[0].prosrc)
 assert.equal(effective,originalControl?capturedOwner:transportOwner);assert.deepEqual(await metadata(),beforeMetadata)
 console.log(`SOURCE effectiveBodySha256=${effective}; migrationApplication=${originalControl?'skipped_for_original_red_control':'applied_to_captured_predecessor'}`)
 await db.exec(`insert into companies values('${COMPANY}','active',true,'SYNTHETIC LEGAL COMPANY','5590000000');insert into auth.users(id,email_confirmed_at) values('${ACTOR}',now()),('${FOREIGN_ACTOR}',now());insert into user_profiles values('${ACTOR}','active'),('${FOREIGN_ACTOR}','active');
 insert into company_memberships(company_id,user_id,status,is_active,accepted_at) values('${COMPANY}','${ACTOR}','active',true,now());
 insert into tenant_actor_identifiers values('${id(4)}','${COMPANY}','test','${id(5)}','EdielId','${SUPPLIER}','2020-01-01',null);insert into tenant_actor_roles values('${id(6)}','${COMPANY}','test','${id(5)}','electricity_supplier','2020-01-01',null);insert into tenant_ediel_profiles values('${id(7)}','${COMPANY}','test','electricity',true,'2020-01-01',null);
 insert into gridex_network_registry_sources.synthetic_current values('${COMPANY}','${DSO}','test','authorized','${COMPANY}','test','${DSO}'),
  -- A genuinely registered other grid owner: its C fails correlation, not authority.
  ('${COMPANY}','${FOREIGN_DSO}','test','authorized','${COMPANY}','test','${FOREIGN_DSO}');`)
 for(const key of ['communication.write','communication.read','customers.read','customers.write','contracts.read','contracts.write','metering.write'])await db.exec(`insert into permissions(key,name,is_active) values('${key}','SYNTHETIC',true) on conflict(key) do nothing`)
 // The foreign actor holds permissions but no membership in this company.
 await db.exec(`insert into user_permissions(user_id,company_id,permission_id,permission_key,is_active,status,effect) select u.id,'${COMPANY}',p.id,p.key,true,'active','allow' from auth.users u cross join permissions p`)
 // Two sent, provider-accepted own Z03 originals, each with a confirmed future period.
 const original=async(message,spec,customer,point)=>{const raw=wire({code:'Z03',sender:SUPPLIER,receiver:DSO,reason:'Z22',...spec});await db.query("insert into public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,raw_payload,status,message_sent_at,immutable_rendered_at,immutable_payload_hash,customer_id,metering_point_id) values($1,$2,'test','outbound','edifact','PRODAT','Z03',$3,'sent',now()-interval '3 days',now()-interval '3 days',$4,$5,$6)",[message,COMPANY,raw,hash(raw),customer,point]);await db.query('insert into gridex_ediel_transport.synthetic_provider_acceptances values($1)',[message])}
 await original(ORIGINAL,{},CUSTOMER,POINT_ROW)
 await original(DECOY_ORIGINAL,{point:DECOY_P,li:'LI-B',customer:'CB'},DECOY_CUSTOMER,DECOY_POINT_ROW)
 const startDate=(await db.query('select gridex_received_sources.permission_date_v1($1) d,gridex_received_sources.permission_time_v1($1) t',[START])).rows[0]
 await db.query(`insert into public.supplier_switch_requests(id,company_id,customer_id,metering_point_id,outbound_z03_message_id,inbound_z04_message_id,rff_li_reference,status,confirmed_start_date) values
  ($1,$2,$3,$4,$5,$6,'LI-A','accepted',$11),($7,$2,$8,$9,$10,$12,'LI-B','accepted',$11)`,[SWITCH,COMPANY,CUSTOMER,POINT_ROW,ORIGINAL,CONFIRMATION,DECOY_SWITCH,DECOY_CUSTOMER,DECOY_POINT_ROW,DECOY_ORIGINAL,startDate.d,DECOY_CONFIRMATION])
 await db.query(`insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,market_start_at,source,source_message_id,source_switch_request_id,status,market_state_version,metadata) values
  ($1,$2,$3,$4,$5,$6,'ediel_qualified_source',$7,$8,'confirmed_by_grid_owner',1,'{}'),($9,$2,$10,$11,$5,$6,'ediel_qualified_source',$12,$13,'confirmed_by_grid_owner',1,'{}')`,[PERIOD,COMPANY,CUSTOMER,POINT_ROW,startDate.d,startDate.t,CONFIRMATION,SWITCH,DECOY_PERIOD,DECOY_CUSTOMER,DECOY_POINT_ROW,DECOY_CONFIRMATION,DECOY_SWITCH])
 const baseline=await effects()

 await check('exact C cancels only the right confirmed future period and its switch; decoy untouched',async()=>{
  const c=await received(),decoyPeriod=await row('public.customer_supply_periods',DECOY_PERIOD),decoySwitch=await row('public.supplier_switch_requests',DECOY_SWITCH),before=await row('public.customer_supply_periods',PERIOD)
  const result=await call(c)
  assert.equal(result.applied,true,JSON.stringify(result))
  assert.deepEqual(result.plans.map(p=>[p.kind,p.periodId,p.switchId]),[['cancel_start',PERIOD,SWITCH]])
  assert.deepEqual(result.previousStates.map(s=>s.id),[PERIOD]);assert.deepEqual(result.previousSwitches.map(s=>s.id),[SWITCH])
  const period=await row('public.customer_supply_periods',PERIOD),sw=await row('public.supplier_switch_requests',SWITCH)
  assert.equal(period.status,'cancelled');assert.equal(period.market_state_version,before.market_state_version+1)
  assert.equal(period.metadata.startCancellationSource,c.id);assert.equal(period.start_date,before.start_date);assert.equal(period.source_message_id,CONFIRMATION)
  assert.equal(sw.status,'cancelled_before_start');assert.equal(sw.inbound_z04_message_id,c.id);assert.notEqual(sw.completed_at,null)
  assert.deepEqual(result.periods.map(p=>[p.id,p.status]),[[PERIOD,'cancelled']])
  assert.deepEqual(await row('public.customer_supply_periods',DECOY_PERIOD),decoyPeriod);assert.deepEqual(await row('public.supplier_switch_requests',DECOY_SWITCH),decoySwitch)
  assert.deepEqual((await effects()).originals,baseline.originals)
  assert.equal((await db.query('select count(*)::int n from public.customer_supply_periods')).rows[0].n,2,'a cancellation must not create a period')
 })
 await check('replay of the committed C is idempotent and changes nothing',async()=>{
  const c=await received(),first=await call(c)
  assert.equal(first.applied,true)
  const objects=(await db.query('select gridex_received_sources.normal_switch_wire_v1($1) v',[c.raw])).rows[0].v.objects
  // Retained owner receipt as written by the caller (ediel_apply_supply_source_v1).
  await db.query('insert into gridex_received_sources.supply_source_transitions values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[c.id,COMPANY,hash(c.raw),'Z04',JSON.stringify(objects),JSON.stringify(first.previousStates),JSON.stringify(first.periods),[SWITCH],ACTOR])
  const settled=await effects()
  for(let attempt=0;attempt<2;attempt++){const replay=await call(c);assert.equal(replay.applied,true);assert.equal(replay.idempotent,true);assert.deepEqual(replay.periods,first.periods);assert.deepEqual(await effects(),settled)}
 })
 await check('a different payload under a retained source receipt is a replay conflict',async()=>{
  const c=await received()
  await db.query('insert into gridex_received_sources.supply_source_transitions values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[c.id,COMPANY,hash(c.raw+'X'),'Z04','[]','[]','[]',[],ACTOR])
  await assert.rejects(call(c),/supply_replay_conflict/)
 })
 await check('C with no confirmation period yet cancels only the switch and creates no period',async()=>{
  await db.exec(`delete from public.customer_supply_periods where id='${PERIOD}'`)
  const c=await received(),result=await call(c)
  assert.equal(result.applied,true);assert.deepEqual(result.plans.map(p=>[p.kind,p.periodId,p.switchId]),[['cancel_start',null,SWITCH]]);assert.deepEqual(result.periods,[])
  assert.equal((await row('public.supplier_switch_requests',SWITCH)).status,'cancelled_before_start')
  assert.equal((await db.query(`select count(*)::int n from public.customer_supply_periods where metering_point_id='${POINT_ROW}'`)).rows[0].n,0)
 })
 // Wrong correlation: every bounded physical key must match the sealed sent original.
 for(const [name,spec] of [['wrong LI',{li:'LI-X'}],['decoy point under own LI',{point:DECOY_P}],['unknown point',{point:'735123456789099999'}],['wrong customer identity',{customer:'CX'}],['wrong start',{start:minute(31)}],['foreign grid-owner sender',{sender:FOREIGN_DSO}],['decoy LI under own point',{li:'LI-B'}]])
  await check(`${name} is z04c_exact_original_unavailable with no mutation`,async()=>refused(name,'z04c_exact_original_unavailable',await received(spec)))
 await check('original with swapped sender/receiver is z04c_exact_original_unavailable',async()=>{
  const swapped=wire({code:'Z03',sender:DSO,receiver:SUPPLIER,reason:'Z22'})
  await db.query('update public.ediel_messages set raw_payload=$2,immutable_payload_hash=$3 where id=$1',[ORIGINAL,swapped,hash(swapped)])
  await refused('swapped original parties','z04c_exact_original_unavailable',await received())
 })
 await check('original L of a different own reason (not Z22/Z23) is not a cancellable original',async()=>{
  const other=wire({code:'Z03',sender:SUPPLIER,receiver:DSO,reason:'Z25'})
  await db.query('update public.ediel_messages set raw_payload=$2,immutable_payload_hash=$3 where id=$1',[ORIGINAL,other,hash(other)])
  await refused('Z25 original','z04c_exact_original_unavailable',await received())
 })
 await check('C before its original is sent is refused without effect; a later explicit re-invocation after the original is sent applies only to that original',async()=>{
  await db.exec(`update public.ediel_messages set status='queued',message_sent_at=null where id='${ORIGINAL}'`)
  const c=await received()
  await refused('unsent original','z04c_exact_original_unavailable',c)
  await db.exec(`update public.ediel_messages set status='sent',message_sent_at=now() where id='${ORIGINAL}'`)
  await db.exec(`delete from gridex_ediel_transport.synthetic_provider_acceptances where message_id='${ORIGINAL}'`)
  await refused('original without provider acceptance','z04c_exact_original_unavailable',c)
  await db.query('insert into gridex_ediel_transport.synthetic_provider_acceptances values($1)',[ORIGINAL])
  const result=await call(c)
  assert.equal(result.applied,true);assert.deepEqual(result.plans.map(p=>[p.periodId,p.switchId]),[[PERIOD,SWITCH]])
  assert.equal((await row('public.customer_supply_periods',DECOY_PERIOD)).status,'confirmed_by_grid_owner')
 })
 await check('original whose sealed bytes changed after sending is not current',async()=>{
  await db.exec(`update public.ediel_messages set immutable_payload_hash=repeat('0',64) where id='${ORIGINAL}'`)
  await refused('rewritten original','z04c_exact_original_unavailable',await received())
 })
 await check('two switches claiming the same original are ambiguous, not arbitrarily chosen',async()=>{
  await db.query(`insert into public.supplier_switch_requests(id,company_id,customer_id,metering_point_id,outbound_z03_message_id,rff_li_reference,status) values($1,$2,$3,$4,$5,'LI-A','accepted')`,[id(302),COMPANY,CUSTOMER,POINT_ROW,ORIGINAL])
  await refused('ambiguous switches','z04c_exact_original_unavailable',await received())
 })
 await check('matched original outside the frozen source cohort is not applied',async()=>refused('cohort','supply_original_cohort_changed',await received(),{cohort:[DECOY_ORIGINAL]}))
 await check('C bound to a foreign customer row is z04c_locked_original_mismatch',async()=>refused('foreign customer row','z04c_locked_original_mismatch',await received({},{customer:DECOY_CUSTOMER})))
 await check('C bound to a foreign metering point row is z04c_locked_original_mismatch',async()=>refused('foreign point row','z04c_locked_original_mismatch',await received({},{point:DECOY_POINT_ROW})))
 await check('original bound to another point than its switch is z04c_locked_original_mismatch',async()=>{
  await db.exec(`update public.ediel_messages set metering_point_id='${DECOY_POINT_ROW}' where id='${ORIGINAL}'`)
  await refused('original/switch point','z04c_locked_original_mismatch',await received())
 })
 await check('two periods tied to the same switch are z04c_conflicting_periods',async()=>{
  await db.query(`insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,status,source_message_id,market_state_version,metadata) values($1,$2,$3,$4,current_date+40,'confirmed_by_grid_owner',$5,1,'{}')`,[id(402),COMPANY,CUSTOMER,POINT_ROW,CONFIRMATION])
  await refused('duplicate period','z04c_conflicting_periods',await received())
 })
 // Already executed effect: never silently cancel; hold for controlled compensation.
 await check('confirmed period whose start has passed (not activated) requires compensation',async()=>{
  const past=(await db.query('select gridex_received_sources.permission_date_v1($1) d,gridex_received_sources.permission_time_v1($1) t',[PAST_START])).rows[0]
  await db.query('update public.customer_supply_periods set start_date=$2,market_start_at=$3 where id=$1',[PERIOD,past.d,past.t])
  const raw=wire({code:'Z03',sender:SUPPLIER,receiver:DSO,reason:'Z22',start:PAST_START});await db.query('update public.ediel_messages set raw_payload=$2,immutable_payload_hash=$3 where id=$1',[ORIGINAL,raw,hash(raw)])
  assert.equal((await row('public.customer_supply_periods',PERIOD)).status,'confirmed_by_grid_owner')
  await refused('passed start','z04c_effect_already_executed_compensation_required',await received({start:PAST_START}))
 })
 await check('activated period requires compensation and is not cancelled',async()=>{
  await db.exec(`update public.customer_supply_periods set status='active',actual_start_date=current_date where id='${PERIOD}'`)
  await refused('active period','z04c_effect_already_executed_compensation_required',await received())
 })
 await check('completed switch requires compensation',async()=>{
  await db.exec(`update public.supplier_switch_requests set status='completed' where id='${SWITCH}'`)
  await refused('completed switch','z04c_effect_already_executed_compensation_required',await received())
 })
 await check('period start differing from the cancelled start requires compensation, not a guess',async()=>{
  await db.exec(`update public.customer_supply_periods set start_date=start_date+1 where id='${PERIOD}'`)
  await refused('start mismatch','z04c_effect_already_executed_compensation_required',await received())
 })
 // Role, direction and actor boundaries.
 await check('wrong direction (outbound C) is refused',async()=>refused('outbound','supply_source_unavailable',await received({},{direction:'outbound'})))
 await check('receiver without a current supplier role is refused',async()=>{
  await db.exec(`update tenant_actor_roles set role_code='energy_service_company' where id='${id(6)}'`)
  await refused('esco receiver','supply_legal_actor_unqualified',await received())
 })
 await check('receiver supplier role expired before reception is refused',async()=>{
  await db.exec(`update tenant_actor_roles set valid_to=now()-interval '1 day' where id='${id(6)}'`)
  await refused('expired role','supply_legal_actor_unqualified',await received())
 })
 await check('C addressed to a foreign receiver is refused',async()=>refused('foreign receiver','supply_legal_actor_unqualified',await received({receiver:'77777'})))
 await check('foreign execution actor without membership is refused',async()=>refused('foreign actor','supply_execution_actor_unqualified',await received(),{actor:FOREIGN_ACTOR}))
 await check('actor with metering.write denied is refused',async()=>{
  await db.exec(`insert into user_permission_overrides(user_id,company_id,permission_key,effect,valid_from,valid_to,is_active) values('${ACTOR}','${COMPANY}','metering.write','deny',now()-interval '1 day',now()+interval '1 day',true)`)
  await refused('metering deny','supply_execution_actor_unqualified',await received())
 })
 await check('C without accepted canonical function is refused',async()=>{
  const c=await received()
  await db.query("update gridex_received_sources.validation_assessments set facts_text=$2 where id=$1",[c.canonical,JSON.stringify({syntaxDecision:'accepted',functionalDecision:'rejected'})])
  const before=await effects()
  await db.exec('savepoint unaccepted')
  await assert.rejects(call(c),/supply_own_canonical_application_and_function_required/)
  await db.exec('rollback to savepoint unaccepted')
  assert.deepEqual(await effects(),before)
 })
 // Current sender registry (fix 20261018100000): first Z04/C needs today's sender authority.
 await check('Z04C from a sender without current network registry authority is held with no mutation',async()=>{
  await db.exec(`update gridex_network_registry_sources.synthetic_current set status='held'`)
  await refused('held registry','z04c_current_sender_network_registry_required',await received())
 })
 for(const [field,value] of [['basis_company',id(99)],['basis_environment','production'],['basis_network',FOREIGN_DSO]])
  await check(`Z04C with registry output ${field} mismatch is held with no mutation`,async()=>{
   await db.exec(`update gridex_network_registry_sources.synthetic_current set ${field}='${value}' where network_ediel_id='${DSO}'`)
   await refused(field,'z04c_current_sender_network_registry_required',await received())
  })
 await check('Z05C keeps its own exact current-sender reason',async()=>{
  await db.exec(`update gridex_network_registry_sources.synthetic_current set status='held'`)
  await refused('z05c held registry','z05c_current_sender_network_registry_required',await received({code:'Z05'}))
 })
 await check('replay of an applied Z04C keeps its recorded truth after sender authority is withdrawn',async()=>{
  const c=await received(),first=await call(c);assert.equal(first.applied,true)
  const objects=(await db.query('select gridex_received_sources.normal_switch_wire_v1($1) v',[c.raw])).rows[0].v.objects
  await db.query('insert into gridex_received_sources.supply_source_transitions values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[c.id,COMPANY,hash(c.raw),'Z04',JSON.stringify(objects),JSON.stringify(first.previousStates),JSON.stringify(first.periods),[SWITCH],ACTOR])
  await db.exec(`update gridex_network_registry_sources.synthetic_current set status='held'`)
  const settled=await effects(),replay=await call(c)
  assert.equal(replay.applied,true);assert.equal(replay.idempotent,true);assert.deepEqual(await effects(),settled)
 })
 // A second distinct C cannot re-apply or be misreported as compensation.
 for(const linked of [true,false])await check(`second distinct C after an applied C is z04c_start_already_cancelled (period ${linked?'linked by switch':'linked only by confirmation'})`,async()=>{
  if(!linked)await db.exec(`update public.customer_supply_periods set source_switch_request_id=null where id='${PERIOD}'`)
  const c1=await received(),first=await call(c1);assert.equal(first.applied,true)
  assert.deepEqual(first.plans.map(p=>[p.kind,p.periodId]),[['cancel_start',PERIOD]])
  const objects=(await db.query('select gridex_received_sources.normal_switch_wire_v1($1) v',[c1.raw])).rows[0].v.objects
  await db.query('insert into gridex_received_sources.supply_source_transitions values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[c1.id,COMPANY,hash(c1.raw),'Z04',JSON.stringify(objects),JSON.stringify(first.previousStates),JSON.stringify(first.periods),[SWITCH],ACTOR])
  await refused('second distinct C','z04c_start_already_cancelled',await received())
  const sw=await row('public.supplier_switch_requests',SWITCH)
  assert.equal(sw.inbound_z04_message_id,c1.id);assert.equal(sw.status,'cancelled_before_start')
 })
 assert.deepEqual(await effects(),baseline,'every case rolled back to the shared baseline')
 console.log(`RESULT ${checks} PASS ${failures} FAIL; actual SQL component only, synthetic tenant/canonical/provider ports, NOT native/Supabase/public entrypoint or ACK proof`)
 console.log(`Z04C correlation own SQL: ${checks+failures} cases ${failures?'FAIL':'PASS'}; ${checks} passed, ${failures} failed`)
 console.log('EDIEL_Z04C_CORRELATION_RESULT '+JSON.stringify({checks:passedChecks,failures,capturedPredecessorSha256:hash(captured.prosrc),effectiveBodySha256:effective,originalControl,proofLimits:{native:'NOT_EXERCISED',publicSupplyEntrypoint:'NOT_EXERCISED',ack:'NOT_EXERCISED',concurrency:'NOT_EXERCISED',rls:'NOT_EXERCISED',canonicalAdmission:'FINITE_DECLARED_FACET',providerAcceptance:'FINITE_DECLARED_JOURNAL',networkRegistryOwner:'FINITE_DECLARED_OUTPUT_PORT',globalGraphLock:'FINITE_NO_OP',transitionWriter:'SYNTHETIC_RETAINED_RECEIPT'}}))
 process.exitCode=failures?1:0
}catch(error){console.error('SETUP OR EXECUTION ERROR',JSON.stringify({message:error.message,code:error.code,where:error.where}));process.exitCode=2}finally{await db.close()}
