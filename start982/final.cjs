'use strict'
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const expected=fs.readFileSync('../z03907/files.sha256','utf8')
const sha=s=>crypto.createHash('sha256').update(s).digest('hex')
assert.equal(sha(expected),'9bf77da3950437885a25d017a83eb36e04ee1dd2df842813e971303ff89b9f6a')
for(const n of ['proof2.cjs','base.sql','subject.sql','compare.sql','attempts.sql'])
 assert.ok(expected.includes(sha(fs.readFileSync(n==='proof2.cjs'?'../z03907/'+n:n))+'  '+n+'\n'))
const {PGlite}=require('../mail889/node_modules/@electric-sql/pglite')
const file=(path,hash)=>{
 const data=fs.readFileSync(path,'utf8')
 assert.equal(sha(data),hash)
 return data
}
const base='/tmp/gridex-bild536/supabase/'
const schema=fs.readFileSync(0,'utf8')
assert.equal(sha(schema),'483deb67a66844685d03335a2b7177dbf2fbeacf264a4d220c087283558ffd4c')
const z03=file(base+'migrations/20270120679209_first_z03_owner_consent.sql','129968c6fb2006bddaf1086614c3d6c7a94277082ed8b6dd8e7f70ddf688da34')
const mail=file('../mail901/supabase/migrations/20270120679255_first_mail_gate.sql','c94102dbb9bedaa003393bbbbac22a09552b9bb14d4ccd9d29ee8a0df885e5b9')
const prior=file('/tmp/gridex-maintenance870/supabase/migrations/20270120679264_registry_previous_recipients.sql','714d5210652caa8c6875c741272f8a338219bc88b91190f065c316fea9e40227')
const db=new PGlite()
const exec=s=>db.exec(s)
const value=async s=> (await db.query('select '+s+' as v')).rows[0].v
const count=t=>value('(select count(*)::int from '+t+')')
const role=async(r,action)=>{
 await exec('set role '+r)
 try{return await action()}finally{await exec('reset role')}
}
const auth=fn=>role('authenticated',fn)
const service=fn=>role('service_role',fn)
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const id=n=>"'"+uid(n)+"'"
const declarations=(start,end)=>{
 const pos=schema.indexOf(start),finish=schema.indexOf(end,pos+start.length)
 assert.ok(pos>0&&finish>pos,start)
 return schema.slice(pos,finish+end.length)
}
const extract=(name)=>{
 const start='CREATE FUNCTION '+name+'('
 const d=schema.slice(schema.indexOf(start),schema.indexOf(start)+1800).match(/AS (\$[a-zA-Z0-9_]*\$)/)
 assert.ok(d,name)
 return declarations(start,d[1]+';')
}
const tags=['calculated_earliest_start_date','expected_start_at','start_date_source','contract_version','signed_version','terms_version','terms_signed_version','status','signed_at','signature_snapshot','signature_snapshot_sha256','starts_at','ends_at','requested_start_date','requested_start_mode','withdrawal_requested_at','ended_at','contract_product_version_id','contract_publication_version_id','price_plan_version_id','legal_bundle_version_id','contract_price_snapshot_id','tenant_communication_snapshot_sha256','contract_number','offer_reference','customer_number','document_sha256']
const cols=declarations("CREATE TABLE public.customer_contracts (","\n);").split('\n')
const extra=tags.map(k=>{
 const f=cols.find(l=>l.startsWith("    "+k+" "))
 assert.ok(f,k)
 return f.trim().replace(/,$/,'')
})
assert.ok(extra.includes("contract_version text DEFAULT 'v1'::text NOT NULL"))
assert.ok(extra.includes("signature_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL"))
assert.ok(extra.includes("signed_version text"))
const activeSrc=extract("public.gridex_finalize_signature_before_new_business_v1")
const webSrc=extract("public.gridex_finalize_website_before_new_business_v1")
const onlineExpr=activeSrc.slice(activeSrc.indexOf("v_signature:=jsonb_build_object(\n    'schema','gridex_online_contract_signature_v2'"),activeSrc.indexOf('v_signature_hash:=encode(extensions.digest(convert_to(v_signature::text,'))
assert.ok(onlineExpr.startsWith("v_signature:=jsonb_build_object(")&&onlineExpr.includes('accepted_order'))
const appVersion=activeSrc.match(/signed_version=(coalesce\(terms_version,contract_version,'v1'\))/)[1]
const webVersion=webSrc.match(/,signed_version=(contract_version),/)[1]
assert.ok(activeSrc.includes("v_signature_hash:=encode(extensions.digest(convert_to(v_signature::text,'UTF8'),'sha256'),'hex')"))
assert.ok(webSrc.includes("extensions.digest(convert_to(p_signature_snapshot::text,'UTF8'),'sha256')"))
assert.ok(schema.includes("ct.signature_snapshot_sha256 IS DISTINCT FROM encode(sha256(convert_to(sig::text,'UTF8')),'hex')"))
const appFixture=`
create function fixture916(v_contract public.customer_contracts,v_accepted_at timestamptz) returns jsonb language plpgsql as $$
declare v_customer record;v_request record;v_price record;v_signature jsonb;
v_legal_versions jsonb:='[]';v_poa_snapshot jsonb:=null;
p_signed_ip_hash text:=null;p_signed_user_agent text:='Syntetisk provmiljö';
begin
select c.*,null::text customer_number into v_customer from customers c where c.id=v_contract.customer_id and c.company_id=v_contract.company_id;
select '00000000-0000-4000-8000-000000000910'::uuid as id,'email'::text channel,'offline@example.invalid'::text recipient_email,
jsonb_build_object('accepted_switch_basis',gridex_contract_source_intake.bound_v1(v_contract,'Z03'),
 'accepted_order',jsonb_build_object('payment_obligation',jsonb_build_object('fixture',true))) as metadata into v_request;
select repeat('a',64) snapshot_hash into v_price;
${onlineExpr}
return v_signature;
end $$;
`
const install916=async()=>{
 const b=fs.readFileSync('base.sql','utf8')
 const patch=b.replace('contract_version integer,','').replace("status text default 'draft',signed_at timestamptz,signed_version integer,signature_snapshot_sha256 text,signature_snapshot jsonb",extra.join(',\n'))
 assert.ok(!patch.includes("version integer"))
 await exec(patch)
}

