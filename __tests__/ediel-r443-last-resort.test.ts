import { reviewTakeoverTerms } from '@/lib/ediel/lastResort/caseModel'
import { expect, it } from 'vitest'
import { parseSwedishAnnualKwh, reviewLastResort, reviewLastResortQuantity, type LastResortCase } from '@/lib/ediel/rulebook/lastResort'

const period = { from: '2027-07-01', untilExclusive: '2028-01-01', tenant: 'A', environment: 'test' as const, reviewed: true }
const assignment = { ...period, area: 'frame-1', operator: 'DSO', source: 'https://grid.example.test/publication',
  publishedOn: '2027-06-30', retrievedOn: '2027-07-01', reference: 'published-1', organisation: 'supplier', ediel: '12345' }
const link = { ...period, point: 'point-1', grid: 'AAA', area: 'frame-1', operator: 'DSO', reference: 'map-1' }
const input = {
  tenant: 'A', environment: 'test', direction: 'withdrawal', point: 'point-1', grid: 'AAA', day: '2027-07-01',
  reviewedOn: '2027-07-02', forecastKwh: '99999', eventId: 'original', party: 'end-user',
  event: { kind: 'request', compensationEvidence: 'terms' }, proof: 'verified-event',
  links: [link], publications: [assignment],
} satisfies LastResortCase
const check = (patch: Partial<LastResortCase> = {}) => reviewLastResort({ ...input, ...patch })
const takeover = { kind: 'takeover' as const, section: 26 as const, notifyingOperator: 'DSO' }

it('J07/J08 binds a request to the historic mapping and published legal party', () => {
  expect(check()).toMatchObject({ rule: 'J07', status: 'request_conditions_met', supplier: {
    organisation: 'supplier', ediel: '12345', area: 'frame-1', operator: 'DSO', mapping: 'map-1', publication: 'published-1',
  }, eventId: 'original', day: '2027-07-01', marketMessage: null })
})
it.each(['100000', '100000.0000', '100001', '90071992547409930'])('A25/R24: %s affects 12:4 and the 11:30 quantity check only', forecastKwh => {
  expect(check({ forecastKwh })).toMatchObject({ status: 'outside_request_threshold', rule: 'J07', marketMessage: null })
  expect(check({ forecastKwh, event: takeover })).toMatchObject({ status: 'takeover_review', rule: 'J06',
    balanceFrom: input.day, choiceQuantityMet: false, inform: 'user', marketMessage: null })
})
it('EV07 decimal threshold is not rounded to 100000', () => {
  expect(check({ forecastKwh: '99999.99999999999999999' }).status).toBe('request_conditions_met')
})
it.each(['-1', '', '1e4', ' 42', '9,99', null])('J07 unknown quantity %s cannot decide a request or block a takeover', forecastKwh => {
  expect(check({ forecastKwh }).status).toBe('urgent_review')
  expect(check({ forecastKwh, event: takeover })).toMatchObject({ status: 'takeover_review', choiceQuantityMet: null })
})
it('R11 B.INM never infers a PRODAT code for injection after actual notification', () => {
  for (const section of [26, 27] as const) {
    expect(check({ direction: 'injection', event: { ...takeover, section } })).toMatchObject({
      status: 'takeover_review', rule: 'J06', balanceFrom: input.day, inform: 'producer', marketMessage: null,
      choiceQuantityMet: null, route: 'manual', proof: input.proof, point: input.point, party: input.party,
    })
  }
  expect(check({ direction: 'injection' }).status).toBe('urgent_review')
})
it('G19/R23 F260 alone or concurrent appointments never select a supplier', () => {
  for (const patch of [{ links: [] }, { publications: [] }, { links: [link, { ...link, area: 'other' }] },
    { publications: [assignment, { ...assignment, ediel: '54321' }] },
    { publications: [{ ...assignment, reviewed: false }, assignment] }]) {
    expect(check(patch)).toMatchObject({ status: 'urgent_review', supplier: null, marketMessage: null })
  }
})
it.each([{ tenant: 'B' }, { environment: 'live' as const }, { point: 'other' }, { grid: 'BBB' }, { reference: '' },
  { operator: 'other' }, { area: '' }, { from: '2027-07-02' }, { reviewed: false }])('EV05 requires matching evidence %j', patch => {
  expect(check({ links: [{ ...link, ...patch }] }).supplier).toBeNull()
})
it.each([{ tenant: 'B' }, { environment: 'live' as const }, { operator: 'other' }, { area: 'other' }, { organisation: '' },
  { ediel: '1234' }, { source: '' }, { publishedOn: '2027-07-03' }, { retrievedOn: '2027-06-29' }, { reviewed: false },
  { untilExclusive: '2027-07-01' }, { reference: '' }])('EV06 cannot infer a supplier without evidence %j', patch => {
  expect(check({ publications: [{ ...assignment, ...patch }] }).supplier).toBeNull()
})
it('J08 isolates unrelated periods, environments and tenants, but rejects uncertain validity', () => {
  const unrelated = [{ ...assignment, tenant: 'B' }, { ...assignment, environment: 'live' as const },
    { ...assignment, from: '2027-07-02' }, { ...assignment, from: '2027-06-01', untilExclusive: input.day }]
  expect(check({ publications: [...unrelated, assignment] })).toEqual(check())
  expect(check({ publications: [assignment, { ...assignment, from: '2027-02-29' }] }).supplier).toBeNull()
})
it('LJUL applies on the event day and requires a documented event', () => {
  expect(check({ day: '2027-06-30' })).toMatchObject({ status: 'outside_period', supplier: null })
  for (const patch of [{ day: '2027-02-29' }, { proof: '' }, { party: '' }, { eventId: '' }, { reviewedOn: '2027-06-01' },
    { event: { ...takeover, notifyingOperator: 'wrong' } }, { event: { ...input.event, compensationEvidence: '' } }]) {
    expect(check(patch)).toMatchObject({ status: 'urgent_review', marketMessage: null, supplier: null })
  }
})
it('EV05 conflicting histories for one point are not resolved just by the supplied grid', () => {
  expect(check({ links: [link, { ...link, grid: 'BBB', area: 'second' }] }).supplier).toBeNull()
})
it('EV06 a later publication needs documented correction evidence for a historic assignment', () => {
  const later = { ...assignment, publishedOn: input.reviewedOn, retrievedOn: input.reviewedOn }
  expect(check({ publications: [later] }).supplier).toBeNull()
})
it('EV06 retains the publication and the positive match as a historical snapshot', () => {
  const source = { ...assignment }
  const decision = check({ publications: [source] })
  source.source = 'changed'
  expect(decision).toMatchObject({ supplier: { source: assignment.source, publishedOn: assignment.publishedOn,
    retrievedOn: assignment.retrievedOn, from: assignment.from, untilExclusive: assignment.untilExclusive } })
})

