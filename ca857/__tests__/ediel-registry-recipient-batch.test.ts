import { it } from 'vitest'
// Local source-only examples. Node 24, no network, clock, files or database.
import { deepStrictEqual as same, equal } from 'node:assert/strict'
import { planPublishedLookups, reportPublishedLookups } from '../lib/ediel/security/publishedRecipientBatch'
import type { ReviewedRoute, Observation, PublishedBatch } from '../lib/ediel/security/publishedRecipientBatch'

const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const digest=(n:number)=>n.toString(16).padStart(64,'0')
const now=1_800_000_000_000
const current='shared@example.invalid'
const row=(n:number):ReviewedRoute=>({
  receiverEdielId:String(70000+n), companyId:id(1),planId:id(2),
  actorId:id(1000+n),ownerId:id(2000+n),routeId:id(3000+n),wire:digest(4000+n),
  market:'EL',role:'Netowner',source:'verified',environment:'production',family:'PRODAT',
  address:current,subaddress:n%2?'SCH':null,previousAddress:'old@example.invalid',registration:'absent',
})
const batch=(...routes:ReviewedRoute[]):PublishedBatch=>({companyId:id(1),planId:id(2),routes})
const request=(r:ReviewedRoute)=>({companyId:r.companyId,routeId:r.routeId,receiverEdielId:r.receiverEdielId})
const offline={registered:false,approved:false,sendAuthorized:false} as const
const observed=(r:ReviewedRoute)=>{
  const leaves=[1,2].map(n=>({actorId:r.actorId,receiverEdielId:r.receiverEdielId,
    lookupEmail:current,fingerprintSha256:digest(n),validFromMs:now-6000,validToMs:now+1000}))
  return {request:request(r),lookup:{...offline,status:'logged' as const,count:2},
    evidence:{scope:{...r,address:current},searchedAtMs:now-5000,checkedAtMs:now-1000,
      directoryFingerprints:leaves.map(l=>l.fingerprintSha256),leaves,
      comparison:{previewOnly:true as const,approved:false as const,sendAuthorized:false as const,
        status:'compared' as const,count:2,evidenceSha256:digest(Number(r.receiverEdielId))}}}
}
const a=row(1), b={...row(2),address:current.toUpperCase()}, c={...row(3),address:'third@example.invalid'}
const first=observed(a), second=observed(b)
const reason=(x:Observation,d=now)=>reportPublishedLookups(batch(a),[x],d).rows[0].reason
const observedWith=(patch:Partial<NonNullable<Observation['evidence']>>)=>({...first,evidence:{...first.evidence,...patch}})
it('separates all 84 independent reports on one shared address',()=>{
same(planPublishedLookups(batch(a,b,c)),[[request(a),request(b)],[request(c)]])
const result=reportPublishedLookups(batch(a,b,c),[first,second],now)
same(result.rows.map(r=>r.reason),[null,null,'pending'])
same([result.total,result.held,result.compared,result.approved,result.registered,result.sendAuthorized],[3,1,2,false,false,false])
equal(result.rows[0].addressChanged,true)
equal(JSON.stringify(result).includes('@'),false)
equal(JSON.stringify(result).includes('fingerprint'),false)
equal(JSON.stringify(result).includes(first.evidence.comparison.evidenceSha256),false)
// Same public certificate at a shared mailbox is allowed only with two separate proofs.
same(reportPublishedLookups(batch(a,b),[first],now).rows.map(r=>r.reason),[null,'pending'])
same(reportPublishedLookups(batch(a,b),[first,{...second,evidence:first.evidence}],now)
  .rows.map(r=>r.reason),['comparison','source_changed'])
equal(reason({...first,request:{...first.request,companyId:id(99)}}),'pending')
equal(reason(observedWith({leaves:second.evidence.leaves})),'inventory')
equal(reason(observedWith({scope:{...a,subaddress:null}})),'source_changed')
equal(reason(observedWith({scope:{...a,address:'old@example.invalid'}})),'source_changed')
equal(reason(observedWith({scope:{...a,planId:id(99)}})),'source_changed')
equal(reason(observedWith({scope:{...a,wire:digest(100)}})),'source_changed')
equal(reason(observedWith({searchedAtMs:now-3_600_000})),'stale')
equal(reason(observedWith({checkedAtMs:now+1})),'stale')
equal(reason(first,Number.NaN),'stale')
const [one,two]=first.evidence.leaves
equal(reason(observedWith({leaves:[one,one]})),'inventory')
equal(reason(observedWith({leaves:[one]})),'inventory')
equal(reason(observedWith({directoryFingerprints:[digest(1),digest(1)]})),'inventory')
equal(reason(observedWith({leaves:[one,{...two,lookupEmail:'old@example.invalid'}]})),'inventory')
equal(reason(observedWith({leaves:[one,{...two,validToMs:now}]})),'dates')
equal(reason(observedWith({leaves:[one,{...two,validFromMs:now}]})),'dates')
equal(reason(observedWith({leaves:[one,{...two,validToMs:Number.NaN}]})),'dates')
equal(reason(observedWith({comparison:{...first.evidence.comparison,count:1}})),'comparison')
equal(reason({request:first.request,lookup:first.lookup}),'inventory')
for(const hold of ['source_changed','not_confirmed','no_directory_answer','unusable_set'] as const) {
  equal(reason({request:first.request,lookup:{...offline,status:'held',reason:hold}}),hold)
}
same(reportPublishedLookups(batch(a),[first,first],now).rows.map(r=>r.reason),['duplicate'])
for(const patch of [
  {market:'GAS'},{role:'Supplier'},{source:'ambiguous'},{source:'test'},{receiverEdielId:'91999'},
  {receiverEdielId:'91100'},{environment:'test'},{family:'UTILTS'},{companyId:id(99)},
  {registration:'present'},{address:'redacted-676a9bc7@example.invalid'},{address:'bad'},{subaddress:''},
] as const) {
  const input=batch({...a,...patch})
  same(planPublishedLookups(input),[])
  equal(reportPublishedLookups(input,[first],now).held,1)
}
for(const duplicate of [a,{...b,routeId:a.routeId},{...b,actorId:a.actorId},{...b,ownerId:a.ownerId}]) {
  same(planPublishedLookups(batch(a,duplicate)),[])
}
equal(reportPublishedLookups(batch(),[],now).status,'empty')
equal(reportPublishedLookups(batch(a),[first],now).status,'compared')
equal(result.status,'review')
const many=Array.from({length:84},(_,i)=>row(i+1))
equal(planPublishedLookups(batch(...many)).length,1)
equal(planPublishedLookups(batch(...many))[0].length,84)
equal(reportPublishedLookups(batch(...many),many.map(observed),now).compared,84)
const mixed=many.map(observed)
mixed[5].evidence.leaves[0].validToMs=now
mixed[11].evidence.leaves[0].receiverEdielId=many[10].receiverEdielId
const held=reportPublishedLookups(batch(...many),mixed,now)
same([held.compared,held.held,held.rows[5].reason,held.rows[11].reason],[82,2,'dates','inventory'])
})