const helpers=['public.gridex_staff_normalize_role_v1','public.gridex_staff_role_profile_v1',
 'public.gridex_normalize_platform_role','public.canonical_actor_is_platform_admin','gridex_ediel_readiness.actor_is_super_admin_v1',
 'gridex_ediel_ack_replay.archive_member_v1','public.gridex_is_current_session_allowed',
 'public.gridex_get_user_permissions_in_company','public.gridex_actor_has_company_permission',
 'gridex_protected_customers.person_v1','gridex_protected_customers.is_protected_v1',
 'public.gridex_require_signature_tenant_email_readiness_v1','public.gridex_assign_withdrawal_uncertain_attempt_v1',
 'public.gridex_email_review_attempt_v1']
const triggers=['customer_contract_signature_requests_email_readiness_tg','assign_withdrawal_uncertain_attempt_before_write',
 'manual_email_review_attempt_before_write','tenant_email_review_attempt_before_write']
const from="'sender@example.invalid'",to="'same@example.invalid'"
function queue(t,n,type='contract.signature_requested'){
 return 'insert into public.tenant_email_outbox(id,company_id,customer_id,email_type,to_email,from_email,subject,html_body) values('+
 [id(t+n),id(t),id(t+3),"'"+type+"'",to,from,"'Example'","'<p>Fixture</p>'"].join(',')+');'
}
const msgDigest=sha(JSON.stringify(['same@example.invalid','sender@example.invalid',null,'Example','<p>Fixture</p>',null]))
function seed(t){
 return [
  "insert into companies values("+id(t)+",true,false,'active','production','{}',false,'{}',now()-interval '1 day',true,true,'live');",
  "insert into company_memberships(id,company_id,user_id,accepted_at,status,is_active,membership_role) values("+[id(t+1),id(t),id(1)].join(',')+",now()-interval '1 hour','active',true,'owner');",
  "insert into ediel_production_state values("+id(t)+",'live',"+id(t+7)+','+id(t+8)+",now()-interval '10 minutes',"+id(1)+");",
  "insert into customers(id,company_id,email,identity_number) values("+[id(t+3),id(t),to,"'synthetic-only'"].join(',')+");",
  "insert into customer_contracts(id,company_id,customer_id,customer_contract_reference,contract_version,energy_direction) values("+
   [id(t+4),id(t),id(t+3),"'A-1'" ,'default',"'consumption'"].join(',')+"),("+[id(t+5),id(t),id(t+3),"'A-2'" ,'default',"'consumption'"].join(',')+");",
  "insert into gridex_tenant_email_dispatch_readiness_v values("+id(t)+",'contract.confirmation_sent',true,true,true,'verified',"+from+");",
  queue(t,11)
 ].join('\n')
}
function bind(t){
 return 'insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,membership_accepted_at,live_approved_at,snapshot_id,readiness_id) select '+
 id(t+2)+',m.company_id,m.id,m.user_id,m.accepted_at,s.first_live_send_approved_at,s.configuration_snapshot_id,s.readiness_check_id from company_memberships m join ediel_production_state s using(company_id) where m.company_id='+id(t)+';'
}
const consent=(t,bind=t+2)=>auth(()=>value('public.gridex_confirm_first_z03_v1('+[id(t),id(bind),id(t+3),id(t+4),'true'].join(',')+')'))
const invite=(t,k=4)=>exec('insert into customer_contract_signature_requests values('+[id(t),id(t+3),id(t+k)].join(',')+');')
const sign=t=>exec("update customer_contracts set status='signed',signed_at=clock_timestamp() where id="+id(t+4))
const point=(t,n)=>[id(t),"'customer_email'",id(t+n)].join(',')
const review=(t,n=12)=>auth(()=>value('public.gridex_review_first_mail_v1('+point(t,n)+')'))
const confirm=(t,proof,n=12)=>auth(()=>value("public.gridex_confirm_first_mail_v1("+point(t,n)+",'"+proof.binding+"','"+proof.basis+"',true)"))
const gate=(t,n)=>service(()=>value("public.gridex_first_mail_transport_v1("+point(t,n)+","+id(t+n+20)+",'"+msgDigest+"',null)"))
const claim=(t,n)=>service(()=>exec("update tenant_email_outbox set status='processing',lock_token="+id(t+n+20)+" where id="+id(t+n)))
const status=t=>auth(()=>value('public.gridex_first_z03_status_v1('+id(t)+')'))
async function triggersInOrder(table,names){
 const {rows}=await db.query("select tgname from pg_trigger where tgrelid=$1::regclass and not tgisinternal and tgenabled='O' and (tgtype&2)=2 and (tgtype&4)=4 order by tgname",[table])
 assert.deepEqual(rows.map(r=>r.tgname),names)
 console.log('before insert',table,names.join(' -> '))
}
async function install(){
 await install916()
 for(const t of ['tenant_email_outbox','manual_email_outbox'])await exec(declarations('CREATE TABLE public.'+t+' (','\n);'))
 for(const h of helpers)await exec(extract(h))
 for(const t of triggers)await exec(declarations('CREATE TRIGGER '+t+' ',';'))
 await exec('grant select,update on tenant_email_outbox,manual_email_outbox to service_role;')
 await exec("set fixture.uid="+id(1)+";set fixture.session="+id(2)+";")
 for(const actor of [1,3]){
  await exec("insert into auth.users(id,email_confirmed_at) values("+id(actor)+",now());insert into auth.sessions values("+id(actor+1)+","+id(actor)+",null);insert into user_profiles values("+id(actor)+",'active',false,null);insert into admin_users values("+id(actor)+",'super_admin',true);")
 }
 await exec("insert into platform_outbound_state values(true,false,'{}');"+seed(100)+seed(200))
 await exec(fs.readFileSync('attempts.sql','utf8'))
 await exec(extract('gridex_ediel_technical_ack.refuse_test_to_real_party_v1'))
 await exec(extract('public.gridex_guard_manual_supplier_transport_entry_v1'))
 const existing=schema.match(/^CREATE TRIGGER ediel_refuse_test_to_real_party .+;$/gm)
 assert.equal(existing.length,2)
 await exec(existing.join('\n'))
 await exec(declarations('CREATE TRIGGER gridex_manual_supplier_transport_first_entry ',';'))
 await exec(prior)
 await exec(z03)
 await exec(mail)
 assert.equal(await count('gridex_first_z03.owner_bindings'),0)
 assert.equal(await count('gridex_first_z03.decisions'),0)
 assert.equal(await count('gridex_first_mail.decisions'),0)
 assert.equal(await count("tenant_email_outbox where status='queued' and first_mail_receipt_stamp is null"),2)
 console.log('79264 -> 79209 -> 79255 SHA-256 verified, synthetic tables and two existing mail rows, helpers',helpers.length,'neither designation nor approval')
 await triggersInOrder('tenant_email_outbox',['assign_withdrawal_uncertain_attempt_before_write','first_mail_customer_insert','tenant_email_review_attempt_before_write'])
 await triggersInOrder('manual_email_outbox',['first_mail_manual_insert','manual_email_review_attempt_before_write'])
 await triggersInOrder('customer_contract_signature_requests',['customer_contract_signature_requests_email_readiness_tg','first_z03_before_signature_request'])
}
async function main(){
 await install()
 await exec(extract('public.gridex_normalize_facility_id'))
 await exec("alter table public.customer_sites add column normalized_facility_id text generated always as (public.gridex_normalize_facility_id(facility_id)) stored;create table public.metering_points(id uuid primary key,site_id uuid,customer_site_id uuid,company_id uuid,customer_id uuid,grid_owner_id uuid,normalized_metering_point_id text,product_direction text default 'consumption',is_test_data boolean default false);")
 await exec(fs.readFileSync('subject.sql','utf8'))
 for(const role of ['authenticated','service_role','anon'])
  assert.equal(await value("has_function_privilege('"+role+"','gridex_first_z03.review_subject_v1(uuid,uuid,uuid,uuid)','execute')"),false)
 // This test-only shim calls the private reader, never a production grant or role.
 await exec('create function public.fixture_review(c uuid,b uuid,u uuid,k uuid) returns text language sql security definer set search_path=pg_catalog as $$ select gridex_first_z03.review_subject_v1(c,b,u,k) $$;revoke all on function public.fixture_review(uuid,uuid,uuid,uuid) from public;grant execute on function public.fixture_review(uuid,uuid,uuid,uuid) to authenticated;')
 const args=(t=100,b=t+2,u=t+3,k=t+4)=>[t,b,u,k].map(id).join(',')
 const read=(...a)=>auth(()=>value("public.fixture_review("+args(...a)+")"))
 const rejected=/first_z03_review_unavailable/
 for(const t of [100,200]){
   await assert.rejects(read(t),rejected)
   await exec(bind(t))
   await assert.rejects(read(t),rejected)
   await exec("insert into customer_sites(id,company_id,customer_id,grid_owner_id,protected_identity,facility_id) values("+[id(t+23),id(t),id(t+3),id(709),'false',"'735999888000000017'"].join(',')+");insert into metering_points(id,site_id,company_id,customer_id,grid_owner_id,normalized_metering_point_id) values("+[id(t+22),id(t+23),id(t),id(t+3),id(709),"'735999888000000017'"].join(',')+"); update customer_contracts set site_id="+id(t+23)+",metering_point_id="+id(t+22)+",requested_start_date='2026-11-01' where company_id="+id(t))
 }
 const a=await read(),b=await read(200)
 assert.match(a,/^[0-9a-f]{64}$/)
 assert.notEqual(a,b);assert.equal(await read(),a)
 assert.notEqual(a,await read(100,102,103,105))
 for(const wrong of [[100,202],[100,102,203],[100,102,103,204],[200,102],[200,202,103]]) await assert.rejects(read(...wrong),rejected)
 for(const [sql,deny] of [
  ["update customer_contracts set requested_start_date='2026-11-15'",false],
  ["update customer_contracts set contract_version='v2'",false],
  ["update customers set identity_number='different-fixture'",false],
  ["update metering_points set normalized_metering_point_id='735999888000000024'",true],
  ["update metering_points set normalized_metering_point_id='735999888000000024';update customer_sites set facility_id='735999888000000024'",false],
  ["update gridex_first_z03.owner_bindings set require_platform_owner=false",true],
  ["update customer_sites set facility_id=null",true],
  ["update metering_points set product_direction='production'",true],
  ["update customer_sites set facility_id='other'",true],
  ["update customer_contracts set customer_contract_reference='A-3'",false],
  ["update customer_contracts set energy_direction='production'",true],
  ["update metering_points set customer_id="+id(203),true],
  ["update metering_points set grid_owner_id="+id(700),true],
  ["update customer_sites set protected_identity=true",true],
  ["update customers set merged_into_customer_id="+id(203),true],
  ["update metering_points set is_test_data=true",true],
  ["update company_memberships set is_active=false",true],
  ["update companies set is_paused=true",true],
  ["update gridex_first_z03.owner_bindings set revoked_at=now()",true],
  ["set fixture.uid="+id(3)+";set fixture.session="+id(4),true],
 ]){
  await exec('begin;'+sql)
  if(deny){await exec("set local role authenticated");await assert.rejects(value("public.fixture_review("+args()+")"),rejected)}else{assert.notEqual(await read(),a)}
  await exec('rollback')
  assert.equal(await read(),a)
 }

 await exec(fs.readFileSync('compare.sql','utf8'))
 for(const role of ['authenticated','service_role','anon'])
  assert.equal(await value("has_function_privilege('"+role+"','gridex_first_z03.confirm_reviewed_v1(uuid,uuid,uuid,uuid,text,boolean)','execute')"),false)
 await exec('create function public.fixture_compare(c uuid,b uuid,u uuid,k uuid,h text,yes boolean) returns boolean language sql security definer set search_path=pg_catalog as $$ select gridex_first_z03.confirm_reviewed_v1(c,b,u,k,h,yes) $$;revoke all on function public.fixture_compare(uuid,uuid,uuid,uuid,text,boolean) from public;grant execute on function public.fixture_compare(uuid,uuid,uuid,uuid,text,boolean) to authenticated;')
 const approval=(proof,yes=true,t=100)=>"public.fixture_compare("+args(t)+",'"+proof+"',"+yes+")"
 await assert.rejects(auth(()=>value(approval(a,false))),/review_required/)
 await assert.rejects(auth(()=>value(approval(''))),/review_required/)
 await assert.rejects(auth(()=>value(approval(a,true,200))),/review_changed/)
 await assert.rejects(auth(()=>value(approval(b))),/review_changed/)
 await exec("begin;update customer_contracts set requested_start_date='2026-11-03';set local role authenticated;")
 await assert.rejects(value(approval(a)),/review_changed/)
 await exec('rollback')
 await exec('begin')
 assert.equal(await auth(()=>value(approval(a))),true)
 assert.equal(await count('gridex_first_z03.decisions'),1)
 assert.equal(await count('gridex_first_mail.decisions'),0)
 await exec('set local role authenticated')
 await assert.rejects(value(approval(a)),rejected)
 await exec('rollback')
 console.log("PASS stale, cross-company, no click, empty proof, changed date, double click, one synthetic Z03 decision rolled back")
 for(const table of ['gridex_first_z03.decisions','gridex_first_z03.receipts','gridex_first_mail.decisions','ediel_outbox','ediel_messages'])assert.equal(await count(table),0)
 console.log('PASS isolated reads, two companies, 5 cross-subject rejections, 5 changed digests and 15 holds; no decisions or sends')
}
const selection={snapshot_schema:'gridex_contract_pricing_v6_selection',source:'internal_customer_contract_selection',base_price_components_snapshot:[{source_type:'spot'}],price_components_snapshot:[],selected_component_references:[],price_option_reference:'test-price',price_area:'SE3',invoice_delivery_method:'email'}
const ts=require('typescript')
const txt=p=>fs.readFileSync(p,'utf8')
function load(name,locals={}){
 const exports={}
 const js=ts.transpileModule(txt(name),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 new Function('exports','require',...Object.keys(locals),js)(exports,
  dep=>dep==='server-only'?{}:dep==='@/lib/time/stockholm'?load('time.ts'):require(dep),...Object.values(locals))
 return exports
}
const {receiptSwitchStart,readSwitchStartBasis}=load('switch.ts')
const {read:parseEarly}=load('readEarly.ts')
const earlyOffer={version:1,text:'Jag begär leverans under ångerfristen.'}
const earlyLog=[]
const {requestedEarlyStart,record}=load('early.ts',{
 hasWithdrawalInformation:key=>key==='withdrawal_right',getNewBusinessWait:async()=>({waiting:null}),
 getEarlyStartOffer:async()=>earlyOffer,recordEarlyStartRequest:async v=>{earlyLog.push(v);return true}
})
const required=['contract_publication_version_id','contract_product_version_id','legal_bundle_version_id','price_plan_version_id','contract_price_snapshot_id']
const copyKeys=[...required,'contract_version','terms_version','starts_at','expected_start_at','requested_start_date','requested_start_mode','start_date_source','calculated_earliest_start_date','offer_reference']
const keyFields=['company_id','customer_id','id','site_id','metering_point_id','energy_direction']
async function collect(){
 const packets=[]
 const mapping={1:100,2:103,4:123,5:122}
 const literal=sql=>sql.replace(/@(\d+)/g,(_,n)=>id(mapping[n]??n))
 await exec('begin')
 try{
  await exec(txt('frozen.sql'))
  await exec(literal(txt('seed.sql')))
  await exec(txt('offer_start.sql'))
  await exec(literal(txt('tables.sql')))
  await exec(txt('original-read.sql'))
  await exec(txt('receipt.sql'))
  await exec('alter table customer_contracts alter column id set default '+id(104))
  for(const mode of ['specific_date','earliest_possible']){
   await exec('savepoint make')
   const day=mode==='specific_date'?'2099-11-01':'2099-11-02'
   const input={status:'draft',signed_at:null,starts_at:day,requested_start_date:day,requested_start_mode:mode,start_date_source:'internal_offer_switch',calculated_earliest_start_date:mode==='specific_date'?null:day}
   const sql=literal('select gridex_create_internal_customer_contract_v1(@1,@2,@6,@4,@5,$1,$2,@3) as v')
   const contract=(await db.query(sql,[selection,input])).rows[0].v.contract
   assert.equal(contract.id,uid(104))
   for(const name of required)assert.ok(contract[name])
   assert.equal(contract.expected_start_at,day)
   assert.equal(contract.contract_version,'v1')
   assert.equal(contract.terms_version,null)
   const doc='Syntetiska villkor för leverans.'
   await db.query("insert into legal_bundle_version_documents values($1,$2,'withdrawal_right','Exempelvillkor','villkor-7',$3,$4,1)",[uid(900),contract.legal_bundle_version_id,sha(doc),doc])
   await exec(literal("insert into customer_contract_signature_requests(id,token_hash,company_id,customer_id,customer_contract_id,expires_at,recipient_email,channel) values(@910,'offline-example',@1,@2,@104,now()+interval '1 day','offline@example.invalid','email');"))
   const receipt=await value("public.gridex_get_customer_contract_signature_receipt_v1('offline-example')")
   const {basis,day:renderDay,mode:renderMode}=receiptSwitchStart(receipt)
   assert.equal(renderDay,day);assert.equal(renderMode,mode)
   assert.equal(receipt.legal_versions.length,1);assert.equal(receipt.legal_versions[0].document_sha256,sha(doc))
   assert.equal(receipt.legal_bundle_version_id,contract.legal_bundle_version_id)
   assert.equal(receipt.request_id,uid(910));assert.equal(receipt.contract_id,contract.id)
   assert.equal(await value("(select count(*)=1 from contract_price_snapshots where snapshot_hash=encode(sha256(convert_to(snapshot_json::text,'UTF8')),'hex'))"),true)
   assert.equal('contract_version' in receipt,false)
   await exec("update legal_bundle_version_documents set rendered_body='Ändrade villkor',template_version='villkor-8',content_sha256=encode(sha256(convert_to('Ändrade villkor','UTF8')),'hex')")
   const changed=await value("public.gridex_get_customer_contract_signature_receipt_v1('offline-example')")
   assert.notDeepEqual(receipt.legal_versions,changed.legal_versions)
   assert.equal(receiptSwitchStart(changed).basis,basis)
   packets.push({receipt,contract,basis,changed})
   await exec('rollback to make;release make')
  }
 }finally{await exec('rollback')}
 console.log('PASS signed-off writer + locked receipt for two deterministic choices, 5 IDs each. OBSERVED legal content change alone keeps the switch-only proof unchanged in synthetic unlocked fixture.')
 return packets
}
async function chain(){
 const packets=await collect()
 await main()
 const add=file('../join904/sql/20270120679286_signed_contract_source_check.sql','579eef51f970ab2115c5ba8e36fbdcf7271bc5964e1e513fc0229acd1f3f98a4')
 await exec(fs.readFileSync('fixtures.sql','utf8'))
 await exec(extract('public.gridex_luhn_valid'))
 await exec(extract('public.gridex_normalize_swedish_identity'))
 const functions=add.slice(add.indexOf('CREATE FUNCTION gridex_contract_source_intake.facts_v1('),add.indexOf('CREATE FUNCTION gridex_contract_source_intake.check_v1('))
 assert.equal(functions.match(/^CREATE FUNCTION /gm).length,2)
 await exec(functions)
 await exec(appFixture)
 assert.equal(await count("customer_contracts where contract_version='v1' and signed_version is null and signature_snapshot='{}' and signature_snapshot_sha256 is null"),4)
 console.log('PASS '+extra.length+' fields from schema 75b659c47. contract_version text v1, signed_version text null, signature_snapshot jsonb {}.')
 
 await exec(fs.readFileSync('chain.sql','utf8'))
 for(const role of ['authenticated','service_role','anon']){
   assert.equal(await value("has_schema_privilege('"+role+"','proof912','usage')"),false)
 }
 // Only fixture-role wrappers can reach this private model.
 await exec(`create function public.fixture_choose(c uuid,b uuid,u uuid,k uuid,h text,yes boolean) returns boolean language sql security definer set search_path=pg_catalog as $$ select proof912.choose(c,b,u,k,h,yes) $$;
 create function public.fixture_see(c uuid,b uuid,u uuid,k uuid) returns text language sql security definer set search_path=pg_catalog as $$ select proof912.review(c,b,u,k) $$;
 revoke all on function public.fixture_choose(uuid,uuid,uuid,uuid,text,boolean),public.fixture_see(uuid,uuid,uuid,uuid) from public;
 grant execute on function public.fixture_choose(uuid,uuid,uuid,uuid,text,boolean),public.fixture_see(uuid,uuid,uuid,uuid) to authenticated;`)
 const baseline=async()=>{
  for(const name of ['proof912.chosen','proof912.signed','proof912.rendered','gridex_first_z03.receipts','gridex_first_z03.origins','gridex_first_z03.first_messages','gridex_first_z03.decisions','gridex_first_mail.decisions','ediel_messages','ediel_outbox','gridex_ediel_transport.attempts','gridex_outbound_dispatch.attempts'])assert.equal(await count(name),0,name)
 }
 await baseline()
 const args=t=>[t,t+2,t+3,t+4].map(id).join(',')
 const target=' where id='+id(104)
 const approve=(subject,yes=true,t=100)=>"set local role authenticated;select public.fixture_choose("+args(t)+",'"+subject+"',"+yes+");reset role"
 const read=t=>auth(()=>value("public.fixture_see("+args(t)+")"))
 const signSQL=(version=appVersion,custom=null,web=false)=>`update customer_contracts r set status='signed',signed_at=v.at,signed_version=${version},signature_snapshot=${custom||'v.sig'},signature_snapshot_sha256=encode(sha256(convert_to(v.sig::text,'UTF8')),'hex') from (select statement_timestamp() as at,${web?"jsonb_build_object('schema','gridex_website_contract_signature_v2','company_id',x.company_id,'customer_id',x.customer_id,'contract_id',x.id,'application_id',"+id(911)+",'switch_basis',gridex_contract_source_intake.bound_v1(x,'Z03'))":"fixture916(x,statement_timestamp())"} sig from customer_contracts x where x.id=${id(104)}) v where r.id=${id(104)}`
 const verifySigned=async(version,web=false)=>{
   const {rows:[r]}=await db.query("select contract_version,signed_version,signature_snapshot::text as snapshot,signature_snapshot_sha256 as hash,signature_snapshot->>'schema' as kind from customer_contracts"+target)
   assert.equal(r.contract_version,version)
   assert.equal(r.signed_version,version)
   assert.equal(r.kind,web?'gridex_website_contract_signature_v2':'gridex_online_contract_signature_v2')
   assert.equal(r.hash,sha(r.snapshot))
   assert.notEqual(r.hash,sha(JSON.stringify(JSON.parse(r.snapshot))))
   assert.match(r.hash,/^[a-f0-9]{64}$/)
 }
 const fixture=fs.readFileSync('origin.sql','utf8')
 const queue="insert into ediel_outbox(company_id,ediel_message_id,status,environment) values("+id(100)+","+id(503)+",'queued','production')"
 const attempt=table=>"insert into "+table+"(id,company_id,message_id,environment,binding) values("+[id(505),id(100),id(503),"'production'",`'{"to":"offline@example.invalid"}'`].join(',')+")"
 const attempts=['gridex_ediel_transport.attempts','gridex_outbound_dispatch.attempts']
 let stopped=0
 async function trial(change,sql,reason){
   await exec('savepoint stage')
   try{
    if(change)await exec(change)
    if(reason){await assert.rejects(exec(sql),reason);stopped++}
    else await exec(sql)
   }catch(e){console.error('stage',change.slice(0,51),sql.slice(0,29));throw e}
   finally{await exec('rollback to stage;release stage')}
 }
 const states=[
 "update customer_contracts set requested_start_date=starts_at+1,starts_at=starts_at+1"+target,
 "update customer_contracts set requested_start_mode='earliest_possible',requested_start_date=null"+target,
 "update customer_contracts set ends_at=starts_at+30"+target,
 "update customer_contracts set contract_version='v2'"+target,
 "update customer_contracts set customer_contract_reference='new'"+target,
 "update metering_points set grid_area_code='TST2';update customer_sites set grid_area_code='TST2'",
 "update metering_points set grid_owner_ediel_id='99989';update customer_sites set grid_owner_ediel_id='99989';update grid_owners set ediel_id='99989'",
 "update grid_owners set id="+id(717)+";update customer_sites set grid_owner_id="+id(717)+";update metering_points set grid_owner_id="+id(717),
 "update grid_owners set is_active=false",
 "update grid_owners set company_id="+id(200),
 "update customer_addresses set city='Annat'",
 "update customer_sites set facility_id='735999888000000024';update metering_points set normalized_metering_point_id='735999888000000024',ediel_metering_point_id='735999888000000024',metering_point_id='735999888000000024'",
 "update customer_sites set facility_id=null",
 "update metering_points set grid_owner_id=null",
 "update metering_points set product_direction='production'",
 "update metering_points set normalized_metering_point_id=null",
 "update metering_points set id="+id(177)+" where id="+id(122)+";update customer_contracts set metering_point_id="+id(177)+target,
 "update gridex_first_z03.owner_bindings set require_platform_owner=false",
 "update company_memberships set is_active=false",
 "update ediel_production_state set configuration_snapshot_id=gen_random_uuid()"
 ]
 // Probe after installing the unmodified model. Nothing here is an application migration.
 const ids=['contract_publication_version_id','contract_product_version_id','price_plan_version_id','legal_bundle_version_id','contract_price_snapshot_id']
 const versions=['terms_version',...ids]
 const business=versions.map((n,i)=>"update customer_contracts set "+n+'='+(i?id(950+i):"'v1'")+target)
 const setVersions="update customer_contracts set "+ids.map((n,i)=>n+"="+id(930+i)).join(',')+target
 await exec('begin')
 try{
   await exec(setVersions)
   await exec(approve(await read(100)))
   for (const change of business)await trial(change,signSQL())
   console.log("BOUNDARY 912 alone does not bind terms_version or the five separate product/offer/price/legal/snapshot fields after decision. Other app guards not run.")
 }finally{await exec('rollback')}
 const rawChain=fs.readFileSync('chain.sql','utf8')
 assert.equal(sha(rawChain),'36c40220593c91af196de0eec87b7fe334915971efcdca6309d9cafc534f8bbd')
 const extended=rawChain.slice(rawChain.indexOf('create function proof912.basis('),rawChain.indexOf('create function proof912.review('))
   .replace('create function','create or replace function')
   .replace('gridex/first-z03/owner/1','gridex/first-z03/owner/2')
   .replace('r.id,r.contract_version,','r.id,r.contract_version,'+versions.map(n=>'r.'+n).join(',')+',')
   .replace('or r.starts_at is null','or '+ids.map(n=>'r.'+n+' is null').join(' or ')+' or r.starts_at is null')
 assert.ok(extended.includes('r.contract_price_snapshot_id is null'))
 await exec(extended)
 await assert.rejects(read(100),/proof_basis_missing/)
 await exec(setVersions)
 await exec(setVersions.replace(id(104),id(204)))
 states.push(...business)
 console.log("PASS isolated 916 requires all five bindings before review. Signing must not generate them later.")

 // Original 916 never accepted a calculated day in requested_start_date.
 const earliest="update customer_contracts set requested_start_mode='earliest_possible',calculated_earliest_start_date=starts_at"+target
 const setup="update customer_contracts set start_date_source='internal_offer_switch',expected_start_at=starts_at"
 await exec(setup)
 await exec('begin')
 try {await exec(earliest);await exec('set local role authenticated');await assert.rejects(value('public.fixture_see('+args(100)+')'),/proof_basis_missing/)}finally{await exec('rollback')}
 const rawPredicate="(r.requested_start_mode='specific_date' and r.requested_start_date=r.starts_at\n       or r.requested_start_mode='earliest_possible' and r.requested_start_date is null)"
 const currentPredicate=`(r.start_date_source='internal_offer_switch' and isfinite(r.starts_at)
       and r.expected_start_at=r.starts_at and r.requested_start_date=r.starts_at
       and ((r.requested_start_mode='specific_date' and r.calculated_earliest_start_date is null)
         or (r.requested_start_mode='earliest_possible' and r.calculated_earliest_start_date=r.starts_at)))`
 const guarded=extended.replace(rawPredicate,currentPredicate)
   .replace('gridex/first-z03/owner/2','gridex/first-z03/owner/3')
   .replace('r.requested_start_mode,r.requested_start_date,','r.start_date_source,r.expected_start_at,r.calculated_earliest_start_date,r.requested_start_mode,r.requested_start_date,')
 assert.ok(guarded.includes(currentPredicate)&&guarded.includes('r.start_date_source,r.expected_start_at,r.calculated_earliest_start_date,'))
 await exec(guarded)
 await exec("alter table companies add column name text;alter table grid_owners add column name text;update companies set name='Provhandel AB';update grid_owners set name='Provnät AB';update customers set customer_reference='customer_'||replace(id::text,'-','');update customer_contracts set customer_contract_reference='contract_'||replace(id::text,'-','')")
 await exec(fs.readFileSync('preview.sql','utf8'))
 for (const role of ['anon','authenticated','service_role']) for(const f of ['before_signature(uuid,uuid,uuid,uuid)','accept_display(uuid,uuid,uuid,uuid,text,boolean)']){
  assert.equal(await value("has_function_privilege('"+role+"','proof912."+f+"','execute')"),false)
 }
 // No browser or service key. Test wrappers only, in a disposable local database.
 await exec(`create function public.fixture_card(c uuid,b uuid,u uuid,k uuid) returns jsonb language sql security definer set search_path=pg_catalog as $$ select proof912.before_signature(c,b,u,k) $$;
 create function public.fixture_decide(c uuid,b uuid,u uuid,k uuid,seen text,yes boolean) returns boolean language sql security definer set search_path=pg_catalog as $$ select proof912.accept_display(c,b,u,k,seen,yes) $$;
 revoke all on function public.fixture_card(uuid,uuid,uuid,uuid),public.fixture_decide(uuid,uuid,uuid,uuid,text,boolean) from public;
 grant execute on function public.fixture_card(uuid,uuid,uuid,uuid),public.fixture_decide(uuid,uuid,uuid,uuid,text,boolean) to authenticated;`)
 const show=t=>auth(()=>value("public.fixture_card("+args(t)+")"))
 const decision=(proof,yes=true,t=100)=>"set local role authenticated;select public.fixture_decide("+args(t)+",'"+proof+"',"+yes+");reset role"
 assert.equal(packets.length,2)
 // Extend the *test fixture*, not the application's finalization function.
 const sourceSql=appFixture.replace('create function fixture916','create or replace function fixture916')
 .replace("select repeat('a',64) snapshot_hash into v_price;", `
 select source->'legal_versions' into strict v_legal_versions from fixture982;
 select source->>'pricing_snapshot_sha256' snapshot_hash into strict v_price from fixture982;
 `)
 await exec('create temp table fixture982(source jsonb not null);'+sourceSql)
 const stable=x=>JSON.stringify(x,(_,v)=>v && typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
 // Additional test-only evidence covering the material absent from switch_start_basis.
 const display=(c,r,offer)=>{
   if(c.id!==r.contract_id || c.company_id!==r.company_id || c.customer_id!==r.customer_id ||
      !c.contract_version || !required.every(k=>c[k]) || !r.legal_versions.length ||
      r.legal_versions.some(doc=>sha(doc.body)!==doc.document_sha256) ||
      r.legal_bundle_version_id!==c.legal_bundle_version_id ||
      r.contract_publication_version_id!==c.contract_publication_version_id ||
      r.price_plan_version_id!==c.price_plan_version_id || !r.order_terms?.payment_obligation)
     throw Error('unconfirmed display')
   return sha(stable([receiptSwitchStart(r).basis,copyKeys.map(k=>c[k]),r.legal_versions,r.order_terms,
     r.pricing_snapshot,offer]))
 }
 const applied=signSQL()+' and r.signed_at is null returning r.signed_at as stamp'
 const mailInitial=await count('tenant_email_outbox')
 for(const packet of packets)for(const opt of ['none','one','double','stale']){
  const {contract:c,receipt:r,basis,changed}=packet
  earlyLog.length=0
  await exec('begin')
  try {
   // Reuse the same IDs in both fixture stages. No real data are written.
   await db.query('update customer_contracts set '+copyKeys.map((k,i)=>k+'=$'+(i+1)).join(',')+target,copyKeys.map(k=>c[k]))
   const stored=await value('(select to_jsonb(x) from customer_contracts x'+target+')')
   for(const k of [...keyFields,...copyKeys])assert.deepEqual(stored[k],c[k],k)
   const card=await show(100)
   assert.equal(card.summary.mode,c.requested_start_mode)
   assert.equal(card.summary.requestedStart,c.requested_start_date)
   assert.equal(card.summary.paused,false)
   assert.equal(card.summary.automatic,true)
   await trial('',decision(card.proof,false),/review_required/)
   await trial('',decision(card.proof,true,200),/review_changed/)
   const alterations=[
    "requested_start_date=starts_at+1,expected_start_at=starts_at+1,starts_at=starts_at+1",
    "contract_version='v2'","terms_version='other'",
    ...required.map(k=>k+'='+id(807))
   ].map(x=>'update customer_contracts set '+x+target)
   for(const edit of alterations)await trial(edit,decision(card.proof),/review_changed|proof_basis_missing|review_unavailable/)
   await exec(decision(card.proof))
   await trial('',decision(card.proof),/first_z03_review_unavailable/)
   assert.equal(await count('proof912.chosen'),1)
   assert.equal(await count('ediel_outbox'),0)
   const form=new FormData()
   form.set('switch_start_basis',basis)
   if(opt!=='none')form.append('early_start_request',opt==='stale'?'2':'1')
   if(opt==='double')form.append('early_start_request','1')
   assert.equal(readSwitchStartBasis(form),basis)
   const seen=display(stored,r,earlyOffer)
   assert.notEqual(display(c,changed,earlyOffer),seen)
   assert.notEqual(display(c,r,{...earlyOffer,text:'Annan text'}),seen)
   assert.notEqual(display(c,{...r,order_terms:{payment_obligation:{fixture:'new'}}},earlyOffer),seen)
   assert.notEqual(display({...c,contract_version:'v2'},r,earlyOffer),seen)
   assert.throws(()=>display(c,{...r,legal_versions:[]},earlyOffer),/unconfirmed/)
   assert.throws(()=>display(c,{...r,legal_versions:[{...r.legal_versions[0],body:'Fel'}]},earlyOffer),/unconfirmed/)
   const dayChange={...r,starts_at:'2099-12-15',switch_start:{...r.switch_start,day:'2099-12-15',expected:'2099-12-15',calculated:r.switch_start.calculated?'2099-12-15':null}}
   assert.notEqual(receiptSwitchStart(dayChange).basis,basis)
   await db.query('insert into fixture982 values ($1)',[r])
   for(const edit of alterations)await trial(edit,applied,/proof_signature_changed|first_z03_owner_consent_required/)
   const early=await requestedEarlyStart(r,parseEarly(form))
   assert.equal(Boolean(early),opt==='one')
   async function modelSign(expected,offer){
    const live=await value('(select source from fixture982 for share)')
    const locked=await value('(select to_jsonb(x) from customer_contracts x'+target+' for update)')
    if(locked.signed_at) return 'already_signed'
    if(display(locked,live,offer)!==expected)throw Error('customer_review_required')
    const result=await db.query(applied)
    assert.equal(result.rows.length,1)
    return result.rows[0].stamp.toISOString()
   }
   for(const changedView of [changed,{...r,order_terms:{payment_obligation:{fixture:'new'}}},
    {...r,request_id:uid(911)},{...r,pricing_snapshot_sha256:'e'.repeat(64)},dayChange]){
    await exec('savepoint rerender')
    await db.query('update fixture982 set source=$1',[changedView])
    await assert.rejects(modelSign(seen,earlyOffer),/customer_review_required/)
    assert.equal(await count('proof912.signed'),0)
    await exec('rollback to rerender;release rerender')
   }
   await assert.rejects(modelSign(seen,{...earlyOffer,text:'Ändrad text med samma nummer'}),/customer_review_required/)
   await assert.rejects(modelSign(seen,{...earlyOffer,version:2}),/customer_review_required/)
   const at=await modelSign(seen,earlyOffer)
   assert.match(at,/^\d{4}-/)
   assert.equal(await modelSign(seen,earlyOffer),'already_signed')
   assert.equal((await db.query(applied)).rows.length,0)
   await verifySigned(c.contract_version)
   const signed=await value('(select signature_snapshot from customer_contracts'+target+')')
   for(const k of required)assert.equal(signed[k],c[k])
   assert.equal(signed.signature_request_id,r.request_id)
   assert.equal(signed.pricing_snapshot_sha256,r.pricing_snapshot_sha256)
   assert.deepEqual(signed.legal_versions,r.legal_versions)
   assert.deepEqual(signed.payment_obligation,r.order_terms.payment_obligation)
   for(const already_signed of [false,true]){
    const response={...r,already_signed,signed_at:at,used_at:at}
    await record(false,response,response,early,r)
   }
   assert.equal(earlyLog.length,opt==='one'?1:0)
   if(earlyLog.length)assert.deepEqual(earlyLog[0],{companyId:c.company_id,customerId:c.customer_id,
     contractId:c.id,source:'signing',reference:r.request_id,version:earlyOffer.version})
   assert.equal(await count('proof912.signed'),1)
   await exec(fixture)
   assert.equal(await count('gridex_first_z03.origins'),1)
   assert.equal(await count('supplier_switch_requests where requested_start_date='+ "'"+c.starts_at+"' and customer_contract_id="+id(104)),1)
   await trial('update supplier_switch_requests set requested_start_date=requested_start_date+1',queue,/proof_envelope_changed|first_z03_owner_consent_required/)
   await exec(queue)
   await trial('',queue,/^error: first_z03_message_already_reserved$/)
   for(const table of ['ediel_messages','ediel_outbox','proof912.rendered','gridex_first_z03.decisions'])assert.equal(await count(table),1,table)
   for(const table of [...attempts,'gridex_first_z03.receipts','gridex_first_mail.decisions'])assert.equal(await count(table),0,table)
   assert.equal(await count('tenant_email_outbox'),mailInitial)
   console.log('PASS model',c.requested_start_mode,opt,'early requests',earlyLog.length,'1 approval, 1 signature, 1 synthetic Z03 queue, 0 attempts')
  }finally{await exec('rollback')}
  await baseline()
 }
 console.log('PASS 8 independent cases. Expected SQL holds:',stopped,'No transport. All rolled back.')
}
chain().catch(e=>{console.error(e.message,e.where||'',e.stack?.split('\n').slice(1,4).join('\n'));process.exitCode=1}).finally(()=>db.close())
