'use strict'
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const fs=require('node:fs')
const {execFileSync}=require('node:child_process')
const ts=require('/tmp/gridex-maintenance870/node_modules/typescript')
const rev='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
const sha=x=>crypto.createHash('sha256').update(x).digest('hex')
const clone=structuredClone
const diff=fs.readFileSync('integration.patch','utf8')
function source(file,patch=true){
  const git=execFileSync('/usr/bin/git',['-C','../claim888','show',rev+':lib/'+file+'.ts'],{encoding:'utf8'})
  if(!patch)return git
  let code=git
  for(const part of diff.split(/^--- a\//m).slice(1))if(part.startsWith('lib/'+file+'.ts\n')){
    for(const hunk of part.split(/^@@ .*@@\n/m).slice(1)){
      const lines=hunk.trimEnd().split('\n')
      const find=lines.filter(x=>x[0]!=='+').map(x=>x.slice(1)).join('\n')
      const add=lines.filter(x=>x[0]!=='-').map(x=>x.slice(1)).join('\n')
      assert.equal(code.split(find).length,2)
      code=code.replace(find,()=>add)
    }
  }
  return code
}
const deps={'server-only':{},'node:util':require('node:util'),'node:net':{isIP:require('node:net').isIP},'node:zlib':require('node:zlib'),'node:crypto':crypto}
function load(src){
  const compiled=ts.transpileModule(src,{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
  assert.equal(compiled.diagnostics.length,0)
  const out={}
  new Function('exports','require',compiled.outputText)(out,key=>{assert.ok(Object.hasOwn(deps,key),key);return deps[key]})
  return out
}
function moduleAt(name,alias){
  const out=load(source(name));deps['@/lib/'+name]=out
  if(alias)deps[alias]=out
  return out
}
let tables,files,forwarded,writes,reads,blocked
const scope={companyId:'company',customerId:'customer',contractId:'contract',requestId:'request',outboxId:'outbox',logId:'log',recipient:'fixture@example.invalid',signatureSha256:sha('fixture-sig')}
const stamp='2026-12-27T15:52:55.123456+00:00'
const company={name:'Provbolaget',legalName:'Provbolaget',snapshotSha256:sha('comm'),portalUrl:'https://example.invalid'}
const archiveError=new Error('retention_hold')
function query(t){
  const filters=[]
  let update,insert
  return {
    select(){return this},eq(k,v){filters.push(x=>x[k]===v);return this},is(k,v){return this.eq(k,v)},
    not(k,op,v){assert.equal(op,'is');filters.push(x=>x[k]!==v);return this},
    insert(v){writes++;insert=clone(v);return this},update(v){writes++;update=clone(v);return this},
    single(){return this.maybeSingle()},
    async maybeSingle(){
      assert.ok(Object.hasOwn(tables,t),t)
      if(insert){assert.equal(t,'customer_contract_documents');tables[t].push({id:'archived',...insert})}
      const found=tables[t].filter(x=>filters.every(filter=>filter(x)))
      if(found.length>1)return {error:'ambiguous'}
      if(found.length && update)Object.assign(found[0],update)
      return {data:clone(found[0]??null)}
    }
  }
}
const tenantSelect=(company,t)=>query(t).eq('company_id',company)
const db={from:query,storage:{from:bucket=>({
  async upload(path,bytes,options){
    writes++;assert.equal(options.upsert,false);assert.equal(options.contentType,'application/pdf')
    if(files.has(path))return {error:{statusCode:409}}
    files.set(path,{bucket,bytes:Buffer.from(bytes)});return {}
  },
  async download(path){
    reads++
    const file=files.get(path)
    if(!file || file.bucket!==bucket)return {error:'unavailable'}
    return {data:new Blob([file.bytes])}
  }
})},
async rpc(name,p){
  assert.equal(name,'gridex_complete_online_signature_poa_archive_v1')
  const poa=tables.powers_of_attorney[0];assert.equal(poa.document_path,p.p_path)
  assert.equal(poa.metadata.document_archive.evidence_sha256,p.p_evidence_sha256)
  assert.equal(sha(files.get(p.p_path).bytes),p.p_sha256)
  assert.equal(files.get(p.p_path).bytes.length,p.p_size_bytes)
  poa.document_id='mandate-doc';poa.metadata.online_signature_archive_pending=false
  tables.customer_authorization_documents=[{id:poa.document_id,company_id:p.p_company_id,customer_id:p.p_customer_id,
    customer_contract_id:p.p_contract_id,document_type:'power_of_attorney',file_path:p.p_path,file_checksum:p.p_sha256,
    status:'active',storage_bucket:'customer-documents',mime_type:'application/pdf',
    power_of_attorney_id:p.p_poa_id,file_name:'fullmakt-'+poa.reference+'.pdf',reference:poa.reference,
    file_size_bytes:p.p_size_bytes,upload_idempotency_key:'online-poa:'+p.p_poa_id,
    metadata:{source:'ops_online_signature',evidence_sha256:p.p_evidence_sha256,signature_request_id:p.p_request_id,signature_snapshot_sha256:scope.signatureSha256}}]
  return {data:{power_of_attorney_id:p.p_poa_id}}
}}
Object.assign(deps,{
  '@/lib/supabase/service':{supabaseService:db},
  '@/lib/supabase/tenantDb':{tenantDb:()=>({unscoped:()=>db})},
  '@/lib/supabase/tenantQuery':{tenantSelect,tenantUpdate:(company,t,v)=>tenantSelect(company,t).update(v)},
  '@/lib/ediel/retention/customerRecordClasses':{
    requireContractRecordsAvailable:async()=>{if(blocked)throw archiveError},
    requireCustomerRecordAvailable:async()=>{if(blocked)throw archiveError}},
  './poaEvidenceCompletion':{ensurePoaVerificationReference:async()=>clone(tables.powers_of_attorney[0])},
  '@/lib/website/customerApplicationCommunication':{companyEmailContext:async()=>company},
  '@/lib/email/sendCompanyEmail':{sendCompanyEmail:async input=>{forwarded=clone(input);throw new Error('test_stop_before_transport')}}
})
for(const name of ['tenant/storageObjectScope','email/fullmaktPdf','documents/pdfStructure','time/instantMicros',
  'customers/poaReadiness','email/poaMailEvidence','customers/poaDocuments','pricing/unitConversion',
  'pricing/componentPeriods','pricing/snapshotComponents','email/contractStartDate','time/stockholm','time/withdrawalDeadline'])moduleAt(name)
for(const name of ['documents','agreementPdf','frozenPriceDisplay'])moduleAt('customer-contracts/'+name,'./'+name)
for(const name of ['./productionReceiptTerms','@/lib/customer-legal/earlyStartRequest','./waitingNewBusiness',
  '@/lib/customer-legal/dynamicPriceConsent','./confirmationDelivery','@/lib/auth/urls','@/lib/email/companyEmailSettings',
  '@/lib/email/emailTemplates','@/lib/email/templateRenderer','@/lib/email/emailOutbox','@/lib/env/supabaseServer',
  '@/lib/customer-contracts/invoiceFeeRule','@/lib/production/offerGate'])deps[name]={}
const review=load(fs.readFileSync('lib/customer-contracts/confirmationArchive.ts','utf8')).inspectOnlineConfirmationArchive
const online=moduleAt('customer-contracts/onlineSigning')
const original=load(source('customer-contracts/onlineSigning',false))
let deniedWake=0
// The application uses a deferred import here. No dispatch implementation or
// network client is loaded. A stopped deferred import is handled by #1647.
Object.defineProperty(deps,'@/lib/customer-operations/signedSwitchDispatch',{get(){deniedWake++;throw new Error('test_no_dispatch')}})
async function produce(optional){
  files=new Map();writes=reads=0;blocked=false
  const base={company_id:'company',customer_id:'customer'}
  const legal={legal_bundle_version_document_id:'legal-1',title:'Provavtal',module_key:'contract',legal_document_version:'v1'}
  const terms={...legal,legal_bundle_version_document_id:'legal-2',module_key:'power_of_attorney',title:'Provfullmakt'}
  const signedAt=stamp
  const versions={contract_publication_version_id:'pub',contract_product_version_id:'prod',contract_price_snapshot_id:'snap',price_plan_version_id:'plan',legal_bundle_version_id:'bundle'}
  const receipt={...base,...versions,request_id:'request',contract_id:'contract',contract_number:'Avtal / 42',contract_name:'Fiktivt elavtal',
    contract_type:'fixed',signed_at:signedAt,customer_name:'Provkund',customer_number:'N1',offer_reference:'offer',starts_at:'2027-01-02',
    pricing_snapshot:{base_price_components:[{source_type:'fixed',fixed_price_sek_per_kwh:1.04}]},pricing_snapshot_sha256:sha('price'),
    legal_versions:optional?[legal,terms]:[legal],signature_snapshot_sha256:scope.signatureSha256}
  const poa=optional?{...base,schema:'ops_online_poa_v1',power_of_attorney_id:'mandate',signature_request_id:'request',
    customer_contract_id:'contract',accepted_at:signedAt,legal_bundle_version_id:'bundle',legal_bundle_version_document_id:'legal-2',
    scopes:['supplier_switch'],legal_text:{title:'Provfullmakt',body:'Endast fiktiv provning.',version:'v1'},
    customer:{name:'Provkund',identity:'test'}}:{}
  const signature={schema:'gridex_online_contract_signature_v2',...base,...versions,contract_id:'contract',signature_request_id:'request',
    contract_number:receipt.contract_number,offer_reference:'offer',tenant_communication_snapshot_sha256:company.snapshotSha256,
    pricing_snapshot_sha256:receipt.pricing_snapshot_sha256,accepted_at:signedAt,recipient_email:scope.recipient,
    legal_versions:clone(receipt.legal_versions),power_of_attorney_snapshot:clone(poa)}
  const contract={id:'contract',...base,...versions,status:'signed',energy_direction:'consumption',signed_version:'v1',contract_version:'v1',
    document_sha256:null,signature_snapshot_sha256:scope.signatureSha256,signature_snapshot:signature,signed_at:signedAt,
    snapshot_hash:receipt.pricing_snapshot_sha256,tenant_communication_snapshot_sha256:company.snapshotSha256,contract_number:receipt.contract_number,offer_reference:'offer'}
  const mandate={...base,id:'mandate',reference:'PROV',customer_contract_id:'contract',source:'ops_online_signature',status:'signed',
    signer_name:'Provkund',signer_identity_number:'test',method:'secure_link_click',signed_at:signedAt,accepted_at:signedAt,revoked_at:null,
    metadata:{online_signature_archive_pending:true},updated_at:null,document_path:null,fullmakt_snapshot:clone(poa),
    evidence_payload:{signature_request_id:'request',signature_snapshot_sha256:scope.signatureSha256,capture_source:'actual_signing_request',
      verification_reference:'PROV',ip_address:'192.0.2.1',ip_address_source:'signer_reported'}}
  tables={customer_contracts:[contract],powers_of_attorney:optional?[mandate]:[],customer_contract_documents:[],
    customers:[{company_id:'company',id:'customer',full_name:'Provkund'}], companies:[{id:'company',name:'Provbolaget'}]}
  async function stopped(fn){
    forwarded=null
    await assert.rejects(fn.deliverSignedContractReceipt(receipt),/test_stop_before_transport/)
    assert.equal(forwarded.eventKey,'contract.confirmation_sent')
    return forwarded
  }
  const created=await stopped(online)
  assert.equal(created.attachments[0].filename,'avtalsbekraftelse-Avtal-42.pdf')
  assert.equal(created.attachments.length,optional?2:1)
  const before=await stopped(original)
  assert.equal(before.attachments[0].filename,'avtalsbekraftelse-Avtal / 42.pdf')
  assert.equal(before.attachments[0].content,created.attachments[0].content)
  const after=await stopped(online)
  assert.deepEqual(after,created)
  assert.equal(files.size,created.attachments.length)
  scope.documentSha256=contract.document_sha256
  const outbox={...base,id:'outbox',email_type:after.eventKey,to_email:after.to,provider_idempotency_key:'tenant-email:company:outbox',
    communication_log_id:'log',status:'queued',attempts:0,dead_letter_at:null,attachments:clone(after.attachments)}
  tables.tenant_email_outbox=[outbox]
  tables.communication_logs=[{...base,id:'log',contract_id:'contract',template_key:after.templateKey,event_key:after.eventKey,
    recipient_email:after.to,status:'queued',sent_at:null,delivered_at:null,failed_at:null,bounced_at:null,complained_at:null,provider_message_id:null,metadata:{...after.metadata,company_email_revision:'outbox'}}]
  console.log('PASS delivery stopped before email, repeat restored identical filenames and bytes, PDF sizes',
    after.attachments.map(x=>Buffer.from(x.content,'base64').length))
}
async function run(optional){
  await produce(optional)
  const original=clone(tables), saved=[...files].map(([path,data])=>[path,data.bucket,data.bytes])
  const oldWrites=writes
  reads=0
  assert.deepEqual(await review(scope),{status:'observed',count:optional?2:1,sendAuthorized:false})
  assert.equal(reads,optional?2:1)
  let count=0
  async function deny(test,mutate){
    const args=clone(scope)
    tables=clone(original);blocked=false
    files=new Map(saved.map(([path,bucket,bytes])=>[path,{bucket,bytes:Buffer.from(bytes)}]))
    const doc=tables.customer_contract_documents[0], log=tables.communication_logs[0], out=tables.tenant_email_outbox[0], c=tables.customer_contracts[0]
    mutate({args,doc,gen:doc.generation_snapshot,log,out,c,first:out.attachments[0],second:out.attachments[1],
      sig:c.signature_snapshot,poa:tables.powers_of_attorney[0],auth:tables.customer_authorization_documents?.[0]})
    assert.deepEqual(await review(args),{status:'held',count:0,sendAuthorized:false},test)
    assert.equal(writes,oldWrites);count++
  }
  for(const key of Object.keys(scope))await deny('scope '+key,({args})=>args[key]='other')
  for(const key of ['company_id','customer_contract_id','storage_bucket','storage_path','document_type','mime_type','verified_at','archived_at','document_sha256','generated_at'])
    await deny('doc '+key,({doc})=>doc[key]=null)
  for(const key of Object.keys(original.customer_contract_documents[0].generation_snapshot))
    await deny('generated '+key,({gen})=>gen[key]=null)
  for(const key of ['company_id','customer_id','contract_id','signature_request_id','contract_publication_version_id','price_plan_version_id',
    'legal_bundle_version_id','contract_price_snapshot_id','contract_product_version_id','tenant_communication_snapshot_sha256','recipient_email'])
    await deny('signature '+key,({sig})=>sig[key]='other')
  await deny('microseconds',({gen})=>gen.signed_at=stamp.replace('456','457'))
  await deny('stale status',({c})=>c.status='cancelled')
  await deny('stale log',({log})=>log.metadata.signature_request_id='other')
  await deny('different contact',({out})=>out.to_email='other@example.invalid')
  await deny('old attempt',({out})=>out.attempts=1)
  for (const key of ['sent_at','delivered_at','failed_at','bounced_at','complained_at','provider_message_id'])
    await deny('queued log conflict '+key,({log})=>log[key]=stamp)
  await deny('extra',({out,first})=>out.attachments.push(first))
  await deny('missing',({out})=>out.attachments.pop())
  await deny('filename',({first})=>first.filename='other.pdf')
  await deny('type',({first})=>first.contentType='text/plain')
  await deny('encoding',({first})=>first.content+='=')
  await deny('changed pdf',({first})=>first.content=Buffer.from('test').toString('base64'))
  await deny('missing archive',({doc})=>files.delete(doc.storage_path))
  await deny('changed archive',({doc})=>files.get(doc.storage_path).bytes[0]^=1)
  await deny('duplicate metadata',({doc})=>tables.customer_contract_documents.push(doc))
  await deny('retention hold',()=>blocked=true)
  await deny('consistent non-PDF',({args,c,doc,log,first})=>{
    const bytes=Buffer.from('%PDF-1.4\n%%EOF'), hash=sha(bytes)
    first.content=bytes.toString('base64')
    args.documentSha256=c.document_sha256=doc.document_sha256=log.metadata.document_sha256=hash
    doc.storage_path=deps['./documents'].signedContractPath({companyId:'company',customerContractId:'contract',documentSha256:hash})
    files.set(doc.storage_path,{bucket:doc.storage_bucket,bytes})
  })
  if(optional){
    await deny('wrong order',({out})=>out.attachments.reverse())
    await deny('second content',({first,second})=>second.content=first.content)
    await deny('second filename',({second})=>second.filename='other.pdf')
    await deny('revoked',({poa})=>poa.revoked_at=stamp)
    await deny('old owner',({poa})=>poa.customer_id='other')
    await deny('changed evidence',({poa})=>poa.signer_name='other')
    await deny('changed archive',({poa})=>files.get(poa.document_path).bytes[0]^=1)
    await deny('foreign evidence',({auth})=>auth.metadata.signature_request_id='other')
    for(const key of ['file_checksum','file_size_bytes','power_of_attorney_id','file_name','upload_idempotency_key','reference'])
      await deny('wrong proof '+key,({auth})=>auth[key]='other')
    await deny('wrong evidence',({auth})=>auth.metadata.evidence_sha256='other')
    await deny('wrong company',({auth})=>auth.company_id='other')
    await deny('missing proof',()=>tables.customer_authorization_documents=[])
    await deny('not completed',({poa})=>poa.metadata.online_signature_archive_pending=true)
    await deny('foreign original',({poa})=>poa.metadata.document_archive.original_upload=true)
  }
  console.log('PASS',optional?'agreement + POA':'agreement',count,'explicit holds, no writes by inspection')
}
run(false).then(()=>run(true)).then(()=>{assert.equal(deniedWake,3);console.log('PASS dispatch unavailable, provider absent, 0 sends')}).catch(e=>{console.error(e.message,e.stack.split('\n').slice(-5).join('\n'));process.exitCode=1})
