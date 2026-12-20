import { expect, it } from 'vitest'
import { reviewSharingAgreement, type SharingCase } from '@/lib/ediel/operations/sharingAgreementReview'

const scope = { companyId: 'company', environment: 'test', caseId: 'case', objectId: 'point', legalPartyId: 'owner' } as const
const event = (reference: string, at = '2027-01-11T12:00:00Z') => ({ ...scope, at, reference })
const basis = {
  ...event('scope', '2027-01-01T00:00:00Z'), paid: true, organiserId: 'org', billingAssignment: true,
  buyerId: 'buyer', buyerClass: 'consumer' as const, buyerNatural: true, ownerNatural: true,
  building: 'house' as const, capacityKw: 30.1, fixedTerm: false,
}
const trigger = event('trigger')
const sent = { ...event('delivery', '2027-01-11T11:59:59.999999Z'), actorId: 'owner', recipientId: 'buyer' }
const terms = { ...sent, items: ['AV01','AV02','AV03','AV04','AV05','AV06','AV07','AV09','AV11','AV12','AV13'] }
const summary = { ...sent, items: ['SU01','SU02','SU03'], shortAccessible: true }
const g1 = { rule: 'G01', basis, trigger: { ...trigger, kind: 'conclusion' }, terms, summary } as const
const notice = { ...sent, at: '2027-02-15T12:00:00Z', special: true, terminationRight: true, reasons: true, conditions: true }
const g2 = { rule: 'G02', basis, trigger: { ...event('change','2027-04-15T00:00:00Z'), changeRight: true, priceChange: true }, received: notice } as const
const g3 = { rule: 'G03', basis, trigger: { ...trigger, consumerBreach: true }, alternatives: sent } as const
const bill = { ...sent, at: '2027-02-22T22:59:59Z', feeOre: 0 }
const g4 = { rule: 'G04', basis, trigger: { ...trigger, terminatedBy: 'buyer' }, invoiceReceived: bill } as const
const data = { ...sent, at: '2027-02-01T12:00:00Z', necessaryDataComplete: true, feeOre: 0 }
const g5 = { rule: 'G05', basis, trigger: { ...trigger, changeOfArrangement: true, designatedId: null }, provided: data } as const
const run = (input: SharingCase) => reviewSharingAgreement(scope, input)
const status = (input: SharingCase) => run(input).status

for (const input of [g1, g2, g3, g4, g5]) {
  it(input.rule + ' binds the legal event, assignment and exception to the same party, case, point and period', () => {
    expect(status(input)).toBe('observed')
    for (const patch of [{ companyId:'B' }, { environment:'production' as const }, { legalPartyId:'B' }, { caseId:'B' }, { objectId:'B' }, { reference:'' }]) {
      expect(status({ ...input, basis: { ...basis, ...patch } })).toBe('held')
    }
    expect(status({ ...input, trigger: { ...input.trigger, companyId:'B' } } as SharingCase)).toBe('held')
    expect(status({ ...input, trigger: { ...input.trigger, at:'2026-12-31T22:59:59Z' } } as SharingCase)).toBe('outside')
    expect(status({ ...input, basis: { ...basis, paid:false } })).toBe('outside')
    expect(status({ ...input, basis: { ...basis, billingAssignment:false } })).toBe('outside')
    expect(status({ ...input, basis: { ...basis, organiserId:'' } })).toBe('held')
    expect(status({ ...input, basis: { ...basis, capacityKw:NaN } })).toBe('held')
    expect(status({ ...input, basis: { ...basis, capacityKw:30 } })).toBe('outside')
    expect(status({ ...input, basis: { ...basis, building:'apartments', capacityKw:100 } })).toBe('outside')
    expect(status({ ...input, basis: { ...basis, building:'apartments', capacityKw:100.01 } })).toBe('observed')
    expect(status({ ...input, basis: { ...basis, ownerNatural:false, capacityKw:30 } })).toBe('observed')
  })
}

