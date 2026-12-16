import { expect, it } from 'vitest'
import { observeSwitch, type SwitchCase, type SwitchEvent, type SwitchScope } from '@/lib/ediel/operations/switchDeadlines'

const scope = { companyId: 'C', environment: 'test', switchRequestId: 'S', pointId: 'P',
  legalSenderId: 'D', legalReceiverId: 'N', originalMessageId: 'M', li: 'LI', role: 'DDQ' } as const
const at = '2027-01-04T10:00:00.000001+01:00'
const event = (time = at): SwitchEvent => ({ ...scope, at: time, reference: 'E' })
function observe(input: SwitchCase, expected: SwitchScope = scope) {
  const result = observeSwitch(expected, input)
  expect(result).toMatchObject({ canSend: false, grantAccess: false, externalCode: null })
  return result
}
const basis = { ...scope, status: 'authorized', originalSubtype: 'L', startAt: '2027-01-04T00:00:00+01:00' } as const
it.each(Object.keys(scope))('binds %s on every receipt', key => {
  const submitted = event('2027-01-04T09:00:00.000002Z')
  const other = { ...submitted, [key]: 'other' }
  expect(observe({ rule: 'T23', request: 'Z03L', inquiry: 'Z01L', asked: event(), submitted }).status).toBe('ordered')
  expect(observe({ rule: 'T07', basis: { ...basis, originalSubtype: 'LK' }, received: other }).status).toBe('investigate')
  expect(observe({ rule: 'T23', request: 'Z03L', inquiry: 'Z01L', asked: event(), submitted: other }).status).toBe('investigate')
})
it('T06 and T07 distinguish frozen start and withdrawal receipt', () => {
  expect(observe({ rule: 'T06', basis }).date).toBe('2027-01-03')
  expect(observe({ rule: 'T06', basis: { ...basis, li: 'wrong' } }).status).toBe('investigate')
  expect(observe({ rule: 'T07', basis, received: event() }).status).toBe('investigate')
  expect(observe({ rule: 'T07', basis: { ...basis, originalSubtype: 'LK' }, received: event('2027-01-04T23:10:00Z') }).date).toBe('2027-01-08')
})
it('T09 keeps the handbook window separate and checks existing feed-in contracts', () => {
  const input = { rule: 'T09', firstInjection: event(), obligationDay: '2027-01-02', notified: false } as const
  expect(observe(input)).toMatchObject({ date: '2027-01-07', window: ['2026-12-30', '2027-01-05'] })
  expect(observe({ ...input, notified: true }).status).toBe('excluded')
  expect(observe({ ...input, notified: null }).status).toBe('investigate')
})
it('T10 needs complete notice and compares actual paired dispatches to microseconds', () => {
  const input = { rule: 'T10', completeReceipt: event(), assigned: true, confirmation: 'Z04A',
    confirmed: event('2027-01-05T00:00:00Z'), notified: event('2027-01-05T01:00:00+01:00') } as const
  expect(observe(input)).toMatchObject({ date: '2027-01-07', simultaneous: true })
  expect(observe({ ...input, assigned: false }).status).toBe('investigate')
  expect(observe({ ...input, completeReceipt: null }).status).toBe('investigate')
  expect(observe({ ...input, confirmed: event('2027-01-05T00:00:00.000001Z') })).toMatchObject({ simultaneous: false, status: 'investigate' })
})
it('T15 registration day and T16 ordinary changes exclude replacements and method changes', () => {
  expect(observe({ rule: 'T15', state: 'closed', registered: event('2027-06-30T22:30:00Z') })).toMatchObject({ date: '2027-07-01', message: 'Z06F' })
  const input = { rule: 'T16', changed: event(), change: 'ordinary', reading: false, dayBasis: 'calendar', calendarProof: 'verified-calendar' } as const
  expect(observe(input)).toMatchObject({ date: '2027-01-14', message: 'Z06G' })
  expect(observe({ ...input, reading: true }).message).toBe('Z06F')
  for (const change of ['meter', 'method'] as const) expect(observe({ ...input, change }).date).toBeNull()
})
it('T23 verifies order without starting KQ6 or accepting another variant', () => {
  const input = { rule: 'T23', inquiry: 'Z01LK', request: 'Z03LK', asked: event(), submitted: event('2027-01-04T09:00:00.000002Z') } as const
  expect(observe(input).status).toBe('ordered')
  expect(observe({ ...input, submitted: event() }).status).toBe('investigate')
  expect(observe({ ...input, inquiry: 'Z01L' }).status).toBe('investigate')
})
const processCase = { rule: 'T24', request: 'Z03L', normal: true, workingDayVerified: true,
  steps: Array.from({ length: 7 }, (_, i) => ({ ...event('2027-01-0' + (i === 6 ? 5 : 4) + 'T09:00:00.000001Z'), step: 13 + i, reference: String(i) })) } as const
