import { expect, it, vi } from 'vitest'
import { createUtiltsRuntimeAcks, isUtiltsBTestCaseMessage, resolveUtiltsRuntimeTestCaseCode } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { shouldUseTransactionScopedPositiveAperak, isEdielPortalUtiltsE66TgtMessage } from '@/lib/ediel/ack'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { createAckTimersForMessage } from '@/lib/ediel/sla/createAckTimers'

const io = vi.hoisted(() => ({ total: null as number | null, prepare: vi.fn(), runs: vi.fn().mockResolvedValue([]), event: vi.fn(), upsert: vi.fn(async () => ({ error: null })) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  if (table !== 'ediel_test_runs') return { upsert: io.upsert }
  const filters: Record<string, unknown> = {}
  const q = {
    select: (_: string, opts: unknown) => { expect(opts).toEqual({ count: 'exact' }); return q },
    eq: (key: string, value: string) => { filters[key] = value; return q },
    in: async (key: string, values: string[]) => {
      const data = await io.runs({ ...filters, [key]: values })
      return { data, count: io.total ?? data.length, error: null }
    },
  }
  return q
} } }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))

import { deriveEdielProcessNextAction, type EdielProcessNextAction } from '@/lib/ediel/operations/processNextAction'
import { type AckObservation, senderFollowUp, reviewZ01, exceptionalContact, withdrawalReview } from '@/lib/ediel/sla/ackFollowUp'
const start = '2026-12-04T10:00:00Z'
const checked = '2026-12-04T10:40:00Z'
const scope = { company: 'A', environment: 'test', original: 'origin', transaction: 'T', principal: '54321', counterparty: '12345' } as const
const receipt = { scope, at: '2026-12-04T10:04:00.000120Z', verified: true }
const sent = { scope, at: '2026-12-04T10:34:00.000120Z', verified: true, code: 'Z02L' }
const input = { scope, receipt, checkedAt: checked, sent, subtype: 'L' }
it.each(['L', 'LK'])('KQ6 matches Z02%s to the actual receipt even after queue delay', subtype => {
  const c = { ...input, subtype, sent: { ...sent, code: 'Z02' + subtype } }
  expect(reviewZ01(c)).toMatchObject({ status: 'on_time', dueAt: sent.at })
  expect(reviewZ01({ ...c, sent: { ...c.sent, at: '2026-12-04T10:34:00.000121Z' } }).status).toBe('late')
  expect(reviewZ01({ ...c, sent: null }).status).toBe('overdue')
  expect(reviewZ01({ ...c, sent: null, checkedAt: sent.at }).status).toBe('pending')
  expect(reviewZ01({ ...c, receipt: null })).toMatchObject({ status: 'unknown', dueAt: null })
})
it.each(Object.keys(scope))('KQ6 binds evidence to %s', key => {
  const other = { ...scope, [key]: 'other' }
  expect(reviewZ01({ ...input, sent: { ...sent, scope: other } }).status).toBe('unknown')
  expect(reviewZ01({ ...input, receipt: { ...receipt, scope: other } }).dueAt).toBeNull()
})
it.each(['CONTRL', 'Z02LK', 'APERAK', ''])('KQ6 cannot close on %s', code => {
  expect(reviewZ01({ ...input, sent: { ...sent, code } }).status).toBe('unknown')
})
it('KQ1 and KQ6 record obligations on the SLA event without claiming a send or verified receipt', async () => {
  const message = { id: 'm', company_id: 'A', message_family: 'PRODAT', message_code: 'Z01', direction: 'inbound',
    message_standard: 'edifact', message_received_at: start, created_at: checked } as EdielMessageRow
  const p = await createAckTimersForMessage({ message, actorUserId: 'actor' })
  expect(p).toMatchObject({ syntaxAction: 'Omgående Direkt', z01Response: { status: 'unknown', dueAt: null } })
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ payload: p }))
  expect(await createAckTimersForMessage({ message: { ...message, message_family: 'CONTRL' }, actorUserId: 'actor' }))
    .toMatchObject({ syntaxAction: null, z01Response: null })
})
it('a verified rejection can answer Z01 but a planned response cannot', () => {
  const negative = { ...sent, code: 'APERAK', negativeErrorVerified: true }
  expect(reviewZ01({ ...input, sent: negative }).status).toBe('on_time')
  expect(reviewZ01({ ...input, sent: { ...negative, verified: false } }).status).toBe('unknown')
  expect(reviewZ01({ ...input, sent: { ...sent, at: start } }).status).toBe('unknown')
  expect(reviewZ01({ ...input, sent: { ...sent, at: '2026-12-04T10:43:00Z' } }).status).toBe('unknown')
})
it('KQ17 compares the exchange log to verified K02 and binds KQ6 evidence to the observed incoming original before appending the event', async () => {
  const raw = "UNB+UNOC:3+67890:14+98765:14+261204:1000+I++23-DDQ-PRODAT++1++1'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+ORIGINAL+9+AB'NAD+FR+12345:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735123456789012345:::9'CCI++Z13'CAV+Z22'RFF+LI:T'UNT+9+M'UNZ+1+I'"
  const message = { id: 'origin', raw_payload: raw, company_id: 'A', environment: 'test', transaction_reference: 'T',
    message_family: 'PRODAT', message_code: 'Z01', direction: 'inbound', message_standard: 'edifact',
    message_received_at: start, created_at: checked } as EdielMessageRow
  const run = (m: EdielMessageRow) => createAckTimersForMessage({ message: m, actorUserId: 'actor', z01Evidence: input })
  expect((await run(message))?.z01Response).toMatchObject({ status: 'on_time', dueAt: sent.at })
  const log = { ...receipt, at: start }
  const compare = (exchangeLog: AckObservation) => createAckTimersForMessage({
    message, actorUserId: 'actor', z01Evidence: { ...input, exchangeLog },
  })
  expect((await compare(log))?.receiptReview).toEqual({ loggedAt: start, k02: receipt.at, differs: true })
  expect((await compare(receipt))?.receiptReview?.differs).toBe(false)
  expect((await compare({ ...log, verified: false }))?.receiptReview).toBeNull()
  expect((await compare({ ...log, at: '2027-01-01T10:00:00Z' }))?.receiptReview).toBeNull()
  expect((await compare({ ...log, scope: { ...scope, company: 'B' } }))?.receiptReview).toBeNull()
  const reason = "CCI++Z13'CAV+Z22'"
  const misplaced = raw.replace(reason, '')
  for (const raw_payload of [
    misplaced.replace('LIN+1', reason + 'LIN+1'),
    misplaced.replace("RFF+LI:T'", "RFF+LI:T'" + reason),
    raw.replace('CAV+Z22', 'CAV+L'),
  ]) {
    const result = await createAckTimersForMessage({
      message: { ...message, raw_payload }, actorUserId: 'actor', z01Evidence: { ...input, exchangeLog: log },
    })
    expect(result).toMatchObject({ z01Response: { status: 'unknown', dueAt: null }, receiptReview: null })
  }
  for (const raw_payload of [null, raw.replace('12345:160', '54321:160'), raw.replace('54321:160', '12345:160'),
    raw.replace('Z22', 'Z23'), raw.replace('LI:T', 'LI:OTHER'), raw.replace('LIN+1', "NAD+FR+12345:160:SVK'LIN+1")]) {
    expect((await run({ ...message, raw_payload }))?.z01Response?.status).toBe('unknown')
  }
  for (const patch of [{ company_id: 'B' }, { transaction_reference: 'other' }, { id: 'wrong' }, { environment: 'production' as const }]) {
    expect((await run({ ...message, ...patch }))?.z01Response).toMatchObject({ status: 'unknown', dueAt: null })
  }
})
it('KQ4 preserves ingress microseconds before internal queueing across DST and rejects ambiguous dates', async () => {
  const run = (at: string) => createAckTimersForMessage({ actorUserId: 'actor', message: {
    id: 'm', company_id: 'A', message_family: 'UTILTS_ERR', message_code: 'ERR', direction: 'inbound',
    message_standard: 'edifact', message_received_at: at, created_at: '2027-03-28T02:00:00Z',
  } as EdielMessageRow })
  expect(await run('2027-03-28T01:55:00.123456+01:00')).toMatchObject({
    contrlDueAt: '2027-03-28T01:25:00.123456Z', aperakDueAt: '2027-03-28T01:25:00.123456Z',
    warningAt: '2027-03-28T01:15:00.123456Z', criticalAt: '2027-03-28T01:20:00.123456Z',
  })
  for (const at of ['2027-02-30T00:00:00Z', '2027-03-28T02:30:00']) {
    await expect(run(at)).rejects.toThrow('ack_timer_anchor_invalid')
  }
})

