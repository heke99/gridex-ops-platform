const original=fs.readFileSync('original.ts','utf8')
const updated=fs.readFileSync('work/app/admin/platform/go-live/first-z03-actions.ts','utf8')
const sha=s=>require('node:crypto').createHash('sha256').update(s).digest('hex')
assert.equal(sha(original),'34271a17423c20300ca72631c7485adb561132125745713a46f28d8a6e9d50c3')
assert.equal(sha(updated),'2612573e1bb00e7d61abe291a4d8006702ee287dcc8f7e62e5a52bc2cbd205a1')
function compile(src){
 const out={}
 const code=ts.transpileModule(src,{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
 assert.equal(code.diagnostics.length,0)
 vm.compileFunction(code.outputText,['exports','require'])(out,load)
 return out
}
stubs['@/lib/validation/uuid']=compile(fs.readFileSync('work/lib/validation/uuid.ts','utf8'))
stubs['next/cache']={revalidatePath:path=>current().paths.push(path)}
stubs['next/navigation'].redirect=url=>{throw Error(url)}
// No customer decision or setting writes. These functions only record a would-be call.
stubs['@/lib/ediel/production/firstZ03Consent']={
 confirmFirstZ03:async(...a)=>current().actions.push(['approve',...a]),
 changeZ03Automation:async(...a)=>current().actions.push(['automation',...a]),
}
const before=compile(original),after=compile(updated)
const [binding,customer,contract,version]=[1,2,3,4].map(n=>'11370000-0000-4000-8000-00000000000'+n)
async function exercise(module,op,company,choice,allow,overrides={}){
 const actions=[],paths=[],extras={actions,paths,...overrides}
 const form=new FormData()
 if(op==='approve'){
   form.set('customer_id',customer);form.set('contract_id',contract);form.set('first_z03','approve')
 }else form.set('automation',op)
 await request(choice===null?'':header(choice),choice||null,extras,async()=>{
   const result=op==='approve'?module.approveFirstZ03Action(company,binding,form):
       module.changeZ03AutomationAction(company,binding,version,op==='on',form)
   await assert.rejects(result,e=>allow?e.message.startsWith('/admin/platform/go-live/'+company+'?status=ok'):e.message==='first_z03_access_denied')
 })
 assert.deepEqual(paths,allow?['/admin/platform/go-live/'+company]:[])
 assert.deepEqual(actions,allow?[op==='approve'?['approve',company,binding,customer,contract,true]:
   ['automation',company,binding,version,op==='on']]:[])
 count++
}
async function run(){
 for(const op of ['approve','on','off']){
    await exercise(before,op,A,B,true)
    await exercise(before,op,A,null,true)
    console.log('REPRO original',op,'on A reaches stand-in with B selected and without selection')
    await exercise(after,op,A,B,false)
    await exercise(after,op,B,A,false)
    await exercise(after,op,A,null,false)
    await exercise(after,op,A,'',false)
    await exercise(after,op,A,A,false,{context:{selected_company_id:null}})
    await exercise(after,op,A,A,false,{context:{selected_company_id:B}})
    await Promise.all([exercise(after,op,A,A,true),exercise(after,op,B,B,true),exercise(after,op,A,B,false)])
    console.log('PASS patched',op,'mismatch and missing scope blocked before stand-in, A and B matching requests separate')
 }
 assert.equal(count,33)
 console.log('PASS',count,'checks, 6 original reproductions, 27 patched cases, only simulated canonical lookup')
}
run().catch(e=>{console.error(e);process.exitCode=1})
