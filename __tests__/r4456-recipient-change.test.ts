// r4456: PM.08, PM.09, NY.63
import { expect, it } from 'vitest'
import { planRecipientChange } from '@/lib/production/recipientChange'

const date = '2027-04-15'
const scope = { companyId: 'company-a', customerId: 'customer', productionId: 'P', consumptionId: 'C' }
const consumption = { ...scope, code: 'Z05L', point: 'C', date, reference: 'supply' } as const
const production = { ...scope, code: 'Z05L', point: 'P', date, reference: 'receipt' } as const
const cancellation = { ...production, code: 'Z05C' } as const
const contract = { ...scope, start: '2027-01-01', lastDay: null }
const change = { consumption, production, source: 'obligation', keepProduction: false } as const
const request = { ...scope, date, productionBrp: 'PB' }
const retained = { ...change, keepProduction: true, newContract: request, priorStart:null, today: '2027-04-01' } as const

it.each(['company-a','company-b','company-c'])('ends only the two confirmed supplies for %s on the same day', companyId => {
  const local = { ...scope, companyId }
  const input = { ...change, consumption: { ...consumption, companyId }, production: { ...production, companyId } }
  const before = structuredClone(input)
  expect(planRecipientChange(local, input)).toEqual({
    consumptionEnd: date, production: 'end', productionEnd: date, notices: [],
  })
  expect(input).toEqual(before)
  for (const key of ['consumption','production'] as const) {
    expect(() => planRecipientChange(local, { ...input, [key]: { ...input[key], companyId: 'foreign' } })).toThrow()
  }
})

it('asks the network when receipt under the obligation lacks its own end', () => {
  expect(planRecipientChange(scope, { ...change, production: null })).toEqual({
    consumptionEnd: date, production: 'review', reason: 'missing_production_end', contactGridOwner: true, notices: [],
  })
})

it('preserves an existing agreement through its inclusive last day until its own notice arrives', () => {
  const active = { ...change, source: 'contract', contract: { ...contract, lastDay: date } } as const
  expect(planRecipientChange(scope, { ...active, production: null })).toEqual({ consumptionEnd: date, production: 'keep', notices: [] })
  expect(planRecipientChange(scope, active)).toMatchObject({ production: 'end', productionEnd: date, notices: [] })
  expect(planRecipientChange(scope, { ...active, cancellation })).toEqual({ consumptionEnd: date, production: 'keep', notices: [] })
})

it('requires a new agreement before proposing a start and waits for the network to cancel the end', () => {
  expect(planRecipientChange(scope, { ...change, keepProduction: true })).toMatchObject({
    production: 'review', reason: 'new_contract_required', notices: [],
  })
  expect(planRecipientChange(scope, { ...retained, today: date })).toEqual({
    consumptionEnd: date, production: 'await_z05c', notices: [{ code: 'Z09D', point: 'P', brp: 'PB', start: date }],
  })
  expect(planRecipientChange(scope, { ...retained, cancellation })).toEqual({
    consumptionEnd: date, production: 'keep', notices: [],
  })
  expect(planRecipientChange(scope, { ...retained, today: '2027-04-16' })).toMatchObject({
    production: 'review', reason: 'deadline_passed', notices: [],
  })
})

it('uses the fourteen-day deadline only for receipt from another supplier', () => {
  const other = { ...retained, source: 'other', production: null } as const
  expect(planRecipientChange(scope, other)).toEqual({
    consumptionEnd: date, production: 'await_z04l', notices: [{ code: 'Z03L', point: 'P', brp: 'PB', date, deadline: '2027-04-01' }],
  })
  expect(planRecipientChange(scope, { ...other, today: '2027-04-02' })).toMatchObject({
    production: 'review', reason: 'deadline_passed', notices: [],
  })
})

it('never accepts a different original for Z05C', () => {
  for (const patch of [{ companyId:'company-b' }, { customerId:'another' }, { point:'C' }, { productionId:'Y' },
    { date:'2027-04-14' }, { reference:'supply' }, { reference:' ' }]) {
    expect(() => planRecipientChange(scope, { ...retained, cancellation:{ ...cancellation, ...patch } })).toThrow()
  }
  expect(() => planRecipientChange(scope, { ...retained, production:null, cancellation })).toThrow()
})