const watch: EdielProcessNextAction = { version: 1, sourceMessageId: 'origin', responsibility: 'counterparty',
  blockers: [], summary: '', authorizesProviderEntry: false, automaticResendAllowed: false, cause: 'business_response_received', waitingFor: ['CONTRL'], allowedActions: ['read_source'],
  timeBasis: { anchor: 'actual_accepted_smtp_observed_at', anchorAt: start, businessDueAt: null, timerKind: 'internal_sender_watch', remoteReceiptKnown: false,
    technicalDueAt: '2026-12-04T10:30:00Z' } }
it('KQ5 KQ13 keeps an independent watch after business response with no implied contact', () => {
  for (const minute of [25, 29]) {
    expect(senderFollowUp(watch, '2026-12-04T10:' + minute + ':00Z')).toMatchObject({
      state: 'warning', contactAt: null, automaticResend: false, dueAt: '2026-12-04T10:30:00.000Z',
    })
  }
  expect(senderFollowUp(watch, checked)).toMatchObject({ state: 'follow_up', sentAt: start,
    dueAt: '2026-12-04T10:30:00.000Z', checkedAt: checked, contactAt: null, automaticResend: false })
  expect(senderFollowUp({ ...watch, waitingFor: ['Z02_or_negative_APERAK'] }, checked)).toBeNull()
  expect(senderFollowUp({ ...watch, allowedActions: [] }, checked)).toBeNull()
  expect(senderFollowUp({ ...watch, cause: 'source_context_held' }, checked)).toBeNull()
  expect(senderFollowUp({ ...watch, timeBasis: { ...watch.timeBasis, anchorAt: null } }, checked)?.state).toBe('uncertain')
  expect(senderFollowUp({ ...watch, timeBasis: { ...watch.timeBasis, technicalDueAt: checked } }, checked)?.state).toBe('uncertain')
})
it.each(['later_error', 'cannot_send_in_time'] as const)('KQ14 and KQ15 preserve the original obligation on %s', trigger => {
  expect(exceptionalContact({ scope, trigger, finding: receipt })).toMatchObject({ separateContact: true, replaceAck: false, authorizeSend: false,
    rule: trigger === 'later_error' ? 'KQ14' : 'KQ15', reviewCancellation: trigger === 'later_error' })
})
it('a finding cannot be transferred to another transaction', () => {
  expect(exceptionalContact({ scope: { ...scope, transaction: 'other' }, trigger: 'later_error', finding: receipt })).toBeNull()
})
it('KQ16 checks the actual agreement deadline independently of KQ13 and the internal clock', () => {
  const c = { scope, expiry: receipt, checkedAt: receipt.at, delivery: 'missing', prescribed: true } as const
  expect(withdrawalReview(c)).toMatchObject({ state: 'review_now', channel: 'prescribed_message', authorizeSend: false })
  expect(withdrawalReview({ ...c, delivery: 'late' })).toMatchObject({ state: 'review_now',
    authorizeSend: false, bindingContinuesWithoutTimelyWithdrawal: true })
  expect(withdrawalReview({ ...c, expiry: { ...receipt, verified: false } }).state).toBe('uncertain')
  expect(withdrawalReview({ ...c, checkedAt: '2026-12-04T10:04:00.000119Z' }).state).toBe('waiting')
  expect(withdrawalReview({ ...c, prescribed: false })).toMatchObject({ state: 'review_now', channel: 'email' })
  expect(withdrawalReview({ ...c, checkedAt: start }).state).toBe('waiting')
  expect(withdrawalReview({ ...c, delivery: 'in_time' }).state).toBe('not_applicable')
  expect(withdrawalReview({ ...c, delivery: 'unknown' }).state).toBe('uncertain')
  expect(withdrawalReview({ ...c, prescribed: null }).state).toBe('uncertain')
  expect(withdrawalReview({ ...c, expiry: null }).state).toBe('uncertain')
  expect(withdrawalReview({ ...c, scope: { ...scope, original: 'foreign' } }).state).toBe('uncertain')
})
it('KQ5 retains submillisecond precision when available', () => {
  const d = { ...watch, timeBasis: { ...watch.timeBasis, anchorAt: '2026-12-04T10:00:00.000999Z', technicalDueAt: '2026-12-04T10:30:00.000999Z' } }
  expect(senderFollowUp(d, '2026-12-04T10:25:00.000000Z')).toBeNull()
  expect(senderFollowUp(d, '2026-12-04T10:25:00.000999Z')?.state).toBe('warning')
  expect(senderFollowUp(d, '2026-12-04T10:30:00.000000Z')?.state).toBe('warning')
  expect(senderFollowUp(d, '2026-12-04T10:30:00.000999Z')).toMatchObject({ state: 'follow_up', dueAt: d.timeBasis.technicalDueAt })
})
it('keeps pending CONTRL and the separate Z14 watch after negative APERAK', () => {
  const d = deriveEdielProcessNextAction({
    companyId: 'A', access: { canRead: true, canPrepare: false, canReview: true }, evaluatedAt: checked,
    message: { company_id: 'A', environment: 'test', id: 'origin', direction: 'outbound', message_family: 'PRODAT',
      message_code: 'Z13', requires_aperak: true, aperak_status: 'failed', requires_contrl: true,
      contrl_status: 'pending', contrl_due_at: watch.timeBasis.technicalDueAt, status: 'sent' },
    expectation: { id: 'w', source_message_id: 'origin', expected_code: 'Z14', status: 'pending',
      due_at: watch.timeBasis.technicalDueAt, metadata: { anchorType: watch.timeBasis.anchor, anchorAt: start,
        timerKind: 'internal_sender_watch', remoteReceiptKnown: false, automaticResendAllowed: false,
        preparedPolicy: { guideRevision: '26-A', referenceDate: '2026-12-04' } } },
  })
  expect(d).toMatchObject({
    cause: 'technical_rejection', waitingFor: ['Z14', 'CONTRL'],
    blockers: ['application_response_rejected', 'technical_sender_watch_overdue'],
    authorizesProviderEntry: false, automaticResendAllowed: false,
  })
  for (const [at, state] of [['10:25:00.001', 'warning'], ['10:30:00.001', 'follow_up']]) {
    expect(senderFollowUp(d, '2026-12-04T' + at + 'Z')).toMatchObject({
      state, pending: ['CONTRL'], dueAt: '2026-12-04T10:30:00.000Z',
      contactAt: null, automaticResend: false,
    })
  }
  // An older projection without explicit pending status cannot prove a missing ACK.
  expect(senderFollowUp({ ...d, waitingFor: ['Z14'] }, checked)?.state).toBe('uncertain')
})
it('a millisecond-only projection holds at both ambiguous boundaries', () => {
  const d = { ...watch, timeBasis: { ...watch.timeBasis, anchorAt: '2026-12-04T10:00:00.000Z' } }
  for (const minute of [25, 30]) {
    expect(senderFollowUp(d, '2026-12-04T10:' + minute + ':00.000Z')?.state).toBe('uncertain')
  }
  expect(senderFollowUp(d, '2026-12-04T10:30:00.001Z')?.state).toBe('follow_up')
})

