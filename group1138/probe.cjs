'use strict'
const {selection}=require('./selection.cjs')
const assert=require('node:assert/strict')
const id=n=>'11380000-0000-4000-8000-'+String(n).padStart(12,'0')
const company=id(1),run=id(2),month='2026-11'
function base(){
 const people=[id(11),id(12),id(11),id(12)]
 const expected=people.map((customer,i)=>({company,customer,month,run,contract:id(30+i),period:id(40+i),point:id(50+i),direction:'consumption'}))
 const current=expected.map((r,i)=>({...r,underlay:id(60+i),allOtherChecksPassed:true,snapshotCurrent:true,intervalVerified:true,brpDaysCleared:true,
  gapOnly:i===0,reviewSaved:i===0,count:i===0?480:720,missing:i===0?240:0,expectedCount:720}))
 const results=current.map((f,i)=>({underlayId:f.underlay,status:i===0?'needs_review':'ready_for_pricing',sourceRows:f.count,
  sourceTable:'normalized_metering_values',warnings:i===0?['synthetic']:[]}))
 const decisions=current.map((f,i)=>({customerId:f.customer,meteringPointId:f.point,decision:i===0?'REVIEW':'AUTO',issueCodes:i===0?['metering_gap']:[]}))
 return {run:{companyId:company,runId:run,month,mode:'internal',provider:null,exportEnabled:false,leaseValid:true,periodOpen:true,
  authorized:true,ready:true,sharedErrors:0,environment:'production'},
  metering:{companyId:company,billingMonth:month,review:1,complete:3,checked:4,requested:0,stopped:0,decisions},
  underlays:{billingMonth:month,scope:{customerId:null,meteringPointId:null},priceTimelineReviewContractIds:[],
   underlays:4,needsReview:1,readyForPricing:3,lockedEstimateReconciliationReviewCount:0,results},
  proof:{companyId:company,month,runId:run,environment:'production',allPagesRead:true,settingsUnchanged:true,
   brpBlocked:0,brpTaskFailures:[],productionBlocked:0,olderProductionBlocked:0,otherHolds:0,expected,current}}
}
let passed=0
function check(name,edit,ids=[]){
 const x=base();edit(x)
 const original=structuredClone(x)
 const out=selection(x)
 assert.deepEqual(out,{kind:ids.length?'check_candidates_only':'hold',candidateIds:ids.map(id)},name)
 assert.deepEqual(x,original,name+' changed input')
 assert.ok(Object.isFrozen(out)&&Object.isFrozen(out.candidateIds))
 passed++
 console.log('PASS',name,out.kind)
}
check('regular shapes without separate server proof',x=>delete x.proof)
check('gap for first customer excludes own second site too',()=>{},[61,63])
check('reverse order of independent data',x=>{x.metering.decisions.reverse();x.underlays.results.reverse();x.proof.expected.reverse()},[61,63])
check('different tenant with identical references',x=>{
 x.proof.companyId=x.run.companyId=x.metering.companyId=id(500)
 for(const row of [...x.proof.current,...x.proof.expected])row.company=id(500)
},[61,63])
check('all missing for first point',x=>{
 x.metering.decisions[0].issueCodes=['metering_values_missing']
 Object.assign(x.proof.current[0],{count:0,missing:720});x.underlays.results[0].sourceRows=0
},[61,63])
check('all points same affected customer',x=>{
 for(const row of [...x.proof.current,...x.proof.expected])row.customer=id(11)
 x.metering.decisions.forEach(d=>d.customerId=id(11))
})
for(const [field,value] of [
 ['run.provider','test'],['run.mode','partner'],['run.exportEnabled',true],['run.authorized',false],
 ['run.ready',false],['run.leaseValid',false],['run.periodOpen',false],['run.sharedErrors',1],
 ['run.companyId',id(100)],['run.environment','test'],['run.runId',id(100)],['run.month','2026-12'],
 ['proof.allPagesRead',false],['proof.settingsUnchanged',false],['proof.brpBlocked',1],
 ['proof.brpTaskFailures',[id(101)]],['proof.olderProductionBlocked',1],['proof.productionBlocked',1],['proof.otherHolds',1],
 ['proof.current.1.company',id(111)],['proof.current.1.underlay',id(60)],['proof.current.2.customer',id(12)],
 ['proof.current.1.month','2026-10'],['proof.current.1.run',id(98)],['proof.current.1.period',id(45)],
 ['proof.current.1.contract',id(90)],['proof.current.1.point',id(52)],['proof.current.1.direction','production'],
 ['proof.current.1.allOtherChecksPassed',false],['proof.current.1.snapshotCurrent',false],
 ['proof.current.1.intervalVerified',false],['proof.current.1.brpDaysCleared',false],
 ['proof.current.0.reviewSaved',false],['proof.current.0.gapOnly',false],['proof.current.0.missing',1],
 ['proof.current.0.expectedCount',480],['proof.current.1.missing',1],
 ['proof.expected.0.company',id(123)],['proof.expected.0.customer',null],['proof.expected.0.contract',id(31)],
 ['metering.billingMonth','2026-12'],['metering.companyId',id(70)],['metering.requested',1],['metering.stopped',1],
 ['metering.checked',3],['metering.complete',2],['metering.failedCustomerIds',[id(11)]],
 ['metering.decisions.0.customerId',null],['metering.decisions.0.error','failed'],['metering.decisions.0.dataRequestId',id(110)],
 ['metering.decisions.0.decision','WAIT'],['metering.decisions.0.issueCodes',['metering_overlap','metering_gap']],
 ['metering.decisions.2.meteringPointId',id(50)],['metering.decisions.1.issueCodes',['unsafe_metering_scope']],
 ['underlays.heldPoints',[id(64)]],['underlays.priceTimelineReviewContractIds',[id(30)]],
 ['underlays.failedCustomerIds',[id(12)]],['underlays.lockedEstimateReconciliationReviewCount',1],
 ['underlays.scope.customerId',id(11)],['underlays.scope.meteringPointId',id(51)],
 ['underlays.results.0.underlayId',null],['underlays.results.1.underlayId',id(60)],
 ['underlays.results.0.historyNeed',{}],['underlays.results.1.heldPoint',{}],['underlays.results.1.status','needs_review'],
 ['underlays.results.1.sourceRows',719],['underlays.results.1.warnings',['contradiction']],['underlays.results.0.warnings',[]]
]){
 check(field,x=>{const parts=field.split('.'),key=parts.pop();parts.reduce((o,k)=>o[k],x)[key]=value})
}
for(const field of ['metering.decisions','underlays.results','proof.expected','proof.current']){
 check('omitted '+field,x=>field.split('.').reduce((o,k)=>o[k],x).pop())
}
console.log(passed,'checked in memory. Four candidate-only comparisons. No calls to any business logic.')
