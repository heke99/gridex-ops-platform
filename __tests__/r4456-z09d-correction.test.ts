// r4456: PM.17, NY.14, NY.63
import { expect, it } from 'vitest'
import { planZ09dCorrection } from '@/lib/production/z09dCorrection'

const scope = {
  companyId:'gridex', customerId:'customer', productionId:'P', contractId:'contract',
  reference:'REF', productionBrp:'99991',
}
const basis = { ...scope, pointId:'P', gridArea:'TES', brpEdielId:'99992', status:'authorized', eventId:'new-event', sourceReference:'new-reference' } as const
const correctedStart = {
  basis:{...basis,eventKind:'signed', boundaryAt:'2027-05-03T23:00:00Z'},
  kind:'start', date:'2027-05-04', origin:'obligation',
} as const
const correctedEnd = {
  basis:{...basis,eventKind:'ceased', boundaryAt:'2028-02-28T23:00:00Z'},
  kind:'end', lastDay:'2028-02-28', origin:'Z03L', receivedZ05L:false, suppliesConsumption:true,
} as const
const original = {
  ...scope, code:'Z09D', origin:'Z09D', sent:true, corrected:false,
  fields:{'210':'202705010000','262':'99991'},
} as const

it.each(['gridex','client1','client2'])('reverses the exact notified start only within %s',companyId=>{
  const owner = {...scope,companyId}
  const source = Object.freeze({...original,companyId})
  expect(planZ09dCorrection(owner,source)).toEqual({reverse:{'211':'202705010000','262':'99991'}})
  for(const other of ['gridex','client1','client2'].filter(id=>id!==companyId)) {
    expect(()=>planZ09dCorrection(owner,{...source,companyId:other})).toThrow()
  }
})
it.each(['Z03L','Z03LK','Z09D'] as const)('reverses an erroneous end even after %s',origin=>{
  const end = {...original,origin,fields:{'211':'202801010000','262':'99991'}}
  expect(planZ09dCorrection(scope,end)).toEqual({reverse:{'210':'202801010000','262':'99991'}})
  expect(planZ09dCorrection(scope,end,{notice:{...correctedEnd,origin},today:'2028-02-28'})).toMatchObject({
    reverse:{'210':'202801010000','262':'99991'}, then:{status:'proposed',fields:{'211':'202802290000','262':'99992'}},
  })
})
it('keeps the corrected start separate from the opposite notice',()=>{
  expect(planZ09dCorrection(scope,original,{notice:correctedStart,today:'2027-05-04'})).toMatchObject({
    reverse:{'211':'202705010000','262':'99991'}, then:{status:'proposed',fields:{'210':'202705040000','262':'99992'}},
  })
})
it.each([
  {customerId:'other'}, {productionId:'C'}, {contractId:'other'}, {reference:'other'},
  {code:'Z03L'}, {sent:false}, {corrected:true}, {corrected:undefined}, {origin:'Z03LK'}, {origin:'Z03L'},
  {fields:{'210':'202705010000','262':'99992'}},
  {fields:{'210':'202705010000','211':'202705020000','262':'99991'}},
  {fields:{'262':'99991'}}, {fields:{'210':'202702290000','262':'99991'}},
  {fields:{'210':'202705010001','262':'99991'}},
])('rejects invalid original evidence %j',patch=>{
  expect(()=>planZ09dCorrection(scope,{...original,...patch} as typeof original)).toThrow()
})
it.each(['reference','contractId','productionBrp'] as const)('requires a verified %s',key=>{
  expect(()=>planZ09dCorrection({...scope,[key]:' '},{...original,[key]:' '})).toThrow()
})
it('rechecks the replacement deadline and an intervening network end',()=>{
  const end = {...original,origin:'Z03L',fields:{'211':'202801010000','262':'99991'}} as const
  expect(planZ09dCorrection(scope,end,{notice:correctedEnd,today:'2028-02-17'}).then)
    .toEqual({status:'wait',until:'2028-02-18'})
  expect(planZ09dCorrection(scope,end,{notice:{...correctedEnd,receivedZ05L:true},today:'2028-02-28'}).then)
    .toEqual({status:'omit',reason:'z05l'})
  expect(planZ09dCorrection(scope,original,{notice:correctedStart,today:'2027-05-05'}).then)
    .toEqual({status:'review',reason:'late'})
})
it('prevents a changed side, date replay, foreign replacement or conflicting origin',()=>{
  for (const notice of [correctedEnd, {...correctedStart,date:'2027-05-01',basis:{...correctedStart.basis,boundaryAt:'2027-04-30T23:00:00Z'}},
    {...correctedStart,basis:{...correctedStart.basis,companyId:'client1'}}]) {
    expect(()=>planZ09dCorrection(scope,original,{notice,today:'2027-04-01'})).toThrow()
  }
  const end = {...original,fields:{'211':'202801010000','262':'99991'}}
  expect(()=>planZ09dCorrection(scope,end,{notice:correctedEnd,today:'2028-02-28'})).toThrow()
})
