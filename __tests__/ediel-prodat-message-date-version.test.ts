// Fältkrav och PRODAT-version följer meddelandets datum (BD-01, PRODAT-VERSION-SAND/-MOTTAG):
// E2SE6A/26.A t.o.m. 2027-03-31, E2SE7A/27.A från 2027-04-01, och under 2027-04-01–04-14
// tas båda emot. Datumet för ett mottaget original är UNB/S004 (dagen då det skickades).
import {expect,it} from 'vitest'
import {ownerSource} from '@/__tests__/helpers/sourceOwnerFixtures'
import {tokenizeEdifact,segmentUntrimmedRaw} from '@/lib/ediel/core/edifactTokenizer'
import {prodatRegisterGroups} from '@/lib/ediel/prodat/prodatRegisterGroups'
import {isProdatRejectedIdentityScope} from '@/lib/ediel/prodat/prodatRejectedIdentityScope'
import {observeReceivedZ04HStructuralFields} from '@/lib/ediel/prodat/receivedZ04HStructuralFieldRejection'
import {canonicalProdat26AFieldRules} from '@/lib/ediel/prodat/prodatFaltPlacering'
import {edifactInterchangeIsoDate,prodatFieldRuleDate,prodatInboundUnhAccepted,selectRulebookVersion} from '@/lib/ediel/rulebook/versionSelector'

const base=ownerSource().raw_payload!.replace('735123456789012345','').replace('CAV+Z22','CAV+Z25')
const dated=(yymmdd:string,version:string)=>base.replace('+260917:1200+',yymmdd?`+${yymmdd}:1200+`:'++').replace('PRODAT:D:97A:UN:E2SE6A',`PRODAT:D:97A:UN:${version}`)
function engines(raw:string){
 const wire=tokenizeEdifact(raw),groups=prodatRegisterGroups(wire.segments,wire.una,'Z04')
 return {
  scope:isProdatRejectedIdentityScope({code:'Z04',group:groups.groups[0],rawSegments:wire.segments.map(segmentUntrimmedRaw),una:wire.una}),
  structural:observeReceivedZ04HStructuralFields({rawSegments:wire.segments.map(s=>s.raw),una:wire.una}).length>0,
 }
}
const requirement=(code:string,field:string,at?:string)=>canonicalProdat26AFieldRules(code,at?{at}:{}).find(r=>r.fieldNumber===field)?.requirement

it('reads the interchange date from UNB/S004 and refuses an impossible date',()=>{
 expect(edifactInterchangeIsoDate('270415')).toBe('2027-04-15')
 expect(edifactInterchangeIsoDate('20270331')).toBe('2027-03-31')
 expect(edifactInterchangeIsoDate('270231')).toBeNull()
 expect(edifactInterchangeIsoDate(undefined)).toBeNull()
})

it('field requirements: 26.A through 2027-03-31, 27.A field rules apply from 2027-04-01',()=>{
 // P27 p.17 requires Application Reference and the Z14 acknowledgement request.
 expect(requirement('Z02','311','2027-04-01')).toBe('required')
 expect(requirement('Z02','311','2027-03-31')).toBe('required')
 expect(requirement('Z02','311','2027-04-15')).toBe('required')
 expect(requirement('Z14','313','2027-04-15')).toBe('required')
 // Utan datum: oförändrat (referensdatumet för 26.A).
 expect(requirement('Z02','311')).toBe('required')
 expect(requirement('Z02','311')).toBe(requirement('Z02','311','2026-09-17'))
})

it('send version and APERAK version follow the date through the version selector',()=>{
 const prodat=(d:string)=>selectRulebookVersion({family:'PRODAT',referenceDate:d}).messageTypeToken
 const aperak=(d:string)=>selectRulebookVersion({family:'APERAK',sourceMessageFamily:'PRODAT',referenceDate:d}).messageTypeToken
 expect(prodat('2027-03-31')).toBe('PRODAT:D:97A:UN:E2SE6A')
 expect(prodat('2027-04-15')).toBe('PRODAT:D:97A:UN:E2SE7A')
 expect(aperak('2027-03-31')).toBe('APERAK:D:96A:UN:E2SE6A')
 expect(aperak('2027-04-15')).toBe('APERAK:D:96A:UN:E2SE7A')
})

