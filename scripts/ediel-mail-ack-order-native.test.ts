// scenarios: E21 (technical receipt before the business answer, both orders, negative receipt as an own handler task),
// EDIEL02.04 (later/older receipts classified against the already established state), EDIEL02.05 (wrong party: no business effect).
// Full ordinary chain with no seeded state in between: the product's outbox worker sends a real Z03 over verified SMTPS to GreenMail,
// the counterparty's CONTRL/APERAK are delivered to the polled mailbox over verified SMTPS, and the product's inbound engine
// (pollEdielMailbox over verified IMAPS -> storage -> job processing -> ACK validation and status update) applies them.
import {randomUUID} from 'node:crypto'
import {describe, expect, it, vi} from 'vitest'
vi.mock('server-only', () => ({}))
import {processEdielOutbox} from '@/lib/ediel/outbox/processEdielOutbox'
import {runInboundEdielMailEngine} from '@/lib/inbound-mail/edielMailboxPoller'
import {renderContrl2Ediel2} from '@/lib/ediel/contrlEngine'
import {buildAperakDraft} from '@/lib/ediel/ack'
import {PRODAT_APERAK_APPLICATION_TEXTS} from '@/lib/ediel/prodat/prodatAperakText'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {seedNormalSwitchNativeFixture, futureNativeSupplyDate, nativeSql as sql, literal} from './helpers/ediel-normal-switch-native-fixture'
import {configureEdielSmtpEnv} from './helpers/natMailSendChain'
import {SMTPS, imapClient, purgeMailbox, seedPollMailbox} from './helpers/natMailFixture'
import type {EdielMessageRow} from '@/lib/ediel/types'

type Fixture = Awaited<ReturnType<typeof seedNormalSwitchNativeFixture>>
type Step = 'CONTRL+' | 'CONTRL-' | 'APERAK+' | 'APERAK-'

function encode(original: EdielMessageRow, family: 'CONTRL' | 'APERAK', businessSegments: string[], foreignSender?: string) {
  const envelope = EdifactEnvelopeCodec.decode(original.raw_payload!)
  return EdifactEnvelopeCodec.encode({sender: foreignSender ?? envelope.receiver!, receiver: envelope.sender!, senderQualifier: envelope.receiverQualifier,
    receiverQualifier: envelope.senderQualifier, senderSubAddress: envelope.receiverSubAddress, receiverSubAddress: envelope.senderSubAddress,
    applicationReference: envelope.applicationReference, acknowledgementRequest: false, environment: 'test',
    interchangeReference: randomUUID().replaceAll('-', '').slice(0, 14),
    messages: [{messageReference: randomUUID().replaceAll('-', '').slice(0, 14),
      messageTypeToken: family === 'CONTRL' ? 'CONTRL:2:2:UN:EDIEL2' : 'APERAK:D:96A:UN:E2SE6A', businessSegments}]})
}
function receipt(f: Fixture, step: Step, foreignSender?: string) {
  const positive = step.endsWith('+')
  if (step.startsWith('CONTRL')) return encode(f.originalZ03, 'CONTRL', renderContrl2Ediel2({source: {rawPayload: f.originalZ03.raw_payload}, outcome: positive ? 'positive' : 'negative'}).segments, foreignSender)
  const draft = buildAperakDraft({sourceMessage: {...f.originalZ03, direction: 'inbound'}, actorUserId: f.actorUserId, outcome: positive ? 'positive' : 'negative',
    ...(positive ? {} : {applicationErrors: [{ercCode: '40', fieldCode: '107', text: PRODAT_APERAK_APPLICATION_TEXTS['107'], referenceQualifier: 'Z07',
      referenceNumber: f.external, lineItemReference: f.caseReference}]})} as Parameters<typeof buildAperakDraft>[0])
  return draft.rawPayload!
}
type State = {orig: {status: string; contrl: string; aperak: string; ack: string | null}; switch: string; conflictTasks: number; anyTasks: number; inbound: Array<{fam: string; o: string | null; st: string}>}
const state = (f: Fixture) => sql<State>(`SELECT jsonb_build_object(
  'orig',(SELECT jsonb_build_object('status',status,'contrl',contrl_status,'aperak',aperak_status,'ack',ack_outcome) FROM public.ediel_messages WHERE id=${literal(f.originalZ03.id)}),
  'switch',(SELECT status FROM public.supplier_switch_requests WHERE id=${literal(f.switchId)}),
  'conflictTasks',(SELECT count(*) FROM public.customer_operation_tasks WHERE company_id=${literal(f.companyId)} AND task_type='ediel_inbound_ack_conflict' AND status='open'),
  'anyTasks',(SELECT count(*) FROM public.customer_operation_tasks WHERE company_id=${literal(f.companyId)}),
  'inbound',(SELECT coalesce(jsonb_agg(jsonb_build_object('fam',message_family,'o',ack_outcome,'st',status) ORDER BY created_at),'[]') FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND direction='inbound'))`)