const offer = { ...period, organisation: assignment.organisation, ediel: assignment.ediel,
  product: 'variable', version: 'v1', reference: 'catalogue', marketed: true }
const choice = { tenant: input.tenant, environment: input.environment, eventId: input.eventId, point: input.point,
  party: input.party, organisation: assignment.organisation, ediel: assignment.ediel,
  product: offer.product, version: offer.version, selectedOn: input.day, reviewed: true, reference: 'choice' }
const selection = { choice, offers: [offer] }

it('J07 records a reviewed choice from the appointed supplier’s marketed range without creating an agreement', () => {
  expect(check()).toMatchObject({ agreementChoice: { status: 'awaiting_choice' } })
  expect(check({ selection })).toMatchObject({ status: 'request_conditions_met', marketMessage: null, route: 'manual',
    agreementChoice: { status: 'matched', product: 'variable', version: 'v1', selectedOn: input.day,
      choiceReference: 'choice', catalogueReference: 'catalogue' } })
})

it('J07 holds unrelated or ambiguous evidence without losing the obligation to examine the request', () => {
  for (const patch of [{ tenant: 'B' }, { environment: 'live' as const }, { party: 'other' }, { point: 'other' },
    { eventId: 'other' }, { organisation: 'other' }, { ediel: '54321' }, { reviewed: false }, { reference: '' },
    { selectedOn: '2027-06-30' }, { selectedOn: '2027-07-03' }, { selectedOn: '2027-02-29' }]) {
    expect(check({ selection: { ...selection, choice: { ...choice, ...patch } } })).toMatchObject({
      status: 'request_conditions_met', agreementChoice: { status: 'review' }, marketMessage: null })
  }
  for (const offers of [[], [offer, offer], [offer, { ...offer, reviewed: false }], ...[
    { version: 'v2' }, { tenant: 'B' }, { environment: 'live' as const }, { organisation: 'other' },
    { ediel: '54321' }, { from: '2027-07-02' }, { untilExclusive: input.day }, { reviewed: false },
    { product: 'other' }, { marketed: false }, { reference: '' },
  ].map(patch => [{ ...offer, ...patch }])]) {
    expect(check({ selection: { choice, offers } })).toMatchObject({ agreementChoice: { status: 'review' } })
  }
})

