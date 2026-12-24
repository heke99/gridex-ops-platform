// r4456: TR.05 TR.06 TR.07 TR.19 TR.23 TR.24 TR.26 C08
import { describe, expect, it } from 'vitest'
import { assessTransportReview } from '@/lib/ediel/operations/transportReview'

function form(rule: string, values: Record<string, string>) {
  const data = new FormData()
  data.set('rule', rule)
  for (const [k, v] of Object.entries(values)) data.set(k, v)
  return data
}

const review = (rule: string, values: Record<string, string>) => assessTransportReview(form(rule, values))

describe('transport review', () => {
  it.each([
    ['TR.05', ['spfPassed']],
    ['TR.07', ['portalMatched', 'prodatSingle', 'utiltsSingle']],
    ['TR.19', ['newestFirst', 'newestPassed', 'olderPassed']],
    ['TR.23', ['reconstructed', 'timestampLogged', 'partiesLogged', 'interchangeLogged', 'typeLogged', 'receiptLogged']],
    ['TR.26', ['certContact', 'techContact', 'addressesCurrent']],
  ] as const)('%s requires each observation independently', (rule, fields) => {
    const data: Record<string, string> = Object.fromEntries(fields.map(key => [key, 'on']))
    if (rule === 'TR.23') {
      expect(review(rule, { ...data, logDays: '29' }).warning).toBeTruthy()
      data.logDays = '30'
    }
    expect(review(rule, data).warning).toBeNull()
    for (const omitted of fields) {
      const copy = { ...data }
      delete copy[omitted]
      const result = review(rule, copy)
      expect(result.warning).toBeTruthy()
      expect(result.facts[omitted]).toBe(false)
    }
  })

  it('counts calendar days across DST and checks weekday and reception', () => {
    const values = { noticeDate: '2026-03-16', changeDate: '2026-03-30', bothAccepted: 'on' }
    expect(review('TR.06', values).warning).toBeNull()
    for (const patch of [{ noticeDate: '2026-03-17' }, { changeDate: '2026-04-04' }, { changeDate: '2026-04-06' }]) {
      expect(review('TR.06', { ...values, ...patch }).warning).toBeTruthy()
    }
    expect(review('TR.06', { noticeDate: values.noticeDate, changeDate: values.changeDate }).warning).toBeTruthy()
  })

  it('checks signed deviations and the time reference', () => {
    for (const offsetSeconds of ['-2', '2', '1', '0']) {
      expect(review('TR.24', { offsetSeconds, atomicSource: 'on' }).warning).toBeNull()
    }
    for (const offsetSeconds of ['-2.001', '2.001', '3']) {
      expect(review('TR.24', { offsetSeconds, atomicSource: 'on' }).warning).toBeTruthy()
    }
    expect(review('TR.24', { offsetSeconds: '0' }).warning).toBeTruthy()
    for (const offsetSeconds of ['', 'NaN', 'Infinity', '1d']) {
      expect(() => review('TR.24', { offsetSeconds })).toThrow()
    }
  })

  const evidence = {
    certRef: 'pub-01', listRef: 'list-01', sourceRef: 'cdp:1', trustVersion: '2026.1', party: '21660',
    listChecksum: 'b'.repeat(64), checkedAt: '2026-03-21T11:00', fetchedAt: '2026-03-21T10:30',
    thisUpdate: '2026-03-21T10:00', nextUpdate: '2026-03-22T10:00', outcome: 'good', environment: 'test',
  }

  it('records scoped public references and distinct instants, without extra form data', () => {
    const result = review('C08', { ...evidence, privateKey: 'ignored', companyId: 'other' })
    expect(result.warning).toBeNull()
    expect(result.facts).toEqual({ ...evidence,
      checkedAt: '2026-03-21T10:00:00.000Z', fetchedAt: '2026-03-21T09:30:00.000Z',
      thisUpdate: '2026-03-21T09:00:00.000Z', nextUpdate: '2026-03-22T09:00:00.000Z',
    })
    for (const patch of [{ checkedAt: evidence.nextUpdate }, { checkedAt: evidence.thisUpdate },
      { outcome: 'revoked' }, { outcome: 'unknown' }, { outcome: 'error' }]) {
      expect(review('C08', { ...evidence, ...patch }).warning).toBeTruthy()
    }
  })

  it('preserves seconds up to the exclusive end of list validity', () => {
    const result = review('C08', { ...evidence, checkedAt: '2026-03-22T09:59:59' })
    expect(result.warning).toBeNull()
    expect(result.facts.checkedAt).toBe('2026-03-22T08:59:59.000Z')
  })

  it('rejects ambiguous, missing or malformed input', () => {
    const duplicate = form('TR.05', { spfPassed: 'on' })
    duplicate.append('rule', 'TR.26')
    expect(() => assessTransportReview(duplicate)).toThrow()
    expect(() => review('not-supported', {})).toThrow()
    for (const patch of [{ certRef: '-----BEGIN PRIVATE KEY-----' }, { sourceRef: 'https://x/?password=abc' },
      { environment: 'both' }, { listChecksum: 'abc' }, { trustVersion: '' }, { checkedAt: '2026-03-29T02:25' }]) {
      expect(() => review('C08', { ...evidence, ...patch })).toThrow()
    }
  })
})