async function sentChain() {
  await purgeMailbox('recipient@example.invalid', 'recipient@example.invalid').catch(() => undefined)
  configureEdielSmtpEnv(SMTPS, (k, v) => vi.stubEnv(k, v)); vi.stubEnv('EMAIL_PROVIDER', 'resend')
  const f = await seedNormalSwitchNativeFixture({requestedStartDate: futureNativeSupplyDate()})
  const run = await processEdielOutbox({actorUserId: f.actorUserId, companyId: f.companyId, environment: 'test', limit: 1})
  expect(run.results).toMatchObject([{status: 'sent', delivery: 'new_acceptance'}])
  expect(state(f).orig).toMatchObject({status: 'sent', contrl: 'pending', aperak: 'pending', ack: null})
  const inbox = seedPollMailbox(f.companyId)
  const {mailboxId, deliverRaw, edifactMail, imapClient} = inbox
  await inbox.purgeMailbox()
  // `at` places the receipt in the polled mailbox with that exact IMAP INTERNALDATE (whole seconds, RFC 3501) instead of SMTP arrival.
  // `strict` requires the engine to have processed every stored message without an auto-process error.
  // A receipt delivered after an explicitly dated one must carry a strictly later INTERNALDATE second, as on a real mailbox:
  // an explicit `at` may lie up to a few seconds ahead of the wall clock, so the next SMTP delivery waits until that second has passed.
  let latestAt = 0
  const receive = async (raw: string, opts: {at?: Date; strict?: boolean} = {}) => {
    const mail = edifactMail({messageId: `${randomUUID()}@example.invalid`, edifact: raw})
    while (Date.now() < latestAt + 1000) await new Promise(resolve => setTimeout(resolve, 50))
    if (opts.at) latestAt = Math.max(latestAt, Math.floor(opts.at.getTime() / 1000) * 1000)
    if (opts.at) {
      const client = imapClient(); await client.connect()
      try { await client.append('INBOX', mail, [], opts.at) } finally { await client.logout() }
    } else await deliverRaw(mail)
    const engine = await runInboundEdielMailEngine({companyId: f.companyId, environment: 'test', mailboxId, force: true, allowMissingMailboxConfig: true, actorUserId: f.actorUserId,
    // Proves the business chain with test-environment fixtures; the deployed test mailbox only stores and acknowledges (steg 8).
    allowTestEnvironmentBusinessEffects: true})
    expect(engine).toMatchObject({storedEmails: 1, failedJobs: 0})
    const now = state(f)
    if (engine.debug.autoProcessErrors.length > 0) console.error('[ack-order-diag]', JSON.stringify({
      autoProcessErrors: engine.debug.autoProcessErrors, recovered: engine.debug.autoProcessedEdielMessages, state: now,
      jobs: sql(`SELECT coalesce(jsonb_agg(jsonb_build_object('st',status,'step',step,'attempts',attempts_count,'err',error_message) ORDER BY created_at),'[]') FROM public.inbound_processing_jobs WHERE company_id=${literal(f.companyId)} OR mailbox_id=${literal(mailboxId)}`),
      correlations: sql(`SELECT coalesce(jsonb_agg(jsonb_build_object('fam',ack_family,'o',ack_outcome,'scope',ack_scope)),'[]') FROM gridex_ack_authority.source_correlations WHERE source_message_id=${literal(f.originalZ03.id)}`),
      scopes: sql(`SELECT coalesce(jsonb_agg(jsonb_build_object('fam',ack_family,'o',outcome,'scope',ack_scope)),'[]') FROM gridex_ack_authority.scope_outcomes WHERE source_message_id=${literal(f.originalZ03.id)}`),
    }))
    if (opts.strict) expect(engine.debug.autoProcessErrors).toEqual([])
    return now
  }
  return {f, receive}
}

