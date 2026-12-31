'use strict'
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const ts = require('/tmp/gridex-maintenance870/node_modules/typescript')
const fs = require('node:fs')
const frozen = JSON.parse(fs.readFileSync('../mail917/frozen.json', 'utf8'))
const env = {NODE_ENV:'production'}
const load = (src, deps={}) => {
  const out = {}
  const code = ts.transpileModule(src, { compilerOptions: {target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS} }).outputText
  const local = key => { assert.ok(Object.hasOwn(deps, key),key); return deps[key] }
  new Function('exports','require','process',code)(out, local, {env})
  return out
}
const original = load(frozen.urls, {'@/lib/auth/loginError':{}})
const auth = load(fs.readFileSync('lib/auth/signingOrigin.ts','utf8'))
const model = load(fs.readFileSync('lib/customer-contracts/signingOrigin.ts','utf8'),
   {'server-only':{},'node:crypto':crypto,'../auth/signingOrigin':auth})
const variables = load(frozen.vars)
const {renderEmailTemplate} = load(frozen.render, {'./eventVariableContracts':variables})
const source = frozen.online
const template = {template_key:'contract.signature_requested'}
for(const k of ['subject','body_html','body_text']){
  const fragment=source.slice(source.indexOf('name: "Online-signering'))
  template[k] = JSON.parse(fragment.slice(fragment.indexOf(k+':')+k.length+1).trim().split('\n')[0].replace(/,$/,''))
}
const primary='https://sign.example.invalid', alternate='https://app.example.invalid'
const denied = fn => {
  let failure
  try {fn()} catch (e) {failure = e.message}
  assert.ok(['signature_origin_unconfirmed','public_signing_origin_invalid'].includes(failure))
}
function config(value) {for(const k of Object.keys(env))if(k!=='NODE_ENV')delete env[k];Object.assign(env,value)}
const key={companyId:'one',customerId:'cust',contractId:'contract'}
const approved={companyId:'one',origin:primary,revision:'confirmed-01',active:true}
const token='e'.repeat(64), hash=crypto.createHash('sha256').update(token).digest('hex')
const invalid=['http://app.example.invalid','https://app.example.invalid/other','https://app.example.invalid?foo',
  'https://app.example.invalid#','https://app.example.invalid?','https://user@app.example.invalid',
  'https://app.example.invalid/a/..','https://app.example.invalid//','https://app.example.invalid\\',
  'https://app.example.invalid\n','https://app.example.invalid/%2e/','https://app.example.invalid:0',
  'https://127.0.0.1','https://localhost','https://app..invalid','https://app.example.invalid.',
  'https://:443','relative',' https://app.example.invalid']
