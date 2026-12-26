import { expect, it } from 'vitest'
import { observeSupplyNotice, type SupplyNotice, observeSwitch, type SwitchCase, type SwitchEvent, type SwitchScope } from '@/lib/ediel/operations/switchDeadlines'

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
  steps: Array.from({ length: 7 }, (_, i) => ({ ...event('2027-01-0' + (i >= 2 ? 5 : 4) + 'T09:00:00.000001Z'), step: 13 + i, reference: String(i) })) } as const
// r4456: T24, BD-03. The 24 hours cover 1.13-1.19. A late 1.18 or 1.19 on a distant switch day is never within.
it('T24 compares submission through step 1.19 inclusively with no weekend pause', () => {
  expect(observe(processCase)).toMatchObject({ status: 'within', date: null })
  const steps = [...processCase.steps]
  steps[6] = { ...steps[6], at: '2027-01-19T09:00:00Z' }
  expect(observe({ ...processCase, steps }).status).toBe('investigate')
  expect(observe({ ...processCase, steps: processCase.steps.slice(0, 6) }).status).toBe('investigate')
  expect(observe({ ...processCase, steps: [...processCase.steps, processCase.steps[6]] }).status).toBe('investigate')
  for (const i of [2, 3]) steps[i] = { ...steps[i], at: '2027-01-05T09:00:00.000002Z' }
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

const ddq = { companyId: 'C', environment: 'test', caseId: 'case', objectId: 'point', legalPartyId: 'supplier', role: 'DDQ' } as const
const proof = <K extends string>(kind: K, stamp = at) => ({ ...ddq, kind, at: stamp, reference: 'evidence' })
const plan = proof('balanceChange', '2027-09-01T00:00:00+01:00')
const receipt = proof('networkReceivedZ09B', '2027-07-31T21:59:59Z')
function notice(input: SupplyNotice) {
  const result = observeSupplyNotice(ddq, input)
  expect(result).toMatchObject({ canSend: false, grantAccess: false, externalCode: null })
  return result
}
it('T08 separates network knowledge from the 26B move-in window and holds BRZ transitions', () => {
  const input = { rule: 'T08', trigger: proof('networkAwareUnreportedWithdrawal', '2026-07-03T10:00:00Z'),
    moveIn: proof('moveIn', '2026-07-01T10:00:00Z'), ordinary26B: true } as const
  expect(notice(input)).toMatchObject({ date: '2026-07-06', window: ['2026-07-02', '2026-07-04'], message: 'Z04A' })
  expect(notice({ ...input, ordinary26B: false }).status).toBe('held')
  expect(notice({ ...input, trigger: { ...input.trigger, at: '2027-06-30T22:00:00Z' } }).status).toBe('held')
  expect(notice({ ...input, trigger: { ...input.trigger, at: '2026-06-29T22:00:00Z' } }).status).toBe('held')
})
it('T17 uses rescission day only for Z08H', () => {
  expect(notice({ rule: 'T17', trigger: proof('rescission', '2027-01-03T23:00:00Z') }))
    .toMatchObject({ date: '2027-01-04', message: 'Z08H' })
  expect(notice({ rule: 'T17', trigger: proof('supplierTermination') } as unknown as SupplyNotice).status).toBe('held')
})
it('T18 measures actual network receipt before the preceding calendar month', () => {
  const input = { rule: 'T18', trigger: plan, ordinary: true, received: receipt } as const
  expect(notice(input)).toMatchObject({ date: '2027-07-31', status: 'observed', message: 'Z09B' })
  expect(notice({ ...input, received: { ...receipt, at: '2027-07-31T22:00:00Z' } }).status).toBe('late')
  expect(notice({ ...input, received: null, trigger: { ...plan, at: '2028-04-01T00:00:00+01:00' } }).date).toBe('2028-02-29')
  expect(notice({ ...input, ordinary: false }).status).toBe('held')
  expect(notice({ ...input, trigger: { ...plan, at } }).status).toBe('held')
  expect(notice({ ...input, received: { ...receipt, objectId: 'other' } }).status).toBe('held')
})
it('T19 separates immediate production notice from the handbook date after Z03 and Z05 review', () => {
  for (const kind of ['productionContractEntered', 'productionContractEnded'] as const) {
    const input = { rule: 'T19', trigger: proof(kind), effectiveDay: '2027-01-08', z03Z05Checked: true } as const
    expect(notice(input)).toMatchObject({ date: null, immediate: true, handbookDate: '2027-01-08', message: 'Z09D' })
    expect(notice({ ...input, z03Z05Checked: false }).status).toBe('held')
    expect(notice({ ...input, effectiveDay: '2027-02-29' }).status).toBe('held')
  }
})
it('T20 ties changed quarter-hour need to contract start and end respectively', () => {
  expect(notice({ rule: 'T20', trigger: proof('quarterNeededAtStart') })).toMatchObject({ date: '2027-01-04', message: 'Z09F' })
  expect(notice({ rule: 'T20', trigger: proof('quarterEndsAtEnd') })).toMatchObject({ date: '2027-01-04', message: 'Z09G' })
})
it('T22 distinguishes network termination and death knowledge without an invented deadline', () => {
  for (const [kind, message] of [['networkKnowsEnd', 'Z05LK'], ['networkKnowsDeath', 'Z06E'], ['supplierKnowsDeath', 'Z09E']] as const) {
    expect(notice({ rule: 'T22', trigger: proof(kind) })).toMatchObject({ date: null, message, advice: 'asSoonAsKnown' })
  }
  expect(notice({ rule: 'T22', trigger: proof('addressChange') } as unknown as SupplyNotice).status).toBe('held')
})
it('T26 requires action on supplier termination at withdrawal point without inferring Z08H', () => {
  const input = { rule: 'T26', trigger: proof('supplierTerminatesWithdrawal', '2026-12-31T23:00:00Z'), channelProof: 'verified' } as const
  expect(notice(input)).toMatchObject({ date: '2027-01-01', status: 'watch' })
  expect(notice(input).message).toBeUndefined()
  expect(notice({ ...input, channelProof: '' })).toMatchObject({ status: 'held', date: '2027-01-01', immediate: true })
  expect(notice({ ...input, channelProof: null })).toMatchObject({ status: 'held', immediate: true })
  expect(notice({ ...input, trigger: { ...input.trigger, at: '2026-12-31T22:59:59Z' } }).status).toBe('outside')
})
const original = {
  qualified: true, gridArea: 'ABC', receivedAt: '2027-08-03T10:00:00Z', initialSourceMessageId: 'evidence', pointId: 'point', meteringPointId: 'mp',
  identityAgency: '9', siteId: 'site', customerId: 'customer', legalActorId: 'supplier',
  companyId: 'C', environment: 'test', legalSenderId: 'network', legalReceiverId: 'supplier-id',
  messageCode: 'Z04', direction: 'inbound', marketStartAt: '2027-08-24T00:00:00+01:00',
} as const
it('T27 requires Z04 in the preceding month and distinguishes starts before and after the change', () => {
  const input = { rule: 'T27', trigger: proof('newSupplyZ04', '2027-08-03T10:00:00Z'), plan, start: '2027-08-24', original } as const
  expect(notice(input)).toMatchObject({ validity: '2027-09-01', f216Minute: '202709010000', date: null, message: 'Z09B' })
  expect(notice({ ...input, start: '2027-09-02', original: { ...original, marketStartAt: '2027-09-02T00:00:00+01:00' } })).toMatchObject({ validity: '2027-09-02', f216Minute: '202709020000', advice: 'asSoonAsPossible' })
  expect(notice({ ...input, start: '2027-09-01', original: { ...original, marketStartAt: '2027-09-01T00:00:00+01:00' } })).toMatchObject({ message: 'Z09B', validity: '2027-09-01', f216Minute: '202709010000' })
  expect(notice({ ...input, trigger: { ...input.trigger, at }, original: { ...original, receivedAt: at } }).status).toBe('held')
  expect(notice({ ...input, original: { ...original, receivedAt: '2027-08-03T10:00:00.000001Z' } }).status).toBe('held')
  expect(notice({ ...input, original: { ...original, initialSourceMessageId: 'later' } }).status).toBe('held')
  expect(notice({ ...input, original: { ...original, companyId: 'other' } }).status).toBe('held')
  expect(notice({ ...input, plan: { ...plan, caseId: 'other' } }).status).toBe('held')
})
it('T28 needs different BRP on Z04D and a separately verified production contract', () => {
  const productionProof = {
    status: 'authorized', eventKind: 'signed', eventId: 'signed', contractId: 'contract', contractReference: 'ref',
    contractRevision: '1', companyId: 'C', environment: 'test', legalActorId: 'supplier',
    customerId: 'customer', siteId: 'site', meteringPointId: 'mp', pointId: 'point', identityAgency: '9',
    gridArea: 'ABC', legalSenderId: 'supplier-id', legalReceiverId: 'network', brpEdielId: 'B',
    sourceReference: 'source', sourceVersion: '1', sourceDigest: 'a'.repeat(64), boundaryAt: '2027-01-02T23:00:00Z',
  } as const
  const input = { rule: 'T28', trigger: proof('receivedZ04D'), expected: 'B', start: '2027-01-03', productionProof,
    original: { ...original, receivedAt: at, subtype: 'D', reported: 'A', marketStartAt: '2027-01-03T00:00:00+01:00' } } as const
  expect(notice(input)).toMatchObject({ validity: '2027-01-03', f216Minute: '202701030000', date: null, message: 'Z09B', immediate: true })
  for (const patch of [{ reported: 'B' }, { subtype: 'L' }, { initialSourceMessageId: 'later' },
    { qualified: false }, { messageCode: 'Z05' }, { direction: 'outbound' },
    { receivedAt: '2027-01-04T09:00:00.000002Z' }, { marketStartAt: '2027-01-04T00:00:00Z' }]) {
    expect(notice({ ...input, original: { ...input.original, ...patch } } as SupplyNotice).status).toBe('held')
  }
  for (const key of Object.keys(productionProof)) {
    const value = ['contractId','contractReference','contractRevision','eventId','sourceReference','sourceVersion','gridArea'].includes(key) ? '' : 'other'
    expect(notice({ ...input, productionProof: { ...productionProof, [key]: value } }).status, key).toBe('held')
  }
  expect(notice({ ...input, productionProof: { ...productionProof, eventKind: 'ceased' } }).status).toBe('held')
  expect(notice({ ...input, productionProof: { ...productionProof, boundaryAt: '2027-01-02T23:00:00.000001Z' } }).status).toBe('held')
  expect(notice({ ...input, productionProof: 'P' } as unknown as SupplyNotice).status).toBe('held')
})
it.each(Object.keys(ddq))('supply notice holds foreign %s on the triggering event', key => {
  expect(notice({ rule: 'T17', trigger: { ...proof('rescission'), [key]: 'other' } }).status).toBe('held')
})

it('T18 rejects a fractional month boundary and an unbound network receipt', () => {
  const input = { rule: 'T18', trigger: plan, ordinary: true, received: receipt } as const
  expect(notice({ ...input, trigger: proof('balanceChange', '2027-09-01T00:00:00.000001+01:00') }).status).toBe('held')
  for (const key of Object.keys(ddq)) {
    expect(notice({ ...input, received: { ...receipt, [key]: 'other' } }).status).toBe('held')
  }
  expect(notice({ ...input, received: { ...receipt, reference: ' ' } }).status).toBe('held')
})

it('T08 holds a window crossing BRZ and earlier knowledge in the same millisecond', () => {
  const input = { rule: 'T08', trigger: proof('networkAwareUnreportedWithdrawal', '2027-06-28T10:00:00Z'),
    moveIn: proof('moveIn', '2027-06-27T10:00:00Z'), ordinary26B: true } as const
  expect(notice(input).status).toBe('held')
  expect(notice({ ...input, trigger: proof('networkAwareUnreportedWithdrawal', '2027-01-04T09:00:00Z'),
    moveIn: proof('moveIn', at) }).status).toBe('held')
})

it('T06 and T12 use the original F210 day in fixed UTC+1 during summer time', () => {
  const original = { ...basis, startAt: '2027-03-28T22:00:00Z' }
  expect(observe({ rule: 'T06', basis: original }).date).toBe('2027-03-27')
  expect(observe({ rule: 'T12', basis: original, withdrawn: {
    ...event('2027-03-28T09:00:00Z'), kind: 'takeoverWithdrawn',
  } })).toMatchObject({ date: '2027-03-27', status: 'investigate' })
  expect(observe({ rule: 'T06', basis: { ...basis, startAt: '2027-03-28T22:00:00' } }).date).toBeNull()
})

it.each(['2027-08-31T23:00:00Z', '2027-09-01T01:00:00+02:00', '2027-09-01T00:00:00+01:00'])(
  'T27 uses the day of the planned switch when the delivery starts at the same instant %s', marketStartAt => {
    const result = notice({ rule: 'T27', trigger: proof('newSupplyZ04', original.receivedAt), plan,
      start: '2027-09-01', original: { ...original, marketStartAt } })
    expect(result).toMatchObject({ message: 'Z09B', validity: '2027-09-01', f216Minute: '202709010000' })
  },
)
