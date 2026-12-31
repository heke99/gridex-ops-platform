'use strict'
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
const ts=require('../test1012/node_modules/typescript')
const {RequestCookies}=require('../test1012/node_modules/next/dist/compiled/@edge-runtime/cookies')
const {AsyncLocalStorage}=require('node:async_hooks')
const requests=new AsyncLocalStorage()
const current=()=>requests.getStore()
const key='gridex_admin_selected_company_id'
const [A,B,owner,other]=[1,2,3,4].map(n=>'10980000-0000-4000-8000-00000000000'+n)
const scope=(c=A)=>Object.freeze({page:c,savedSelection:c,contractCompany:c,statusCompany:c,actor:owner})
const blocked='Guard blocked'
const calls=[]
const stubs={
 'server-only':{},
 'next/headers':{cookies:async()=>current().cookies},
 'next/navigation':{redirect:()=>{throw new Error(blocked)}},
 'react':{cache:fn=>()=>{
    const store=current().cache
    if(!store.has(fn))store.set(fn,fn())
    return store.get(fn)
 }},
 '@/lib/tenant/scope':{listOperationalCompaniesForUser:async user=>{
    assert.equal(current().context.is_platform_admin,false)
    assert.equal(user,owner)
    return [{companyId:A,membershipRole:'owner',companyStatus:'active'}]
 }},
 '@/lib/tenant/lifecycle':{isCompanyWritableInTenantWorkspace:()=>assert.fail('unexpected write')},
 '@/lib/supabase/server':{createSupabaseServerClient:async()=>({
    auth:{getUser:async()=>({data:{user:current().signedOut?null:{id:current().user||owner}},error:null})},
    rpc:async(name,p)=>{
       assert.equal(name,'canonical_authenticated_tenant_context')
       assert.deepEqual(Object.keys(p),['p_selected_company_id'])
       const s=current()
       assert.equal(p.p_selected_company_id,s.selected)
       calls.push(name)
       s.observed.push(p.p_selected_company_id)
       return {data:{authorized:true,is_platform_admin:true,user_id:s.user||owner,
         selected_company_id:s.selected,roles:['super_admin'],permissions:['switching.read','switching.write'],
         ...s.context},error:null}
    }
 })}
}
const cache=new Map()
function load(id){
 if(Object.hasOwn(stubs,id))return stubs[id]
 if(cache.has(id))return cache.get(id)
 assert(['@/lib/admin/navigationPreferences','@/lib/admin/guards','@/lib/admin/accessModel','@/lib/rbac/roleKeys','selection'].includes(id),id)
 const file=id==='selection'?'selection.ts':id.replace('@','../test1012')+'.ts'
 const src=fs.readFileSync(file,'utf8')
 const code=ts.transpileModule(src,{fileName:file,reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
 assert.equal(code.diagnostics.length,0)
 const exports={}
 vm.compileFunction(code.outputText,['exports','require'],{filename:file})(exports,load)
 cache.set(id,exports)
 return exports
}
const {selectionMatches}=load('selection')
const gates=load('@/lib/admin/guards')
assert.equal(load('@/lib/admin/navigationPreferences').ADMIN_SELECTED_COMPANY_COOKIE,key)
let count=0
function request(header,selected,options,call){
 const cookies=new RequestCookies(new Headers({cookie:header}))
 const state={cache:new Map(),cookies,selected,observed:[],...options}
 return requests.run(state,async()=>({result:await call(),observed:state.observed}))
}
const header=c=>key+'='+c
async function scenario(label,phase,raw,selected,s,options,expected,queries){
 const {result,observed}=await request(raw,selected,options,async()=>{
  try{return await selectionMatches(phase,s)}
  catch(e){
   if(e.message!==blocked&&!e.message.startsWith('Endast platform admin')&&!e.message.startsWith('Behörighetskontrollen nekades'))throw e
   return false
  }
 })
 assert.equal(result,expected,label)
 assert.deepEqual(observed,queries?[selected]:[],label)
 console.log('PASS',label,phase,expected?'same-company prerequisite only':'held')
 count++
}
async function run(){
 const baseline=async()=>await gates.requireCompanyScopedActionAccess(A,{allOf:['switching.read','switching.write']})
 const old=await request(header(B),B,{},baseline)
 assert.equal(old.result.companyId,B)
 const none=await request('',null,{},baseline)
 assert.equal(none.result.companyId,null)
 const fallback=await request('',null,{context:{selected_company_id:A}},baseline)
 assert.equal(fallback.result.companyId,A)
 console.log('PASS baseline: generic platform guard alone does not bind A to the current choice (3 cases)')
 const first=scope(A)
 await scenario('initial page A','read',header(A),A,first,{},true,true)
 await scenario('old A tab after B selection, same actor','click',header(B),B,first,{},false,false)
 for(const phase of ['read','click']){
   const run=(label,raw,choice,s=first,o={},expected=false,queries=false)=>scenario(label,phase,raw,choice,s,o,expected,queries)
   await run('right A',header(A),A,first,{},true,true)
   await run('right B',header(B),B,scope(B),{},true,true)
   await run('no explicit choice','',null)
   await run('empty',header(''),null)
   await run('whitespace',header('%20'),null)
   await run('unrelated cookie','company='+A,null)
   await run('no choice even if a resolver defaults to A','',null,first,{context:{selected_company_id:A}})
   await run('malformed value',header('invalid'),'invalid')
   for(const field of ['page','savedSelection','contractCompany','statusCompany'])
     await run('wrong '+field,header(A),A,{...first,[field]:B})
   await run('wrong server actor',header(A),A,{...first,actor:other},{},false,true)
   await run('logged out',header(A),A,first,{signedOut:true})
   for(const [label,context] of Object.entries({
     'resolver missing':{selected_company_id:null},'resolver mismatch':{selected_company_id:B},
     'resolver denies':{authorized:false},'wrong actor in response':{user_id:other},
     'scoped role alone':{is_platform_admin:false}
   })) await run(label,header(A),A,first,{context},false,true)
 }
 await Promise.all([
  scenario('parallel A','read',header(A),A,scope(A),{},true,true),
  scenario('parallel B','click',header(B),B,scope(A),{},false,false)
 ])
 console.log('PASS',count,'explicit-choice scenarios,',calls.length,'simulated context reads including baseline, no writes, decisions or deliveries')
}
run().catch(e=>{console.error(e);process.exitCode=1})