it('refuses mismatched parties, dates and objects', () => {
  for (const patch of [{ companyId:'company-b' }, { customerId:'another' }, { productionId:'Y' }]) {
    expect(() => planRecipientChange(scope, { ...change, production:{ ...production, ...patch } })).toThrow()
    expect(() => planRecipientChange(scope, { ...retained, newContract:{ ...request, ...patch } })).toThrow()
    expect(() => planRecipientChange(scope, { ...change, source:'contract', contract:{ ...contract, ...patch } })).toThrow()
  }
  for (const patch of [{ point:'C' }, { reference:'' }, { date:'2027-02-29' }, { date:'2027-04-14' }]) {
    expect(() => planRecipientChange(scope, { ...change, production:{ ...production,...patch } })).toThrow()
  }
  expect(() => planRecipientChange({ ...scope, consumptionId:'P' }, change)).toThrow()
  expect(() => planRecipientChange(scope, { ...change, consumption:{ ...consumption, point:'P' } })).toThrow()
  expect(() => planRecipientChange(scope, { ...change, source:'contract', contract:{ ...contract, lastDay:'2027-04-14' } })).toThrow()
  expect(() => planRecipientChange(scope, { ...change, source:'contract', contract:{ ...contract, start:'2027-04-16' } })).toThrow()
  expect(() => planRecipientChange(scope, { ...retained, newContract:{ ...request, date:'2027-04-16' } })).toThrow()
})

it('sends an existing contract with a conflicting network end for review without proposing another contract', () => {
  const active = { ...change, source:'contract', contract, keepProduction:true } as const
  expect(planRecipientChange(scope, active)).toEqual({
    consumptionEnd:date, production:'review', reason:'conflicting_production_end', contactGridOwner:true, notices:[],
  })
  expect(() => planRecipientChange(scope, { ...active, newContract:request })).toThrow()
  expect(() => planRecipientChange(scope, { ...change, newContract:request })).toThrow()
  expect(() => planRecipientChange(scope, { ...retained, today:'2027-04-31' })).toThrow()
  expect(() => planRecipientChange(scope, { ...retained, priorStart:undefined })).toThrow('production_notice_history_required')
  expect(() => planRecipientChange(scope, { ...retained, newContract:{ ...request, productionBrp:' ' } })).toThrow()
  expect(planRecipientChange(scope, { ...retained, production:null })).toMatchObject({
    production:'review', contactGridOwner:true, notices:[],
  })
})

it('does not assume the supply of a different current recipient', () => {
  expect(planRecipientChange(scope, { ...change, source:'other', production:null })).toEqual({
    consumptionEnd:date, production:'unchanged', notices:[],
  })
  expect(() => planRecipientChange(scope, { ...change, source:'other' })).toThrow()
})

it.each(['Z03L','Z03LK','Z09D'] as const)('never proposes a duplicate start after %s while awaiting Z05C', code => {
  const priorStart = { ...scope, date, code }
  const pending = { ...retained, priorStart, today:'2027-04-16' }
  expect(planRecipientChange(scope, pending)).toEqual({ consumptionEnd:date, production:'await_z05c', notices:[] })
  expect(planRecipientChange(scope, { ...pending, cancellation })).toEqual({ consumptionEnd:date, production:'keep', notices:[] })
  for (const patch of [{ companyId:'company-b' }, { customerId:'another' }, { productionId:'Y' }, { date:'2027-04-16' }]) {
    expect(() => planRecipientChange(scope, { ...pending, priorStart:{ ...priorStart, ...patch } })).toThrow()
  }
})

it('waits for confirmation of an existing transfer from another recipient', () => {
  const other = { ...retained, source:'other', production:null, priorStart:{ ...scope, date, code:'Z03L' } } as const
  expect(planRecipientChange(scope, other)).toEqual({ consumptionEnd:date, production:'await_z04l', notices:[] })
})

it.each(['company-a', 'company-b', 'company-c'])('PM.08 asks staff to contact the customer after Z05C without a new contract in %s', companyId => {
  const local = { ...scope, companyId }
  const ends = {
    consumption: { ...consumption, companyId },
    production: { ...production, companyId },
    cancellation: { ...cancellation, companyId },
  }
  for (const keepProduction of [true, false]) {
    const input = { ...change, ...ends, keepProduction }
    const before = structuredClone(input)
    expect(planRecipientChange(local, input)).toEqual({
      consumptionEnd: date, production: 'review', reason: 'new_contract_required',
      contactCustomer: true, contactGridOwner: false, notices: [],
    })
    expect(input).toEqual(before)
    expect(() => planRecipientChange(local, { ...input, cancellation: { ...ends.cancellation, reference: 'supply' } }))
      .toThrow('recipient_change_original_required')
    expect(() => planRecipientChange(local, { ...input, cancellation: { ...ends.cancellation, companyId: 'foreign' } }))
      .toThrow('production_notice_scope_mismatch')
  }
})
