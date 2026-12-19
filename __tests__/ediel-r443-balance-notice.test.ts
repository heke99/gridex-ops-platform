import { describe, expect, it } from 'vitest'
import { reviewBalanceNotice, type BalanceCase } from '@/lib/ediel/operations/balanceNoticeReview'

const scope = { companyId: 'company', environment: 'test', caseId: 'case', legalPartyId: 'party', objectId: 'point' } as const
const event = { ...scope, at: '2027-07-09T15:00:00Z', reference: 'basis' }
const notice = (recipient: string, at = '2027-07-10T07:00:00Z') => ({
  ...scope, at, recipient, reference: 'notice-' + recipient, basis: event.reference,
})
const review = (input: BalanceCase) => reviewBalanceNotice(scope, input)
const b04 = { rule: 'B04', role: 'network', trigger: { ...event, kind: 'expired', replacement: 'missing' },
  direction: 'withdrawal', designation: { ...event, area: 'area', supplier: 'last', operator: 'party',
    reference: 'publication', mapping: 'mapping', from: '2027-07-01', untilExclusive: '2028-01-01', reviewed: true }, area: 'area', notices: [] } as const
const b06 = { rule: 'B06', role: 'DDQ', trigger: { ...event, kind: 'june_close', assigned: true,
  customer: 'user', snapshotDay: '2027-06-30' }, terms: { currentOffer: true, noticeDays: 14, fixedPricePeriod: false },
  notices: [] } as const
const information = { ...notice('user'), ended: true, newTerms: true, productsWithPricesAndTerms: true, independentComparison: true }
const b07 = { rule: 'B07', role: 'transmission', trigger: { ...event, kind: 'section5_end_known',
  counterparty: 'brp', contractedBrp: 'brp', supplier: 'ddq', network: 'grid' }, notices: [] } as const
const b08 = { rule: 'B08', role: 'BRP', trigger: { ...event, kind: 'supplier_agreement_end_known',
  contractedBrp: 'party', supplier: 'ddq', direction: 'injection', transmission: 'tso', network: 'grid' }, notices: [] } as const
const b09 = { rule: 'B09', role: 'network', trigger: { ...event, kind: 'received', section: 19, sender: 'tso',
  transmission: 'tso', contractedBrp: 'brp', supplier: 'ddq' }, notices: [] } as const

