import { expect, it } from 'vitest'
import { networkCostReview, supplierActivityCounts, type InvoiceLine } from '../lib/ediel/rulebook/networkCosts'

const basis = { unit: 'series', period: '2027-01', tariff: 'T1', agreement: 'v1' }
const activity = (company: string) => ({
  ...basis, company, service: {
    kind: 'request' as const, model: 'P4' as const, holder: 'G', contractParty: 'G',
    caseId: 'case-' + company, request: 'r-' + company, outcome: 'denied', handled: true,
  }, event: 'event-' + company, quantity: '1', authorized: true,
  network: 'D', payer: 'G', evidence: 'source-' + company,
})
const line = {
  ...basis, network: 'D', payer: 'G', invoice: 'I', row: '1', source: 'original',
  currency: 'SEK', net: '10000', tax: '2500', total: '3', verified: true,
  items: ['C', 'B', 'A'].map(activity),
} satisfies InvoiceLine
const shares = [{ company: 'A', amount: '3334' }, { company: 'B', amount: '3333' }, { company: 'C', amount: '3333' }]
const review = () => networkCostReview('G', 'G')

it('NK06 G07 uses stable keys, absolute remainders and exact signed amounts', () => {
  expect(review()(line)).toEqual({ status: 'allocated', shares })
  expect(review()({ ...line, net: '-10000' })).toEqual({ status: 'allocated', shares: shares.map(s => ({ ...s, amount: '-' + s.amount })) })
  expect(review()({ ...line, net: '5001', items: [activity('A'), { ...activity('B'), quantity: '2' }] }).shares)
    .toEqual([{ company: 'A', amount: '1667' }, { company: 'B', amount: '3334' }])
})
it('NK06 aggregates per company before rounding and preserves large exact decimal quantities', () => {
  const items = [{ ...activity('A'), quantity: '0.1' }, { ...activity('A'), event: 'a2', service: { ...activity('A').service, request: 'r-a2' }, quantity: '0.20' }, { ...activity('B'), quantity: '0.30' }]
  expect(review()({ ...line, items, total: '0.6', net: '9007199254740993' }).shares)
    .toEqual([{ company: 'A', amount: '4503599627370497' }, { company: 'B', amount: '4503599627370496' }])
})
it.each([{ tariff: 'T2' }, { unit: 'kWh' }, { period: '' }, { payer: 'X' }, { authorized: false }, { quantity: '0' },
{ evidence: '' }, { network: 'other' }, { agreement: 'v2' }, { company: ' ' }, { event: 'event-B' }])('NK05–07 G08 holds the whole row on %j', change => {
  const items = line.items.map((a, i) => i ? a : { ...a, ...change })
  expect(review()({ ...line, items })).toEqual({ status: 'investigate', shares: [] })
})
it('NK04 conflicts, retries and different payer never allocate twice', () => {
  const post = review()
  expect(post({ ...line, payer: 'X' }).status).toBe('investigate')
  expect(post(line).status).toBe('allocated')
  expect(post({ ...line, source: 'retry', net: '20' }).shares).toEqual([])
})
it('NK08 G07 full credit follows original even after later change of quantities', () => {
  const post = review()
  const credit = { ...line, invoice: 'K', net: '-10000', tax: '-2500', items: [], creditOf: { invoice: 'I', row: '1' } }
  expect(post(credit).status).toBe('investigate')
  const result = post(line)
  result.shares[0].amount = '0'
  expect(post({ ...credit, net: '-10' }).status).toBe('investigate')
  expect(post({ ...credit, tariff: 'T2' }).status).toBe('investigate')
  expect(post(credit).shares).toEqual(shares.map(s => ({ ...s, amount: '-' + s.amount })))
  expect(post({ ...credit, invoice: 'K2' }).shares).toEqual([])
})
it('NK09 G22 returns only approved statistics for the selected supplier', () => {
  const a = { company: 'A', event: '1', kind: 'signed' as const, price: 50, authorized: true }
  const input = [a, a, { ...a, event: '2', kind: 'sent' as const }, { ...a, event: '3', company: 'B' }, { ...a, event: '4', authorized: false }]
  expect(supplierActivityCounts('A', input)).toEqual({ sent: 1, signed: 1, requested: 0, permitted: 0, series: 0 })
})

