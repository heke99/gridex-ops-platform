import {readFileSync as file} from 'node:fs'
import {Script,runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import ts from '/tmp/gridex-firstmail769/node_modules/typescript/lib/typescript.js'
import {targetError} from '../src/lib/staging-c1-proof-findings.mjs'
import {validA4Receipt,validDraftFreeze as verifySnapshot,assertDraftFreeze} from '../patch/scripts/lib/staging-draft-safety.mjs'
const read=path=>file(path,'utf8')
const sha='7'.repeat(40),run='12345678',project='x'.repeat(20)
const fakeEnv={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',
  GITHUB_REPOSITORY:'heke99/gridex-ops-platform',GITHUB_SHA:sha,GITHUB_RUN_ATTEMPT:'1',GITHUB_RUN_ID:run,
  GRIDEX_C1_TARGET:'staging',GRIDEX_E2E_TARGET:'staging',GRIDEX_E2E_CONFIRM_STAGING:'YES',GRIDEX_E2E_ALLOW_MUTATION:'YES',
  GRIDEX_E2E_ALLOW_OUTBOUND:'NO',GRIDEX_E2E_STAGING_PROJECT_REF:project,
  GRIDEX_E2E_SUPABASE_URL:'https://environment.invalid',GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY:'synthetic-placeholder',
  GRIDEX_E2E_ACTOR_USER_ID:'12345678-1000-4011-8123-012345678901',A4_FIXTURE:'a'.repeat(32),A4_APPROVED_SHA:sha}
const script=path=>new Script(ts.transpileModule(read(path+'/staging-customer-to-draft.config.ts'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)
const original=script('base'), draft=script('patch/scripts')
const locked=[{globally_frozen:true,frozen_channels:[]}]
const channels=[{globally_frozen:false,frozen_channels:['customer_email','manual_email','ediel','invoice_export','webhook']}]
const open=[{globally_frozen:false,frozen_channels:[]}]
const settings=[]
async function evaluate(s,options={}) {
  const exports={},calls=[]
  const git=(bin,args)=>{
    assert.equal(bin,'git')
    if(args.join(' ')==='rev-parse HEAD')return options.gitSha??sha
    if(args.join(' ')==='status --porcelain')return options.status??''
    assert.fail('Unexpected Git operation')
  }
  const modules=new Map([['./lib/staging-draft-safety.mjs',{assertDraftFreeze}],['node:path',{resolve}],['node:child_process',{execFileSync:git}],['vitest/config',{defineConfig:x=>x}],
    ['./lib/staging-c1-proof-findings.mjs',{targetError}]])
  const context={__dirname:'/fixture',exports,process:{env:{...fakeEnv,...options.env}},URL,AbortSignal,
    require:k=>{assert.ok(modules.has(k));return modules.get(k)},
    fetch:async (url,opts)=>{
      calls.push(url)
      assert.equal(url.href,fakeEnv.GRIDEX_E2E_SUPABASE_URL+'/rest/v1/platform_outbound_state?id=eq.true&select=globally_frozen,frozen_channels')
      assert.equal(opts.method??'GET','GET')
      assert.equal(opts.redirect,'error')
      assert.equal(opts.cache,'no-store')
      assert.ok(opts.signal instanceof AbortSignal)
      assert.equal(opts.headers.apikey,fakeEnv.GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY)
      if(options.down)throw Error('offline')
      return {status:options.http??200,json:async()=>{if(options.bad)throw Error('invalid_json');return Object.hasOwn(options,'rows')?options.rows:locked}}
    }}
  try {
    s.runInNewContext(context,{timeout:1000})
    const config=typeof exports.default==='function'?await exports.default():exports.default
    assert.equal(config.test.include.join(','),'scripts/staging-customer-to-draft.scenario.test.ts')
    assert.equal(config.test.fileParallelism,false)
    return {pass:true,n:calls.length}
  } catch(e) {
    if(!['A4_STAGING_REQUIRED','A4_STAGING_MAIL_MUST_BE_ISOLATED','invalid_json','offline'].includes(e.message))throw e
    return {pass:false,n:calls.length}
  }
}
const counts={config:0,baseline:0,receipt:0,snapshot:0}
function note(group,name,condition) {
  assert.ok(condition,group+' '+name)
  console.log('PASS',group,name)
  counts[group]++
}
for(const [key,val] of Object.entries({
  GITHUB_EVENT_NAME:'push',GITHUB_ACTIONS:'false',GITHUB_REF:'refs/heads/feature',GITHUB_REPOSITORY:'other/fixture',
  GITHUB_RUN_ATTEMPT:'2',GRIDEX_C1_TARGET:'plan',GRIDEX_E2E_TARGET:'local',GRIDEX_E2E_CONFIRM_STAGING:'NO',
  GRIDEX_E2E_ALLOW_MUTATION:'NO',GRIDEX_E2E_ALLOW_OUTBOUND:'YES',VERCEL_ENV:'production',
  GRIDEX_E2E_STAGING_PROJECT_REF:'y'.repeat(20),GRIDEX_E2E_SUPABASE_URL:'http://example.invalid',
  GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY:'',GRIDEX_E2E_ACTOR_USER_ID:'',A4_FIXTURE:'short',A4_APPROVED_SHA:'9'.repeat(40),
  GRIDEX_C1_APP_BASE_URL:'https://example.invalid',RESEND_API_KEY:'synthetic',EDIEL_SMTP_HOST:'mail.invalid',
  SMTP_HOST:'mail.invalid',EDIEL_SMTP_PASSWORD:'synthetic'
})){
  const result=await evaluate(draft,{env:{[key]:val}})
  note('config','reject '+key,!result.pass && result.n===0)
}
for(const [title,options] of [['changed HEAD',{gitSha:'9'.repeat(40)}],['dirty checkout',{status:' M fixture'}]]){
 const result=await evaluate(draft, options)
 note('config','reject '+title,!result.pass&&result.n===0)
}
for(const [title,options,pass] of [
  ['global',{rows:locked},true],['all five channels',{rows:channels},true],['two mail channels only',{rows:[{globally_frozen:false,frozen_channels:['customer_email','manual_email']}]},false],['none',{rows:open},false],
  ['missing',{rows:[]},false],['duplicate',{rows:locked.concat(locked)},false],['null',{rows:null},false],
  ['one channel',{rows:[{globally_frozen:false,frozen_channels:['customer_email']}]},false],
  ['string boolean',{rows:[{globally_frozen:'true',frozen_channels:[]}]},false],
  ['non-JSON',{bad:true},false],['no server',{down:true},false],['redirect',{http:302},false],
  ['denied',{http:403},false],['partial',{http:206},false],['unavailable',{http:503},false]
]){
  const result=await evaluate(draft, options)
  note('config',title,result.pass===pass && result.n===1)
}
for(const [title,opts] of [['absent freeze',{rows:open}],['transport environment',{env:{SMTP_HOST:'mail.invalid'}}]]){
  const before=await evaluate(original,opts),after=await evaluate(draft,opts)
  note('baseline',title+' admitted before and refused after',before.pass&&before.n===0&&!after.pass)
}
const malformed=[{globally_frozen:'unknown',frozen_channels:channels[0].frozen_channels}]
const admission=await evaluate(draft,{rows:malformed})
note('config','reject invalid global flag even with all channels frozen',!admission.pass&&admission.n===1)
const admitted=await evaluate(draft,{rows:locked})
note('config','one startup read',admitted.pass&&admitted.n===1)
for(const [title,first,second,expected] of [
 ['global freeze held',locked,locked,true],['all channels held',channels,channels,true],
 ['unfrozen before first write',locked,open,false],['unfrozen after setup',channels,open,false],
 ['malformed later',locked,malformed,false],['missing later',locked,null,false],['initial failure',null,locked,false]
]){
 let writes=0
 if(verifySnapshot(first)&&verifySnapshot(second))writes++
 note('snapshot',title,writes===Number(expected))
}
const src=read('patch/scripts/staging-customer-to-draft.scenario.test.ts')
const workflow=read('patch/.github/workflows/staging-customer-to-draft.yml')
assert.match(workflow,/test -s "\$RUNNER_TEMP\/a4-receipt.json"/)
const object=src.match(/const audit = (\{[\s\S]*?\})\n/)[1]
const final=src.match(/'a4-receipt.json'\),JSON.stringify\((\{[\s\S]*?\})\)\+/)[1]
const fixture=runInNewContext('('+object+')',{env:fakeEnv,month:'2026-11'})
for(const change of src.matchAll(/audit\.(\w+)=('[\w]+'|true|false|1)(?=\s)/g)){
  fixture[change[1]]=JSON.parse(change[2].replaceAll("'",'"'))
}
function receipt(audit,refused=0){
  return JSON.parse(JSON.stringify(runInNewContext('('+final+')',{audit,stop:{refused}})))
}
const good=receipt(fixture)
const encoded=x=>JSON.stringify(x)+'\n'
const check=x=>validA4Receipt(encoded(x),sha,run)
note('receipt','synthetic success using actual output fields',check(good))
for(const field of Object.keys(good)){
 const missing={...good}; delete missing[field]
 const changed={...good,[field]:typeof good[field]==='boolean'?!good[field]:typeof good[field]==='number'?good[field]+1:'unexpected'}
 note('receipt','missing '+field,!check(missing))
 note('receipt','changed '+field,!check(changed))
}
note('receipt','other attempt type',!check({...good,attempt:'1'}))
note('receipt','foreign run',!validA4Receipt(encoded(good),sha,'8888'))
note('receipt','foreign sha',!validA4Receipt(encoded(good),'b'.repeat(40),run))
note('receipt','refused attempt',!check(receipt(fixture,1)))
note('receipt','additional fields',!check({...good,extra:true}))
note('receipt','truncated',!validA4Receipt('{',sha,run))
note('receipt','duplicate key',!validA4Receipt('{"ok":false,'+encoded(good).slice(1),sha,run))
note('receipt','extra line',!validA4Receipt(encoded(good)+encoded(good),sha,run))
assert.ok(workflow.includes('node scripts/check-staging-draft-receipt.mjs'))
assert.equal(src.match(/await checkFreeze\(\)/g).length,9)
const cli = new Script(ts.transpileModule(read('patch/scripts/check-staging-draft-receipt.mjs'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)
function runCLI(text,env={},regular=true) {
 const modules=new Map([
   ['node:path',{join:()=>'/private/synthetic.json'}],
   ['node:fs',{lstatSync:()=>({size:Buffer.byteLength(text),isFile:()=>regular}),readFileSync:()=>text}],
   ['./lib/staging-draft-safety.mjs',{validA4Receipt}],
 ])
 const context={exports:{},require:k=>{assert.ok(modules.has(k));return modules.get(k)},
   process:{env:{...fakeEnv,RUNNER_TEMP:'/private',...env}}}
 try {cli.runInNewContext(context,{timeout:1000});return true}
 catch(e){if(!['A4_RECEIPT_CONTEXT','A4_RECEIPT_INVALID'].includes(e.message))throw e;return false}
}
note('receipt','CLI exact',runCLI(encoded(good)))
note('receipt','CLI non-regular file',!runCLI(encoded(good),{},false))
note('receipt','CLI overly long file',!runCLI(' '.repeat(2049)))
note('receipt','CLI retry',!runCLI(encoded(good),{GITHUB_RUN_ATTEMPT:'2'}))
note('receipt','CLI changed sha',!runCLI(encoded(good),{A4_APPROVED_SHA:'9'.repeat(40)}))
note('receipt','CLI malformed file',!runCLI('{'))
note('receipt','CLI extra fields',!runCLI(encoded({...good,bad:1})))
console.log('SYNTHETIC TOTAL',Object.values(counts).reduce((a,b)=>a+b,0),JSON.stringify(counts))