describe('R44.3 balance notices per affected point or contract', () => {
  it('B04 uses the calendar day after expiry including Saturday and checks the designated party', () => {
    expect(review(b04)).toMatchObject({ status: 'watch', date: '2027-07-10' })
    expect(review({ ...b04, notices: [notice('last')] }).status).toBe('observed')
    expect(review({ ...b04, notices: [notice('last', '2027-07-10T22:00:00Z')] }).status).toBe('late')
    expect(review({ ...b04, notices: [notice('last', '2027-07-09T20:00:00Z')] }).status).toBe('held')
    expect(review({ ...b04, notices: [notice('other')] }).status).toBe('held')
    for (const change of [{ operator: 'other' }, { area: 'other' }, { reviewed: false }, { companyId: 'other' }]) {
      expect(review({ ...b04, designation: { ...b04.designation, ...change } }).status).toBe('held')
    }
    expect(review({ ...b04, trigger: { ...b04.trigger, replacement: 'timely' } }).status).toBe('outside')
    expect(review({ ...b04, trigger: { ...b04.trigger, replacement: null } }).status).toBe('held')
  })

  it('B04 checks the publication period on the relevant day, holding conflicts even after a late notice', () => {
    for (const change of [{ from: '2027-07-11' }, { untilExclusive: '2027-07-10' }, { mapping: '' }]) {
      expect(review({ ...b04, designation: { ...b04.designation, ...change } }).status).toBe('held')
    }
    const late = notice('last', '2027-07-11T00:00:00Z')
    expect(review({ ...b04, notices: [late, notice('other')] }).status).toBe('held')
    expect(review({ ...b04, notices: [late], designation: { ...b04.designation, untilExclusive: '2027-07-11' } }).status).toBe('held')
    expect(review({ ...b04, designation: { ...b04.designation, from: '2027-07-10' } }).status).toBe('watch')
  })

  it('B04 separates interruption or impediment from expiry, including injection and July commencement', () => {
    for (const kind of ['blocked', 'interrupted'] as const) {
      for (const reason of ['bankruptcy', 'liquidation', 'payments_suspended', 'waiver'] as const) {
        const input = { ...b04, direction: 'injection', trigger: { ...event, kind, reason } } as const
        expect(review(input)).toMatchObject({ status: 'watch', date: null })
        expect(review({ ...input, notices: [notice('last')] })).toMatchObject({ status: 'observed', date: null })
        expect(review({ ...input, trigger: { ...input.trigger, at: '2027-06-30T21:59:59Z' } }).status).toBe('outside')
      }
    }
  })

  it('B06 applies only to contracts still assigned at the June close, with qualifying new terms', () => {
    expect(review(b06)).toMatchObject({ status: 'watch', date: null })
    expect(review({ ...b06, trigger: { ...b06.trigger, assigned: false } }).status).toBe('outside')
    expect(review({ ...b06, trigger: { ...b06.trigger, snapshotDay: '2027-06-29' } }).status).toBe('held')
    for (const change of [{ noticeDays: 15 }, { noticeDays: -1 }, { fixedPricePeriod: true }, { currentOffer: false }]) {
      expect(review({ ...b06, terms: { ...b06.terms, ...change } }).status).toBe('held')
    }
    expect(review({ ...b06, trigger: { ...b06.trigger, at: '2027-06-30T21:59:59Z' } }).status).toBe('outside')
    expect(review({ ...b06, trigger: { ...b06.trigger, at: '2027-06-30T22:00:00Z' } }).status).toBe('watch')
  })

  it('B06 checks each information item and the affected customer', () => {
    expect(review({ ...b06, notices: [information] }).status).toBe('observed')
    for (const key of ['ended', 'newTerms', 'productsWithPricesAndTerms', 'independentComparison']) {
      expect(review({ ...b06, notices: [{ ...information, [key]: false }] }).status).toBe('held')
    }
    expect(review({ ...b06, notices: [{ ...information, recipient: 'other' }] }).status).toBe('held')
  })

  it('B07 requires the actual section 5 counterparty and network immediately upon knowledge', () => {
    expect(review(b07).reason).toMatch(/genast/i)
    expect(review({ ...b07, notices: [notice('grid')] })).toMatchObject({ status: 'observed', date: null })
    expect(review({ ...b07, trigger: { ...b07.trigger, counterparty: 'other' } }).status).toBe('held')
    expect(review({ ...b07, notices: [notice('tso')] }).status).toBe('held')
  })

  it('B08 requires the contracted BRP to notify both TSO and network for either direction', () => {
    for (const direction of ['withdrawal', 'injection'] as const) {
      expect(review({ ...b08, trigger: { ...b08.trigger, direction }, notices: [notice('grid'), notice('tso')] }))
        .toMatchObject({ status: 'observed', date: null })
    }
    expect(review({ ...b08, notices: [notice('tso')] }).status).toBe('watch')
    expect(review({ ...b08, notices: [notice('grid'), notice('grid')] }).status).toBe('held')
    expect(review({ ...b08, trigger: { ...b08.trigger, contractedBrp: 'other' } }).status).toBe('held')
  })

  it('B09 checks the source of the received notice and affected supplier, without starting B01', () => {
    expect(review({ ...b09, notices: [notice('ddq')] })).toMatchObject({ status: 'observed', date: null })
    expect(review({ ...b09, trigger: { ...b09.trigger, section: 20 } }).status).toBe('held')
    expect(review({ ...b09, trigger: { ...b09.trigger, section: 20, sender: 'brp' } }).status).toBe('watch')
    expect(review({ ...b09, notices: [notice('other')] }).status).toBe('held')
  })

  it('B07 B08 B09 start on the Stockholm event day and retain submillisecond ordering', () => {
    for (const input of [b07, b08, b09]) {
      expect(review({ ...input, trigger: { ...input.trigger, at: '2026-12-31T22:59:59Z' } } as BalanceCase).status).toBe('outside')
      expect(review({ ...input, trigger: { ...input.trigger, at: '2026-12-31T23:00:00Z' } } as BalanceCase).status).toBe('watch')
    }
    expect(review({ ...b09, notices: [notice('ddq', '2027-07-09T14:59:59.999999Z')] }).status).toBe('held')
  })

  it('B04 B06 B07 B08 B09 hold missing, foreign, unbound or ambiguous evidence', () => {
    for (const input of [b04, b06, b07, b08, b09]) {
      for (const patch of [{ companyId: 'foreign' }, { objectId: 'other' }, { reference: '' }, { at: 'bad' }]) {
        expect(review({ ...input, trigger: { ...input.trigger, ...patch } } as BalanceCase).status).toBe('held')
      }
      expect(review({ ...input, notices: undefined } as unknown as BalanceCase).status).toBe('held')
      expect(review({ ...input, role: 'other' } as unknown as BalanceCase).status).toBe('held')
    }
    for (const patch of [{ basis: 'other' }, { legalPartyId: 'other' }, { environment: 'production' as const }, { caseId: 'other' }]) {
      expect(review({ ...b07, notices: [{ ...notice('grid'), ...patch }] }).status).toBe('held')
    }
  })
})

it('B06 separates the June close from a later record of the snapshot', () => {
  const check = (at: string) => review({ ...b06, notices: [{ ...information, at }] })
  expect(check('2027-06-30T21:59:59.999999Z').status).toBe('held')
  expect(check('2027-06-30T22:00:00Z').status).toBe('observed')
})

it.each([
  { ...b04, notices: [{ ...notice('last'), reference: event.reference }] },
  { ...b06, notices: [{ ...information, reference: event.reference }] },
  { ...b07, notices: [{ ...notice('grid'), reference: event.reference }] },
  { ...b08, notices: [notice('grid'), { ...notice('tso'), reference: event.reference }] },
  { ...b09, notices: [{ ...notice('ddq'), reference: event.reference }] },
] as const)('$rule cannot count the triggering event itself as a notice', input => {
  expect(review(input).status).toBe('held')
})