it.each([{ holder: 'different' }, { contractParty: 'different' }, { model: 'P2' }, { model: 'P7' },
{ request: '' }, { caseId: '' }, { outcome: '' }, { handled: false }, { kind: 'invitation' }])('NK01 no automatic charge for %j', change => {
  const items = line.items.map(a => ({ ...a, service: { ...a.service, ...change } }))
  expect(review()({ ...line, items } as InvoiceLine).status).toBe('investigate')
})
it('NK01 P5 requires the evidenced other party, P3 and P4 require Gridex', () => {
  const items = line.items.map(a => ({ ...a, payer: 'E', service: { ...a.service, holder: 'E', contractParty: 'E', model: 'P5' as const } }))
  const post = networkCostReview('E', 'G')
  expect(post({ ...line, payer: 'E', items: items.map(a => ({ ...a, service: { ...a.service, model: 'P3' } })) }).shares).toEqual([])
  expect(post({ ...line, payer: 'E', items }).shares).toEqual(shares)
})
it('NK02 requires actual holder termination request, permission and reason', () => {
  const items = line.items.map(a => ({ ...a, service: { ...a.service, kind: 'termination' as const, sender: 'G', permission: 'p', reason: 'closed' } }))
  for (const change of [{ sender: 'customer' }, { permission: '' }, { reason: '' }, { handled: false }]) {
    expect(review()({ ...line, items: items.map(a => ({ ...a, service: { ...a.service, ...change } })) }).shares).toEqual([])
  }
  expect(review()({ ...line, items }).shares).toEqual(shares)
})
it('NK03 requires documented measurement supply and complete series scope', () => {
  const items = line.items.map(a => ({
    ...a, service: {
      ...a.service, kind: 'readings' as const, point: 'p', series: a.event,
      resolution: 'PT15M', direction: 'in', history: 'historical', delivery: 'proof'
    }
  }))
  for (const key of ['point', 'series', 'resolution', 'direction', 'history', 'delivery']) {
    expect(review()({ ...line, items: items.map(a => ({ ...a, service: { ...a.service, [key]: '' } })) }).shares).toEqual([])
  }
  expect(review()({ ...line, items }).shares).toEqual(shares)
})
it('NK05 repeated allocation of one activity under a second invoice goes to review', () => {
  const post = review()
  expect(post(line).status).toBe('allocated')
  expect(post({ ...line, invoice: 'I2' }).status).toBe('investigate')
})
it('NK06 remainder order, permutation and sum hold across signed totals', () => {
  const items = [activity('A'), { ...activity('B'), quantity: '2' }]
  for (let n = -60; n <= 60; n++) {
    const a = review()({ ...line, net: String(n), items }).shares
    expect(a).toEqual(review()({ ...line, net: String(n), items: [...items].reverse() }).shares)
    expect(a.map(s => Number(s.amount))).toEqual([Math.round(n / 3) || 0, Math.round(2 * n / 3) || 0])
  }
})
it('NK04 and NK06 missing or inconsistent evidence cannot consume an invoice key', () => {
  const post = review()
  for (const change of [{ total: '' }, { total: '4' }, { verified: false }, { source: '' }, { net: '3.4' }, { tax: '10x' }, { currency: '' }, { period: '' }, { items: [] }]) {
    expect(post({ ...line, ...change }).status).toBe('investigate')
  }
  expect(post(line).shares).toEqual(shares)
})
it('NK05 duplicate request with a new event identifier is held, full reversal releases it', () => {
  const post = review()
  post(line)
  const replacement = { ...line, invoice: 'I2', items: line.items.map(a => ({ ...a, event: a.event + '-new' })) }
  expect(post(replacement).status).toBe('investigate')
  const credit = { ...line, invoice: 'K', net: '-10000', tax: '-2500', creditOf: { invoice: 'I', row: '1' } }
  for (const change of [{ currency: 'EUR' }, { tax: '-5' }, { payer: 'X' }, { network: 'Y' }]) {
    expect(post({ ...credit, ...change }).status).toBe('investigate')
  }
  expect(post(credit).status).toBe('reversed')
  expect(post(replacement).shares).toEqual(shares)
})
it('NK03 NK05 rejects the same delivered series even with changed invoice and event ids', () => {
  const post = review()
  const items = line.items.map(a => ({ ...a, service: { ...a.service, kind: 'readings' as const, point: 'p', series: a.event,
    resolution: 'PT15M', direction: 'in', history: 'historical', delivery: 'delivery' } }))
  expect(post({ ...line, items }).status).toBe('allocated')
  const replay = items.map(a => ({ ...a, event: 'new-' + a.event }))
  expect(post({ ...line, items: replay, invoice: 'changed' }).status).toBe('investigate')
})
it('NK08 incomplete quantity cannot release the original or consume the credit key', () => {
  const post = review()
  post(line)
  const credit = { ...line, invoice: 'K', net: '-10000', tax: '-2500', creditOf: { invoice: 'I', row: '1' } }
  for (const total of ['', '2', '3.001']) expect(post({ ...credit, total }).status).toBe('investigate')
  expect(post({ ...credit, total: '3.0' }).status).toBe('reversed')
})
it('NK07 keeps a shared series unresolved even if there are distinct internal case ids', () => {
  const items = line.items.map(a => ({ ...a, service: { ...a.service, kind: 'readings' as const, point: 'p', series: 'common',
    resolution: 'PT15M', direction: 'in', history: 'historical', delivery: 'delivery' } }))
  expect(review()({ ...line, items }).status).toBe('investigate')
})

