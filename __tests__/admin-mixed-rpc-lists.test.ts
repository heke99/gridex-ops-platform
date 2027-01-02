import { expect, it, vi } from 'vitest'
import { listE66PeakReviews, savedE66PeakDecision } from '@/lib/ediel/utilts/e66PeakReview'
import { listMeteringRetention } from '@/lib/gdpr/meteringRetention'
import { readProtectedIdentityCases } from '@/lib/customers/protectedIdentity'

const rpc = vi.hoisted(()=>vi.fn())
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
const id='01700000-0000-4000-8000-000000000001'
const scope={companyId:id,actorUserId:id,environment:'test'} as const

it('isolerar skadade effektrader för visning men stoppar ett tvetydigt enskilt beslut',async()=>{
  const valid={sourceId:id,receivedAt:null,status:'held',missing:['terms'],series:null,terms:[],permission:null,
    decision:{id,decision:'approved',reason:'Prov',agreementId:id,decidedBy:id,decidedAt:'2026-11-01'}}
  const malformed = ['bad-date','123','2026-02-31','2026-11-31T12:00:00Z','9999-12-31T23:59:59Z']
    .map(at=>({...valid,observations:[{kw:'8',at}]}))
  rpc.mockResolvedValue({data:[valid,{...valid,observations:[null]},...malformed]})
  expect(await listE66PeakReviews(scope)).toMatchObject([{sourceId:id}])
  await expect(listE66PeakReviews(scope,id)).rejects.toThrow('e66_peak_unavailable')
  expect(await savedE66PeakDecision(scope,id)).toBeNull()
})

it('bevarar gallringsbeskedets bolag, policy, spärr och sidmarkör',async()=>{
  const day='2026-11-01'
  const row={facilityId:'TEST',meteringPointId:null,calendarYear:2026,periodStart:day,periodEnd:'2026-11-02T00:00:00+01:00',
    roles:['supplier'],permissionIds:[],earliestErasureDay:null,erasable:false,reasonCodes:[],records:2}
  const data={companyId:id,day,deletionActivated:false,policy:{otherMonths:null,accountingMonths:null,fiscalYearEnd:null},
    nextFacility:'AFTER',rows:[{...row,roles:[null]},{...row,periodEnd:'bad-date'},
      {...row,periodStart:'2026-11-31T12:00:00Z'},{...row,earliestErasureDay:'2026-02-31'},row]}
  const input={companyId:id,day}
  rpc.mockResolvedValueOnce({data})
  expect(await listMeteringRetention(input)).toEqual({...data,rows:[row],incomplete:true})
  for(const change of [{companyId:'other'},{day:'2022-01-01'},{deletionActivated:true},{policy:null},{rows:[null]}]){
    rpc.mockResolvedValueOnce({data:{...data,...change}})
    await expect(listMeteringRetention(input)).rejects.toThrow('metering_retention_unavailable')
  }
})

it('visar endast hela skyddsärenden med varning och lämnar varken uppgifter eller antal i loggen',async()=>{
  const row={id,customerId:id,customerNumber:null,protectionClass:'secrecy_marking',evidenceReference:null,
    evidenceDate:null,registeredAt:'2026-11-01',registeredBy:null,revokedAt:null,revokeReason:null,points:[],history:[]}
  const warn=vi.fn()
  const logger=vi.spyOn(console,'error').mockImplementation(()=>{})
  try {
    const point = { meteringPointId:id, objectId:null, gridOwnerId:null, gridOwner:null, binding:null }
    const valid = {...row, points:[{...point,gridEdielId:'1'.repeat(64)}]}
    rpc.mockResolvedValueOnce({data:[{...row,points:[{...point,gridEdielId:'1'.repeat(65)}]},valid]})
    expect(await readProtectedIdentityCases(scope,warn)).toEqual([valid])
    expect(warn).toHaveBeenCalledOnce()
    warn.mockClear()
    rpc.mockResolvedValue({data:[row,{...row,points:[{}]}]})
    expect(await readProtectedIdentityCases(scope,warn)).toEqual([row])
    expect(warn).toHaveBeenCalledOnce()
    await expect(readProtectedIdentityCases(scope)).rejects.toThrow('protected_identity_unavailable')
    rpc.mockResolvedValue({data:[null]})
    await expect(readProtectedIdentityCases(scope,warn)).rejects.toThrow('protected_identity_unavailable')
    expect(logger).not.toHaveBeenCalled()
  } finally {logger.mockRestore()}
})
