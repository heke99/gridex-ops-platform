import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {renderToStaticMarkup} from 'react-dom/server'
import {FirstSupplyReview,decide} from './FirstSupplyReview'
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const key={company:id(100),actor:id(1),contract:id(104),customer:id(103),release:id(107),binding:id(102)}
const authorized={...key,active:true,operator:true,approved:false,selectedCompany:key.company,pageCompany:key.company,disputeClear:true,canWrite:true,hasEarlierZ03:false}
const summary=JSON.parse(readFileSync('synthetic.json','utf8')),proof='a'.repeat(64)
const response={summary,proof}
function session(auth:unknown=authorized,result:unknown=response) {
  let reads=0, writes=0
  return {authorize:async()=>auth,review:async()=>{reads++;return result},confirm:async()=>{writes++;return true},counts:()=>[reads,writes]}
}
const form=()=>{const f=new FormData();f.append('first_z03','approve');return f}
const view=async(source:ReturnType<typeof session>,interactive=true)=>renderToStaticMarkup(await FirstSupplyReview({source,expected:key,action:interactive?async()=>{}:undefined}))
test('reads exact synthetic SQL projection with no contact fields or identities',async()=>{
 const source=session(),html=await view(source,false)
 assert.match(html,/Provhandel AB/);assert.match(html,/Provnät AB/);assert.match(html,/0017/);assert.match(html,/2099-11-01/)
 for(const s of [...Object.values(key),proof,'<form','<button','<input','@','735999'])assert.ok(!html.includes(s))
 const paused=await view(session(authorized,{proof,summary:{...summary,paused:true}}),false)
 assert.match(paused,/pausade/);assert.doesNotMatch(paused,/<form/)
 writeFileSync('both.html',html+paused)
 assert.deepEqual(source.counts(),[1,0])
})
test('one deliberate unchecked choice, no mail',async()=>{
 const source=session(),html=await view(source)
 assert.match(html,/name="first_z03"/);assert.match(html,/required/);assert.doesNotMatch(html,/checked|customer_id|contract_id/)
 assert.deepEqual(source.counts(),[1,0]);assert.equal(await decide(source,key,proof,form()),'saved')
 assert.deepEqual(source.counts(),[2,1])
})
for(const [field,old] of Object.entries(authorized))test('changed or missing authority '+field,async()=>{
 for(const bad of [{...authorized,[field]:typeof old==='boolean'?!old:id(888)},{...authorized,[field]:undefined}]){
 const source=session(bad)
 assert.doesNotMatch(await view(source),/<form|Provhandel/)
 assert.equal(await decide(source,key,proof,form()),'blocked')
 assert.deepEqual(source.counts(),[0,0])
 }
})
for (const [field,bad] of Object.entries({company:'Person REDACTED_NUMBER',network:'<i>text</i>',edielId:'91100',facility:'012345678901234567',customer:'1234567890',contract:'a@b.c',automatic:null,requestedStart:'2026-02-29',mode:'earliest_possible',paused:true,extra:'leak'})) test('blocks '+field,async()=>{
 const source=session(authorized,{summary:{...summary,[field]:bad},proof})
 assert.doesNotMatch(await view(source),/<form|leak/)
 assert.equal(await decide(source,key,proof,form()),'blocked');assert.equal(source.counts()[1],0)
})
test('wrong decision, double value, untrusted keys and stale proof',async()=>{
 const source=session()
 for(const f of [new FormData(),...['first_z03','customer_id','proof','contract_id','actor','email'].map(k=>{const f=form();f.append(k,'approve');return f})])assert.equal(await decide(source,key,proof,f),'blocked')
 assert.equal(await decide(source,key,'b'.repeat(64),form()),'blocked')
 assert.deepEqual(source.counts(),[1,0])
})
test('uncertain response is never retried',async()=>{
 let count=0
 const source={...session(),confirm:async()=>{count++;throw Error('unknown')}}
 assert.equal(await decide(source,key,proof,form()),'reload');assert.equal(count,1)
})
test('unknown or false response cannot be treated as owner confirmation',async()=>{
 assert.equal(await decide({...session(),confirm:async()=>false},key,proof,form()),'blocked')
})
