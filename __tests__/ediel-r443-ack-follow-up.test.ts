import { expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { deriveEdielProcessNextAction, type EdielProcessNextAction } from '@/lib/ediel/operations/processNextAction'
import { type AckObservation, senderFollowUp, reviewZ01, exceptionalContact, withdrawalReview } from '@/lib/ediel/sla/ackFollowUp'
import { createAckTimersForMessage } from '@/lib/ediel/sla/createAckTimers'
const io = vi.hoisted(() => ({ event: vi.fn(), upsert: vi.fn(async () => ({ error: null })) }))
vi.mock("@/lib/supabase/service", () => ({ supabaseService: { from: () => ({ upsert: io.upsert }) } }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))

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
it('flags an ambiguous technical watch after negative APERAK in the actual projection', () => {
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
  expect(d.cause).toBe('technical_rejection')
  expect(senderFollowUp(d, checked)?.state).toBe('uncertain')
})
it('a millisecond-only projection holds at both ambiguous boundaries', () => {
  const d = { ...watch, timeBasis: { ...watch.timeBasis, anchorAt: '2026-12-04T10:00:00.000Z' } }
  for (const minute of [25, 30]) {
    expect(senderFollowUp(d, '2026-12-04T10:' + minute + ':00.000Z')?.state).toBe('uncertain')
  }
  expect(senderFollowUp(d, '2026-12-04T10:30:00.001Z')?.state).toBe('follow_up')
})
