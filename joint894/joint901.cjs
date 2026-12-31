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

 const a=100,b=200
 const ownerError=/first_mail_owner_required/,deny=/first_z03_access_denied/,needs=/first_z03_owner_consent_required/
 const noTransport=async()=>{
  for(const name of ['gridex_first_z03.receipts','gridex_first_z03.origins','gridex_first_z03.first_messages',
    'ediel_messages','ediel_outbox','gridex_ediel_transport.attempts','gridex_outbound_dispatch.attempts'])assert.equal(await count(name),0,name)
 }
 await noTransport()
 await exec(queue(a,12)+queue(b,12))
 await assert.rejects(review(a),ownerError)
 await assert.rejects(consent(a),deny)
 await assert.rejects(invite(a),needs)
 await exec(bind(a))
 assert.equal((await status(a)).bindingId,uid(a+2))
 assert.equal((await status(b)).bindingId,null)
 await assert.rejects(review(b),ownerError)
 await assert.rejects(consent(b,a+2),deny)
 await exec(bind(b))
 for(const [block,restore] of [
   ['set fixture.uid='+id(3)+';set fixture.session='+id(4),'set fixture.uid='+id(1)+';set fixture.session='+id(2)],
   ["update auth.sessions set not_after=now()-interval '2 hours' where id="+id(2),"update auth.sessions set not_after=null where id="+id(2)],
   ["update admin_users set is_active=false where user_id="+id(1),"update admin_users set is_active=true where user_id="+id(1)],
   ["update user_profiles set must_change_password=true where id="+id(1),"update user_profiles set must_change_password=false where id="+id(1)],
   ["update ediel_production_state set configuration_snapshot_id="+id(700)+" where company_id="+id(a),"update ediel_production_state set configuration_snapshot_id="+id(a+7)+" where company_id="+id(a)],
   ["update companies set is_paused=true where id="+id(a),"update companies set is_paused=false where id="+id(a)]
 ]){
  await exec(block)
  await assert.rejects(review(a),ownerError)
  await assert.rejects(consent(a),/first_z03_(access_denied|confirmation_required)/)
  await exec(restore)
  assert.equal((await review(a)).binding,uid(a+2))
 }
 const proofA=await review(a),proofB=await review(b)
 await assert.rejects(confirm(a,proofB),ownerError)
 await assert.rejects(confirm(a,{...proofA,basis:proofB.basis}),/first_mail_review_changed/)
 console.log('Two companies, same recipient, session/owner/snapshot/tenant checks OK')
 // First allow mail for A only. No signing action or implicit Z03.
 assert.equal(await confirm(a,proofA),true)
 assert.equal(await confirm(a,proofA),true)
 assert.equal(await count('gridex_first_mail.decisions'),1)
 assert.equal((await status(a)).pending,false)
 await assert.rejects(invite(a),needs)
 await assert.rejects(sign(a),needs)
 // First allow Z03 in B. Mail and real entry remain separately held.
 await exec('begin')
 assert.equal(await consent(b),true)
 await exec('commit')
 assert.equal((await status(b)).pending,true)
 assert.equal((await status(b)).allowed,false)
 await claim(b,11)
 assert.equal(await gate(b,11),'first_mail_owner_consent_required')
 await exec('update gridex_tenant_email_dispatch_readiness_v set can_send=false where company_id='+id(b))
 await assert.rejects(invite(b),/online_signature_tenant_legal_email_not_ready/)
 await exec('update gridex_tenant_email_dispatch_readiness_v set can_send=true where company_id='+id(b))
 await invite(b)
 await assert.rejects(invite(b,5),needs)
 await assert.rejects(consent(b),deny)
 await exec('begin')
 assert.equal(await confirm(b,proofB),true)
 await exec('commit')
 await noTransport()
 assert.equal(await count("tenant_email_outbox where sent_at is not null or provider_message_id is not null"),0)
 console.log('Mail first vs Z03 first, independent decisions and signature readiness OK')
 await claim(a,12)
 await claim(b,12)
 await exec('update ediel_production_state set readiness_check_id='+id(701)+' where company_id='+id(a))
 assert.equal(await gate(a,12),'first_mail_owner_consent_required')
 assert.equal(await value("(select count(*)=0 from gridex_first_mail.decisions where reserved_claim is not null)"),true)
 await exec('update ediel_production_state set readiness_check_id='+id(a+8)+' where company_id='+id(a))
 await exec('update company_memberships set is_active=false where company_id='+id(b))
 await exec('update company_memberships set is_active=true where company_id='+id(b))
 assert.equal(await count('gridex_first_z03.owner_bindings where revoked_at is not null'),1)
 assert.equal((await status(b)).choice,null)
 assert.equal(await gate(b,12),'first_mail_owner_consent_required')
 await assert.rejects(invite(b),needs)
 await assert.rejects(sign(b),needs)
 await assert.rejects(review(b,11),ownerError)
 assert.equal((await status(a)).bindingId,uid(a+2))
 assert.equal(await gate(a,12),'allowed')
 assert.equal(await gate(a,12),'mail_delivery_unverified')
 // Isolated database receipt transition only. There is no mail or Ediel transport in this test.
 await service(()=>exec("update tenant_email_outbox set status='sent',sent_at=clock_timestamp(),provider_message_id='synthetic-receipt-only' where id="+id(a+12)))
 assert.equal(await count('gridex_first_mail.decisions where accepted_at is not null'),1)
 await claim(a,11)
 assert.equal(await gate(a,11),'mail_delivery_unverified')
 assert.equal(await gate(b,11),'first_mail_owner_consent_required')
 await exec(queue(a,13)+queue(a,14,'contract.confirmation_sent')+queue(b,13))
 for(const [t,n,expected] of [[a,13,'allowed'],[a,14,'first_mail_owner_consent_required'],[b,13,'first_mail_owner_consent_required']]){
   await claim(t,n)
   assert.equal(await gate(t,n),expected)
 }
 await assert.rejects(invite(a),needs)
 await assert.rejects(sign(a),needs)
 assert.equal(await consent(a),true)
 await invite(a)
 await assert.rejects(invite(a,5),needs)
 await noTransport()
 assert.equal(await count("tenant_email_outbox where sent_at is not null"),1)
 console.log('Revocation, stale configuration, unrelated mail purposes, older queue, no Ediel rows OK')
 await require('./probe.cjs')({exec,db,count,id,triggersInOrder})
 await noTransport()
 console.log('PASS one PGlite instance, synthetic status only, no transport')

}
main().catch(e=>{console.error(e.message,e.where||'',e.stack?.split('\n').slice(1,4).join('\n'));process.exitCode=1}).finally(()=>db.close())