// GreenMail before 2.1.15 parsed APPEND hours as hh. At noon this
// backdated the test receipt by 12 hours and correctly prevented correlation.
it('preserves IMAP INTERNALDATE across noon UTC for both F2 receipt offsets', async () => {
  const client = imapClient(`clock-${randomUUID()}@example.invalid`)
  await client.connect()
  try {
    const dates = [11, 12, 13].flatMap(hour => [0, 2].map(second => new Date(Date.UTC(2026, 11, 20, hour, 27, second))))
    for (const date of dates) {
      await client.append('INBOX', 'Subject: local clock check\r\n\r\nIMAP\r\n', [], date)
    }
    await client.mailboxOpen('INBOX', {readOnly: true})
    const messages = await client.fetchAll('1:*', {internalDate: true})
    expect(messages.map(message => message.internalDate)).toEqual(dates)
  } finally { await client.logout() }
})

describe('E21: technical receipt and business answer in both orders (positive)', () => {
  it('CONTRL then APERAK: both end positive, the first stays accepted, nothing is rolled back', async () => {
    const {f, receive} = await sentChain()
    expect(await receive(receipt(f, 'CONTRL+'))).toMatchObject({orig: {status: 'sent', aperak: 'pending', ack: 'positive'}})
    const end = await receive(receipt(f, 'APERAK+'))
    expect(end).toMatchObject({orig: {ack: 'positive'}, switch: 'prepared', anyTasks: 0})
    // deterministic: both positive receipts answered -> the ACK authority acknowledges the original, in either arrival order
    expect(end.orig.status).toBe('acknowledged')
    expect(['accepted', 'received']).toContain(end.orig.contrl); expect(['accepted', 'received']).toContain(end.orig.aperak)
    expect(end.inbound.map(m => m.st)).toEqual(['validated', 'validated'])
  })

  it('APERAK then CONTRL: the later positive technical receipt does not roll the business answer back', async () => {
    const {f, receive} = await sentChain()
    expect(await receive(receipt(f, 'APERAK+'))).toMatchObject({orig: {contrl: 'pending', ack: 'positive'}})
    const end = await receive(receipt(f, 'CONTRL+'))
    expect(end).toMatchObject({orig: {ack: 'positive'}, switch: 'prepared', anyTasks: 0})
    // deterministic: both positive receipts answered -> the ACK authority acknowledges the original, in either arrival order
    expect(end.orig.status).toBe('acknowledged')
    expect(['accepted', 'received']).toContain(end.orig.contrl); expect(['accepted', 'received']).toContain(end.orig.aperak)
    expect(end.inbound.map(m => m.st)).toEqual(['validated', 'validated'])
  })
})