config({NEXT_PUBLIC_APP_URL:invalid[0]})
assert.equal(original.getBaseAppUrl('signing'),invalid[0])
config({PUBLIC_SIGNING_BASE_URL:invalid[0],NEXT_PUBLIC_APP_URL:alternate})
denied(()=>original.getBaseAppUrl('signing'))
console.log('PASS original dedicated origin rejects HTTP but fallback returns HTTP')
let checks=0
for(const name of ['PUBLIC_SIGNING_BASE_URL','NEXT_PUBLIC_APP_URL','NEXT_PUBLIC_SITE_URL','NEXT_PUBLIC_BASE_URL','SITE_URL']){
  for(const value of invalid){
    config({[name]:value,VERCEL_URL:'app.example.invalid'});denied(auth.configuredSigningOrigin);checks++
  }
  config({[name]:alternate+'/'});assert.equal(auth.configuredSigningOrigin(),alternate)
}
config({VERCEL_URL:'app.example.invalid'});assert.equal(auth.configuredSigningOrigin(),alternate)
config({VERCEL_URL:'app.example.invalid/path'});denied(auth.configuredSigningOrigin)
config({});denied(auth.configuredSigningOrigin)
console.log('PASS normalized HTTPS, fallback order, missing configuration,',checks,'invalid dedicated and fallback combinations')
function render(url){
  return renderEmailTemplate(template, {customer_name:'Testkund',customer_number:'1',company_name:'El 2 & Co AB',
    contract_name:'Testavtal',contract_number:'Avtal 1',portal_url:url,support_email:'help@example.invalid'},
    {eventKey:'contract.signature_requested'})
}
for(const fallback of [false,true]){
 const active=fallback?alternate:primary
 const setup={...approved,origin:active}, live=()=>config({PUBLIC_SIGNING_BASE_URL:fallback?'':primary+'/',NEXT_PUBLIC_APP_URL:alternate})
 live()
 assert.equal(auth.configuredSigningOrigin(),original.getBaseAppUrl('signing'))
 const url=model.makeSigningUrl(key,setup,token),mail=render(url)
 const stored=model.queueProof(key,setup,mail,url)
 assert.ok(!JSON.stringify(stored).includes(token))
 assert.deepEqual(Object.keys(stored).sort(),['digest','origin','revision'])
 assert.equal(stored.origin,active)
 const valid=(m=mail,p=setup,k=key,s=stored,h=hash)=>model.originMatches(k,p,s,m,h)
 assert.equal(valid(),true)
 for(const replace of ['http://sign.example.invalid','https://other.example.invalid',active+'/sub']){
   const other=url.replace(active,replace)
   denied(()=>model.queueProof(key,setup,render(other),other))
   assert.equal(valid(render(other)),false)
 }
 const edit=mail.html.replace(url,url.replace(active,active+'.changed'))
 const variants=[
    {...mail,html:edit},{...mail,text:mail.text.replace(url,alternate+'/wrong')},{...mail,html:mail.html+mail.html},
    {...mail,html:mail.html.replace('href=', 'data-url=')},{...mail,text:mail.text+' '+url},
    {...mail,html:mail.html+'<a href="https://other.example.invalid">Läs</a>'},
    {...mail,text:mail.text+' https://other.example.invalid'}, {...mail,subject:mail.subject+' '+url},
    {...mail,html:mail.html.replace(url,url+'?x')},{...mail,text:mail.text.replace(url,url+'#new')},
    {...mail,html:mail.html.replace(url,url.replace(token,'f'.repeat(64)))},{...mail,text:null},
    {...mail,html:'<p>'+url+'</p>'},{...mail,html:mail.html.replace('href=', 'style="color:black" href=')},
    {...mail,html:mail.html+'<img src="https://img.example.invalid">'},
    {...mail,html:mail.html+'<p>https&#58;//other.example.invalid</p>'}
 ]
 for(const m of variants){denied(()=>model.queueProof(key,setup,m,url));assert.equal(valid(m),false)}
 for(const policy of [{...setup,companyId:'two'},{...setup,origin:'https://other.example.invalid'},{...setup,active:false},null]){
    denied(()=>model.queueProof(key,policy,mail,url));assert.equal(valid(mail,policy),false)
 }
 for(const changed of ['companyId','customerId','contractId'])assert.equal(valid(mail,setup,{...key,[changed]:'other'}),false)
 assert.equal(valid({...mail,subject:'Ny rubrik'}),false)
 assert.equal(valid(mail,{...setup,revision:'changed'}),false)
 assert.equal(valid(mail,setup,key,null),false)
 assert.equal(valid(mail,setup,key,stored,'0'.repeat(64)),false)
 config({PUBLIC_SIGNING_BASE_URL:'https://changed.example.invalid'})
 denied(()=>model.queueProof(key,setup,mail,url))
 assert.equal(valid(),false)
 assert.equal(valid(mail,{...setup,origin:env.PUBLIC_SIGNING_BASE_URL}),false)
 live()
 assert.equal(valid(),true)
 console.log('PASS',fallback?'fallback':'dedicated','default rendered template, 16 changed bodies refused at queue and reread. Company, origin, revision, request hash and stored proof rechecked')
}
console.log('PASS no authority, no approval, no network or delivery')
const changed=load(fs.readFileSync('lib/auth/urls.ts','utf8'),{'./signingOrigin':auth,'@/lib/auth/loginError':{}})
const base='https://app.example.invalid'
config({NEXT_PUBLIC_APP_URL:base+'/'})
assert.equal(changed.getBaseAppUrl(),original.getBaseAppUrl())
assert.equal(changed.buildAuthCallbackUrl('/konto'),original.buildAuthCallbackUrl('/konto'))
assert.equal(changed.getBaseAppUrl('signing'),base)
config({NEXT_PUBLIC_APP_URL:invalid[0]})
denied(()=>changed.getBaseAppUrl('signing'))
assert.equal(changed.getBaseAppUrl(),original.getBaseAppUrl())