// R44.3 TGT 5 pp. 83–85, 90, 92–96. Transaction grouping requires a verified portal test.
function portalSource(code = 'E66', application = '23-DDQ-E66-T', count = 2): EdielMessageRow {
  const raw = EdifactEnvelopeCodec.encode({
    environment: 'test', sender: '91100', receiver: '21660', interchangeReference: 'OWN',
    applicationReference: application, acknowledgementRequest: true,
    messages: [{ messageReference: '1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A',
      businessSegments: [`BGM+${code}:${code.startsWith('S') ? 'SVK' : ''}:260+DOC+9+AB`, 'NAD+DDQ',
        ...Array.from({ length: count }, (_, n) => 'IDE+24+TX' + n)] }],
  })
  return { company_id: 'company-a', direction: 'inbound', environment: 'test', test_flag: 1, raw_payload: raw,
    message_family: 'UTILTS', message_standard: 'edifact', message_code: code, sender_ediel_id: '91100',
    receiver_ediel_id: '21660', application_reference: application } as EdielMessageRow
}

it.each([
  ['E66', '23-DDQ-E66-T', 'U2.1.8b', 2],
  ['E66', '23-DDQ-E66-S', 'U2.1.4b', 2],
  ['S03', '23-DDQ-S03-S', 'U1.3.1b', 3],
] as const)('TGT %s %s splits only the chosen variant %s', (code, app, variant, count) => {
  const sourceMessage = portalSource(code, app, count)
  const split = (testCaseCode?: string) => shouldUseTransactionScopedPositiveAperak({ sourceMessage, testCaseCode })
  expect(split(variant)).toBe(true)
  expect(split(variant.slice(0, -1))).toBe(false)
  expect(split()).toBe(false)
  expect(split('U9.9.9b')).toBe(false)
  expect(split(variant + '-copy')).toBe(false)
  expect(split(code === 'E66' ? 'U1.3.1b' : 'U2.1.8b')).toBe(false)
  expect(shouldUseTransactionScopedPositiveAperak({ sourceMessage: portalSource(code, app, 1), testCaseCode: variant })).toBe(false)
  const selected = { ...sourceMessage, parsed_payload: { selected_tgt_case_code: variant } }
  expect(shouldUseTransactionScopedPositiveAperak({ sourceMessage: selected })).toBe(true)
  expect(shouldUseTransactionScopedPositiveAperak({ sourceMessage: selected, testCaseCode: variant.slice(0, -1) })).toBe(false)
})