it('in the transition window the received version selects the field rules, otherwise the date',()=>{
 const at=(v:string|null,d:string|null)=>prodatFieldRuleDate(v,d)??undefined
 expect(at('E2SE6A','2027-04-07')).toBe('2027-03-31')
 expect(at('E2SE7A','2027-04-07')).toBe('2027-04-07')
 expect(at(null,'2027-04-07')).toBe('2027-04-07')
 expect(requirement('Z02','311',at('E2SE6A','2027-04-07'))).toBe('required')
 expect(requirement('Z02','311',at('E2SE7A','2027-04-07'))).toBe('required')
 expect(requirement('Z02','311',at(null,'2027-04-07'))).toBe('required')
 expect(requirement('Z02','311',at('E2SE6A','2027-03-31'))).toBe('required')
 // Utan datum eller före första anvisningen: referensdatumet (oförändrat).
 expect(prodatFieldRuleDate('E2SE6A',null)).toBeNull()
 expect(prodatFieldRuleDate(null,'2026-03-31')).toBeNull()
 expect(prodatFieldRuleDate('E2SE6A','2026-03-31')).toBe('2026-04-01')
})

it('receive acceptance: E2SE6A only before, both from 2027-04-01, and E2SE6A still accepted after 04-15 while the rule is in logg mode',()=>{
 const ok=(v:string,d:string|null)=>prodatInboundUnhAccepted(['PRODAT','D','97A','UN',v],d)
 expect([ok('E2SE6A','2027-03-31'),ok('E2SE7A','2027-03-31')]).toEqual([true,false])
 expect([ok('E2SE6A','2027-04-01'),ok('E2SE7A','2027-04-01'),ok('E2SE6A','2027-04-14'),ok('E2SE7A','2027-04-14')]).toEqual([true,true,true,true])
 expect([ok('E2SE6A','2027-04-15'),ok('E2SE7A','2027-04-15')]).toEqual([true,true])
 expect(prodatInboundUnhAccepted(['PRODAT','D','96A','UN','E2SE6A'],'2026-09-17')).toBe(false)
})

it('without a date or registry period the previous fixed E2SE6A check applies',()=>{
 for(const d of [null,'2026-03-31']){
  expect(prodatInboundUnhAccepted(['PRODAT','D','97A','UN','E2SE6A'],d)).toBe(true)
  expect(prodatInboundUnhAccepted(['PRODAT','D','97A','UN','E2SE7A'],d)).toBe(false)
 }
 for(const unb of ['','26X917','260331']){
  expect(engines(dated(unb,'E2SE6A'))).toEqual({scope:true,structural:true})
  expect(engines(dated(unb,'E2SE7A'))).toEqual({scope:false,structural:false})
 }
})

it('Z04 H receive engines recognise the version valid at the UNB date',()=>{
 expect(engines(base)).toEqual({scope:true,structural:true})
 expect(engines(dated('270331','E2SE6A'))).toEqual({scope:true,structural:true})
 expect(engines(dated('270331','E2SE7A'))).toEqual({scope:false,structural:false})
 expect(engines(dated('270407','E2SE6A'))).toEqual({scope:true,structural:true})
 expect(engines(dated('270407','E2SE7A'))).toEqual({scope:true,structural:true})
 expect(engines(dated('270415','E2SE7A'))).toEqual({scope:true,structural:true})
 // Läge logg: föregående version godtas fortfarande.
 expect(engines(dated('270415','E2SE6A'))).toEqual({scope:true,structural:true})
})

it('selects exact Z09 presence in P27 without changing the general or earlier matrix',()=>{
 const at='2027-04-01'
 const method=(variant:string)=>canonicalProdat26AFieldRules('Z09',{at,variant})
   .find(r=>r.fieldNumber==='217')?.requirement
 expect(method('Z09F')).toBe('required')
 expect(method('Z09B')).toBe('forbidden')
 expect(method('Z09G')).toBe('required')
 expect(requirement('Z09','217',at)).toBe('dependent')
 expect(requirement('Z09','217','2027-03-31')).toBe('dependent')
 expect(()=>method('Z03L')).toThrow()
})