it('NK04 distinguishes transport retries from a conflicting invoice row and preserves the credited evidence', () => {
  const post = review()
  const original = structuredClone(line)
  expect(post(original).status).toBe('allocated')
  original.items[0].event = 'mutated'
  expect(post({ ...line, items: [...line.items].reverse(), source: 'transport-retry' })).toEqual({ status: 'duplicate', shares: [] })
  for (const patch of [{ net: '20' }, { tax: '0' }, { currency: 'EUR' }, { period: '2027-02' }, { agreement: 'v2' },
    { items: original.items }, { items: line.items.map(item => ({ ...item, company: 'other' })) }, { creditOf: { invoice: 'I', row: '1' } }]) {
    expect(post({ ...line, ...patch })).toEqual({ status: 'investigate', shares: [] })
  }
  const credit = { ...line, invoice: 'K', net: '-10000', tax: '-2500', items: [], creditOf: { invoice: 'I', row: '1' } }
  expect(post(credit).status).toBe('reversed')
  expect(post({ ...credit, source: 'retry' }).status).toBe('duplicate')
  expect(post({ ...credit, tax: '-2400' }).status).toBe('investigate')
  expect(post(line).status).toBe('duplicate')
})
it('NK04 NK08 rejects malformed credits before consuming the original or the credit key', () => {
  const post = review()
  const credit = { ...line, invoice: 'K', net: '-10000', tax: '-2500', creditOf: { invoice: 'I', row: '1' } }
  expect(post(line).status).toBe('allocated')
  for (const items of [undefined, [null], [line.items[0], line.items[0]], [{ ...line.items[0], company: 'other' }]]) {
    expect(post({ ...credit, items } as InvoiceLine).status).toBe('investigate')
  }
  expect(post({ ...credit, extra: () => false } as InvoiceLine).status).toBe('investigate')
  expect(post(credit).status).toBe('reversed')
  expect(post(credit).status).toBe('duplicate')
})