it('isolates the portal acknowledgement policy from production, other technical parties and unrelated text', () => {
  const source = portalSource()
  expect(isEdielPortalUtiltsE66TgtMessage(source)).toBe(true)
  const raw = source.raw_payload!
  for (const patch of [
    { environment: 'production' }, { test_flag: 0 }, { direction: 'outbound' }, { company_id: null },
    { sender_ediel_id: '12345' }, { receiver_ediel_id: '12345' }, { application_reference: '23-DGI-E66-T' },
    { raw_payload: raw.replace('91100', '12345') }, { raw_payload: raw.replace('21660', '12345') },
    { raw_payload: raw.replace('23-DDQ-E66-T', '23-DGI-E66-T') },
    { raw_payload: raw.replace('++1++1', '++1++0') },
    { raw_payload: raw.replace('BGM+E66', 'BGM+E31') }, { raw_payload: raw + raw },
  ] as Partial<EdielMessageRow>[]) {
    const sourceMessage = { ...source, ...patch, subject: '91100 U2.1.8b 23-DDQ-E66-T' }
    expect(isEdielPortalUtiltsE66TgtMessage(sourceMessage)).toBe(false)
    expect(shouldUseTransactionScopedPositiveAperak({ sourceMessage, testCaseCode: 'U2.1.8b' })).toBe(false)
  }
  expect(shouldUseTransactionScopedPositiveAperak({ sourceMessage: {
    ...source, failure_reason: 'U2.1.8b', subject: 'U2.1.8b', validation_report: { notes: 'U2.1.8b' },
    raw_payload: raw.replace('TX0', 'U2.1.8b'),
  } })).toBe(false)
})

