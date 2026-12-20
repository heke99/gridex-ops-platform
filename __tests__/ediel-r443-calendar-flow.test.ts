import {it,expect} from 'vitest'
import {reviewMetering, type MeteringEvent} from '@/lib/ediel/operations/meteringDeadlines'
import {reviewDelegation, reviewManualChange} from '@/lib/ediel/operations/transitions166'
import {addCalendarDays} from '@/lib/time/stockholm'
const m = { company:'A', principal:'D', counterpart:'N', object:'P', series:'S', environment:'test', role:'DDQ' } as const
const s = {companyId:'A',environment:'test',legalPartyId:'DDQ',caseId:'case',objectId:'point'} as const
const assess=(event:MeteringEvent,company='A')=>reviewMetering(m,{scope:{...m,company},event,applicable:true,source:'proof'})
it('M14 isolates agreement and avoids an invented due date',()=>{
 for(const [company,day,agreement,status] of [['A','2026-10-01',true,'contract_review'],['B','2026-10-01',true,'investigate'],['A','2026-09-30',true,'investigate'],['A','2026-10-01',false,'investigate']] as const)
 expect(assess({rule:'M14',day,agreement},company)).toMatchObject({status,date:null,canSend:false,grantAccess:false,externalCode:null})
})
it('A28 K05 availability, ordinary calendar, wrong owner and missing authority',()=>{
 const e={rule:'M04',day:'2026-12-01',availableOn:'2026-12-23',calendar:'K05'} as const
 expect(assess(e).date).toBe('2026-12-28')
 expect(addCalendarDays(e.availableOn,1)).toBe('2026-12-24')
 expect(assess({...e,calendar:null}).status).toBe('investigate')
 expect(assess({...e,availableOn:'2026-11-30'}).status).toBe('investigate')
 expect(assess(e,'B').date).toBeNull()
})
it('J12 Stockholm cutoff, authority and superseded edition',()=>{
 const checked={...s,reference:'source',at:'2026-12-31T23:00:00Z'}
 const e={checked,regulation:'EIFS 2025:1',transfer:'publication',applicable:true,amendment:'none'} as const
 expect(reviewDelegation(s,e)).toBe('continue_review')
 expect(reviewDelegation(s,{...e,checked:{...checked,at:'2026-12-31T22:59:59Z'}})).toBe('outside')
 for(const patch of [{checked:{...checked,companyId:'B'}},{amendment:'unknown'},{amendment:'decided'},{applicable:false},{transfer:''}] as const)
 expect(reviewDelegation(s,{...e,...patch})).toBe('held')
})
it('G24 scope, period endpoints and evidence checks',()=>{
 const recorded={...s,reference:'review',at:'2027-06-30T22:00:00Z'}
 const e={recorded,rule:'B.Q22',profile:'Z03LK',source:'publication',edition:'P27',from:'2027-07-01',through:'2027-12-31',control:'new-case'}
 for(const day of [e.from,e.through]) expect(reviewManualChange(s,e.rule,e.profile,day,e)).toBe('ready_for_review')
 for(const patch of [{source:''},{control:''},{edition:''},{profile:'Z03L'},{rule:'B.Q3'},{recorded:{...recorded,objectId:'other'}}])
 expect(reviewManualChange(s,e.rule,e.profile,e.from,{...e,...patch})).toBe('held')
 expect(reviewManualChange(s,e.rule,e.profile,'2028-01-01',e)).toBe('held')
})