it('G01 checks each AV and SU, consumer and fixed-term variants, and strict order before confirmation', () => {
  for (const item of terms.items) expect(status({ ...g1, terms:{ ...terms, items:terms.items.filter(i=>i!==item) } })).toBe('held')
  for (const item of summary.items) expect(status({ ...g1, summary:{ ...summary, items:summary.items.filter(i=>i!==item) } })).toBe('held')
  expect(status({ ...g1, summary:{ ...summary, shortAccessible:false } })).toBe('held')
  expect(status({ ...g1, terms:{ ...terms, recipientId:'B' } })).toBe('held')
  expect(status({ ...g1, summary:{ ...summary, at:trigger.at } })).toBe('late')
  expect(status({ ...g1, terms:{ ...terms, at:'2027-01-11' } })).toBe('held')
  const fixed = { ...g1, trigger:{ ...trigger, kind:'confirmation' as const }, basis:{ ...basis, fixedTerm:true } }
  for (const extras of [[],['AV08'],['AV10'],['AV08','AV10']]) {
    expect(status({ ...fixed, terms:{ ...terms, items:[...terms.items,...extras] } })).toBe(extras.length === 2 ? 'observed' : 'held')
  }
  expect(status({ ...g1, basis:{ ...basis, buyerClass:'small' }, terms:{ ...terms, items:terms.items.slice(0,-1) } })).toBe('observed')
})

it('G02 checks receipt deadline, indefinite terms, price conditions and termination right', () => {
  expect(run(g2).date).toBe('2027-02-15')
  expect(status({ ...g2, received:{ ...notice, at:'2027-02-15T23:00:00Z' } })).toBe('late')
  expect(status({ ...g2, received:null })).toBe('watch')
  expect(status({ ...g2, basis:{ ...basis, fixedTerm:true } })).toBe('outside')
  expect(status({ ...g2, trigger:{ ...g2.trigger, changeRight:false } })).toBe('held')
  for (const patch of [{ special:false },{ terminationRight:false },{ reasons:false },{ conditions:false },{ recipientId:'B' }]) {
    expect(status({ ...g2, received:{ ...notice,...patch } })).toBe('held')
  }
  const other = { ...g2, basis:{ ...basis, buyerClass:'small' as const }, trigger:{ ...g2.trigger, priceChange:false } }
  expect(run({ ...other, received:{ ...notice, at:'2027-04-01T00:00:00Z', reasons:false, conditions:false } })).toMatchObject({ status:'observed', date:'2027-04-01' })
  expect(status({ ...other, received:{ ...notice, at:'2027-04-02T00:00:00Z' } })).toBe('late')
  expect(run({ ...g2, trigger:{ ...g2.trigger, at:'2027-04-30T12:00:00Z' } }).date).toBe('2027-02-28')
})

it('G03 requires earlier information on alternatives for consumer breach', () => {
  expect(status({ ...g3, trigger:{ ...g3.trigger, consumerBreach:false } })).toBe('outside')
  expect(status({ ...g3, basis:{ ...basis, buyerClass:'other' } })).toBe('outside')
  expect(status({ ...g3, alternatives:{ ...sent, at:trigger.at } })).toBe('late')
  expect(status({ ...g3, alternatives:{ ...sent, actorId:'org' } })).toBe('held')
  expect(status({ ...g3, alternatives:{ ...sent, recipientId:'B' } })).toBe('held')
})

it('G04 uses buyer termination and actual invoice receipt, checks fee and actor', () => {
  expect(run({ ...g4, invoiceReceived:null })).toMatchObject({ status:'watch',date:'2027-02-22' })
  expect(status({ ...g4, trigger:{ ...g4.trigger, terminatedBy:'B' } })).toBe('held')
  for (const patch of [{ at:sent.at },{ actorId:'B' },{ recipientId:'B' },{ feeOre:1 }]) expect(status({ ...g4, invoiceReceived:{ ...bill,...patch } })).toBe('held')
  expect(status({ ...g4, invoiceReceived:{ ...bill, at:'2027-02-22T23:00:00Z' } })).toBe('late')
  const charged = { ...g4, basis:{ ...basis,buyerClass:'other' as const }, invoiceReceived:{ ...bill,feeOre:1 } }
  expect(status(charged)).toBe('held')
  expect(status({ ...charged,invoiceReceived:{ ...charged.invoiceReceived, reasonable:true } })).toBe('observed')
  expect(status({ ...charged,basis:{ ...basis,buyerClass:'small' } })).toBe('held')
})

