import { expect, it } from 'vitest'
import { contractEndNoticeStatus, contractEndNoticeWindow } from '@/lib/customer-legal/obligations'
import { getEdielTgtTestCaseByCode } from '@/lib/ediel/testing/tgtRegistry'
import { reviewSeriesAgreement } from '@/lib/ediel/operations/messages166'

const scope = { companyId: 'ALFA', environment: 'test', legalPartyId: 'DDQ-A', caseId: 'case', objectId: 'point' } as const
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