it('T24 compares submission through step 1.19 inclusively with no weekend pause', () => {
  expect(observe(processCase)).toMatchObject({ status: 'within', date: null })
  const steps = [...processCase.steps]
  steps[6] = { ...steps[6], at: '2027-01-05T09:00:00.000002Z' }
  expect(observe({ ...processCase, steps }).status).toBe('late')
  expect(observe({ ...processCase, steps: steps.slice(1) }).status).toBe('investigate')
  steps[4] = { ...steps[4], companyId: 'other' }
  expect(observe({ ...processCase, steps }).status).toBe('investigate')
})
it('T24 starts 31 December independently of BR24 and requires applicable normal process', () => {
  for (const patch of [{ normal: false }, { workingDayVerified: false }, { request: 'Z03LK' }] as const)
    expect(observe({ ...processCase, ...patch }).status).toBe('investigate')
  for (const [at, result] of [['2026-12-30T22:59:59Z', 'excluded'], ['2026-12-30T23:00:00Z', 'within']]) {
    expect(observe({ ...processCase, steps: processCase.steps.map(s => ({ ...s, at })) }).status).toBe(result)
  }
})

it('T10 starts monitoring on complete receipt without waiting for confirmation', () => {
  const input = { rule: 'T10', completeReceipt: event(), assigned: false, confirmation: 'Z04L',
    confirmed: null, notified: null } as const
  expect(observe(input)).toMatchObject({ date: '2027-01-07', status: 'watch' })
  expect(observe({ ...input, confirmed: event() })).toMatchObject({ date: '2027-01-07', status: 'investigate' })
  expect(observe({ ...input, confirmed: event(), notified: event('2027-01-03T10:00:00Z') }).status).toBe('investigate')
  expect(observe({ ...input, confirmed: event(), notified: event() }).simultaneous).toBe(true)
})
it('T24 holds transitional, non-monotone, invalid and missing evidence', () => {
  for (const [index, patch] of [
    [0, { at: '2026-12-30T22:59:59Z' }], [1, { at: '2027-01-03T00:00:00Z' }],
    [2, { step: 16 }], [3, { at: '2027-01-04' }], [4, { reference: '  ' }],
  ] as const) {
    const steps = processCase.steps.map((s, i) => i === index ? { ...s, ...patch } : s)
    expect(observe({ ...processCase, steps }).status).toBe('investigate')
  }
})

it('T11 observes Z05L from qualified network receipt of Z08H only', () => {
  const received = { ...event('2027-01-03T23:10:00Z'), kind: 'networkReceivedZ08H' } as const
  const input = { rule: 'T11', received, dayBasis: 'calendar', calendarProof: 'review' } as const
  expect(observe(input)).toMatchObject({ status: 'watch', date: '2027-01-07', message: 'Z05L' })
  expect(observe({ ...input, dayBasis: null }).date).toBeNull()
  expect(observe({ ...input, calendarProof: ' ' }).date).toBeNull()
  expect(observe({ ...input, received: { ...received, kind: 'smtp' } } as unknown as SwitchCase).date).toBeNull()
  expect(observe({ ...input, received: { ...received, companyId: 'other' } }).date).toBeNull()
})
it('T12 observes Z05C from original takeover start and escalates a passed deadline', () => {
  const withdrawn = { ...event('2027-01-03T22:59:59Z'), kind: 'takeoverWithdrawn' } as const
  const input = { rule: 'T12', basis, withdrawn } as const
  expect(observe(input)).toMatchObject({ status: 'watch', date: '2027-01-03', message: 'Z05C', advice: 'asSoonAsPossible' })
  expect(observe({ ...input, withdrawn: { ...withdrawn, at } })).toMatchObject({ status: 'investigate', date: '2027-01-03' })
  expect(observe({ ...input, basis: { ...basis, originalSubtype: 'LK' } }).date).toBeNull()
  expect(observe({ ...input, basis: { ...basis, li: 'other' } }).date).toBeNull()
  expect(observe({ ...input, withdrawn: { ...withdrawn, pointId: 'other' } }).date).toBeNull()
})
it('T13 separates immediate action from the 40 calendar day limit, independent of Z09 validity', () => {
  for (const kind of ['completeNotice10_5', 'userRequest'] as const) {
    const trigger = { ...event('2027-03-27T23:00:00Z'), kind }
    expect(observe({ rule: 'T13', trigger })).toMatchObject({
      status: 'watch', date: '2027-05-07', immediate: true, message: 'Z06F',
    })
    expect(observe({ rule: 'T13', trigger: { ...trigger, reference: '' } }).date).toBeNull()
    expect(observe({ rule: 'T13', trigger: { ...trigger, legalSenderId: 'other' } }).date).toBeNull()
    expect(observe({ rule: 'T13', trigger: { ...trigger, at: '2025-05-30T00:00:00Z' } }).date).toBeNull()
  }
  expect(observe({ rule: 'T13', trigger: { ...event(), kind: 'Z09Validity' } } as unknown as SwitchCase).date).toBeNull()
})

it('T16 holds the deadline without a qualified calendar basis for the change', () => {
  const change = { rule: 'T16', changed: event(), change: 'ordinary', reading: true } as const
  expect(observe({ ...change, dayBasis: null, calendarProof: 'record' })).toMatchObject({ status: 'investigate', date: null })
  expect(observe({ ...change, dayBasis: 'calendar', calendarProof: '  ' })).toMatchObject({ status: 'investigate', date: null })
})
