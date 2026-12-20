import { expect, it } from 'vitest'
import { contractEndNoticeStatus, contractEndNoticeWindow } from '@/lib/customer-legal/obligations'
import { observeSupplyNotice } from '@/lib/ediel/operations/switchDeadlines'
import { getEdielTgtTestCaseByCode } from '@/lib/ediel/testing/tgtRegistry'
import { reviewMoveIn } from '@/lib/ediel/operations/transitions166'
import { reviewSeriesAgreement, reviewSystemCertificate, measurementQuarter, protectedCustomerNad } from '@/lib/ediel/operations/messages166'

const scope = { companyId: 'ALFA', environment: 'test', legalPartyId: 'DDQ-A', caseId: 'case', objectId: 'point' } as const
const event = { ...scope, at: '2027-07-01T00:00:00+02:00', reference: 'verified' }
const series = { ...scope, role: 'DDQ', purpose: 'billing', actor: 'operator', product: 'E66-energy',
  start: '2027-06-30T00:00:00+01:00', end: '2027-07-01T00:00:00+01:00' } as const
const proof = { ...series, agreement: 'AV01', verified: true, reference: 'record', permission: null } as const

it('nya_prov R02 observes both inclusive boundaries before the June contract expires', () => {
  const end = '2027-06-30'
  expect(contractEndNoticeWindow(end)).toEqual({ from: '2027-04-01', by: '2027-05-01' })
  for (const date of ['2027-04-01', '2027-05-01']) expect(contractEndNoticeStatus(end, end, date)).toBe('sent')
  for (const date of ['2027-03-31', '2027-05-02']) expect(contractEndNoticeStatus(end, end, date)).toBe('sent_outside_window')
})

it('nya_prov R04 separates ALFA energy from both E66 peak types and requires their own terms', () => {
  expect(reviewSeriesAgreement(series, [proof])).toMatchObject({ status: 'matched', importAllowed: false })
  for (const product of ['E66-peak', 'E66-timed-peak'] as const) {
    const peak = { ...series, product }
    const addendum = { ...proof, product, agreement: 'AV10' } as const
    expect(reviewSeriesAgreement(peak, [proof, { ...proof, product }]).status).toBe('held')
    expect(reviewSeriesAgreement(peak, [proof, { ...addendum, companyId: 'BETA' }]).status).toBe('held')
    expect(reviewSeriesAgreement(peak, [proof, addendum]).status).toBe('matched')
  }
  const invalid = { ...series, start: '2027-02-30T00:00:00Z' }
  expect(reviewSeriesAgreement(invalid, [{ ...proof, ...invalid }]).status).toBe('held')
  expect(reviewSeriesAgreement(series, [proof, proof]).status).toBe('held')
  expect(reviewSeriesAgreement({ ...series, role: 'DGI' }, [{ ...proof, role: 'DGI' }]).status).toBe('held')
})

it('AV01 holds incomplete series and malformed evidence without inventing authority', () => {
  for (const rows of [[null], null, undefined, {}, [], [false], [proof, null], [proof, {}], [proof, ...new Array(1)],
    [{ ...proof, agreement: null }], [{ ...proof, legalPartyId: '' }], [{ ...proof, actor: null }]]) {
    expect(reviewSeriesAgreement(series, rows as never)).toMatchObject({ status: 'held', importAllowed: false })
  }
  for (const request of [null, {}, { ...series, legalPartyId: '' }, { ...series, actor: undefined }]) {
    expect(reviewSeriesAgreement(request as never, [proof]).status).toBe('held')
  }
})

