import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sample,summary,company,binding,customer,contract,other } from './read.fixture'
test('exact SQL summary with authenticated four-argument read only',async()=>{
  const f=sample(), html=await f.run()
  for (const shown of Object.values(summary).filter((v):v is string=>typeof v==='string'&&v!==summary.mode))assert.ok(html.includes(shown))
  assert.deepEqual(f.calls,[{c:company,b:binding,u:customer,k:contract}])
})
test('paused summary cannot authorize anything',async()=>{
  const f=sample()
  f.packet.summary.paused=f.facts.paused=true
  assert.match(await f.run(),/Utskick är pausade/)
})
test('earliest possible without fabricated date',async()=>{
  const f=sample()
  f.packet.summary.mode=f.draft.startMode='earliest_possible'
  f.packet.summary.requestedStart=f.draft.requestedStart=null
  assert.match(await f.run(),/Så snart som möjligt/)
})
for(const [target,changes] of Object.entries({
  ownerStatus:{allowed:true,pending:true,companyId:other,bindingId:other,choice:null},
  facts:{company:other,binding:other,selectedCompany:other,choiceVersion:other,strictOwner:false,active:false,
    live:false,readinessChecked:false,authenticated:false,canWrite:false,approved:true,hasEarlierZ03:true},
  draft:{company:other,unique:false,selected:false,consumption:false,unsigned:false,versionsBound:false,identityConfirmed:false,
    disputeClear:false,contractReference:contract,customerReference:customer},
})){
  for(const [key,value] of Object.entries(changes))test(target+' rejects '+key+' before SQL',async()=>{
    const f=sample()
    Object.assign(f[target as 'ownerStatus'|'facts'|'draft'],{[key]:value})
    const html=await f.run()
    assert.ok(!html.includes(summary.customer))
    assert.equal(f.calls.length,0)
  })
}
for(const [key,value] of Object.entries({facility:'9999',customer:'00000203',contract:'00000204',network:'Annan AB',
  edielId:'91100',company:'Annat AB',paused:true,automatic:false,requestedStart:'2099-12-01',
  mode:'earliest_possible',extra:'privat@example.invalid'})){
  test('holds changed summary '+key,async()=>{
    const f=sample()
    f.packet.summary[key]=value
    assert.ok(!(await f.run()).includes(summary.customer))
    assert.equal(f.calls.length,1)
  })
}
test('no disclosure on bad proof or unavailable session',async()=>{
  const f=sample()
  f.packet.proof='invalid'
  assert.ok(!(await f.run()).includes(summary.customer))
  f.reader.current=async()=>{throw Error('privat@example.invalid')}
  assert.ok(!(await f.run()).includes(summary.customer))
})

function computed(){
  const f=sample()
  f.packet.summary.mode=f.draft.startMode='earliest_possible'
  const calculation={source:'internal_offer_switch',startsAt:summary.requestedStart,
    expectedStart:summary.requestedStart,calculatedEarliest:summary.requestedStart}
  Object.assign(f.draft,{calculation})
  return {...f,calculation}
}
test('shows calculated earliest only as a computation from the bound internal switch date',async()=>{
  const html=await computed().run()
  assert.match(html,/Beräknad tidigaste start är 2099-11-01/)
  assert.match(html,/Önskad start<\/dt><dd>Så snart som möjligt/)
})
for (const [k,v] of Object.entries({source:'web',startsAt:'2099-10-10',expectedStart:null,
    calculatedEarliest:'2099-11-02',additional:true})) {
  test('invalid internal calculation '+k,async()=>{
    const f=computed()
    Object.assign(f.calculation,{[k]:v})
    assert.doesNotMatch(await f.run(),/Beräknad|00000103/)
    assert.equal(f.calls.length,0)
  })
}
for (const key of ['unproven','different_packet','missing_proof','non_earliest','omitted_date']){
  test('no inferred date with '+key,async()=>{
    const f=computed()
    if(key==='unproven')Object.assign(f.draft,{calculation:undefined})
    if(key==='different_packet')f.packet.summary.requestedStart=null
    if(key==='missing_proof')f.packet.proof=''
    if(key==='non_earliest')f.packet.summary.mode=f.draft.startMode='specific_date'
    if(key==='omitted_date')f.packet.summary.requestedStart=f.draft.requestedStart=null
    assert.doesNotMatch(await f.run(),/Beräknad|00000103|2099-11-01/)
  })
}
for(const [key,value] of Object.entries({actor:other,company:other,binding:other,snapshot:other,
  customer:other,contract:other,sourceHash:null,versionHash:null,uniqueRow:false,
  customerReference:'customer_'+'c'.repeat(24)+'00000103',contractReference:'contract_'+'0'.repeat(24)+'00000104',
  customerSuffixMatches:2,contractSuffixMatches:0,unchecked:true})){
  test('read blocks reference mismatch '+key,async()=>{
    const f=sample()
    Object.assign(f.facts.references,{[key]:value})
    assert.ok(!(await f.run()).includes(summary.customer))
    assert.equal(f.calls.length,0)
  })
}