it('R24 separates voluntary contracting and takeover from the quantity condition at 100000 kWh', () => {
  const exact = { selection, forecastKwh: '100000' }
  expect(check(exact)).toMatchObject({ status: 'outside_request_threshold', marketMessage: null,
    agreementChoice: { status: 'separate_voluntary_review' } })
  expect(check({ ...exact, event: takeover })).toMatchObject({ status: 'takeover_review', inform: 'user',
    agreementChoice: { status: 'outside_choice_threshold' } })
  expect(check({ selection, event: takeover })).toMatchObject({ status: 'takeover_review',
    agreementChoice: { status: 'matched' }, marketMessage: null })
  expect(check({ selection, event: takeover, forecastKwh: null })).toMatchObject({
    status: 'takeover_review', agreementChoice: { status: 'review' } })
  expect(check({ selection, event: takeover, direction: 'injection' })).toMatchObject({
    status: 'takeover_review', inform: 'producer', agreementChoice: null })
})

it('J07 checks the catalogue and the responsible supplier on the choice day without overwriting the historical appointment', () => {
  const tomorrow = input.reviewedOn
  const later = { choice: { ...choice, selectedOn: tomorrow }, offers: [
    { ...offer, untilExclusive: tomorrow }, { ...offer, tenant: 'other' },
    { ...offer, from: tomorrow, reference: 'later' },
  ] }
  expect(check({ selection: later })).toMatchObject({
    agreementChoice: { status: 'matched', selectedOn: tomorrow, catalogueReference: 'later' } })
  for (const patch of [{ links: [{ ...link, untilExclusive: tomorrow }] },
    { publications: [{ ...assignment, untilExclusive: tomorrow }] },
    { publications: [assignment, { ...assignment, from: tomorrow, organisation: 'other' }] }]) {
    expect(check({ ...patch, selection: later })).toMatchObject({ status: 'request_conditions_met',
      supplier: { organisation: assignment.organisation }, agreementChoice: { status: 'review' } })
  }
})

it('separates the request threshold from takeover and injection in the manual guide', () => {
  expect(reviewLastResortQuantity('2027-06-30', 'request', '1')).toBe('outside_period')
  expect(reviewLastResortQuantity('2027-02-29', 'request', '1')).toBe('invalid_date')
  expect(reviewLastResortQuantity(input.day, 'request', '99999.9999999999999')).toBe('request_below')
  expect(reviewLastResortQuantity(input.day, 'request', '100000')).toBe('request_limit')
  expect(reviewLastResortQuantity(input.day, 'takeover', '100000')).toBe('choice_limit')
  expect(reviewLastResortQuantity(input.day, 'takeover', '0')).toBe('choice_below')
  expect(reviewLastResortQuantity(input.day, 'takeover', null)).toBe('unknown')
  expect(reviewLastResortQuantity(input.day, 'request', '1e3')).toBe('unknown')
  expect(reviewLastResortQuantity(input.day, 'injection', null)).toBe('injection')
})

it('reads only Swedish ungrouped kWh input and keeps decimal precision in the manual guide', () => {
  expect(parseSwedishAnnualKwh(' 99999,99999999999999 ')).toBe('99999.99999999999999')
  expect(parseSwedishAnnualKwh('100000,00')).toBe('100000')
  expect(parseSwedishAnnualKwh('100,000')).toBe('100')
  expect(parseSwedishAnnualKwh('00000,00100')).toBe('0.001')
  for (const value of ['100.000', '100 000', '99.999,99', '1,2,3', '-1', '1e5', '1,', '']) {
    expect(parseSwedishAnnualKwh(value)).toBeNull()
  }
})

it('AVT-015 prövar angiven tid mot erbjudandets dagar', () => {
  const review = (noticeDays: number, days: number) => reviewTakeoverTerms({
    informedOn: '2027-07-01', priceFixedForPeriod: false, noticeDays,
    offer: {
      id: 'prov', seriesId: 'serie', version: 1, name: 'Prov', contractType: 'variable_monthly',
      noticeMonths: null, noticeDays: days, fixedWeightPercent: null, validFrom: null, validTo: null,
      publishedAt: '2027-06-30T00:00:00Z', closedAt: null, archivedAt: null,
    },
  })
  expect(review(14, 14)).toBeNull()
  expect(review(10, 14)).toBe('last_resort_terms_notice_mismatch')
  expect(review(14, 15)).toBe('last_resort_terms_notice_too_long')
})
