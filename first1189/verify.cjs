const assert = require('node:assert/strict')
const { readFileSync }=require('node:fs')
const { execFileSync }=require('node:child_process')
const { stripTypeScriptTypes }=require('node:module')
const rev='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
const orig = name=>execFileSync('git',['--no-lazy-fetch','-C','../save1048','show',rev+':'+name],{encoding:'utf8'})
const proposal = name=>readFileSync('work/'+name,'utf8')
global.fetch=()=>{throw Error('offline')}
const ports={},unused=()=>{throw Error('unexpected port')}
const cd = (name,original=false) => {
 const source=(original?orig:proposal)(name+'.ts')
 // Use actual TS source and deliberately incomplete local ports. Never import project entrypoints.
 let js=stripTypeScriptTypes(source,{mode:'transform'}),list=[]
 js=js.replace(/^import\s*\{([^}]+)\}\s*from\s*'([^']+)';?/gm,
  (_,names,mod)=>'const {'+names.replace(/\s+as\s+/g,':')+'}=load('+JSON.stringify(mod)+')')
 js=js.replace(/^export (?:async )?(?:class|function|const) (\w+)/gm,(s,key)=>{list.push(key);return s.slice(7)})
 const load=mod=>mod==='node:crypto'?require('node:crypto') : ports[mod]??new Proxy({},{get:()=>unused})
 return new Function('load',js+'\nreturn {'+list.join(',')+'}')(load)
}
let checks=0
ports.vitest={
 describe:(_n,fn)=>fn(),
 it:Object.assign((_n,fn)=>{fn();checks++},{each:args=>(_n,fn)=>{for(const r of args){fn(...(Array.isArray(r)?r:[r]));checks++}}}),
 expect:actual=>({toBe:expected=>assert.equal(actual,expected)})
}
for(const name of ['prescribedResponse','core/una','core/edifactTokenizer','production/firstE73Hold']){
 ports['@/lib/ediel/'+name]=cd('lib/ediel/'+name,!name.startsWith('production/'))
}
cd('__tests__/ediel-first-e73-hold.test')
assert.equal(checks,16)
console.log('PASS 16 pure cases via native TS loader and minimal assertion adapter')
let scenario
const reason='first_e73_owner_consent_required'
const outbox={id:'O',company_id:'C',current_send_attempt_id:'A',environment:'production',ediel_message_id:'M'}
const question=Object.freeze({id:'M',company_id:'C',message_standard:'edifact',environment:'production',direction:'outbound',
 message_family:'UTILTS',message_code:'E73',raw_payload:"UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E73::260+DOC+9'UNT+3+1'",status:'queued'})
