'use strict'
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {PGlite}=require('../mail889/node_modules/@electric-sql/pglite')
const sha=s=>crypto.createHash('sha256').update(s).digest('hex')
const file=(path,hash)=>{
 const data=fs.readFileSync(path,'utf8')
 assert.equal(sha(data),hash)
 return data
}
const base='/tmp/gridex-bild536/supabase/'
const schema=file(base+'schema.sql','92465a10206da8e96cbac840bad2147c34be515a3ec1b5bf021e68e9fceeafbd')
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
 const d=schema.slice(schema.indexOf(start),schema.indexOf(start)+420).match(/AS (\$[a-zA-Z0-9_]*\$)/)
 assert.ok(d,name)
 return declarations(start,d[1]+';')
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
   [id(t+4),id(t),id(t+3),"'A-1'",'1',"'consumption'"].join(',')+"),("+[id(t+5),id(t),id(t+3),"'A-2'",'1',"'consumption'"].join(',')+");",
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
 await exec(fs.readFileSync('base.sql','utf8'))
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
 await exec("alter table public.customer_sites add column normalized_facility_id text generated always as (public.gridex_normalize_facility_id(facility_id)) stored;alter table public.customer_contracts add column requested_start_date date; create table public.metering_points(id uuid primary key,site_id uuid,customer_site_id uuid,company_id uuid,customer_id uuid,grid_owner_id uuid,normalized_metering_point_id text,product_direction text default 'consumption',is_test_data boolean default false);")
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
  ['update customer_contracts set contract_version=2',false],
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
main().catch(e=>{console.error(e.message,e.where||'',e.stack?.split('\n').slice(1,4).join('\n'));process.exitCode=1}).finally(()=>db.close())
