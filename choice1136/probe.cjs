// Local proposal. The only simulated calls are authentication, tenant context and read-only status.
const rev='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
const git=p=>require('node:child_process').execFileSync('git',['--no-lazy-fetch','-C','../save1048','show',rev+':'+p],{encoding:'utf8'})
const sha=s=>require('node:crypto').createHash('sha256').update(s).digest('hex')
const statusText=git('lib/ediel/production/firstZ03Consent.ts')
assert.equal(sha(statusText),'d105b19daafcf06fd816c22f0ac4401ed2c14d21a7e38eeda82f299e2288e039')
const consent=git('app/admin/platform/go-live/first-z03-actions.ts')
assert.equal(sha(consent),'34271a17423c20300ca72631c7485adb561132125745713a46f28d8a6e9d50c3')
function compile(src){
 const out={}
 const code=ts.transpileModule(src,{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
 assert.equal(code.diagnostics.length,0)
 vm.compileFunction(code.outputText,['exports','require'])(out,load)
 return out
}
stubs['@/lib/validation/uuid']=compile(git('lib/validation/uuid.ts'))
stubs['@/lib/supabase/service']={supabaseService:{rpc:()=>assert.fail('service role forbidden')}}
const server=stubs['@/lib/supabase/server'].createSupabaseServerClient
const seenCalls=[]
stubs['@/lib/supabase/server'].createSupabaseServerClient=async()=>{
 const client=await server()
 return {...client,rpc:async (name,args)=>{
   if(name==='canonical_authenticated_tenant_context')return client.rpc(name,args)
   assert.equal(name,'gridex_first_z03_status_v1')
   assert.deepEqual(args,{p_company_id:A})
   seenCalls.push(name)
   return current().status
 }}
}
const {readFirstZ03Status}=compile(statusText)
const uid=n=>'11360000-0000-4000-8000-00000000000'+n
const [login,binding,customer,contract,version]=[1,2,3,4,5].map(uid)
const previous=Object.freeze({...scope(),login,binding,customer,contract,version,proof:'a'.repeat(64),paused:false})
const base={companyId:A,allowed:false,pending:false,bindingId:binding,choice:{bindingId:binding,version,enabled:false}}
// All parameters except the single checkbox are trusted synthetic server-side records.
// No hidden client fields may supply identity, version, company or contract.
async function gate(phase,shown,fresh,form){
 if(!['read','click'].includes(phase))return false
 if(phase==='click' && (!(form instanceof FormData)||form.getAll('first_z03').length!==1||
    form.get('first_z03')!=='approve'||[...form.keys()].some(k=>k!=='first_z03')))return false
 if(!await selectionMatches(phase,shown))return false
 if(![fresh.page,fresh.savedSelection,fresh.statusCompany,fresh.contractCompany].every(x=>x===shown.page))return false
 if(!['actor','login','binding','customer','contract','version'].every(k=>typeof fresh[k]==='string'&&stubs['@/lib/validation/uuid'].isUuid(fresh[k])&&fresh[k]===shown[k]))return false
 const status=await readFirstZ03Status(shown.page)
 if(status.companyId!==shown.page||status.allowed||status.pending||!status.choice||status.bindingId!==shown.binding||
   status.choice.bindingId!==shown.binding||status.choice.version!==shown.version)return false
 if(shown.paused!==false||fresh.paused!==false||typeof fresh.proof!=='string'||!/^[0-9a-f]{64}$/.test(fresh.proof)||fresh.proof!==shown.proof)return false
 // Stop at the boundary. A positive result is never a decision, version approval or send authorization.
 return true
}
async function probe(label,expect,options={}){
 const {phase='click',choice=A,answers=['approve'],extra=false,change={},status=base,rc=200,error=null,context={},user=owner}=options
 const form=new FormData()
 for(const a of answers)form.append('first_z03',a)
 if(extra)form.append('company_id',B)
 const before=seenCalls.length
 const {result}=await request(choice===null?'':header(choice),choice,{status:{data:status,status:rc,error},context,user},async()=>{
   try{return await gate(phase,previous,{...previous,...change},form)}
   catch(e){if(e.message==='first_z03_status_unavailable'||e.message===blocked)return false;throw e}
 })
 assert.equal(result,expect,label)
 if(options.local)assert.equal(seenCalls.length,before)
 console.log('PASS',label,result?'scope matches only':'held')
 count++
}
async function run(){
 await probe('record mocked view',true,{phase:'read'})
 await probe('same current choice and fresh proof',true)
 await probe('A after choosing B',false,{choice:B,local:true})
 await probe('no explicit choice despite A resolver',false,{choice:null,context:{selected_company_id:A},local:true})
 await probe('changed actor',false,{user:other,local:true})
 for(const k of ['page','savedSelection','contractCompany','statusCompany','actor','login','binding','customer','contract','version'])await probe('different '+k,false,{change:{[k]:other},local:true})
 await probe('no login ID',false,{change:{login:null},local:true})
 for(const answers of [[],['decline'],['approve','approve']])await probe('missing invalid or double click field',false,{answers,local:true})
 await probe('unexpected client company',false,{extra:true,local:true})
 for(const [k,v] of Object.entries({revoked:{choice:null,bindingId:null},pending:{pending:true,bindingId:null},done:{allowed:true,bindingId:null},
    tenant:{companyId:B},inconsistent:{choice:{...base.choice,bindingId:other}},stale:{choice:{...base.choice,version:other}}})){
   await probe('status '+k,false,{status:{...base,...v}})
 }
 await probe('failed status',false,{rc:403,error:'denied'})
 await probe('updated display hash',false,{change:{proof:'b'.repeat(64)}})
 await probe('pause before click',false,{change:{paused:true}})
 await probe('pause unknown',false,{change:{paused:null}})
 console.log('PASS',count,'cases.',seenCalls.length,'simulated read-only status checks. No review stored or decision attempted.')
}
run().catch(e=>{console.error(e);process.exitCode=1})