vi.mock('@/lib/ediel/ack/prepareSourceAckDraft', () => ({ prepareSourceAckDraft: io.prepare }))

const run = { id: 'run', completed_at: null, is_stale: false, company_id: 'company-a', test_suite: 'UTILTS', environment: 'test', status: 'running', test_case_code: 'U2.1.8b' }
it('resolves only one active UTILTS case of the same company and ignores free text', async () => {
  const sourceMessage = { ...portalSource(), failure_reason: 'U2.1.8b' }
  const resolve = () => resolveUtiltsRuntimeTestCaseCode({ sourceMessage })
  for (const patch of [{ company_id: 'company-b' }, { environment: 'production' }, { status: 'passed' }, { status: 'unknown' }]) {
    io.runs.mockResolvedValue([{ ...run, ...patch }])
    expect(await resolve()).toBeNull()
  }
  io.runs.mockResolvedValue([run, { ...run, id: 'other', test_case_code: 'U2.1.8' }])
  expect(await resolve()).toBeNull()
  io.runs.mockResolvedValue([run])
  expect(await resolve()).toBe('U2.1.8B')
  expect(io.runs).toHaveBeenLastCalledWith({ company_id: 'company-a', environment: 'test', test_suite: 'UTILTS', status: ['draft', 'running'] })
})

