import { renderToStaticMarkup } from 'react-dom/server'
import {synthetic} from './subject.fixture'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ReadOnlyFirstSupply } from './ReadOnlyFirstSupply'
export const summary=JSON.parse(readFileSync('synthetic.json','utf8'))
const ids=Array.from({length:9},(_,i)=>'12341071-0000-4000-8000-00000000000'+i)
const [actor,company,binding,release,customer,contract,choiceVersion,other]=ids
export {actor,company,binding,release,customer,contract,other}
const proof='a'.repeat(64)

export function sample(){
  const {references}=synthetic({actor,company,binding,snapshot:release,customer,contract},true)
  const draft={selected:true,unique:true,company,customer,contract,
    customerReference:references.customerReference,contractReference:references.contractReference,
    consumption:true,unsigned:true,versionsBound:true,identityConfirmed:true,disputeClear:true,
    network:summary.network,edielId:summary.edielId,facilitySuffix:summary.facility,startMode:summary.mode,requestedStart:summary.requestedStart}
  const facts={references,actor,company,binding,release,choiceVersion,selectedCompany:company,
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
