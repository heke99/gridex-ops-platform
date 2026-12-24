// r4456: NY.15, NY.63, PM.03, PM.06, PM.07
import { expect, it } from 'vitest'
import { planZ09D, z09dFields, type AgreementNotice } from '@/lib/production/z09dPlan'

const scope = { companyId:'gridex', customerId:'person', productionId:'P', contractId:'contract' }
const base = { ...scope, pointId:'P', gridArea:'TES', brpEdielId:'12345', status:'authorized', eventId:'event', sourceReference:'reference' } as const
const end: AgreementNotice = {
  basis:{ ...base, eventKind:'ceased', boundaryAt:'2027-05-31T23:00:00Z' },
  kind:'end', lastDay:'2027-05-31', origin:'Z03LK', receivedZ05L:false, suppliesConsumption:true,
}
const start: AgreementNotice = {
  basis:{ ...base, eventKind:'signed', boundaryAt:'2027-04-30T23:00:00Z' },
  kind:'start', date:'2027-05-01', origin:'obligation',
}

it.each(['gridex','client1','client2'])('keeps the production BRP and day for %s',companyId=>{
  const local = {...scope,companyId}
  expect(planZ09D(local,{ ...start,basis:{...start.basis,companyId} },start.date)).toMatchObject({
    status:'proposed',fields:{'210':'202705010000','262':'12345'},
  })
  expect(()=>planZ09D(local,{...start,basis:{...start.basis,companyId:'other'}},start.date)).toThrow()
})
it('refuses late or duplicate starts but accepts a new contract after the obligation resumes',()=>{
  expect(planZ09D(scope,start,'2027-05-02')).toEqual({status:'review',reason:'late'})
  for (const origin of ['Z03L','Z03LK','Z09D'] as const) {
    expect(planZ09D(scope,{...start,origin},start.date)).toEqual({status:'omit',reason:'already_notified'})
  }
  expect(planZ09D(scope,{...start,origin:'resumed_obligation'},'2027-04-01')).toMatchObject({status:'proposed'})
})
it.each(['Z03L','Z03LK','Z09D'] as const)('uses the last day for deadlines after %s',origin=>{
  expect(planZ09D(scope,{...end,origin},'2027-05-11')).toEqual({status:'wait',until:'2027-05-21'})
  for (const today of ['2027-05-21','2027-05-31']) {
    const plan = planZ09D(scope,{...end,origin},today)
    expect(plan).toMatchObject({status:'proposed',afterEnd:'obligation'})
    expect(plan).toHaveProperty('fields',{'211':'202706010000','262':'12345'})
  }
  expect(planZ09D(scope,end,'2027-06-01')).toEqual({status:'review',reason:'late'})
  expect(planZ09D(scope,{...end,suppliesConsumption:false},end.lastDay)).toMatchObject({afterEnd:'await_z05l'})
  expect(planZ09D(scope,{...end,receivedZ05L:true},end.lastDay)).toEqual({status:'omit',reason:'z05l'})
})
it.each(['2027-03-28','2027-10-31','2028-02-29','2027-12-31'])('preserves midnight on %s',date=>{
  expect(z09dFields('end',date,'12345')).toEqual({'211':date.replaceAll('-','')+'0000','262':'12345'})
})
it.each([{eventKind:'signed'},{pointId:'C'},{gridArea:''},{boundaryAt:'2027-06-01T00:00:00+02:00'},
  {boundaryAt:'2027-05-31T23:00:00.000001Z'},{contractId:'foreign'},{customerId:'foreign'},{brpEdielId:''}] as const)('rejects a conflicting fact %j',patch=>{
  expect(()=>planZ09D(scope,{...end,basis:{...end.basis,...patch}},end.lastDay)).toThrow()
})