// Run the actual onlineSigning.ts queue path against a private in-memory RPC port.
// The port represents the extra server check, not a deployed transaction.
async function queueExample(fallback,htmlOnly=false){
 const revision='2026-12-27T15:52:55.000Z'
 const sourceTemplate=htmlOnly?
  {id:'template-a',template_key:'contract.signature_requested',subject:'Agreement',body_html:'<p><a href="{{portal_url}}">Signera</a></p>',language:'sv'}:
  {...template,id:'test',language:'sv',updated_at:revision}
 config({NEXT_PUBLIC_APP_URL:base,...(fallback?{}:{PUBLIC_SIGNING_BASE_URL:primary})})
 const policy={...approved,origin:fallback?base:primary}
 const input={...key,recipientEmail:'person@example.invalid',actorUserId:'staff'}
 let stored=null,inject=false,created=0,realTemplate=htmlOnly?sourceTemplate:null
 function liveCheck() {
   return model.originMatches(key,model.serverPolicy(key.companyId,stored.template,stored.version),stored.proof,stored.message,stored.tokenHash)
 }
 const replies={customer_contracts:{contract_name:'Testavtal',contract_number:'Avtal 10'},
   customers:{full_name:'Testkund',customer_number:'Kund 1'},company_email_templates:{id:'test'}}
 const from=name=>{
   assert.ok(Object.hasOwn(replies,name))
   const response=()=>({data:name==='company_email_templates'?realTemplate:replies[name]})
   return {select(){return this},eq(){return this},single:response,maybeSingle:response,
     async insert(data){
       assert.equal(name,'company_email_templates')
       assert.equal(data.company_id,key.companyId);assert.equal(data.language,'sv')
       assert.equal(data.is_active,true)
       for(const k of Object.keys(template))assert.equal(data[k],template[k])
       created++
       realTemplate={...data,id:'standard'}
       return {error:null}
     }}
 }
 const rpc=async(name,args)=>{
   assert.equal(name,'gridex_queue_customer_contract_signature_command_v1')
   assert.equal(args.p_company_id,key.companyId);assert.equal(args.p_customer_id,key.customerId)
   assert.equal(args.p_contract_id,key.contractId)
   if(!args.p_mail&&!stored)return {data:null}
   const replayed=!!stored
   if(!replayed){
     const m=args.p_mail
     const message={subject:m.subject.trim(),html:m.html.trim(),text:m.text}
     if(inject){const field=htmlOnly?'html':'text';message[field]=message[field].replace(policy.origin,'https://changed.example.invalid')}
     const authoritative=model.serverPolicy(key.companyId,m.template_snapshot,m.template_version)
     const proof=model.queueProof(key,authoritative,message,m.signing_url)
     stored={message,proof,template:m.template_snapshot,version:m.template_version,tokenHash:crypto.createHash('sha256').update(m.signing_url.slice(-64)).digest('hex')}
   }
   if(!liveCheck())throw Error('signature_origin_unconfirmed')
   return {data:{request:{ok:true,request_id:'req',company_id:key.companyId,customer_id:key.customerId,
     contract_id:key.contractId,contract_name:'Testavtal',status:'pending_signature',recipient_email:input.recipientEmail,
     expires_at:'2099-01-01',channel:'internal',offer_reference:'offer',contract_publication_version_id:'pub',
     price_plan_version_id:'price',legal_bundle_version_id:'legal',contract_price_snapshot_id:'snap'},
     communication_log_id:'log',delivery_status:'blocked_tenant_state',replayed}}
 }
 const mods={'server-only':{},'node:crypto':crypto,'@/lib/auth/urls':changed,
  '@/lib/supabase/service':{supabaseService:{from,rpc}},
  '@/lib/ediel/retention/customerRecordClasses':{requireContractRecordsAvailable:async()=>{}},
  '@/lib/website/customerApplicationCommunication':{companyEmailContext:async()=>({name:'Test AB',supportEmail:'support@example.invalid'})},
  '@/lib/email/companyEmailSettings':{getEffectiveSender:async()=>({mode:'tenant',senderEmail:'test@example.invalid',from:'test@example.invalid'})},
  '@/lib/email/emailTemplates':{getCompanyEmailTemplate:async()=>realTemplate},
  '@/lib/email/templateRenderer':{renderEmailTemplate},'@/lib/production/offerGate':{isProductionOffersClosed:()=>false},
  '@/lib/customer-contracts/invoiceFeeRule':{isInvoiceFeeRefusal:()=>false}}
 for(const [,name] of source.matchAll(/from ['"]([^'"]+)['"]/g))if(!Object.hasOwn(mods,name))mods[name]={}
 const api=load(source,mods)
 const run=()=>api.sendOnlineContractSignatureRequest(input)
 inject=true
 await assert.rejects(run,/signature_origin_unconfirmed/)
 assert.equal(stored,null)
 inject=false
 assert.equal((await run()).deliveryStatus,'blocked_tenant_state')
 const first=stored
 assert.equal((await run()).deliveryStatus,'blocked_tenant_state')
 assert.equal(stored===first,true);assert.equal(created,htmlOnly?0:1)
 const prev={...env}
 config({NEXT_PUBLIC_APP_URL:'https://changed.example.invalid'})
 await assert.rejects(run,/signature_origin_unconfirmed/)
 config(prev)
 const saved=stored.template
 stored.template={...saved,subject:'changed'}
 await assert.rejects(run,/signature_origin_unconfirmed/)
 stored.template=saved
 const originalBody=stored.message.html
 stored.message.html=originalBody.replace(policy.origin,'https://changed.example.invalid')
 await assert.rejects(run,/signature_origin_unconfirmed/)
 stored.message.html=originalBody
 assert.equal(liveCheck(),true)
 console.log('PASS actual renderer and queue caller with synthetic server port',fallback?'fallback':'dedicated',htmlOnly?'HTML only':'standard template','one held entry, queue and replay rechecked, no delivery')
}
queueExample(false).then(()=>queueExample(true)).then(()=>queueExample(false,true)).catch(e=>{ console.error('queue harness stopped',e.name,e.stack?.split('\n').slice(1,3));process.exitCode=1 })
