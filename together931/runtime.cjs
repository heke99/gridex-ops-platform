'use strict'
const ts=require('/tmp/gridex-maintenance870/node_modules/typescript')
const assert=require('assert/strict')
const {src,id}=require('./init.cjs')
const safe=s=>{assert(/^[a-z_]+$/.test(s));return s}
module.exports=function runtime(db,hooks={}){
 const env={NODE_ENV:'production',VERCEL_ENV:'production',PUBLIC_SIGNING_BASE_URL:'https://sign.example.invalid/',NEXT_PUBLIC_APP_URL:'https://app.example.invalid'}
 const observed={provider:0,commands:[],gates:[],denials:[],retentions:0}
 const scope={companyId:id(1),customerId:id(9),contractId:id(601),actorUserId:id(604)}
 const table=name=>{
   assert(['tenant_email_outbox','company_email_templates','customer_contracts','customers','customer_contract_signature_requests','customer_sites','communication_logs'].includes(name))
   const params=[], filters=[]
   const param=x=>{params.push(x);return '$'+params.length}
   let op='select * from '+name
   const filter=(column,operator,v)=>{filters.push(safe(column)+operator+param(v));return q}
   async function run(single){
      const predicate=filters.length?' where '+filters.join(' and '):''
      let rows
      if(op.startsWith('insert')||op.startsWith('update')){
        const result=await db.query('with changed as ('+op+predicate+' returning *) select row_to_json(t) as v from changed t',params)
        rows=result.rows.map(x=>x.v)
      }else{
        const result=await db.query('select row_to_json(t) as v from ('+op+predicate+') as t',params)
        rows=result.rows.map(x=>x.v)
      }
      if(single)assert(rows.length<=1)
      return {data:single?rows[0]??null:rows,count:rows.length,error:null}
   }
   const q={eq:(k,v)=>filter(k,'=',v),neq:(k,v)=>filter(k,'<>',v),gt:(k,v)=>filter(k,'>',v),
     is(k,v){assert.equal(v,null);filters.push(safe(k)+' is null');return q},
     select(){return q},limit(){return q},single:()=>run(true),maybeSingle:()=>run(true),
     then(resolve,reject){return run(false).then(resolve,reject)},
     update(v){assert.equal(name,'tenant_email_outbox');op='update '+name+' set '+Object.entries(v).map(([k,x])=>safe(k)+'='+param(x)).join(',');return q},
     insert(v){assert.equal(name,'company_email_templates');op='insert into '+name+'('+Object.keys(v).map(safe).join(',')+') values('+Object.values(v).map(param).join(',')+')';return q}}
   return q
 }
 const svc={from:table,async rpc(name,p){
   if(name==='canonical_tenant_operation_decision'){
     assert.equal(p.p_company_id,scope.companyId);assert.equal(p.p_operation,'email.send')
     return {data:{allowed:true,company_status:'active'},error:null}
   }
   assert(['gridex_queue_customer_contract_signature_command_v1','gridex_first_mail_transport_v1'].includes(name))
   const isCommand=name.includes('signature_command')
   if(isCommand){
     observed.commands.push(p.p_mail?'queue':'probe')
     if(p.p_mail){const url=new URL(p.p_mail.signing_url)
       assert(p.p_mail.html.includes(p.p_mail.signing_url)&&p.p_mail.text.includes(p.p_mail.signing_url))
       observed.origin=url.origin;observed.href=url.protocol==='https:'&&/^\/sign\/contract\/[0-9a-f]{64}$/.test(url.pathname)
       observed.recipient=p.p_recipient_email
       const m=p.p_mail
       const check=model.serverPolicy(scope.companyId,m.template_snapshot,m.template_version)
       reviewed=model.queueProof(scope,check,{subject:m.subject.trim(),html:m.html.trim(),text:m.text},m.signing_url)
     }
   }
   const sql='select public.'+name+'('+Object.keys(p).map((k,i)=>safe(k)+'=> $'+(i+1)).join(',')+') as v'
   if(isCommand&&p.p_mail&&hooks.beforeInsert)await hooks.beforeInsert()
   if(!isCommand&&hooks.beforeTransport)await hooks.beforeTransport()
   await db.exec('savepoint api;set local role service_role;')
   try{
     const r=await db.query(sql,Object.values(p).map(v=>v!==null&&typeof v==='object'?JSON.stringify(v):v))
     await db.exec('reset role;release api;')
     const data=r.rows[0].v
     if(!isCommand){observed.gates.push(data);assert(data!=='allowed')}
     return {status:200,data,error:null}
   }catch(e){
     await db.exec('rollback to api;release api;')
     observed.denials.push(e.message)
     return {status:400,data:null,error:{message:e.message}}
   }
 }}
 const mods={
  'server-only':{},'node:crypto':require('node:crypto'),'@/lib/supabase/service':{supabaseService:svc},
  '@/lib/supabase/tenantQuery':{tenantSelect:(company,t)=>table(t).eq('company_id',company),tenantUpdate:(company,t,x)=>table(t).update(x).eq('company_id',company)},
  '@/lib/gdpr/restriction':{isCustomerProcessingRestricted:async()=>false},
  './providers':{getEmailProvider(){observed.provider++;throw Error('offline_provider_forbidden')}},
  '@/lib/ediel/retention/customerRecordClasses':{requireContractRecordsAvailable:async()=>{observed.retentions++}},
  '@/lib/website/customerApplicationCommunication':{companyEmailContext:async()=>({name:'Test AB',supportEmail:'support@example.invalid'})},
  '@/lib/email/companyEmailSettings':{getEffectiveSender:async()=>({mode:'tenant',senderEmail:'test@example.invalid',from:'test@example.invalid'})},
  '@/lib/email/emailTemplates':{getCompanyEmailTemplate:async (company,key)=>(await table('company_email_templates').eq('company_id',company).eq('template_key',key).single()).data},
  '@/lib/production/offerGate':{isProductionOffersClosed:()=>false},
  '@/lib/customer-contracts/invoiceFeeRule':{isInvoiceFeeRefusal:()=>false},
  '@/lib/tenant/entityGuards':{loadCustomerTenantContext:async()=>({companyId:scope.companyId}),assertContractTenant:async()=>{}},
  '@/lib/tenant/governance':{canSendSignatureForCompany:async()=>true},
  '@/lib/admin/guards':{requireAdminActionAccess:async()=>({userId:scope.actorUserId})},
  '@/lib/customers/protectedIdentity':{protectedCustomerAccess:async()=> 'allowed'},
  'next/navigation':{redirect:(x)=>{throw Object.assign(Error('fixture_redirect'),{path:x})},unstable_rethrow:()=>{}},
  'next/cache':{revalidatePath:()=>{}}
 }
 const load=(path,key)=>{
   const exports={}
   const code=ts.transpileModule(src[key],{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
   const local=p=>mods[p]||{}
   new Function('exports','require','process','console',code)(exports,local,{env},{error:()=>{},warn:()=>{}})
   return mods[path]=exports
 }
 mods['../auth/signingOrigin']=load('./signingOrigin','signingOrigin')
 const model=load('./authority','originCheck')
 let reviewed=null
 const verify=async()=>{
   try {
    const rows=(await db.query(`select r.token_hash token, l.metadata->'template_snapshot' tpl, l.template_version rev,
        o.subject, o.html_body html, o.text_body as text
       from customer_contract_signature_requests r join communication_logs l
         on l.company_id=r.company_id and l.customer_id=r.customer_id and l.contract_id=r.customer_contract_id and
            l.id::text=r.metadata->>'signature_command_log_id' and l.metadata->>'signature_request_id'=r.id::text
       join tenant_email_outbox o on o.company_id=r.company_id and o.customer_id=r.customer_id and
            o.communication_log_id=l.id and o.id::text=r.metadata->>'signature_command_outbox_id'
       join company_email_templates t on t.id::text=l.metadata->'template_snapshot'->>'template_id'
            and t.company_id=l.company_id and t.is_active and t.language='sv' and t.template_key='contract.signature_requested'
            and t.subject=l.metadata->'template_snapshot'->>'subject'
            and t.body_html=l.metadata->'template_snapshot'->>'body_html'
            and t.body_text is not distinct from (l.metadata->'template_snapshot'->>'body_text')
       where r.company_id=$1 and r.customer_id=$2 and r.customer_contract_id=$3 and r.used_at is null and r.revoked_at is null
            and r.expires_at>clock_timestamp() and o.email_type='contract.signature_requested'
            and r.recipient_email=l.recipient_email and o.to_email=r.recipient_email
            and gridex_first_mail.signature_contact_v1(o.company_id,o.customer_id,o.to_email)
       for share of r,l,o,t`,[scope.companyId,scope.customerId,scope.contractId])).rows
    if(rows.length!==1)return false
    const {token,tpl,rev,subject,html,text}=rows[0]
    return model.originMatches(scope,model.serverPolicy(scope.companyId,tpl,rev),reviewed,{subject,html,text},token)
   }catch{return false}
 }
 const urls=load('@/lib/auth/urls','urls')
 load('./eventVariableContracts','vars')
 load('@/lib/email/templateRenderer','render')
 load('@/lib/email/firstMailGate','gate')
 load('@/lib/tenant/operationPolicy','policy')
 load('@/lib/email/emailOutbox','worker')
 load('./signatureContact','contact')
 load('@/lib/customer-contracts/onlineSigning','online')
 const auto=load('@/lib/customer-contracts/autoSendSigningLink','auto')
 load('@/lib/validation/uuid','validation')
 const actions=load('./actions','actions')
 const manual=async (to='')=>{
    const f=new FormData()
    for(const [k,v] of Object.entries({contract_id:id(601),customer_id:id(9),recipient_email:to,signature_command_id:id(744)}))f.append(k,v)
    try{await actions.sendContractSignatureLinkAction(f)}catch(err){
      assert.equal(err.message,'fixture_redirect')
      return err.path.includes('?error=')?'declined':new URL(err.path,env.NEXT_PUBLIC_APP_URL).searchParams.get('delivery')
    }
    throw Error('missing_redirect')
 }
 return {verify,observed,manual,env,urls,auto:()=>auto.autoSendSigningLinkAfterCreate({...scope,actorCanWriteContracts:true})}
}