it('nya_prov R11 preserves S02 monthly and acknowledgement checks when daily terms are absent', () => {
  const monthly = { ...series, product: 'S02-monthly', purpose: 'forecast' } as const
  const daily = { ...monthly, objectId: 'point2', product: 'S02-daily' } as const
  const base = { ...proof, ...monthly, agreement: 'ordinary' } as const
  const bilateral = { ...proof, ...daily, agreement: 'AV11' } as const
  const terms = [base, { ...bilateral, objectId: 'point' }]
  const held = reviewSeriesAgreement(daily, terms)
  const own = reviewSeriesAgreement(monthly, terms)
  expect(held).toMatchObject({ status: 'held', externalCode: null, importAllowed: false })
  expect(own.status).toBe('matched')
  expect(held.ack).toEqual(own.ack)
  expect(held.ack).toMatchObject({ requiresContrl: true, requiresAperak: true })
  expect(reviewSeriesAgreement(daily, [base, bilateral]).status).toBe('matched')
})

it('nya_prov R18 keeps adjacent Swedish normal-time quarters and original report evidence over spring DST', () => {
  const report = { ...event, at: '2027-03-28T03:45:00+02:00' }
  const first = measurementQuarter(scope, '2027-03-28T01:45:00', report)
  const next = measurementQuarter(scope, '2027-03-28T02:00:00', report)
  expect(first).toMatchObject({ start: '2027-03-28T00:45:00.000Z', end: '2027-03-28T01:00:00.000Z' })
  expect(next).toMatchObject({ start: first?.end, end: '2027-03-28T01:15:00.000Z', reportedAt: report.at })
  for (const time of ['2027-03-28T02:07:00', '2027-03-28T02:00:00Z', '2027-02-30T02:00:00']) {
    expect(measurementQuarter(scope, time, report)).toBeNull()
  }
  expect(measurementQuarter(scope, '2027-03-28T02:00:00', { ...report, objectId: 'other' })).toBeNull()
})

it('nya_prov R19 ordinary July move requires contracts and supplier notification instead of Z04A', () => {
  const input = { scenario: 'ordinary', move: event, networkContract: { ...event, reference: 'network' },
    supplyContract: { ...event, reference: 'supply' }, notice: null } as const
  expect(reviewMoveIn(scope, { ...input, sent: { ...event, reference: 'sent' }, notice: { ...event, reference: 'notice' } }))
    .toMatchObject({ status: 'observed', message: 'Z03LK', canSend: false, date: '2027-07-01' })
  expect(reviewMoveIn(scope, input)).toMatchObject({ status: 'review', message: 'Z03LK', canSend: false })
  expect(reviewMoveIn(scope, { ...input, supplyContract: null })).toMatchObject({ status: 'review', message: null })
})

it('prov_r44_3 R10 escalates at 23.50 on the same Saturday without choosing Z08H', () => {
  const actor = { ...scope, role: 'DDQ' } as const
  const input = { rule: 'T26', trigger: { ...actor, kind: 'supplierTerminatesWithdrawal', at: '2027-01-02T23:50:00+01:00',
    reference: 'termination' }, channelProof: null } as const
  const held = observeSupplyNotice(actor, input)
  expect(held).toMatchObject({ status: 'held', immediate: true, date: '2027-01-02', canSend: false })
  expect(held.message).toBeUndefined()
  expect(observeSupplyNotice(actor, { ...input, channelProof: 'verified' })).toMatchObject({ status: 'watch', date: held.date })
})

it('prov_r44_3 R13 keeps AGT E6 negative and TG 8.1.2 positive on the same incoming Z14N', () => {
  for (const [id, outcome] of [['E6', 'negative'], ['8.1.2', 'positive']]) {
    const steps = getEdielTgtTestCaseByCode('PRODAT', 'esco', id)!.expectedSteps
    expect(steps.filter(s => s.direction === 'inbound' && s.family === 'PRODAT' && s.code === 'Z14'))
      .toMatchObject([{ required: true, title: expect.stringMatching(/\bZ14N\b/) }])
    expect(steps.filter(s => s.direction === 'outbound' && ['CONTRL', 'APERAK'].includes(s.family))
      .map(s => [s.family, s.outcome])).toEqual([['CONTRL', 'positive'], ['APERAK', outcome]])
  }
})

