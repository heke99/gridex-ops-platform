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
  console.log('FAIL',step,e.code,accepted?msg:'redacted',String(e.stack).split('\n').filter(l=>l.includes('/mail917/')).slice(0,2).map(l=>l.match(/([a-z]+\.cjs:\d+:\d+)/)?.[1]))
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
async function main(){
 const parts=[]
 const setup={exec:async s=>{parts.push(s);return db.exec(s)}}
 await init(setup);await install(setup,true);await setup.exec(ids(choice))
 const values=[]
 for(const which of ['manual','manual','auto','auto']){
   await exec('savepoint candidate')
   const client=runtime(db)
   if(which==='manual')assert.equal(await client.manual(),'blocked_tenant_state')
   else assert.equal((await client.auto()).status,'needs_review')
   assert.equal(client.observed.provider,0)
   const params=client.observed.prepared
   assert.equal(params.p_recipient_email,example)
   const template=await value("(select to_jsonb(t) from company_email_templates t limit 1)")
   // Re-use the same initial template. The queue checks both id and updated_at.
   values.push({params,template})
   await exec('rollback to candidate; release candidate')
 }
 assert.equal(new Set(values.map(v=>v.params.p_mail.signing_url)).size,4)
 await rows(0)
 await exec('rollback')
 process.stdout.write(JSON.stringify({parts,values}))
}
main().catch(e=>{console.error(e.code||'failed',e.stack.split('\n').slice(-2).map(s=>s.slice(-80)));process.exitCode=1}).finally(()=>db.close())
