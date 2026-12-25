// r4456: PM.02, NY.62, F10, R5.19
import { expect, it } from 'vitest'
import type { BrpChangeBasis } from '@/lib/ediel/production/brpChangeSource'
import { planProductionBrp } from '@/lib/production/z09bPlan'

const scope = {companyId:'gridex',customerId:'customer',productionId:'P',environment:'test',eventId:'event'} as const
const basis: BrpChangeBasis = {
  ...scope, status:'authorized', supplyPeriodId:'period', supplyStateVersion:1, supplySourceMessageId:'message',
  siteId:'site',meteringPointId:'meter',legalActorId:'actor',legalSenderId:'21660',legalReceiverId:'32123',
  brpActorId:'brp',brpEdielId:'12345',pointId:'P',identityAgency:'9',gridArea:'TES',
  effectiveAt:'2027-09-15T00:00:00+01:00',registryGroundId:'ground',registryVersion:'v1',
  registrySha256:'a'.repeat(64),sourceReference:'ref',sourceVersion:'v1',sourceDigest:'b'.repeat(64),
}
const snapshot = {
  ...basis,qualified:true,basisKind:'exact_source_point',periodId:'period',sourceMessageId:'message',
  initialSourceMessageId:'message',marketStateVersion:1,dsoEdielId:'32123',at:basis.effectiveAt,marketStartAt:basis.effectiveAt,
  sourceObjects:[{li:'reference',point:'P',gridArea:'TES',identityAgency:'9',start:'202709150000'}],
}
const received = { ...scope, kind:'Z04D', messageId:'message',reportedBrp:'54321',start:'202709150000',
  receivedAt:'2027-09-15T08:30:00+02:00', snapshot } as const
const now = '2027-09-15T08:31:00+02:00'
it.each(['gridex','client1','client2'])('keeps the original production start and supplier for %s',companyId=>{
  const facts = {...received,companyId,snapshot:{...snapshot,companyId}}
  const result = planProductionBrp({...scope,companyId},{...basis,companyId,legalSenderId:companyId==='gridex'?'21660':companyId==='client1'?'11223':'44556'},facts,now)
  expect(result).toMatchObject({status:'proposed',code:'Z09B',immediate:true,fields:{'216':received.start,'262':'12345'}})
  expect(()=>planProductionBrp({...scope,companyId},{...basis,companyId},{...facts,companyId:'other'},now)).toThrow()
})
it('omits a change for identical BRPs',()=>{
  expect(planProductionBrp(scope,basis,{...received,reportedBrp:basis.brpEdielId},now)).toEqual({status:'unchanged'})
})
it.each([{start:'202709160000'},{messageId:'other'},{reportedBrp:''},{productionId:'C'},
 {snapshot:{...snapshot,initialSourceMessageId:'other'}},{snapshot:{...snapshot,sourceObjects:[]}},
 {snapshot:{...snapshot,customerId:'other'}},{receivedAt:'2027-09-16T08:30:00+02:00'}])('rejects wrong evidence %j',patch=>{
  expect(()=>planProductionBrp(scope,basis,{...received,...patch},now)).toThrow()
})
const ordinary = {...scope,kind:'ordinary'} as const
it('uses a full intervening month and never treats a planned change as a receipt',()=>{
  const october = {...basis,effectiveAt:'2027-11-01T00:00:00+01:00'}
  expect(planProductionBrp(scope,october,ordinary,'2027-09-30T23:59+02:00')).toMatchObject({status:'proposed',deadline:'2027-09-30'})
  expect(planProductionBrp(scope,october,ordinary,'2027-10-01T00:00+02:00').status).toBe('held')
  expect(planProductionBrp(scope,basis,ordinary,now).status).toBe('held')
})
it('binds individual approval to issuer, event, BRP, company, point and exact date',()=>{
  const approval = {...scope,issuer:'Svenska kraftnät',reference:'case',verified:true,brpEdielId:'12345',effectiveAt:basis.effectiveAt}
  expect(planProductionBrp(scope,basis,{...ordinary,approval},now).status).toBe('proposed')
  for (const patch of [{issuer:'Nätföretaget'},{reference:''},{verified:false},{eventId:'other'},{productionId:'other'},
    {companyId:'other'},{effectiveAt:'2027-09-16T00:00:00+01:00'},{brpEdielId:'54321'}]) {
    expect(planProductionBrp(scope,basis,{...ordinary,approval:{...approval,...patch}},now).status).toBe('held')
  }
})
it('limits the switch exception to the confirmed original start',()=>{
  const change = {...scope,kind:'supplier_switch',snapshot} as const
  const before = '2027-09-10T09:30:00+02:00'
  expect(planProductionBrp(scope,basis,change,before).status).toBe('proposed')
  expect(planProductionBrp(scope,basis,change,now).status).toBe('held')
  expect(planProductionBrp(scope,basis,{...change,snapshot:{...snapshot,periodId:'other'}},before).status).toBe('held')
})
it('refuses another environment, changed event and truncated minute',()=>{
  for (const patch of [{environment:'production' as const},{eventId:'other'},{effectiveAt:'2027-09-15T00:00:00.000001+01:00'}]) {
    expect(()=>planProductionBrp(scope,{...basis,...patch},received,now)).toThrow()
  }
})