describe('EDIEL02.04 / E21: later receipts are classified against the established state', () => {
  it('a positive CONTRL after a rejecting APERAK keeps the rejection and opens exactly one handler task', async () => {
    const {f, receive} = await sentChain()
    expect(await receive(receipt(f, 'APERAK-'))).toMatchObject({orig: {ack: 'negative', aperak: 'rejected'}, switch: 'rejected', conflictTasks: 0})
    const end = await receive(receipt(f, 'CONTRL+'))
    expect(end).toMatchObject({orig: {ack: 'negative', aperak: 'rejected'}, switch: 'rejected', conflictTasks: 1})
    expect(['accepted', 'received']).toContain(end.orig.contrl)
  })

  it('a rejecting APERAK after a positive CONTRL rejects the request and keeps the positive technical receipt', async () => {
    const {f, receive} = await sentChain()
    await receive(receipt(f, 'CONTRL+'))
    const end = await receive(receipt(f, 'APERAK-'))
    expect(end).toMatchObject({orig: {ack: 'negative', aperak: 'rejected'}, switch: 'rejected'})
    expect(['accepted', 'received']).toContain(end.orig.contrl)
  })

  it('a negative CONTRL after a positive APERAK opens an own handler task (F1)', async () => {
    const {f, receive} = await sentChain()
    await receive(receipt(f, 'APERAK+'), {strict: true})
    const end = await receive(receipt(f, 'CONTRL-'), {strict: true})
    expect(end).toMatchObject({orig: {status: 'failed', contrl: 'failed', ack: 'negative'}, switch: 'failed'})
    expect(end.anyTasks).toBeGreaterThan(0)
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.customer_operation_tasks WHERE company_id=${literal(f.companyId)} AND task_type='ediel_negative_contrl' AND status='open'`)).toBe(1)
  })

  // A negative CONTRL is a whole-source rejection by the ACK authority: the original and the request end failed (same terminal
  // state as F1). A later positive APERAK is an outcome conflict and never flips the rejection. The receipt's IMAP INTERNALDATE has
  // whole-second precision; whether it falls in the same second as the send or a later one must not change the outcome.
  const sentMs = (f: Fixture) => Date.parse(sql<string>(`SELECT to_jsonb(message_sent_at) FROM public.ediel_messages WHERE id=${literal(f.originalZ03.id)}`))
  const negativeContrlThenPositiveAperak = async (receivedAt: (sent: number) => Date | undefined) => {
    const {f, receive} = await sentChain()
    const first = await receive(receipt(f, 'CONTRL-'), {at: receivedAt(sentMs(f)), strict: true})
    expect(first).toMatchObject({orig: {status: 'failed', contrl: 'failed', ack: 'negative'}, switch: 'failed', conflictTasks: 0})
    const end = await receive(receipt(f, 'APERAK+'), {strict: true})
    expect(end).toMatchObject({orig: {status: 'failed', contrl: 'failed', ack: 'negative'}, switch: 'failed', conflictTasks: 1})
    return end
  }
  it('a positive APERAK after a negative CONTRL opens a conflict task and does not flip the rejected original to a positive outcome (F2)', async () => {
    await negativeContrlThenPositiveAperak(() => undefined)
  })
  it('F2 is the same when the negative CONTRL is received within the same INTERNALDATE second as the send', async () => {
    await negativeContrlThenPositiveAperak(sent => new Date(Math.floor(sent / 1000) * 1000))
  })
  it('F2 is the same when the negative CONTRL is received in a later INTERNALDATE second than the send', async () => {
    await negativeContrlThenPositiveAperak(sent => new Date(Math.floor(sent / 1000) * 1000 + 2000))
  })
})

describe('EDIEL02.05 receipt from the wrong party', () => {
  it('a CONTRL whose sender is not the addressed counterparty gets no business effect on the sent original or request', async () => {
    const {f, receive} = await sentChain()
    const before = state(f)
    const foreign = receipt(f, 'CONTRL+', '99999')
    const after = await receive(foreign)
    expect(after.orig).toEqual(before.orig)
    expect(after.switch).toBe(before.switch)
    // G2-D-TENANT-ACK-OMBUD: a receipt that does not qualify against a sent original is bound to no tenant (never by
    // UNB receiver or mailbox). The physical mail is kept for handler review, unattributed, and never applied.
    expect(after.inbound).toEqual([])
    const interchange = EdifactEnvelopeCodec.decode(foreign).interchangeReference
    expect(sql(`SELECT jsonb_build_object('st',processing_status,'ms',match_status,'company',company_id) FROM public.inbound_email_messages WHERE interchange_reference=${literal(interchange)}`))
      .toEqual({st: 'manual_review', ms: 'unassigned', company: null})
  })
})
