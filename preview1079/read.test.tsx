import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ReadOnlyFirstSupply } from './ReadOnlyFirstSupply'
const summary=JSON.parse(readFileSync('synthetic.json','utf8'))
const ids=Array.from({length:9},(_,i)=>'12341079-0000-4000-8000-00000000000'+i)
const [actor,company,binding,release,choiceVersion,customer,contract,other]=ids
const proof='a'.repeat(64)
const ref='0'.repeat(24)
function sample(){
  const draft={selected:true,unique:true,company,customer,contract,
    customerReference:'customer_'+ref+summary.customer,contractReference:'contract_'+ref+summary.contract,
    consumption:true,unsigned:true,versionsBound:true,identityConfirmed:true,disputeClear:true,
    network:summary.network,edielId:summary.edielId,facilitySuffix:summary.facility,startMode:summary.mode,requestedStart:summary.requestedStart}
  const facts={actor,company,binding,release,choiceVersion,selectedCompany:company,
    active:true,strictOwner:true,canWrite:true,authenticated:true,live:true,readinessChecked:true,
    approved:false,hasEarlierZ03:false,companyName:summary.company,paused:false,draft}
  const ownerStatus={companyId:company,pending:false,allowed:false,bindingId:binding,
    choice:{bindingId:binding,version:choiceVersion,enabled:true}}
  const packet={summary:{...summary},proof}
  const calls:unknown[]=[]
  const reader={current:async()=>({facts,beforeSignature:async(args:unknown)=>{
    calls.push(args)
    return packet
  }})}
  const run=async()=>{
    const html=renderToStaticMarkup(await ReadOnlyFirstSupply({pageCompany:company,ownerStatus,reader}))
    assert.doesNotMatch(html,/<form|<input|<button|<a |href|privat@|token=|name="first_z03"/)
    for(const hidden of [...ids,proof,draft.customerReference,draft.contractReference])assert.ok(!html.includes(hidden))
    return html
  }
  return {run,facts,draft,ownerStatus,calls,packet,reader}
}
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