const port=(suffix,values)=>{ports['@/lib/ediel/'+suffix]=values}
ports['@/lib/tenant/operationPolicy']={getTenantOperationDecision:async(_c,op)=>{scenario.op=op;return {allowed:true}}}
ports['@/lib/inbound-mail/inboundTaskFactory']={createInboundMailTask:async task=>{assert.equal(task.companyId,'C');scenario.tasks++}}
ports['@/lib/supabase/service']={supabaseService:{from(table){
 if(table==='ediel_send_locks') return {select(){return this},eq(){return this},async limit(){return {data:[],error:null}}}
 assert.equal(table,'ediel_outbox')
 const where={}
 return {update(v){scenario.updates.push(v);return this},eq(k,v){where[k]=v;return this},select(){return this},
   async maybeSingle(){assert.deepEqual(where,{id:'O',status:'sending',locked_by:'W',current_send_attempt_id:'A'});return {data:{id:'O'}}}}
},rpc:unused}}
port('outbox/claimOutboxItems',{claimEdielOutboxItem:async()=>({...outbox,payload:scenario.retry})})
port('db',{getEdielMessageById:async(mid,{companyId})=>{assert.equal(mid,'M');assert.equal(companyId,'C');return scenario.message}})
port('outbox/requeueSettlement',{isRequeuedRow:v=>!!v,settleEdielRequeue:async()=>scenario.retry,REQUEUE_ANSWERED:'already_answered'})
port('transport/acceptedProjection',{readAcceptedEdielTransportProjection:async()=>scenario.accepted?{providerReceipt:{messageId:'old'}}:null})
port('transport/acceptedProjectionRepair',{repairAcceptedEdielMessageProjection:async()=>({observedAt:'old-time'})})
port('outbox/projectSentSources',{projectSentEdielSourceState:async()=>{scenario.repaired++}})
port('transport/cancelledProdat',{cancelledOutboundProdat:()=>false})
port('outbox/ownSendStop',{ownSendStop:async()=>null})
port('transport/smtpThrottle',{takeEdielSmtpToken:async()=>{scenario.tokens++;return {allowed:true}}})
port('outbox/routeContract',{evaluateEdielRouteContract:async()=>({blocker:'stop_before_any_transport'})})
port('transport/outboundAttempt',{sendGenericFencedEdielEmail:async()=>{scenario.fence++;return 'stop_before_journal'}})
const cases=[['UTILTS','ERR'],['UTILTS_ERR','E73'],['APERAK','E73'],['CONTRL','E73'],['UTILTS','E66'],['UTILTS','E31'],
 ['UTILTS','S02'],['UTILTS','S03'],['PRODAT','Z03'],['PRODAT','Z04'],['PRODAT','Z13']].map(([message_family,message_code])=>({
 ...question,message_family,message_code,original_message_code:'E73',related_message_id:'E73',
 raw_payload:"UNH+1+"+message_family+":D:02B:UN:E5SE5A'BGM+"+message_code+"::260+DOC+9'RFF+ACW:E73'UNT+4+1'"}))
cases.push({...question,environment:'test'})
const reset=(message,retry=false,accepted=false)=>{scenario={message,retry,accepted,tasks:0,fence:0,tokens:0,updates:[],repaired:0}}
async function prove(original) {
 const {sendOutboxItem}=cd('lib/ediel/outbox/sendOutboxItem',original)
 const {sendCorrectionFencedEmail}=cd('lib/ediel/sources/correctionOutboundDispatch',original)
 const claim=()=>sendOutboxItem({outboxItemId:'O',actorUserId:'U',workerId:'W'})
 for(const retry of [false,'pending','pending']) {
  reset(retry?{...question,status:'sent'}:question,retry)
  const result=await claim()
  assert.equal(result.status,'blocked')
  assert.equal(result.error,original?'stop_before_any_transport':reason)
  assert.equal(scenario.updates.length,1);assert.equal(scenario.updates[0].status,'blocked')
  assert.equal(scenario.updates[0].last_error,result.error)
  assert.equal(scenario.tasks,original?0:1);assert.equal(scenario.tokens,original?1:0)
 }
 reset(question,false,true)
 assert.equal((await claim()).delivery,'repaired_projection');assert.equal(scenario.repaired,1)
 assert.equal(scenario.updates[0].status,'superseded');assert.equal(scenario.tasks,0)
 reset(question,'stopped')
 assert.equal((await claim()).error,'already_answered');assert.equal(scenario.updates.length,0)
 for(const kind of ['direct','worker']) {
  reset(question)
  const go=()=>sendCorrectionFencedEmail({},{message:question,owner:{kind}})
  if(original)assert.equal(await go(),'stop_before_journal');else await assert.rejects(go(),{message:reason})
  assert.equal(scenario.fence,original?1:0)
 }
 for(const message of cases){
  reset(message)
  assert.equal(await sendCorrectionFencedEmail({},{message}),'stop_before_journal')
  assert.equal(scenario.fence,1)
  if(message.environment!=='production')continue
  assert.equal((await claim()).error,'stop_before_any_transport')
  assert.equal(scenario.op,ports['@/lib/ediel/prescribedResponse'].isPrescribedEdielResponse(message)?'ediel.response.send':'ediel.production.send')
  assert.equal(scenario.tasks,0)
 }
 console.log('PASS',original?'original':'proposal','30 boundary cases, no real provider or journal, memory-only')
}
prove(true).then(()=>prove(false)).catch(e=>{console.error(e);process.exitCode=1})
