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
const fixture=fs.readFileSync('../queue1064/poa_app.sql','utf8')
assert.equal(sha(fixture),'5d4819ce773c9c55016764b799d287e54b6f27eb2f06431e2ba962deadd76495')
const seed=fixture.split("SELECT 'synthetic-only',current_setting('queue1064.poa')")[0]
assert(seed.includes('END $fixture$;') && !/\b(?:commit|rollback)\b|\\/i.test(seed.replace("E'\\n'","")))
const scope='10610000-0000-4000-8000-0000000000', co=scope+'01',cu=scope+'02',si=scope+'04'
const ct='10640000-0000-4000-8000-000000000007',rq='10640000-0000-4000-8000-000000000008'
const bundle='10640000-0000-4000-8000-000000000014',bucket='customer-documents'
const dir='/dev/shm/c1007-916a2jqg',psql='/workspace/gridex-kontroll/pg/root/usr/lib/postgresql/17/bin/psql'
let poa,job,filename,filehash,archivePath,doc,uploads=0,downloads=0,completions=0,phase='source'
const sourceHashes={}
function source(name){
 const p='lib/'+name+'.ts',r=receipt[p]??entries.get(p)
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
  if(name==='customer-contracts/onlineSigning'||key==='@/lib/integrations/publicReferences')return deny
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
 const allowed={companies:{id:co},customers:{id:cu,company_id:co},customer_sites:{id:si,customer_id:cu,company_id:co},
 customer_contracts:{company_id:co,customer_id:cu,id:ct},powers_of_attorney:{company_id:co,customer_id:cu,id:poa},
 legal_bundle_versions:{company_id:co,id:bundle},legal_bundle_version_documents:{legal_bundle_version_id:bundle,module_key:'power_of_attorney'}}
 assert(Object.hasOwn(allowed,t))
 const filters=[]
 const q={eq(k,v){assert.match(k,/^[a-z_]+$/);filters.push([k,v]);return q},
 is(k,v){assert.equal(v,null);return q.eq(k,v)},select(){return q},
 async maybeSingle(){
  const required={...allowed[t]};if(t==='legal_bundle_version_documents')delete required.module_key
  for(const [k,v] of Object.entries(required))assert(filters.some(x=>x[0]===k&&x[1]===v),t+':'+k)
  const where=filters.map(([k,v])=>v===null?k+' IS NULL':k+'='+lit(v)).join(' AND ')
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
const local={
 from(b){assert.equal(b,bucket);return {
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
 '@/lib/ediel/retention/customerRecordClasses':{requireContractRecordsAvailable:async input=>{
   assert.equal(input.companyId,co);assert.equal(input.contractId,ct)
   await query("SET LOCAL ROLE service_role; DO $guard$ BEGIN PERFORM public.ediel_require_contract_records_available_v1("+lit(co)+","+lit(ct)+"); END $guard$; RESET ROLE; SELECT 1;")
 }}
})
for(const n of ['tenant/storageObjectScope','email/fullmaktPdf','documents/pdfStructure','time/instantMicros','customers/poaReadiness','email/poaMailEvidence'])compile(n)
compile('customers/poaEvidenceCompletion','./poaEvidenceCompletion')
compile('customers/poaDocuments')
const online=compile('customer-contracts/onlineSigning')
assert.equal(typeof online.archiveOnlineSignaturePoa,'function')
if(process.argv[2]==='check'){
 console.log('Offline app source OK',Object.keys(sourceHashes).length)
 console.log(JSON.stringify(sourceHashes,null,2))
 process.exit(0)
}
const none="NOT EXISTS(SELECT FROM public.ediel_outbox) AND NOT EXISTS(SELECT FROM public.ediel_messages) AND NOT EXISTS(SELECT FROM public.outbound_requests) AND NOT EXISTS(SELECT FROM public.supplier_switch_requests) AND NOT EXISTS(SELECT FROM public.tenant_email_outbox) AND NOT EXISTS(SELECT FROM public.manual_email_outbox) AND NOT EXISTS(SELECT FROM gridex_first_z03.decisions) AND NOT EXISTS(SELECT FROM gridex_first_mail.decisions)"
const ids=()=>[co,cu,ct,rq].map(lit).join(',')
const gate="EXISTS(SELECT FROM public.companies WHERE id="+lit(co)+" AND operating_environment='test' AND outbound_frozen AND NOT live_ediel_enabled AND NOT ediel_production_enabled)"
const clean="NOT EXISTS(SELECT FROM public.customer_contracts WHERE id="+lit(ct)+") AND NOT EXISTS(SELECT FROM public.customer_contract_signature_requests WHERE id="+lit(rq)+")"
const home=fs.mkdtempSync(path.resolve('only-synthetic-'))
async function test(){
 assert.equal(process.argv[2],'snapshot1062')
 phase='local PG17'
 p=spawn(psql,['-X','-qAt','-w','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','-P','pager=off','-h',dir,'-p','55007','-U','postgres','-d','snapshot1062'],{stdio:['pipe','pipe','pipe']})
 p.stderr.on('data',x=>{errors+=x.toString().slice(-800)})
 iter=readline.createInterface({input:p.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]()
 const ready=await query("SET client_min_messages=error; SET statement_timeout='8s'; SET idle_in_transaction_session_timeout='25s'; SELECT to_jsonb(current_setting('server_version_num')::integer/10000=17 AND current_setting('listen_addresses')='' AND inet_server_addr() IS NULL AND inet_client_addr() IS NULL AND current_setting('data_directory')="+lit(dir+'/data')+" AND current_setting('session_replication_role')='origin' AND current_database()='snapshot1062' AND session_user='postgres' AND "+gate+" AND "+none+" AND "+clean+" AND NOT EXISTS(SELECT FROM public.companies WHERE operating_environment='production' OR live_ediel_enabled OR ediel_production_enabled) AND NOT EXISTS(SELECT FROM public.webhook_subscriptions WHERE status='active'));")
 assert.equal(ready,true)
 phase='sign V5'
 const signed=await query(seed+"SELECT jsonb_build_array(current_setting('queue1064.poa'),current_setting('queue1064.job'),public.gridex_get_customer_contract_signature_receipt_v1(encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex')));")
 poa=id(signed[0]);job=id(signed[1]);const r=signed[2]
 assert.equal(r.company_id,co);assert.equal(r.customer_id,cu);assert.equal(r.contract_id,ct);assert.equal(r.request_id,rq)
 assert(r.signed_at && r.signed_at===r.used_at)
 phase='pending blocks claim'
 assert.equal(await query("SET LOCAL ROLE service_role; SELECT to_jsonb(NOT EXISTS(SELECT FROM public.gridex_claim_signed_switch_job_v1("+ids()+",null,'signed-switch-'||gen_random_uuid()::text))); RESET ROLE;"),true)
 console.log('PASS synthetic V5, both scopes, no claim before PDF')
 phase='first archive'
 const first=await online.archiveOnlineSignaturePoa(r)
 assert(first&&first.contentType==='application/pdf'&&Buffer.from(first.content,'base64').equals(fs.readFileSync(filename)))
 phase='verify first'
 const verify=fs.readFileSync('verify.sql','utf8')+"SELECT to_jsonb("+none+" AND "+gate+");"
 assert.equal(await query(verify),true)
 phase='second archive'
 const second=await online.archiveOnlineSignaturePoa(r)
 assert.equal(first.content,second.content)
 assert.equal(uploads,1);assert.equal(downloads,1);assert.equal(completions,2)
 phase='verify second'
 assert.equal(await query(verify),true)
 console.log('PASS real local PDF bytes',fs.statSync(filename).size,'private file and PG TEMP SHA equal, wrong checksum refused, replay returned same document and exact scopes')
 phase='claim'
 const claim=fs.readFileSync('claim.sql','utf8')
 assert.equal(await query(claim+"SELECT to_jsonb("+none+" AND "+gate+" AND EXISTS(SELECT FROM public.customer_operation_jobs WHERE id="+lit(job)+" AND status='running' AND attempts=1));"),true)
 console.log('PASS wrong claims denied, one exact claim, repeats denied, zero external work and decisions')
 phase='rollback'
 assert.equal(await query("ROLLBACK;SELECT to_jsonb("+none+" AND "+clean+" AND "+gate+" AND NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='customer-documents' AND name="+lit(archivePath)+") AND NOT EXISTS(SELECT FROM public.powers_of_attorney WHERE id="+lit(poa)+") AND NOT EXISTS(SELECT FROM public.customer_operation_jobs WHERE id="+lit(job)+"));"),true)
 console.log('PASS rollback including synthetic storage catalog. Local-only test, no cloud storage or transport.')
}
test().catch(e=>{
 // Do not write PG errors, rows, paths or stack values that may carry the synthetic identity.
 console.error('STOP',phase,e.code||e.name,errors.match(/ERROR:\s+[A-Z0-9]{5}/g)||[],String(e.stack).split('\n').filter(l=>l.trim().startsWith('at ')).slice(0,4))
 process.exitCode=1
}).finally(()=>{
 if(p){p.stdin.end();p.kill('SIGTERM')}
 if(filename&&fs.existsSync(filename)){
  fs.unlinkSync(filename)
  for(let parent=path.dirname(filename);parent.startsWith(home+'/');parent=path.dirname(parent))fs.rmdirSync(parent)
 }
 fs.rmdirSync(home)
})
