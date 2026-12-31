const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
global.fetch = () => { throw new Error('Offline') }
const file = 'inboundView.ts'
const options = {module:ts.ModuleKind.CommonJS, moduleResolution:ts.ModuleResolutionKind.Node10,
 target:ts.ScriptTarget.ES2022, strict:true, noUncheckedIndexedAccess:true, noUnusedLocals:true, skipLibCheck:true,
 noEmit:true, types:[], baseUrl:process.env.NODE_PATH,paths:{zod:['zod']}}
const program = ts.createProgram([file],options)
const errors = ts.getPreEmitDiagnostics(program)
if(errors.length) throw Error(ts.formatDiagnosticsWithColorAndContext(errors,ts.createCompilerHost(options)))
console.log('PASS isolated strict TS',ts.version,'zod',require('zod/package.json').version)
const local = {}
const js = ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:options}).outputText
new Function('exports','require',js)(local,n=>{assert.equal(n,'zod');return require('zod')})
const {describeInbound} = local
const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const digest = n => n.toString(16).repeat(64)
const context = {companyId:id(1),actorRole:'supplier',environment:'production',messageFamily:'UTILTS',
 capabilityFingerprint:digest(1),stateDigest:digest(2)}
const expectedReplies = [3,4].map(n=>({registryRouteId:id(n),replyProfileId:id(n+2),receiverKey:digest(n),routeDigest:digest(n+2)}))
const scope = {...context,nowMs:1000,requiredChecks:['S02','S03','E66','E31'],expectedReplies}
const proof = {...context,source:'server_recheck_v1',checkedAtMs:999,expiresAtMs:1001,beforeStart:true,
 prodatReady:true,actorTestApproved:true,mandatoryChecksPassed:true,inboundMailboxVerified:true,senderUnambiguous:true,
 verifiedChecks:[...scope.requiredChecks].reverse(),configuredOutbound:[],codes:[],missing:['message_code_missing','production_route_missing'],
 outgoingRoutesAbsent:true,e73Locked:true,replies:expectedReplies.map(t=>({...t,...context,routeFamily:'EDIEL_ACK',
 replyFamily:'UTILTS',liveUniqueVerified:true,tlsVerified:true,replyVerified:true}))}
let pass=0, stop=0
function check(s,rows,expected) {
 const before=JSON.stringify([s,rows])
 const result = describeInbound(s,rows)
 assert.equal(JSON.stringify([s,rows]),before)
 assert.deepEqual(Object.keys(result),['reception','questions','notice'])
 assert.ok(!JSON.stringify(result).includes('00000000-0000-4000-8000-'))
 assert.match(result.reception,expected?/är kontrollerade/:/behöver kontrolleras/)
 assert.match(result.questions,expected?/E73 är stängd/:/Kontrollera sändläget/)
 if(expected)pass++;else stop++
}
for(const actorRole of ['supplier','esco']) for(const only of [false,true]) {
 const s=structuredClone(scope),p=structuredClone(proof)
 s.actorRole=p.actorRole=actorRole
 if(actorRole==='esco') {s.requiredChecks=['E66'];p.verifiedChecks=['E66'];s.stateDigest=p.stateDigest=digest(8)}
 p.replies.forEach(r=>{r.actorRole=actorRole;r.stateDigest=s.stateDigest})
 if(only) {p.configuredOutbound=['E73'];p.codes=['E73'];p.missing=['production_route_missing']}
 check(s,[p],true)
 for(const inconsistent of [undefined,null,[],[p,p],[p,{...p,companyId:id(2)}],[{potential_inbound_only:true}],[p,null],[{...p,advisory:true}]])check(s,inconsistent,false)
 const wrong={actorRole:actorRole==='supplier'?'esco':'supplier',companyId:id(2),environment:'test',messageFamily:'PRODAT',capabilityFingerprint:digest(12),stateDigest:digest(13)}
 for(const [key,value] of Object.entries(wrong)){
   check(s,[{...p,[key]:value}],false)
   check({...s,[key]:value},[p],false)
 }
 for(const change of [{checkedAtMs:1001},{expiresAtMs:1000},{source:'observation'},{source:undefined},{codes:['E73','OTHER']},
  {configuredOutbound:['OTHER']},{configuredOutbound:['E73','OTHER']},{codes:['E73','E73']},{configuredOutbound:only?[]:['E73']},
  {missing:[]},{missing:[...p.missing,'production_role_missing']},{verifiedChecks:[]},{verifiedChecks:[...p.verifiedChecks,p.verifiedChecks[0]]},
  {verifiedChecks:['S02']},{replies:null},{replies:[]},{replies:[p.replies[0]]},{replies:[p.replies[1],p.replies[1]]},{replies:p.replies.concat(p.replies[1])}])
   check(s,[{...p,...change}],false)
 for(const name of ['beforeStart','prodatReady','actorTestApproved','mandatoryChecksPassed','inboundMailboxVerified','senderUnambiguous','e73Locked','outgoingRoutesAbsent'])
  for(const val of [false,null,undefined,'true'])check(s,[{...p,[name]:val}],false)
 for(const [name,val] of Object.entries({...wrong,liveUniqueVerified:false,tlsVerified:false,replyVerified:false,routeFamily:'UTILTS',
  replyFamily:'PRODAT',registryRouteId:id(12),receiverKey:digest(13),replyProfileId:id(14),routeDigest:digest(15)}))
   check(s,[{...p,replies:[p.replies[0],{...p.replies[1],[name]:val}]}],false)
 for(const key of ['registryRouteId','receiverKey','replyProfileId']) {
  const s2=structuredClone(s),p2=structuredClone(p)
  s2.expectedReplies[1][key]=p2.replies[1][key]=s2.expectedReplies[0][key]
  check(s2,[p2],false)
 }
 check({...s,requiredChecks:[]},[{...p,verifiedChecks:[]}],false)
 check({...s,expectedReplies:[]},[{...p,replies:[]}],false)
}
assert.equal(pass,4)
console.log('PASS',pass,'positive and',stop,'held display cases, both roles, E73 separately locked, no changed inputs')