it('G05 requires a change request, designated recipient, necessary information and scoped organiser assignment', () => {
  expect(run({ ...g5, provided:null })).toMatchObject({ status:'watch', date:'2027-02-01' })
  expect(status({ ...g5, trigger:{ ...g5.trigger, changeOfArrangement:false } })).toBe('outside')
  expect(status({ ...g5, provided:{ ...data,at:'2027-02-02T00:00:00Z' } })).toBe('late')
  for (const patch of [{ recipientId:'B' },{ necessaryDataComplete:false },{ feeOre:1 },{ companyId:'B' }]) expect(status({ ...g5, provided:{ ...data,...patch } })).toBe('held')
  const third = { ...g5, trigger:{ ...g5.trigger, designatedId:'B' } }
  expect(status(third)).toBe('held')
  const delegated = { ...third, provided:{ ...data,actorId:'org',recipientId:'B' } }
  expect(status(delegated)).toBe('held')
  const mandate = { ...event('assignment','2027-01-11T00:00:00Z'), organiserId:'org', rule:'G05' as const, validUntil:null, validAtAction:true }
  expect(status({ ...delegated, mandate })).toBe('observed')
  for (const patch of [{ validUntil:data.at }, { validUntil:'unknown' }, { at:'2027-02-02T00:00:00Z' }, { validAtAction:false }, { organiserId:'B' }]) {
    expect(status({ ...delegated, mandate:{ ...mandate,...patch } })).toBe('held')
  }
  expect(status({ ...delegated, mandate:{ ...mandate, validUntil:'2027-02-01T12:00:00.000001Z' } })).toBe('observed')
  expect(status({ ...delegated, mandate:{ ...mandate,rule:'G04' } })).toBe('held')
  expect(status({ ...delegated, mandate:{ ...mandate,companyId:'B' } })).toBe('held')
  expect(status({ ...g5, basis:{ ...basis, buyerClass:'small' }, provided:{ ...data, feeOre:1 } })).toBe('held')
})

it('G02 holds a notice boundary before LJAN and watches a deadline on the first covered day', () => {
  const change = (at: string) => run({ ...g2, trigger:{ ...g2.trigger, at }, received:null })
  expect(change('2027-02-28T22:59:59Z').status).toBe('held')
  expect(change('2027-02-28T23:00:00Z')).toMatchObject({ status:'watch',date:'2027-01-01' })
})

it('G01 G03 G04 G05 hold missing or inconsistent review evidence', () => {
  expect(status({ ...g1, basis:{ ...basis,buyerNatural:false } })).toBe('held')
  expect(status({ ...g3, alternatives:{ ...sent,reference:' ' } })).toBe('held')
  expect(status({ ...g4, invoiceReceived:{ ...bill,feeOre:-1 } })).toBe('held')
  expect(status({ ...g5, trigger:{ ...g5.trigger,designatedId:'' } })).toBe('held')
  expect(status({ ...g5, provided:{ ...data,at:'2027-01-11T11:59:59.999999Z' } })).toBe('held')
})

it('G04 holds a billing assignment that became effective after termination', () => {
  expect(status({ ...g4, basis: { ...basis, at: '2027-03-01T00:00:00Z' } })).toBe('held')
  expect(status({ ...g4, basis: { ...basis, at: trigger.at } })).toBe('observed')
})

it('holds delivery before LJAN even when the change and deadline are later', () => {
  const before = '2026-12-31T22:59:59.999999Z'
  const first = '2026-12-31T23:00:00Z'
  const active = { ...basis, at: before }
  expect(status({ ...g2, basis: active, received: { ...notice, at: before } })).toBe('held')
  expect(status({ ...g2, basis: active, received: { ...notice, at: first } })).toBe('observed')
  expect(status({ ...g1, basis: active, terms: { ...terms, at: before } })).toBe('held')
  expect(status({ ...g1, basis: active, summary: { ...summary, at: before } })).toBe('held')
  expect(status({ ...g3, basis: active, alternatives: { ...sent, at: before } })).toBe('held')
})
it('holds G02 when receipt predates the qualified billing assignment', () => {
  expect(status({ ...g2, basis: { ...basis, at: '2027-02-15T12:00:00.000001Z' } })).toBe('held')
  expect(status({ ...g2, basis: { ...basis, at: notice.at } })).toBe('observed')
})

it('G03 holds alternatives outside the evidenced assignment and accepts its exact start', () => {
  expect(status({ ...g3, basis: { ...basis, at: trigger.at } })).toBe('held')
  expect(status({ ...g3, basis: { ...basis, at: sent.at } })).toBe('observed')
})
