const assert = require('node:assert/strict')
const { readFileSync }=require('node:fs')
const { execFileSync }=require('node:child_process')
const { stripTypeScriptTypes }=require('node:module')
const rev='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
const orig = name=>execFileSync('git',['--no-lazy-fetch','-C','../../save1048','show',rev+':'+name],{encoding:'utf8'})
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
 port('utilts/e73LocationReview',{assertE73RequestAgreement:async input=>{
   assert.equal(input.stage,'send');scenario.agreement=true
   if(scenario.deny)throw Error('utilts_e73_agreement_required')
   if(scenario.mutate)input.sending.environment='test'
   return 'agreement_verified'
 }})
 const {assertSealedE73Agreement}=cd('lib/ediel/flows/utiltsSupplierRequest',original)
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
 for(const mutate of [true,false]) {
  reset({...question,grid_owner_data_request_id:'D',communication_route_id:'R'})
  scenario.mutate=mutate
  const go=()=>assertSealedE73Agreement(scenario.message,'U')
  if(original)assert.equal(await go(),'agreement_verified');else await assert.rejects(go(),{message:reason})
  assert.equal(scenario.agreement,true)
 }
 reset({...question,grid_owner_data_request_id:'D',communication_route_id:'R'})
 scenario.deny=true
 await assert.rejects(assertSealedE73Agreement(scenario.message,'U'),{message:'utilts_e73_agreement_required'})
 reset({...question,grid_owner_data_request_id:'D',communication_route_id:'R',environment:'test'})
 assert.equal(await assertSealedE73Agreement(scenario.message,'U'),'agreement_verified')
 for(const message of cases) {
  if(message.environment!=='production')continue
  reset(message)
  assert.equal((await claim()).error,'stop_before_any_transport')
  assert.equal(scenario.op,ports['@/lib/ediel/prescribedResponse'].isPrescribedEdielResponse(message)?'ediel.response.send':'ediel.production.send')
  assert.equal(scenario.tasks,0)
 }
 console.log('PASS',original?'original':'proposal','20 worker + sealed gate cases, no real provider or journal, memory-only')
}
prove(true).then(()=>prove(false)).then(()=>journal(false)).then(()=>journal(true)).catch(e=>{console.error(e);process.exitCode=1})
async function journal(original){
 const deny={code:'42501',message:reason}
 const rollback={status:403,error:deny,data:null}
 const released={data:{proceed:true,state:'released'},error:null}
 const outcome=ports['./smtpOutcome']=cd('lib/ediel/transport/smtpOutcome',true)
 ports['./temporaryFault']=cd('lib/ediel/transport/temporaryFault',true)
 ports['./smtpEvidence']=cd('lib/ediel/transport/smtpEvidence',true)
 port('outbox/requeueSettlement',{isRequeueAnswered:()=>false})
 port('transport/cancelledProdat',{isCancelledProdatTransport:()=>false})
 ports['@/lib/tenant/newBusinessGate']={edielNewBusinessRefusal:()=>false}
 const events=[]
 let provider=0
 ports['@/lib/email/sendEdielEmail']={sendEdielEmail:async (_input,entry)=>{
   await entry.beforeProviderCall({to:'test@example.invalid'})
   provider++;throw Error('must never reach a provider')
 }}
 const {sendGenericFencedEdielEmail}=cd('lib/ediel/transport/outboundAttempt',original)
 let count=0
 const run=async(opts={})=>{
   events.length=0
   const message={...question,...opts.row}
   ports['@/lib/supabase/service'].supabaseService.rpc=async(name,{p_input:i})=>{
     assert.equal(name,'gridex_ediel_transport_attempt_v1')
     events.push(i.action)
     if(i.action==='prepare')return opts.prepare??{data:{proceed:true},error:null}
     if(i.action==='enter'){
       if(opts.lost)throw deny
       if(opts.changed)message.id='OTHER'
       return opts.enter??rollback
     }
     if(i.action==='release'){
       if(opts.lostRelease)throw Error('lost')
       return opts.release??released
     }
     if(i.action==='observe')return {data:{state:'observed',classification:'uncertain'},error:null}
     throw Error(i.action)
   }
   const send=()=>sendGenericFencedEdielEmail({to:'test@example.invalid',subject:'synthetic'},{message,actorUserId:'U',mimeMode:'attachment',payload:Buffer.from('fixture'),encoding:'latin1'})
   const release=opts.registration||(!opts.ambiguous&&!original)
   const uncertain=!opts.prepare && (!release||opts.lostRelease||opts.release)
   await assert.rejects(send(),e=>uncertain?e instanceof outcome.SmtpDeliveryUncertainError:e===(opts.enter?.error??deny))
   assert.deepEqual(events,opts.prepare?['prepare']:['prepare','enter',release?'release':'observe'])
   assert.equal(provider,0)
   count++
 }
 await run()
 await run({prepare:rollback})
 await run({lostRelease:true})
 await run({release:{data:{proceed:true,state:'entered'},error:null}})
 await run({release:{data:{proceed:false,state:'released'},error:null}})
 await run({registration:true,enter:{status:400,data:null,error:{code:'P0001',message:'ediel_registry_publication_held'}}})
 for(const row of [{environment:'test'},{direction:'inbound'},{message_code:'ERR'},{message_family:'APERAK'},{message_family:'PRODAT'}])await run({ambiguous:true,row})
 for(const patch of [{status:400},{status:500},{data:{}},{data:undefined},{error:{...deny,code:'P0001'}},{error:{...deny,message:'other'}},{error:{...deny,cause:{code:'ECONNRESET'}}}])await run({ambiguous:true,enter:{...rollback,...patch}})
 await run({ambiguous:true,lost:true})
 await run({ambiguous:true,changed:true})
 console.log('PASS',original?'original':'proposal',count,'journal outcomes, no provider, registry refusal preserved')
}