it('rejects production or conflicting run selections even when a case was explicitly provided', async () => {
  const sourceMessage = { ...portalSource(), validation_report: { testCaseCode: 'U2.1.8' } }
  io.runs.mockClear()
  for (const message of [sourceMessage, { ...portalSource(), environment: 'production' as const }]) {
    expect(await resolveUtiltsRuntimeTestCaseCode({ sourceMessage: message, explicitTestCaseCode: 'U2.1.8b' })).toBeNull()
  }
  expect(io.runs).not.toHaveBeenCalled()
})

it.each([
  ['S02', '23-DDQ-S02-S', 'U1.2.2b'], ['E66', '23-DDQ-E66-S', 'U2.2.3b'], ['E66', '23-DDQ-E66-T', 'U2.2.4b'],
])('TGT %s %s uses %s for ERR only and binds both IDE references', async (code, app, variant) => {
  const sourceMessage = { ...portalSource(code, app), id: 'source', validation_report: { testCaseCode: variant } }
  expect(isUtiltsBTestCaseMessage(sourceMessage)).toBe(true)
  expect(shouldUseTransactionScopedPositiveAperak({ sourceMessage })).toBe(false)
  io.runs.mockResolvedValue([{ ...run, test_case_code: variant }])
  io.prepare.mockClear().mockResolvedValue({ kind: 'existing', message: { id: 'ack' } })
  await createUtiltsRuntimeAcks({ sourceMessage, actorUserId: 'user', testCaseCode: variant, ackPlan: {
    shouldSendUtiltsErr: true, utiltsErrCodes: ['E10'], utiltsErrDetails: [{ code: 'E10', referenceNumber: null, lineItemReference: null }],
  } as never })
  expect(io.prepare.mock.calls.map(([p]) => [p.ackFamily, p.ackScope, p.relatedTransactionReference, p.messageText])).toEqual([
    ['UTILTS_ERR', 'transaction', 'TX0', 'E10'], ['UTILTS_ERR', 'transaction', 'TX1', 'E10'],
  ])
})

