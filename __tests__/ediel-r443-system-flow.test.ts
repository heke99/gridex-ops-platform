import { expect, it, vi } from 'vitest'
import * as deadlines from '@/lib/ediel/operations/meteringDeadlines'
import { assertSupplierUtiltsOutboundAllowed, getUtiltsMarketProfile } from '@/lib/ediel/rulebook/utiltsMarketEngine'
import { getUtiltsFieldRules } from '@/lib/ediel/utilts/utiltsFaltPlacering'
import { observeUtiltsFieldScopes, readUtiltsFieldOccurrences } from '@/lib/ediel/utilts/fieldMatrixOccurrences'
import { runDailyMeteringControl } from '@/lib/metering/dailyMeteringControl'

const io = vi.hoisted(() => ({ rpc: vi.fn(), alert: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/analytics/alerts', () => ({ createDashboardAlert: io.alert }))

const ddq:deadlines.MeteringScope = { company:'A', environment:'test', role:'DDQ', principal:'SUP', counterpart:'DSO',
  object:'P', series:'S', area:'AREA', brp:'BRP' }
const observe=(event:deadlines.MeteringEvent, scope=ddq, evidence=scope, source='fixture')=>{
  const result=deadlines.reviewMetering(scope,{scope:evidence,source,applicable:true,event})
  expect(result).toMatchObject({canSend:false,grantAccess:false,externalCode:null})
  return result
}
const joint = { rule:'M15', reportedAt:'2026-12-31T23:00:00.000500Z', svkAt:'2027-01-01T00:00:00.000500+01:00' } as const
const next = { rule:'M16', month:'2027-12', supplier:'SUP', area:'AREA', brp:'BRP', basis:'previous_year' } as const
const previous = { ...next, rule:'M17', month:'2027-01', basis:'measured' } as const

it.each([joint,next,previous])('$rule rejects another tenant, environment, role or missing source', event=>{
  for(const scope of [{...ddq,company:'B'},{...ddq,environment:'production' as const},{...ddq,role:'DGI' as const}])
    expect(observe(event,ddq,scope).status).toBe('investigate')
  expect(observe(event,ddq,ddq,'').status).toBe('investigate')
})
it.each([joint,next,previous])('$rule cannot authorize system operator through supplier observation API', event=>{
  expect(observe(event,{...ddq,role:'system_operator'} as unknown as deadlines.MeteringScope).status).toBe('investigate')
})
it.each(['DDQ','DGI'] as const)('M15 %s compares instants only, without proving two sent events', role=>{
  const scope={...ddq,role}
  expect(observe(joint,scope)).toMatchObject({status:'coincident',at:joint.reportedAt,date:null})
  expect(observe({...joint,svkAt:'2027-01-01T00:00:00.000501+01:00'},scope).status).toBe('investigate')
  expect(observe({...joint,reportedAt:'2026-12-31T22:59:59Z',svkAt:'2026-12-31T22:59:59Z'},scope).status).toBe('investigate')
})
it('M15 physical F526 is IDE-specific and cannot confer sender authority',()=>{
  const wire="UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+E66+1+9'IDE+24+A'NAD+EZ+12345:SVK:260'LIN+++8716867000030:::9'IDE+24+B'LIN+++8716867000030:::9'UNT+8+1'"
  const {transactions,una}=observeUtiltsFieldScopes(wire)
  const field=getUtiltsFieldRules('E66').find(f=>f.semanticKey==='system_operator_id' && f.fieldNo==='526')!
  expect(transactions.map(t=>readUtiltsFieldOccurrences(field,t,una).map(x=>x.value))).toEqual([['12345'],[]])
  const profile=getUtiltsMarketProfile('E66')!
  expect(profile.receiverRoles).toContain('system_operator')
  expect(profile.senderRoles).toEqual(['grid_owner'])
})
it.each(['E31','E66','S01','S03','S05'])('supplier cannot use %s for a system report even with bilateral capability',code=>{
  expect(()=>assertSupplierUtiltsOutboundAllowed({code,bilateralCapabilityVerified:true})).toThrow('utilts_supplier_outbound_not_allowed')
})
it.each([next,previous])('$rule binds supplier, BRP and area without manufacturing a filing',event=>{
  expect(observe(event)).toEqual(expect.objectContaining({status:'watch',date:null,at:null}))
  expect(observe(event)).toEqual(observe(event))
  expect(observe(event,{...ddq,role:'DGI'}).status).toBe('investigate')
  for(const field of ['supplier','brp','area']) expect(observe({...event,[field]:'OTHER'}).status).toBe('investigate')
  for(const field of ['brp','area']) expect(observe(event,ddq,{...ddq,[field]:'OTHER'}).status).toBe('investigate')
})
it('M16 selects next month and its previous-year reference, no output volume',()=>{
  expect(observe(next)).toMatchObject({target:'2028-01',reference:'2027-01'})
  expect(observe({...next,basis:'better_basis_verified'})).toMatchObject({target:'2028-01',reference:null})
  expect(observe({...next,basis:'measured'}).status).toBe('investigate')
})
it('M17 label alone permits a watch for prior month, no measured data supplied',()=>{
  expect(observe(previous)).toMatchObject({target:'2026-12',reference:'2026-12'})
  expect(observe({...previous,basis:'previous_year'}).status).toBe('investigate')
})
it('daily runner calls only the daily RPC, not system responsibility or a monthly share calculation',async()=>{
  const spy=vi.spyOn(deadlines,'reviewMetering')
  try {
    io.rpc.mockResolvedValue({data:{companyId:'A',measurementDay:'2027-01-31',created:0,received:0,requested:0,overdue:0,open:0,quarantinedValues:0,openAttributionAnomalies:0},error:null})
    await runDailyMeteringControl({companyId:'A', now:new Date('2027-02-01T08:00:00Z')})
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_metering_daily_control_v1',expect.objectContaining({p_company_id:'A',p_measurement_day:'2027-01-31'}))
    expect(spy).not.toHaveBeenCalled()
  } finally {spy.mockRestore()}
})