// A verified series match alone cannot authorize an import or a dispatch.
for (const role of ['DDQ', 'DGI'] as const) {
  for (const product of ['E66-peak', 'E66-timed-peak'] as const) {
    it('AV10 binds ' + role + ' ' + product + ' to one complete series', () => {
      const request = { ...series, role, product }
      const term = { ...request, agreement: 'AV10', verified: true, reference: 'signed',
        permission: role === 'DGI' ? 'granted' : null } as const
      const matched = reviewSeriesAgreement(request, [proof, term])
      expect(matched).toMatchObject({ status: 'matched', importAllowed: false, externalCode: null })
      expect(matched.ack).toMatchObject({ requiresContrl: true, requiresAperak: true })
      const held = { status: 'held', importAllowed: false, externalCode: null, ack: matched.ack }
      expect(reviewSeriesAgreement(request, [term, { ...term, reference: 'another' }])).toEqual(held)
      expect(reviewSeriesAgreement(request, [])).toEqual(held)
      const changes = {
        companyId: 'BETA', environment: 'production', legalPartyId: 'another-party',
        caseId: 'another-case', objectId: 'another-point', actor: 'another-network', purpose: 'forecast',
        start: '2027-06-30T00:00:00.000001+01:00', end: '2027-06-30T23:59:59.999999+01:00',
        role: role === 'DGI' ? 'DDQ' : 'DGI', product: product === 'E66-peak' ? 'E66-timed-peak' : 'E66-peak',
        agreement: 'AV01', verified: false, reference: ' ',
      }
      for (const [field, value] of Object.entries(changes)) {
        expect(reviewSeriesAgreement(request, [{ ...term, [field]: value }]), field).toEqual(held)
      }
      if (role === 'DGI') {
        for (const permission of [null, '', ' ']) {
          expect(reviewSeriesAgreement(request, [{ ...term, permission }])).toEqual(held)
        }
      }
    })
  }
}

it('prov_r44_3 R19 selects proven network F227 without 1131 and emits no identifier in review data', () => {
  const selected = { ...event, grid: 'N', customer: 'C', verified: true, value: 'synthetic-id' }
  const input = { ...scope, grid: 'N', customer: 'C', variant: 'Z03L', alternateAllowed: true, ordinaryAbsent: true } as const
  const render = (proof: typeof selected) => protectedCustomerNad(input, proof, 'Example')
  expect(render(selected)).toContain('NAD+UD+synthetic-id::89+')
  for (const patch of [{ verified: false }, { grid: 'M' }, { customer: 'D' }, { companyId: 'ALFA ' }, { value: 'x'.repeat(36) }]) {
    expect(protectedCustomerNad(input, { ...selected, ...patch }, 'Example')).toBeNull()
  }
  expect(protectedCustomerNad({ ...input, alternateAllowed: false }, selected, 'Example')).toBeNull()
})

it('prov_r44_3 R25 distinguishes issue date from signed lifetime and never shortens a prior PRODAT certificate', () => {
  const cert = { ...event, kind: 'PRODAT-system', verified: true, at: '2027-01-06T22:59:59Z',
    notBefore: '2027-01-06T00:00:00Z', notAfter: '2032-01-05T00:00:00Z' } as const
  const check = (at: string) => reviewSystemCertificate(scope, { ...cert, at })
  expect(check(cert.at)).toEqual({ nominalYears: 5, notBefore: cert.notBefore, notAfter: cert.notAfter, authorizesUse: false })
  expect(check('2027-01-06T23:00:00Z')).toMatchObject({ nominalYears: 2, notAfter: cert.notAfter })
  expect(reviewSystemCertificate(scope, { ...cert, notBefore: '2027-01-06' })).toBeNull()
  expect(reviewSystemCertificate(scope, { ...cert, objectId: 'other' })).toBeNull()
  expect(reviewSystemCertificate(scope, { ...cert, verified: false })).toBeNull()
  expect(reviewSystemCertificate(scope, { ...cert, notAfter: cert.notBefore })).toBeNull()
})