it('creates separate APERAK drafts only with an active run for the selected case', async () => {
  const sourceMessage = { ...portalSource(), id: 'source' }
  const create = () => createUtiltsRuntimeAcks({ sourceMessage, actorUserId: 'user', testCaseCode: 'U2.1.8b',
    ackPlan: { shouldSendAperak: true, aperakOutcome: 'positive' } as never })
  io.prepare.mockClear().mockResolvedValue({ kind: 'existing', message: { id: 'ack' } })
  io.runs.mockResolvedValue([])
  await create()
  expect(io.prepare).toHaveBeenCalledTimes(1)
  io.prepare.mockClear()
  io.runs.mockResolvedValue([run])
  await create()
  expect(io.prepare.mock.calls.map(([p]) => [p.ackScope, p.relatedTransactionReference])).toEqual([
    ['transaction', 'TX0'], ['transaction', 'TX1'],
  ])
})

it.each([['S02','23-DDQ-S02-S','U1.2.1b'], ['E66','23-DDQ-E66-S','U2.2.1b']])(
  'TGT %s %s binds negative APERAK %s to its own errors in original order', async (code, app, variant) => {
    const sourceMessage = { ...portalSource(code, app), id: 'source' }
    io.runs.mockResolvedValue([{ ...run, test_case_code: variant }])
    io.prepare.mockClear().mockResolvedValue({ kind: 'existing', message: { id: 'ack' } })
    const errors = ['TX1', 'TX0'].map(referenceNumber => ({ referenceNumber, ercCode: '41', fieldCode: '512' }))
    await createUtiltsRuntimeAcks({ sourceMessage, actorUserId: 'user', testCaseCode: variant, ackPlan: {
      shouldSendAperak: true, aperakOutcome: 'negative', aperakApplicationErrors: errors,
    } as never })
    expect(io.prepare.mock.calls.map(([p]) => [p.ackScope, p.relatedTransactionReference, p.applicationErrors])).toEqual([
      ['transaction', 'TX0', [errors[1]]], ['transaction', 'TX1', [errors[0]]],
    ])
  })

it('does not infer an active run from a truncated response', async () => {
  io.runs.mockResolvedValue([run])
  io.total = 2
  try {
    expect(await resolveUtiltsRuntimeTestCaseCode({ sourceMessage: portalSource() })).toBeNull()
  } finally {
    io.total = null
  }
})

it('never recovers a rejected selection from metadata when drafting APERAK', async () => {
  const sourceMessage = { ...portalSource(), id: 'source', validation_report: { testCaseCode: run.test_case_code } }
  io.prepare.mockClear().mockResolvedValue({ kind: 'existing', message: { id: 'ack' } })
  io.runs.mockResolvedValue([run])
  const testCaseCode = await resolveUtiltsRuntimeTestCaseCode({ sourceMessage, explicitTestCaseCode: 'U2.1.8' })
  expect(testCaseCode).toBeNull()
  await createUtiltsRuntimeAcks({ sourceMessage, actorUserId: 'user', testCaseCode,
    ackPlan: { shouldSendAperak: true, aperakOutcome: 'positive' } as never })
  expect(io.prepare).toHaveBeenCalledTimes(1)
})

it('requires a unique active match for an explicit selection', async () => {
  for (const runs of [[], [{ ...run, is_stale: true }], [{ ...run, completed_at: start }], [run, { ...run, id: 'duplicate' }], [{ ...run, test_suite: 'PRODAT' }]]) {
    io.runs.mockResolvedValue(runs)
    expect(await resolveUtiltsRuntimeTestCaseCode({ sourceMessage: portalSource(), explicitTestCaseCode: run.test_case_code })).toBeNull()
  }
})

