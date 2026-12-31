'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {spawn,execFileSync}=require('node:child_process'), readline=require('node:readline')
const ts=require('/tmp/gridex-maintenance870/node_modules/typescript')
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const tree='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
const plan=JSON.parse(fs.readFileSync('../plan1064/plan.json'))
assert.equal(plan.tree,tree)
const entries=new Map(plan.files.map(r=>[r.path,r]))
const receipt=JSON.parse(fs.readFileSync('../plan1064/variants.json')).receipt
const fixture=fs.readFileSync('enriched.sql','utf8')
assert.equal(sha(fixture),'ea766fd7161b57ef85298785c38395b1b7c7621b8eb7be0be5f6d9c5de3f5234')
const seed=fixture.split("SELECT 'synthetic-only',current_setting('queue1064.poa')")[0]
assert(seed.includes('END $fixture$;') && !/\b(?:commit|rollback)\b|\\/i.test(seed.replace("E'\\n'","")))
const scope='10610000-0000-4000-8000-0000000000', co=scope+'01',cu=scope+'02',si=scope+'04'
const ct='10640000-0000-4000-8000-000000000007',rq='10640000-0000-4000-8000-000000000008'
const bundle='10640000-0000-4000-8000-000000000014',bucket='customer-documents'
const dir=process.argv[3],psql='/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin/psql'
let poa,job,filename,filehash,archivePath,doc,uploads=0,downloads=0,completions=0,phase='source'
const sourceHashes={}
assert(['final'].includes(process.env.F27_PIN))
const pin=JSON.parse(fs.readFileSync('f27-'+process.env.F27_PIN+'.json'))
const failures=[]
const demand=(v,msg)=>{if(!v&&!failures.includes(msg))failures.push(msg)}
function source(name){
 const p='lib/'+name+'.ts',r=receipt[p]??entries.get(p)
 if(name==='email/sendCompanyEmail'&&pin.override){
  const msg=fs.readFileSync(pin.override)
  assert.equal(sha(msg),pin.app)
  sourceHashes[p]=sha(msg)
  return msg.toString()
 }
 const src=(r?.source||r?.file)?fs.readFileSync('../'+(r.source||r.file)):execFileSync('git',['--no-lazy-fetch','-C','../save1048','show',(r?plan.A:tree)+':'+p])
 if(r)assert.equal(sha(src),r.sha256)
 sourceHashes[p]=sha(src)
 return src.toString()
}
const deps={'server-only':{},'node:net':{isIP:require('node:net').isIP},'node:crypto':crypto,'node:zlib':require('node:zlib'),'node:util':require('node:util')}
const deny=new Proxy({}, {get(){throw Error('unused_dependency_called')}})
function compile(name,alias){
 const compiled=ts.transpileModule(source(name),{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
 assert.equal(compiled.diagnostics.length,0)
 const out={}
 new Function('exports','require',compiled.outputText)(out,key=>{
  if(Object.hasOwn(deps,key))return deps[key]
  if(name==='email/emailOutbox'||name.startsWith('website/')||name==='customer-contracts/onlineSigning'||key==='@/lib/integrations/publicReferences')return deny
  throw Error('missing import '+key)
 })
 if(alias)deps[alias]=out
 deps['@/lib/'+name]=out
 return out
}
let p,iter,errors='',cursor=Promise.resolve()
async function queryRaw(sql){
 assert(!sql.replace("E'\\n'","").includes('\\'))
 p.stdin.write(sql+"\n")
 const next=await iter.next()
 if(next.done)throw Error('local_pg_statement_failed')
 return JSON.parse(next.value)
}
function query(sql){
 const ret=cursor.then(()=>queryRaw(sql));cursor=ret;return ret
}
function lit(v){
 if(typeof v==='object'&&v!==null)return "convert_from(decode('"+Buffer.from(JSON.stringify(v)).toString('hex')+"','hex'),'UTF8')::jsonb"
 assert(typeof v==='string'&&!v.includes('\\')&&!v.includes('\n')&&!v.includes('\0'))
 return "'"+v.replaceAll("'","''")+"'"
}
const id=s=>{assert.match(s,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);return s}
function table(t,update){
 const allowed={communication_logs:{company_id:co},tenant_email_outbox:{company_id:co},email_event_rules:{company_id:co},company_email_templates:{company_id:co},company_email_settings:{company_id:co},tenant_legal_profiles:{company_id:co},customer_contract_documents:{company_id:co,customer_contract_id:ct,document_type:'signed_contract_pdf'},companies:{id:co},customers:{id:cu,company_id:co},customer_sites:{id:si,customer_id:cu,company_id:co},
 customer_contracts:{company_id:co,id:ct},powers_of_attorney:{company_id:co,customer_id:cu,id:poa},
 legal_bundle_versions:{company_id:co,id:bundle},legal_bundle_version_documents:{legal_bundle_version_id:bundle,module_key:'power_of_attorney'}}
 assert(Object.hasOwn(allowed,t))
 const filters=[],nonnull=[];let inserted=null
 let sort='',cap='',list=''
 const q={
 order(k,o){assert(['created_at','status','updated_at'].includes(k));sort=' ORDER BY '+k+(o.ascending?' ASC':' DESC');return q},
 limit(n){assert.equal(n,1);cap=' LIMIT 1';return q},
 in(k,a){assert.equal(k,'status');assert.equal(t,'tenant_email_outbox');list=' AND status IN ('+a.map(lit).join(',')+')';return q},
 then(resolve,reject){return q.maybeSingle().then(({data})=>resolve({data:data?[data]:[]}),reject)},
 eq(k,v){if(k!=='document_sha256')assert.match(k,/^[a-z_]+$/);else assert(v===null||/^[0-9a-f]{64}$/.test(v));filters.push([k,v]);return q},
 is(k,v){assert.equal(v,null);return q.eq(k,v)},select(){return q},
 update(v){assert.equal(t,'customer_contracts');update=v;return q},
 insert(v){assert.equal(t,'customer_contract_documents');inserted=v;return q},
 not(k,op,v){assert(['archived_at','verified_at'].includes(k)&&op==='is'&&v===null);nonnull.push(k+' IS NOT NULL');return q},
 async single(){const r=await q.maybeSingle();assert(r.data);return r},
 async maybeSingle(){
  if(inserted){
    for(const [k,v] of Object.entries(allowed[t]))assert.equal(inserted[k],v)
    assert.equal(inserted.storage_bucket,contractBucket);assert.equal(inserted.storage_path,contractPath)
    assert.equal(inserted.document_sha256,contractHash)
    const keys=Object.keys(inserted);assert.deepEqual(keys.slice().sort(),['company_id','customer_contract_id','document_type','storage_bucket','storage_path','mime_type','document_sha256','generated_at','generation_snapshot','archived_at','verified_at'].sort())
    const stmt='WITH v AS (INSERT INTO public.customer_contract_documents ('+keys.join(',')+') VALUES ('+keys.map(k=>lit(inserted[k])).join(',')+') RETURNING *) SELECT to_jsonb(v) FROM v;'
    phase='insert real contract metadata';return {data:await query(stmt)}
  }
  const required={...allowed[t]};if(t==='legal_bundle_version_documents')delete required.module_key
  for(const [k,v] of Object.entries(required))assert(filters.some(x=>x[0]===k&&x[1]===v),t+':'+k)
  const where=filters.map(([k,v])=>v===null?k+' IS NULL':k+'='+(typeof v==='boolean'?String(v):lit(v))).concat(nonnull).join(' AND ')+list+sort+cap
  if(t==='customer_contracts'&&update){
    assert.deepEqual(update,{document_sha256:contractHash})
    assert(filters.some(([k,v])=>k==='document_sha256'&&v===null))
    phase='bind contract hash'
    return {data:await query('WITH v AS (UPDATE public.customer_contracts SET document_sha256='+lit(contractHash)+' WHERE '+where+' RETURNING document_sha256) SELECT to_jsonb(v) FROM v;')}
  }
  if(!update)return {data:await query('SELECT coalesce((SELECT to_jsonb(x) FROM public.'+t+' x WHERE '+where+"),'null'::jsonb);")}
  assert.equal(t,'powers_of_attorney')
  assert(filters.some(x=>x[0]==='updated_at')&&filters.some(x=>x[0]==='document_path'))
  assert(Object.keys(update).every(k=>['metadata','updated_at','document_path'].includes(k)))
  const set=Object.entries(update).map(([k,val])=>k+'='+lit(val)).join(',')
  return {data:await query('WITH v AS (UPDATE public.powers_of_attorney SET '+set+' WHERE '+where+" RETURNING id,updated_at) SELECT coalesce((SELECT to_jsonb(v) FROM v),'null'::jsonb);")}
 }}
 return q
}
const tenantSelect=(company,t)=>{assert.equal(company,co);return table(t).eq('company_id',co)}
const tenantUpdate=(company,t,v)=>{assert.equal(company,co);return table(t,v).eq('company_id',co)}
const contractBucket='customer-contract-documents'
let contractHash,contractPath,contractFile,agreementUploads=0,agreementDownloads=0,stops=0,wakes=0
const contractStorage={
 async upload(key,bytes,opts){
   phase='archive contract bytes'
   assert.equal(++agreementUploads,1);assert.equal(opts.upsert,false);assert.equal(opts.contentType,'application/pdf')
   const buf=Buffer.from(bytes)
   assert(buf.length>400&&buf.length<260000&&deps['@/lib/documents/pdfStructure'].inspectPdfStructure(buf).ok)
   contractHash=sha(buf);contractPath=co+'/'+ct+'/signed-contract-'+contractHash+'.pdf'
   assert.equal(key,contractPath);contractFile=path.join(home,contractPath)
   fs.mkdirSync(path.dirname(contractFile),{recursive:true,mode:0o700})
   const fd=fs.openSync(contractFile,'wx',0o600)
   try{fs.writeFileSync(fd,buf);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
   const actual=fs.readFileSync(contractFile);assert(actual.equals(buf));assert.equal(sha(actual),contractHash)
   assert.equal(fs.statSync(contractFile).mode&0o077,0)
   assert.equal(await query("INSERT INTO pg_temp.poa1065_file VALUES ("+lit(key)+",decode('"+actual.toString('hex')+"','hex'));"+
    "INSERT INTO storage.buckets(id,name,public) VALUES ('customer-contract-documents','customer-contract-documents',false) ON CONFLICT(id) DO NOTHING;"+
    "INSERT INTO storage.objects(bucket_id,name,metadata) SELECT 'customer-contract-documents',path,jsonb_build_object('local_fixture',true,'size',octet_length(bytes),'sha256',encode(sha256(bytes),'hex'),'mimetype','application/pdf') FROM pg_temp.poa1065_file f WHERE path="+lit(key)+" AND encode(sha256(bytes),'hex')="+lit(contractHash)+" AND NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='customer-contract-documents' AND name=f.path);"+
    "SELECT to_jsonb(EXISTS(SELECT FROM pg_temp.poa1065_file f JOIN storage.objects o ON o.name=f.path JOIN storage.buckets b ON b.id=o.bucket_id WHERE NOT b.public AND o.bucket_id='customer-contract-documents' AND (o.metadata->>'local_fixture')::boolean AND (o.metadata->>'size')::integer="+actual.length+" AND o.metadata->>'sha256'="+lit(contractHash)+"));"),true)
   return {}
 },
 async download(key){assert.equal(key,contractPath);agreementDownloads++;return {data:new Blob([fs.readFileSync(contractFile)])}}
}
const local={
 from(b){if(b===contractBucket)return contractStorage;assert.equal(b,bucket);return {
  async upload(key,bytes,opts){
   assert.equal(opts.upsert,false);assert.equal(opts.contentType,'application/pdf')
   assert.equal(++uploads,1)
   const buf=Buffer.from(bytes)
   assert(buf.length>400&&buf.length<200000&&buf.subarray(0,5).toString()==='%PDF-')
   assert(deps['@/lib/documents/pdfStructure'].inspectPdfStructure(buf).ok)
   filehash=sha(buf)
   archivePath='companies/'+co+'/customers/'+cu+'/powers-of-attorney/'+poa+'/fullmakt-'+filehash+'.pdf'
   assert.equal(key,archivePath)
   filename=path.join(home,archivePath)
   fs.mkdirSync(path.dirname(filename),{recursive:true,mode:0o700})
   const fd=fs.openSync(filename,'wx',0o600)
   try{fs.writeFileSync(fd,buf);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
   const actual=fs.readFileSync(filename); assert(actual.equals(buf));assert.equal(sha(actual),filehash)
   assert.equal(fs.statSync(filename).mode&0o077,0)
   // Real bytes copied into a TEMP table from the read-back file. The storage catalog here
   // is a marked, local-only model. No claim is made about a Supabase Storage provider.
   const ok=await query("CREATE TEMP TABLE poa1065_file(path text primary key, bytes bytea NOT NULL) ON COMMIT DROP;"+
     "INSERT INTO pg_temp.poa1065_file VALUES ("+lit(key)+",decode('"+actual.toString('hex')+"','hex'));"+
     "INSERT INTO storage.buckets(id,name,public) VALUES ('customer-documents','customer-documents',false) ON CONFLICT(id) DO NOTHING;"+
     "INSERT INTO storage.objects(bucket_id,name,metadata) SELECT 'customer-documents',path,jsonb_build_object('local_fixture',true,'size',octet_length(bytes),'sha256',encode(sha256(bytes),'hex'),'mimetype','application/pdf') FROM pg_temp.poa1065_file f WHERE encode(sha256(bytes),'hex')="+lit(filehash)+" AND NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='customer-documents' AND name=f.path);"+
     "SELECT to_jsonb(EXISTS(SELECT FROM pg_temp.poa1065_file f JOIN storage.objects o ON o.name=f.path JOIN storage.buckets b ON b.id=o.bucket_id WHERE NOT b.public AND o.bucket_id='customer-documents' AND (o.metadata->>'local_fixture')::boolean AND (o.metadata->>'size')::integer="+actual.length+" AND o.metadata->>'sha256'="+lit(filehash)+"));")
   assert.equal(ok,true)
   return {}
  },
  async download(key){
   assert.equal(key,archivePath);downloads++
   return {data:new Blob([fs.readFileSync(filename)])}
  }
 }}
}
const db={from:table,storage:local,rpc:async (name,a)=>{
 if(name==='gridex_queue_company_email_v1'){
   phase='internal enqueue '+requestCount
   assert.equal(a.p_company_id,co)
   const m=a.p_outbox,l=a.p_log,expected=a.p_expected_status
   assert.equal(l.company_id,co);assert.equal(l.customer_id,cu);assert(l.idempotency_key.includes(rq))
   assert.equal(expected, [null,null,null,'failed','queued'][requestCount])
   if(m){
    assert.equal(m.company_id,co);assert.equal(m.customer_id,cu);assert.equal(m.communication_log_id,l.id)
    assert.equal(m.to_email,'testkund@seed1061.invalid');assert.equal(m.status,'queued');assert.equal(m.attempts,0)
    assert.equal(m.attachments.length,requestCount%2?2:0)
    if(requestCount===2)original=structuredClone({l,m})
    if(requestCount===1){
     assert.equal(l.event_key,'contract.confirmation_sent')
     assert.equal(injected++,0)
     return {data:null,error:new Error('synthetic_confirmation_enqueue_error')}
    }
   }else{
    assert.equal(requestCount,1);assert.equal(l.status,'failed');assert.equal(injected,1)
   }
   const rpc="public.gridex_queue_company_email_v1("+lit(co)+","+lit(l)+","+(m?lit(m):"NULL")+","+(expected?lit(expected):"NULL")+")"
   const call="SET LOCAL ROLE service_role; SELECT coalesce("+rpc+",'null'::jsonb); RESET ROLE;"
   const data=await query(call)
   assert.equal(data.id,l.id);assert.equal(data.status,l.status)
   if(m)assert.equal(data.metadata.company_email_revision,m.id)
   phase='duplicate SQL '+requestCount
   assert.equal(await query(call),null)
   pairs.push([id(l.id),m?id(m.id):null,l.idempotency_key])
   return {data}
 }
 assert.equal(name,'gridex_complete_online_signature_poa_archive_v1')
 assert.equal(a.p_poa_id,poa);assert.equal(a.p_company_id,co);assert.equal(a.p_customer_id,cu)
 assert.equal(a.p_contract_id,ct);assert.equal(a.p_request_id,rq);assert.equal(a.p_path,archivePath)
 assert.equal(sha(fs.readFileSync(filename)),a.p_sha256)
 assert.equal(fs.statSync(filename).size,a.p_size_bytes)
 assert.match(a.p_evidence_sha256,/^[a-f0-9]{64}$/)
 const params=[co,cu,ct,rq,poa,archivePath,filehash,a.p_evidence_sha256]
 const call=parts=>'public.'+name+'('+parts.map(lit).join(',')+','+a.p_size_bytes+')'
 if(!completions){
  phase='wrong-checksum'
  const bad=[...params];bad[6]='0'.repeat(64)
  await query("SET LOCAL ROLE service_role; DO $x$ BEGIN PERFORM "+call(bad)+"; RAISE EXCEPTION 'invalid_checksum_accepted'; EXCEPTION WHEN SQLSTATE '23514' THEN IF SQLERRM<>'poa_archive_private_pdf_invalid' THEN RAISE;END IF; END $x$; RESET ROLE;SELECT 1;")
 }
 phase='archive-rpc'
 const result=await query("SET LOCAL ROLE service_role;SELECT "+call(params)+"; RESET ROLE;")
 assert.equal(result.power_of_attorney_id,poa);assert.equal(result.sha256,filehash)
 if(doc)assert.equal(doc,result.document_id)
 doc=id(result.document_id);completions++
 return {data:result}
}}
Object.assign(deps,{
 '@/lib/supabase/service':{supabaseService:db},'@/lib/supabase/tenantDb':{tenantDb:c=>{assert.equal(c,co);return {unscoped:()=>db}}},
 '@/lib/supabase/tenantQuery':{tenantSelect,tenantUpdate},
 '@/lib/ediel/retention/customerRecordClasses':{requireCustomerRecordAvailable:async input=>{
   assert.equal(input.companyId,co);assert.equal(input.retentionClass,'contract_signed_pdf_bytes');id(input.targetId)
   const check=await query("SET LOCAL ROLE service_role; SELECT public.ediel_require_customer_record_available_v1("+lit(co)+",'contract_signed_pdf_bytes',"+lit(input.targetId)+"); RESET ROLE;")
   assert.equal(check.status,'not_tombstoned');assert.equal(check.companyId,co);assert.equal(check.targetId,input.targetId)
   assert.equal(check.customerId,cu);assert.equal(check.retentionClass,'contract_signed_pdf_bytes');assert.equal(check.authorizesProviderEntry,false)
 },requireContractRecordsAvailable:async input=>{
   assert.equal(input.companyId,co);assert.equal(input.contractId,ct)
   await query("SET LOCAL ROLE service_role; DO $guard$ BEGIN PERFORM public.ediel_require_contract_records_available_v1("+lit(co)+","+lit(ct)+"); END $guard$; RESET ROLE; SELECT 1;")
 }}
})
for(const n of ['tenant/storageObjectScope','email/fullmaktPdf','documents/pdfStructure','time/instantMicros','customers/poaReadiness','email/poaMailEvidence'])compile(n)
compile('customers/poaEvidenceCompletion','./poaEvidenceCompletion')
compile('customers/poaDocuments')
for(const n of ['pricing/unitConversion','pricing/componentPeriods','pricing/snapshotComponents','email/contractStartDate','time/stockholm','time/withdrawalDeadline'])compile(n)
for(const name of ['documents','agreementPdf','frozenPriceDisplay'])compile('customer-contracts/'+name,'./'+name)
compile('website/customerApplicationShared','./customerApplicationShared')
compile('website/customerApplicationCommunication')

const pairs=[];let injected=0,original,seal
for(const n of ['companyEmailSettings','communicationLogs','eventVariableContracts','templateRenderer','emailTemplates','emailOutbox','sendCompanyEmail'])compile('email/'+n,'./'+n)
console.warn=()=>{}
const seenMail=new Map(),witness=[]
let requestCount=0,baseReads=0,signatureHash,priceHash
deps['@/lib/auth/urls']={getBaseAppUrl(){baseReads++;return 'https://example.invalid'}}
deps['@/lib/email/sendCompanyEmail']={async sendCompanyEmail(input){
 const confirmation=requestCount%2===0
 phase=confirmation?'inspect confirmation':'inspect withdrawal'
 const expected=confirmation?'contract.confirmation_sent':'contract.cooling_off_sent'
 const key='online_signature:'+rq+':'+(confirmation?'confirmation':'cooling_off')
 assert.equal(input.eventKey,expected)
 assert.equal(input.templateKey,expected)
 assert.equal(input.idempotencyKey,key)
 assert.equal(input.companyId,co);assert.equal(input.customerId,cu)
 assert.equal(input.to,'testkund@seed1061.invalid');assert.equal(input.legalOrCritical,true)
 assert.equal(input.variables.portal_url,'https://example.invalid')
 assert.equal(input.variables.customer_email,input.to)
 assert(input.variables.cancellation_deadline)
 assert.equal(input.metadata.signature_request_id,rq)
 assert.equal(input.metadata.contract_id,ct)
 assert.equal(input.metadata.signature_snapshot_sha256,signatureHash)
 assert.equal(input.metadata.source,'canonical_online_signature')
 if(confirmation){
   assert.equal(input.metadata.document_sha256,contractHash)
   assert.equal(input.metadata.pricing_snapshot_sha256,priceHash)
   assert.equal(input.metadata.legal_bundle_version_id,bundle)
   assert.equal(input.attachments.length,2)
   for(const [i,disk] of [contractFile,filename].entries()){
     const part=input.attachments[i]
     assert.equal(part.contentType,'application/pdf')
     assert(typeof part.filename==='string' && part.filename.endsWith('.pdf') && !part.filename.includes('/'))
     assert.equal(part.content,fs.readFileSync(disk).toString('base64'))
   }
 }else{
   assert.equal(input.attachments,undefined)
   assert.equal(input.metadata.document_sha256,undefined)
 }
 const fingerprint=sha(JSON.stringify(input))
 if(requestCount<2){
   assert(!seenMail.has(key));seenMail.set(key,fingerprint)
 }else assert.equal(seenMail.get(key),fingerprint)
 requestCount++
 if(!confirmation)stops++
 if(requestCount<=2)witness.push(input)
 const result=await deps['./sendCompanyEmail'].sendCompanyEmail(input)
 if(!confirmation&&requestCount>2){
  demand(result.ok===false&&result.error==='first_mail_owner_consent_required','app did not preserve blocked result')
 }else{
  assert.equal(result.ok,requestCount!==1)
  assert.equal(Boolean(result.duplicate),requestCount>4)
 }
 assert.equal(result.log.id,pairs[(requestCount-1)%2][0])
 return result
}}
Object.defineProperty(deps,'@/lib/customer-operations/signedSwitchDispatch',{get(){wakes++;throw new Error('no_worker')}})
const online=compile('customer-contracts/onlineSigning')
assert.equal(typeof online.archiveOnlineSignaturePoa,'function')
assert.equal(sourceHashes['lib/email/sendCompanyEmail.ts'],pin.app)
if(process.argv[2]==='check'){
 console.log('Offline app source OK',Object.keys(sourceHashes).length)
 console.log(JSON.stringify(sourceHashes,null,2))
 process.exit(0)
}
let none="NOT EXISTS(SELECT FROM public.communication_logs) AND "+"NOT EXISTS(SELECT FROM public.ediel_outbox) AND NOT EXISTS(SELECT FROM public.ediel_messages) AND NOT EXISTS(SELECT FROM public.outbound_requests) AND NOT EXISTS(SELECT FROM public.supplier_switch_requests) AND NOT EXISTS(SELECT FROM public.tenant_email_outbox) AND NOT EXISTS(SELECT FROM public.manual_email_outbox) AND NOT EXISTS(SELECT FROM gridex_first_z03.decisions) AND NOT EXISTS(SELECT FROM gridex_first_mail.decisions)"
const ids=()=>[co,cu,ct,rq].map(lit).join(',')
const gate="EXISTS(SELECT FROM public.companies WHERE id="+lit(co)+" AND operating_environment='test' AND outbound_frozen AND NOT live_ediel_enabled AND NOT ediel_production_enabled)"
const clean="NOT EXISTS(SELECT FROM public.customer_contracts WHERE id="+lit(ct)+") AND NOT EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id="+lit(rq)+")"
const initial=none
const home=fs.mkdtempSync(path.resolve('only-synthetic-'))
async function test(){
 assert.equal(process.argv[2],'snapshot1062')
 assert.match(dir,/^[/]dev[/]shm[/]c1007-[a-zA-Z0-9_]{8}$/)
 assert.notEqual(dir,'/dev/shm/c1007-916a2jqg')
 assert.equal(fs.realpathSync(dir),dir)
 assert.equal(process.argv.length,4)
 assert.equal(fs.statSync(dir).uid,process.getuid())
 assert.equal(fs.statSync(dir).mode&0o077,0)
 phase='local PG17'
 phase='independent read-only SQL version'
 const inspect="BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_queue_company_email_v1(uuid,jsonb,jsonb,text)'::regprocedure AND current_setting('server_version_num')::integer/10000=17 AND current_setting('data_directory')="+lit(dir+'/data')+" AND current_setting('listen_addresses')='' AND inet_server_addr() IS NULL AND inet_client_addr() IS NULL AND current_database()='snapshot1062' AND NOT prosecdef;ROLLBACK;"
 const actual=execFileSync(psql,['-X','-qAt','-w','-v','ON_ERROR_STOP=1','-P','pager=off','-h',dir,'-p','55007','-U','postgres','-d','snapshot1062','-c',inspect],{timeout:8000,encoding:'utf8'}).trim()
 assert.equal(actual,pin.sql)
 console.log('F27 mirror',process.env.F27_PIN,'SQL',actual,'app',pin.app)
 p=spawn(psql,['-X','-qAt','-w','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','-P','pager=off','-h',dir,'-p','55007','-U','postgres','-d','snapshot1062'],{stdio:['pipe','pipe','pipe']})
 p.stderr.on('data',x=>{errors+=x.toString().slice(-800)})
 iter=readline.createInterface({input:p.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]()
 const ready=await query("SET client_min_messages=error; SET statement_timeout='8s'; SET idle_in_transaction_session_timeout='25s'; SELECT to_jsonb(current_setting('server_version_num')::integer/10000=17 AND current_setting('listen_addresses')='' AND inet_server_addr() IS NULL AND inet_client_addr() IS NULL AND current_setting('data_directory')="+lit(dir+'/data')+" AND current_setting('session_replication_role')='origin' AND current_database()='snapshot1062' AND session_user='postgres' AND "+gate+" AND "+none+" AND "+clean+" AND NOT EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR ediel_production_enabled) AND NOT EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active'));")
 assert.equal(ready,true)
 phase='require unchanged service profile'
 assert.equal(await query("SELECT to_jsonb(EXISTS(SELECT FROM pg_roles WHERE rolname='service_role' AND rolbypassrls AND NOT rolsuper) AND has_schema_privilege('service_role','auth','usage') AND has_function_privilege('service_role','auth.role()','execute') AND has_function_privilege('service_role','public.gridex_queue_company_email_v1(uuid,jsonb,jsonb,text)','execute') AND current_setting('port')='55007' AND current_setting('unix_socket_directories')="+lit(dir)+");"),true)
 phase='sign V5'
 const signed=await query(seed+"SELECT jsonb_build_array(current_setting('queue1064.poa'),current_setting('queue1064.job'),public.gridex_get_customer_contract_signature_receipt_v1(encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex')));")
 poa=id(signed[0]);job=id(signed[1]);const r=signed[2]
 assert.equal(r.company_id,co);assert.equal(r.customer_id,cu);assert.equal(r.contract_id,ct);assert.equal(r.request_id,rq)
 assert(r.signed_at && r.signed_at===r.used_at)
 signatureHash=r.signature_snapshot_sha256;priceHash=r.pricing_snapshot_sha256
 assert.match(signatureHash,/^[a-f0-9]{64}$/);assert.match(priceHash,/^[a-f0-9]{64}$/)
 phase='actual scope before enqueue'
 assert.equal(await query("SET LOCAL ROLE service_role; SELECT to_jsonb(current_user='service_role' AND auth.role()='service_role' AND EXISTS(SELECT FROM public.companies c JOIN public.customers u ON u.company_id=c.id JOIN public.customer_contracts ct ON ct.company_id=u.company_id AND ct.customer_id=u.id WHERE c.id="+lit(co)+" AND u.id="+lit(cu)+" AND ct.id="+lit(ct)+" AND c.operating_environment='test' AND c.outbound_frozen)); RESET ROLE;"),true)
 console.log('PASS isolated service profile, visible scoped company, customer and contract, outbound frozen')
 phase='pending blocks claim'
 assert.equal(await query("SET LOCAL ROLE service_role; SELECT to_jsonb(NOT EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1("+ids()+",null,'signed-switch-'||gen_random_uuid()::text))); RESET ROLE;"),true)
 console.log('PASS synthetic V5, both scopes, no claim before PDF')
 phase='first archive'
 const first=await online.archiveOnlineSignaturePoa(r)
 assert(first&&first.contentType==='application/pdf'&&Buffer.from(first.content,'base64').equals(fs.readFileSync(filename)))
 phase='verify first'
 let verify=fs.readFileSync('verify.sql','utf8')+"SELECT to_jsonb("+none+" AND "+gate+");"
 assert.equal(await query(verify),true)
 phase='second archive'
 const second=await online.archiveOnlineSignaturePoa(r)
 assert.equal(first.content,second.content)
 assert.equal(uploads,1);assert.equal(downloads,1);assert.equal(completions,2)
 phase='verify second'
 assert.equal(await query(verify),true)
 console.log('PASS real local PDF bytes',fs.statSync(filename).size,'private file and PG TEMP SHA equal, wrong checksum refused, replay returned same document and exact scopes')
 phase='require signed agreement before claim'
 assert.equal(await query("SELECT to_jsonb(EXISTS(SELECT FROM public.customer_contracts WHERE company_id="+lit(co)+" AND customer_id="+lit(cu)+" AND id="+lit(ct)+" AND document_sha256 IS NULL));"),true)
 assert.equal(await query("SET LOCAL ROLE service_role; SELECT to_jsonb(NOT EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1("+ids()+",null,'signed-switch-'||gen_random_uuid()::text))); RESET ROLE;"),true)
 async function audit(){
  const [l,m]=pairs[1]
  const hash=await query("SELECT to_jsonb(encode(sha256(convert_to(jsonb_build_array(to_jsonb(t),to_jsonb(c))::text,'UTF8')),'hex')) FROM public.tenant_email_outbox t JOIN public.communication_logs c ON t.communication_log_id=c.id AND t.company_id=c.company_id AND t.customer_id=c.customer_id WHERE t.id="+lit(m)+" AND c.id="+lit(l)+" AND t.company_id="+lit(co)+" AND t.customer_id="+lit(cu)+" AND t.status='blocked_tenant_state' AND t.blocked_reason='first_mail_owner_consent_required' AND t.blocked_at IS NOT NULL;")
  assert.match(hash,/^[0-9a-f]{64}$/);return hash
 }
 async function checkRPC(l,m){
  phase='stale writer, blocked current revision'
  const fresh=crypto.randomUUID()
  const rewrite={...m,id:fresh,provider_idempotency_key:'tenant-email:'+co+':'+fresh}
  const before={...l,expected_revision:m.id,expected_failed_at:null}
  const fail={...before,status:'failed',error_message:'synthetic_write_error',failed_at:new Date().toISOString()}
  for(const [log,out,label] of [[before,rewrite,'new revision'],[fail,null,'failure without outbox']]){
   const rpc="public.gridex_queue_company_email_v1("+lit(co)+","+lit(log)+","+(out?lit(out):"NULL")+",'queued')"
   const noUpdate=await query("SAVEPOINT protected_mail; SET LOCAL ROLE service_role; SELECT to_jsonb("+rpc+" IS NULL); RESET ROLE; ROLLBACK TO protected_mail; RELEASE protected_mail;")
   console.log('direct RPC',label,'rejected',noUpdate)
   demand(noUpdate===true,'RPC accepted '+label)
  }
  const later=crypto.randomUUID(),failedAt='2026-12-01T00:00:00.000Z'
  const variants=[
    ['missing',null,null,false],
    ['empty','','',false],
    ['malformed','legacy-revision','legacy-revision',false],
    ['uppercase','ABCDEFAB-1234-4711-8910-ABCDEFAB1234','ABCDEFAB-1234-4711-8910-ABCDEFAB1234',false],
    ['stale writer',m.id,later,false],
    ['older blocked row, current failed log',later,later,true]
  ]
  for(const [label,revision,expected,canRetry] of variants){
   phase='extra revision probe '+label
   const set=revision===null?"metadata-'company_email_revision'":"jsonb_set(metadata,'{company_email_revision}',to_jsonb("+lit(revision)+"::text))"
   const change=canRetry?",status='failed',failed_at="+lit(failedAt):""
   const sql="SAVEPOINT local_revision; SET LOCAL ROLE service_role; WITH x AS (UPDATE public.communication_logs SET metadata="+set+change+" WHERE id="+lit(l.id)+" AND company_id="+lit(co)+" AND customer_id="+lit(cu)+" AND status='queued' AND metadata->>'company_email_revision'="+lit(m.id)+" RETURNING id) SELECT to_jsonb(count(*)=1) FROM x;"
   assert.equal(await query(sql),true)
   const log={...before,expected_revision:expected,expected_failed_at:canRetry?failedAt:null}
   const call="public.gridex_queue_company_email_v1("+lit(co)+","+lit(log)+","+lit(rewrite)+","+lit(canRetry?'failed':'queued')+")"
   const res=await query("SELECT coalesce("+call+",'null'::jsonb);")
   if(canRetry){
    assert.equal(res.id,l.id);assert.equal(res.status,'queued');assert.equal(res.metadata.company_email_revision,fresh)
    assert.equal(await query("SELECT to_jsonb(count(*)=2 AND count(*) FILTER(WHERE id="+lit(fresh)+" AND status='queued' AND attempts=0)=1 AND count(*) FILTER(WHERE id="+lit(m.id)+" AND status='blocked_tenant_state' AND attempts=0)=1) FROM public.tenant_email_outbox WHERE company_id="+lit(co)+" AND customer_id="+lit(cu)+" AND communication_log_id="+lit(l.id)+";"),true)
   }else demand(res===null,'unintended new revision '+label)
   await query("RESET ROLE; ROLLBACK TO local_revision; RELEASE local_revision; SELECT 1;")
   assert.equal(await audit(),seal)
  }
  console.log('Checked 4 ambiguous revisions, stale writer, and genuinely failed newer log with older blocked sibling. Rolled back each probe.')
 }
async function complaints(when) {
 phase='with actual mail SQL '+when
 assert.equal(await query("SELECT to_jsonb(encode(sha256(convert_to(prosrc,'UTF8')),'hex')='82bfc2847fa85fcc573e1dfbc8f1efb4e03146ca4928147efd6b999566a4f609') FROM pg_proc WHERE oid='gridex_first_mail.lock_mail_v1(uuid,text,uuid)'::regprocedure;"),true)
 const before=pairs.length
 const snapshot="SELECT to_jsonb(encode(sha256(convert_to(jsonb_build_array((select jsonb_agg(to_jsonb(t) order by t.id) from public.tenant_email_outbox t),(select jsonb_agg(to_jsonb(c) order by c.id) from public.communication_logs c))::text,'UTF8')),'hex'));"
 const old=await query(snapshot)
 for(const set of ["complained_at=now()","status='complained'","status='complained',complained_at=now()"]) {
  assert.equal(await query("SAVEPOINT proof; WITH changed AS (UPDATE public.communication_logs SET "+set+" WHERE company_id="+lit(co)+" AND customer_id="+lit(cu)+" RETURNING 1) SELECT count(*) FROM changed;"),2)
  const check=await query(snapshot)
  assert.notEqual(check,old)
  for(const pending of [0,1]){
    const [log]=pairs[pending]
    const holder=pairs.find(x=>x[0]===log&&x[1])
    const rejected=await deps['./sendCompanyEmail'].sendCompanyEmail(witness[pending])
    assert.equal(rejected.ok,false)
    assert.equal(rejected.log.id,log)
    assert(rejected.log.complained_at||rejected.log.status==='complained')
    if(holder)assert.equal(await query("SELECT to_jsonb(gridex_first_mail.lock_mail_v1("+lit(co)+",'customer_email',"+lit(holder[1])+") is null);"),true)
  }
  assert.equal(await query(snapshot),check)
  assert.equal(before,pairs.length)
  assert.equal(await query("rollback to proof; release proof;"+snapshot),old)
 }
 console.log('PASS 79297 + 79298 and app, three complaint signals x both logs, zero app writes and exact SQL rejection',when)
}

 for(const i of [1,2,3]){
  phase='deliver agreement '+i
  if(i===1){
   await assert.rejects(online.deliverSignedContractReceipt(r),e=>e.message==='signed_contract_confirmation_queue_failed')
   assert.equal(pairs.length,2)
   assert.equal(pairs[0][1],null)
   phase='synthetic blocked state before retry'
   assert.equal(await query("SET LOCAL ROLE service_role; WITH x AS (UPDATE public.tenant_email_outbox SET status='blocked_tenant_state',blocked_at=clock_timestamp(),updated_at=clock_timestamp(),blocked_reason='first_mail_owner_consent_required',company_status_snapshot='active',locked_by=NULL,locked_at=NULL,lock_token=NULL WHERE company_id="+lit(co)+" AND customer_id="+lit(cu)+" AND id="+lit(pairs[1][1])+" AND communication_log_id="+lit(pairs[1][0])+" AND status='queued' AND email_type='contract.cooling_off_sent' AND attempts=0 AND provider_message_id IS NULL AND sent_at IS NULL AND locked_by IS NULL AND locked_at IS NULL AND lock_token IS NULL RETURNING id) SELECT to_jsonb(count(*)=1) FROM x; RESET ROLE;"),true)
   seal=await audit()
   await checkRPC(original.l,original.m)
   assert.equal(await audit(),seal)
  }else{
   const outcome=await online.deliverSignedContractReceipt(r).then(()=> 'queued',e=>e.message)
   assert(['queued','signed_contract_cooling_off_queue_failed'].includes(outcome))
   demand(outcome==='signed_contract_cooling_off_queue_failed','withdrawal block was not reported')
   demand(pairs.length===3,'more than one withdrawal row')
   demand((await audit())===seal,'blocked withdrawal row or log revision changed')
   const last=pairs[2]
   assert.equal(pairs[0][0],last[0]);assert.equal(pairs[0][2],last[2]);assert(last[1])
  }
  assert.notEqual(pairs[0][2],pairs[1][2])
  none=initial.replace('NOT EXISTS(SELECT FROM public.communication_logs)','(SELECT count(*) FROM public.communication_logs)=2').replace('NOT EXISTS(SELECT FROM public.tenant_email_outbox)','(SELECT count(*) FROM public.tenant_email_outbox)='+(pairs.length-1))
  for(const [j,[l,m,k]] of pairs.entries()){
   if(!m){
    if(i===1)none+=" AND EXISTS(SELECT FROM public.communication_logs c WHERE c.company_id="+lit(co)+" AND c.id="+lit(l)+" AND c.status='failed' AND c.failed_at IS NOT NULL AND c.sent_at IS NULL AND c.provider_message_id IS NULL)"
    continue
   }
   none+=" AND EXISTS(SELECT FROM public.tenant_email_outbox t JOIN public.communication_logs c ON t.communication_log_id=c.id AND t.company_id=c.company_id AND t.customer_id=c.customer_id WHERE t.id="+lit(m)+" AND c.id="+lit(l)+" AND t.company_id="+lit(co)+" AND t.customer_id="+lit(cu)+" AND c.idempotency_key="+lit(k)+" AND t.status="+lit(j===1?'blocked_tenant_state':'queued')+" AND c.metadata->>'company_email_revision'="+lit(j===1&&pairs.length===4?pairs[3][1]:m)+" AND c.status='queued' AND t.attempts=0 AND t.sent_at IS NULL AND c.sent_at IS NULL AND t.provider_message_id IS NULL AND c.provider_message_id IS NULL AND t.to_email='testkund@seed1061.invalid' AND jsonb_array_length(t.attachments)="+(l===pairs[0][0]?2:0)+")"
  }
  if(i<3)await complaints(i===1?'before retry':'after retry')
  phase='check outbox counts '+i
  verify=fs.readFileSync('verify.sql','utf8')+"SELECT to_jsonb("+none+" AND "+gate+");"
  
  assert.equal(baseReads,i);assert.equal(requestCount,2*i);assert.equal(seenMail.size,2)
  phase='verify contract '+i
  assert.equal(agreementUploads,1);assert.equal(wakes,i);assert.equal(stops,i)
  assert.equal(await query("SELECT to_jsonb((SELECT count(*) FROM public.customer_contract_documents WHERE company_id="+lit(co)+" AND customer_contract_id="+lit(ct)+" AND document_type='signed_contract_pdf')=1 AND EXISTS(SELECT FROM public.customer_contract_documents d JOIN public.customer_contracts c ON c.id=d.customer_contract_id AND c.company_id=d.company_id JOIN pg_temp.poa1065_file f ON f.path=d.storage_path WHERE c.id="+lit(ct)+" AND c.company_id="+lit(co)+" AND c.customer_id="+lit(cu)+" AND d.document_sha256=c.document_sha256 AND c.document_sha256=encode(sha256(f.bytes),'hex') AND d.verified_at IS NOT NULL AND d.archived_at IS NOT NULL AND d.mime_type='application/pdf' AND d.storage_bucket='customer-contract-documents' AND d.generation_snapshot->>'signature_request_id'="+lit(rq)+" AND d.generation_snapshot->>'signature_snapshot_sha256'=c.signature_snapshot_sha256) AND "+none+" AND "+gate+");"),true)
  assert.equal(await query(verify),true)
 }
 assert.equal(agreementDownloads,2)
 console.log('PASS real agreement PDF bytes',fs.statSync(contractFile).size,'hash-bound archive and replay, wake and transport refused')
 assert.equal(await query("SELECT to_jsonb("+none+" AND "+gate+" AND NOT EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active') AND (SELECT count(*) FROM public.event_outbox)=1 AND EXISTS(SELECT FROM public.event_outbox WHERE company_id="+lit(co)+" AND destination_type='webhook' AND destination_key='contract.event.recorded' AND status='queued' AND attempts=0 AND sent_at IS NULL));"),true)
 console.log('F27 final rows',pairs.length-1,'2 logs, missing confirmation now queued, original withdrawal still blocked')
 phase='claim'
 const claim=fs.readFileSync('claim.sql','utf8')
 assert.equal(await query(claim+"SELECT to_jsonb("+none+" AND "+gate+" AND EXISTS(SELECT FROM public.customer_operation_jobs WHERE id="+lit(job)+" AND status='running' AND attempts=1));"),true)
 console.log('PASS wrong claims denied, one exact claim, repeats denied, zero external work and decisions')
 phase='wake1065 facts'
 const wake=fs.readFileSync('../wake1065/after-claim.sql','utf8')
 assert.equal(sha(wake),'be1cbea40ff41715f5045a6689c7d3da72f1ea045c27da147503bbb49156cf19')
 const facts=await query(wake.replace('SELECT jsonb_build_object(', "SELECT coalesce((SELECT jsonb_build_object(").trim().slice(0,-1)+"),'null'::jsonb);")
 console.log('wake1065',facts)
 assert(facts && facts.bound && facts.fresh && facts.ownerLinked && facts.ownSupplierFlag && facts.currentSupplierOrUnknown && facts.needsWorkerIdentity)
 phase='rollback';none=initial
 assert.equal(await query("ROLLBACK;SELECT to_jsonb(NOT EXISTS(SELECT FROM public.electricity_suppliers WHERE company_id='10610000-0000-4000-8000-000000000001') AND NOT EXISTS(SELECT FROM public.grid_owners WHERE id='10670000-0000-4000-8000-000000000001') AND "+none+" AND "+clean+" AND "+gate+" AND NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='customer-documents' AND name="+lit(archivePath)+") AND NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='customer-contract-documents' AND name="+lit(contractPath)+") AND NOT EXISTS(SELECT FROM public.customer_contract_documents WHERE customer_contract_id="+lit(ct)+") AND NOT EXISTS(SELECT FROM public.powers_of_attorney WHERE id="+lit(poa)+") AND NOT EXISTS(SELECT FROM public.customer_operation_jobs WHERE id="+lit(job)+"));"),true)
 console.log('PASS rollback including synthetic storage catalog. Local-only test, no cloud storage or transport.')
 if(failures.length)console.log('FAIL F27',failures)
 phase='F27 guard assertions'
 assert.deepEqual(failures,[])
 console.log('PASS F27 exact original blocked row, reason, lock, timestamps and log unchanged. One queued confirmation following failure. Further retry created no extra row.')
}
test().catch(e=>{
 // Do not write PG errors, rows, paths or stack values that may carry the synthetic identity.
 console.error('STOP',phase,e.code||e.name,errors.match(/ERROR:\s+[A-Z0-9]{5}/g)||[],String(e.stack).split('\n').filter(l=>l.trim().startsWith('at ')).slice(0,4))
 process.exitCode=1
}).finally(()=>{
 if(p){p.stdin.end();p.kill('SIGTERM')}
 if(contractFile&&fs.existsSync(contractFile)){
  fs.unlinkSync(contractFile)
  for(let parent=path.dirname(contractFile);parent.startsWith(home+'/');parent=path.dirname(parent))fs.rmdirSync(parent)
 }
 if(filename&&fs.existsSync(filename)){
  fs.unlinkSync(filename)
  for(let parent=path.dirname(filename);parent.startsWith(home+'/');parent=path.dirname(parent))fs.rmdirSync(parent)
 }
 fs.rmdirSync(home)
})
