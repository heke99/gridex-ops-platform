'use strict'
const {PGlite}=require('../mail889/node_modules/@electric-sql/pglite')
const assert=require('node:assert/strict')
const {ids,id,init,install}=require('./init.cjs')
const runtime=require('./runtime.cjs')
const db=new PGlite()
const exec=s=>db.exec(ids(s))
const value=async exp=>(await db.query(ids('select '+exp+' as v'))).rows[0].v
const count=async(table)=>value('(select count(*)::int from '+table+')')
const choice=`insert into gridex_first_z03.decisions
       select @4,@1,@3,@9,c.id,gridex_first_z03.source_v1(c,@4),now()-interval '2 hours','first_production_prodat_z03'
       from customer_contracts c where c.id=@601;
       insert into proof912.chosen select @4,proof912.basis(c,@4) from customer_contracts c where c.id=@601;`
const packet=async()=>value('(select gridex_first_mail.signature_preview_v1(@1,@3,@4,@101,@9,@601,r.id,o.id) from customer_contract_signature_requests r,tenant_email_outbox o)')
const rows=async n=>{
 for(const t of ['customer_contract_signature_requests','tenant_email_outbox','communication_logs'])assert.equal(await count(t),n,t)
 assert.equal(await count('gridex_first_mail.decisions'),0)
 assert.equal(await count('gridex_first_z03.first_messages'),0)
}
let step='setup'
const safeFault=e=>{
  const msg=e.message||''
  const accepted=/^[a-zA-Z0-9_ .:(),"\[\]-]{1,125}$/.test(msg)
  console.log('FAIL',step,e.code,accepted?msg:'redacted',String(e.stack).split('\n').filter(l=>l.includes('/together931/')).slice(0,2).map(l=>l.match(/([a-z]+\.cjs:\d+:\d+)/)?.[1]))
}
const example='recipient@example.invalid'
const origin='https://sign.example.invalid'
async function stored(contact,wantedOrigin){
 await rows(1)
 const summary=await value(`(select jsonb_build_object(
   'id_ok',o.id::text=r.metadata->>'signature_command_outbox_id' and l.id::text=r.metadata->>'signature_command_log_id'
     and r.id::text=l.metadata->>'signature_request_id' and l.contract_id=@601
     and l.metadata->>'contract_id'=@601 and o.communication_log_id=l.id
     and r.company_id=@1 and l.company_id=@1 and o.company_id=@1 and r.customer_id=@9
     and l.customer_id=@9 and o.customer_id=@9 and r.customer_contract_id=@601,
   'contact_ok',l.recipient_email='${contact}' and r.recipient_email=l.recipient_email and o.to_email=r.recipient_email,
   'link_ok',strpos(o.html_body,'href="${wantedOrigin}/sign/contract/')>0 and strpos(o.text_body,'${wantedOrigin}/sign/contract/')>0,
   'stopped',o.status='blocked_tenant_state' and o.blocked_reason='first_mail_owner_consent_required'
     and o.attempts=0 and o.lock_token is null and o.locked_by is null and o.sent_at is null and o.provider_message_id is null
     and l.status='queued' and l.sent_at is null and l.provider_message_id is null and r.sent_at is not null)
    from customer_contract_signature_requests r,tenant_email_outbox o,communication_logs l)`)
 assert.deepEqual(summary,{id_ok:true,contact_ok:true,link_ok:true,stopped:true})
}
async function run(){
 await init(db)
 for(const priv of [false,true]){
   step='install '+priv;await install(db,priv)
   console.log(priv?'mail901+914':'75b659c47')
   const fixture=runtime(db), obs=fixture.observed
   step='before decision'
   assert.equal(await fixture.manual(),'declined')
   assert.equal((await fixture.auto()).status,'failed')
   assert.deepEqual(obs.denials,['first_z03_owner_consent_required','first_z03_owner_consent_required'])
   assert.deepEqual(obs.commands,['probe','queue','probe','queue'])
   assert.equal(obs.retentions,2)
   assert.equal(obs.provider,0);assert.deepEqual(obs.gates,[])
   await rows(0)
   assert.equal(await count('company_email_templates'),1)
   console.log('PASS before Z03 decision manual and automatic both reached SQL trigger. No request/log/outbox or provider. One default template prepared.')
   await exec(choice)
   await exec("insert into customers(id,company_id,email) values(@31,@1,'second@example.invalid'),(@32,@2,'other@example.invalid')")
   for(const role of ['anon','service_role','authenticated'])for(const fn of [
     'gridex_first_mail.signature_contact_v1(uuid,uuid,text)','gridex_first_mail.check_signature_insert_v1()']){
       assert.equal(await value("has_function_privilege('"+role+"','"+fn+"','execute')"),false)
   }
   for(const [name,change,to] of [
      ['manual-secondary','','second@example.invalid'],['other-company','','other@example.invalid'],
      ['no-card-email',"update customers set email=null where id=@9",example],
      ['merged',"update customers set merged_into_customer_id=@31 where id=@9",example],
      ['archived',"update customers set archived_at=now() where id=@9",example],
      ['anonymized',"update customers set anonymized_at=now() where id=@9",example],
      ['wrong-company-customer',"update customers set company_id=@2 where id=@9",example],
      ['malformed-address',"update customers set email='person@example.invalid,other@example.invalid' where id=@9",''],
      ['other-account-unchanged',"update customers set email='different@example.invalid' where id=@9",example]
   ]){
     step=name
     await exec('savepoint scope')
     if(change)await exec(change)
     const f=runtime(db)
     assert.equal(await f.manual(to),'declined')
     assert.deepEqual(f.observed.commands,[])
     assert.equal(f.observed.provider,0)
     await rows(0)
     await exec('rollback to scope;release scope')
   }
   console.log('PASS 9 invalid or mismatched contacts stop before the command, including a different customer in the same or another company')
   const drift=()=>exec("update customers set email='changed@example.invalid' where id=@9")
   for(const manual of [true,false]){
     step='queue contact changed'
     await exec('savepoint changed')
     const f=runtime(db,{beforeInsert:drift})
     if(manual)assert.equal(await f.manual(),'declined')
     else assert.equal((await f.auto()).status,'failed')
     assert.deepEqual(f.observed.denials,['signature_contact_unavailable'])
     assert.equal(f.observed.provider,0);assert.deepEqual(f.observed.gates,[])
     await rows(0)
     await exec('rollback to changed;release changed')
     step='handoff contact changed'
     await exec('savepoint changed')
     const g=runtime(db,{beforeTransport:drift})
     if(manual)assert.equal(await g.manual(),'blocked_tenant_state')
     else assert.equal((await g.auto()).status,'needs_review')
     assert.deepEqual(g.observed.gates,['mail_delivery_unverified'])
     assert.equal(g.observed.provider,0)
     assert.equal(await value("(select blocked_reason='mail_delivery_unverified' and attempts=0 from tenant_email_outbox)"),true)
     await rows(1)
     if(priv)assert(await packet()===null)
     await exec('rollback to changed;release changed')
   }
   console.log('PASS manual and automatic contact change before queue rolls back SQL, before first transport check blocks and hides recipient')

   for(const [name,to,wanted,contact] of [
     ['manual-default','',origin,example],['contact-normalized','  Recipient@EXAMPLE.invalid ',origin,example],
     ['card-spaces','',origin,example],
     ['app-origin','', 'https://app.example.invalid',example],
     ['auto','',origin,example],['upper-database','',origin,example],
     ['draft','',origin,example]
    ]){
     step=name
     await exec('savepoint task')
     const f=runtime(db)
     if(name==='app-origin')delete f.env.PUBLIC_SIGNING_BASE_URL
     if(name==='upper-database')await exec('update customers set email=upper(email) where id=@9')
     if(name==='card-spaces')await exec("update customers set email='  Recipient@EXAMPLE.invalid  ' where id=@9")
     if(name==='draft')await exec("update customer_contracts set status='draft'")
     if(name==='auto'){
       assert.equal((await f.auto()).status,'needs_review')
       assert.equal((await f.auto()).reason,'active_request_exists')
     }else{
       assert.equal(await f.manual(to),'blocked_tenant_state')
       assert.equal(await f.manual(to),'blocked_tenant_state')
     }
     const o=f.observed
     assert.equal(o.provider,0);assert.deepEqual(o.gates,['first_mail_owner_consent_required'])
     assert.equal(o.origin,wanted);assert.equal(o.href,true);assert.equal(o.recipient,contact)
     assert.deepEqual(o.commands,name==='auto'?['probe','queue']:['probe','queue','probe'])
     assert.deepEqual(o.denials,[])
     await stored(contact,wanted)
     assert.equal(await f.verify(),true,'confirmed original '+name)
     const prev={...f.env}
     delete f.env.PUBLIC_SIGNING_BASE_URL
     f.env.NEXT_PUBLIC_APP_URL='https://alternate.example.invalid'
     assert.equal(await f.verify(),false)
     Object.assign(f.env,prev)
     const mutations=[
      "update customers set email='different@example.invalid' where id=@9",
      "update tenant_email_outbox set html_body=html_body||'changed'",
      "update tenant_email_outbox set text_body=text_body||'changed'",
      "update tenant_email_outbox set subject='changed'",
      "update tenant_email_outbox set customer_id=@903",
      "update communication_logs set company_id=@902",
      "update communication_logs set contract_id=@903",
      "update communication_logs set template_version='changed'",
      "update customer_contract_signature_requests set token_hash=repeat('a',64)",
      "update customer_contract_signature_requests set revoked_at=now()",
      "update company_email_templates set subject='changed'",
      "update company_email_templates set is_active=false"
     ]
     for(const change of mutations){
      await exec('savepoint change')
      await exec(change);assert.equal(await f.verify(),false,'stale projection must be denied')
      await exec('rollback to change;release change')
     }
     assert.equal(await f.verify(),true)
     assert.equal(f.observed.provider,0)

     if(priv){
       const show=await packet()
       {
         assert(show?.reviewed?.purpose==='contract.signature_requested'&&show.reviewed.address===example)
         assert(/^[a-f0-9]{64}$/.test(show.signatureBasis))
       }
     }
     console.log('PASS',name,'single matching log/request/outbox, no transport,',priv?'matches contact923+914':'branch gate+contact923')
     await exec('rollback to task;release task')
   }
   for(const url of ['http://app.example.invalid','https://app.example.invalid/path','https://app.example.invalid#x']){
     const f=runtime(db);delete f.env.PUBLIC_SIGNING_BASE_URL;f.env.NEXT_PUBLIC_APP_URL=url
     assert.equal(await f.manual(),'declined');assert.equal(f.observed.provider,0);await rows(0)
   }
   console.log('PASS 7 queue checks and 91 holds for modified scope, content, origin, template or revoked request. 3 invalid fallbacks blocked.')
   for(const setting of ['http://sign.example.invalid','https://sign.example.invalid/archive','https://sign.example.invalid/?x=1']){
     step='invalid configured origin'
     const f=runtime(db)
     f.env.PUBLIC_SIGNING_BASE_URL=setting
     assert.equal(await f.manual(),'declined')
     assert.deepEqual(f.observed.commands,['probe']);assert.equal(f.observed.provider,0)
     await rows(0)
   }
   console.log('PASS 3 invalid dedicated origins stop after lookup, no insert')
   step='unavailable contact'
   await exec('savepoint contact;update customers set email=null where id=@9')
   const f=runtime(db)
   assert.equal(await f.manual(),'declined')
   assert.equal((await f.auto()).reason,'no_email')
   assert.deepEqual(f.observed.commands,[]);await rows(0)
   await exec('rollback to contact;release contact')
   step='wrong company site'
   await exec('savepoint site;update customer_sites set company_id=@2 where id=@12')
   assert.equal(await f.manual(),'declined')
   assert.equal((await f.auto()).status,'needs_review')
   assert.deepEqual(f.observed.commands,[]);await rows(0)
   await exec('rollback to site;release site')
   console.log('PASS missing customer address and another tenant site held before command')
   await exec('rollback')
   await rowsAfterRollback()
 }
}
async function rowsAfterRollback(){
  for(const t of ['customer_contract_signature_requests','tenant_email_outbox','communication_logs','company_email_templates','gridex_first_z03.decisions','gridex_first_z03.first_messages'])
     assert.equal(await count(t),0)
  console.log('PASS fixture rolled back, no commercial events or receipts')
}
run().catch(e=>{safeFault(e);process.exitCode=1}).finally(()=>db.close())