it.each([
  ['', ['E10', 'E14'], ['E10', 'E14']],
  ['TX1', ['E10', 'E14'], ['E10|E14']],
  ['TX0', ['E10'], ['E10']],
] as const)('checks ERR attribution for reference "%s" and codes %j', async (referenceNumber, utiltsErrCodes, expected) => {
  const testCaseCode = 'U2.2.3b'
  const sourceMessage = { ...portalSource('E66', '23-DDQ-E66-S'), id: 'source' }
  io.runs.mockResolvedValue([{ ...run, test_case_code: testCaseCode }])
  io.prepare.mockClear().mockResolvedValue({ kind: 'existing', message: { id: 'ack' } })
  await createUtiltsRuntimeAcks({ sourceMessage, actorUserId: 'user', testCaseCode, ackPlan: {
    shouldSendUtiltsErr: true, utiltsErrCodes, utiltsErrDetails: [
      { code: 'E10', referenceNumber, lineItemReference: 'TX0' },
      { code: 'E14', referenceNumber: 'TX1' },
    ],
  } as never })
  expect(io.prepare.mock.calls.map(([p]) => p.messageText)).toEqual(expected)
})

it.each([
  ['no run', [], false], ['one active run', [run], true],
  ['duplicate', [run, { ...run, id: 'other' }], false],
  ['stale', [{ ...run, is_stale: true }], false],
  ['already completed', [{ ...run, completed_at: start }], false],
  ['incorrect suite', [{ ...run, test_suite: 'PRODAT' }], false],
  ['foreign company', [{ ...run, company_id: 'company-b' }], false],
] as const)('admin APERAK preview binds transaction drafts only with a verified run (%s)', async (_label, runs, active) => {
  const { readFileSync } = await import('node:fs')
  const ts = await import('typescript')
  const path = 'app/admin/ediel/actions.part-3.ts'
  const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const entry = file.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === 'createAndSendRecommendedAckAction')!
  const sourceMessage = { ...portalSource(), id: 'source' }
  const createAckDraftForMessage = vi.fn<(draft: Record<string, unknown>) => Promise<{ id: string }>>().mockResolvedValue({ id: 'preview' })
  const { verifyUtiltsTestRunForAckOverride } = await import('@/lib/ediel/rulebook/utiltsAckPolicy')
  io.runs.mockClear().mockResolvedValue(runs)
  const deps = {
    requireEdielSendActionAccess: () => ({ userId: 'operator', companyId: run.company_id }),
    formString: String, parseEdielTestSuite: vi.fn(), parseEdielTestRoleCode: vi.fn(),
    requireScopedEdielMessageForAction: () => sourceMessage, listBusinessAckMessagesForSource: () => [],
    resolveTgtTestDataForAckAction: () => ({ testData: null }),
    resolveRecommendedAckForInboundMessage: () => ({ action: { ackFamily: 'APERAK', outcome: 'positive' } }),
    resolveBackendAperakDecision: () => ({ outcome: 'positive', backendRuleKeys: [] }),
    assertNoExistingAckForSource: vi.fn(), createAckDraftForMessage, verifyUtiltsTestRunForAckOverride,
    validateAckPreflight: () => ({ ok: true, issues: [] }), createEdielMessageEvent: vi.fn(),
    revalidateEdiel: vi.fn(), revalidateRelatedMessage: vi.fn(),
    ...await import('@/lib/performance/mapWithConcurrency'),
    ...await import('@/lib/ediel/ack'),
  }
  const js = ts.transpileModule(entry.getText(file).replace(/^export /, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } })
  const action = new Function(...Object.keys(deps), js.outputText + ';return createAndSendRecommendedAckAction')(...Object.values(deps))
  const form = new FormData()
  form.set('sourceMessageId', sourceMessage.id)
  form.set('testCaseCode', run.test_case_code)
  await action(form)
  expect(createAckDraftForMessage.mock.calls.map(([p]) => [p.ackScope, p.relatedTransactionReference]))
    .toEqual(active ? [['transaction', 'TX0'], ['transaction', 'TX1']] : [[undefined, undefined]])
  expect(io.runs).toHaveBeenCalledWith({ company_id: run.company_id, environment: 'test', test_suite: 'UTILTS', status: ['draft', 'running'] })
})
