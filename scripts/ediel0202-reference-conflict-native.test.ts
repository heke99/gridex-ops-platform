// scenario: EDIEL02.02 (conflict-signal half; the originals half is in ediel-mail-poller-native.test.ts)
// Owned native stack only (PostgreSQL + GreenMail over verified TLS, run through scripts/native-stack/run-native.sh).
// The product sends a real Z03 (processEdielOutbox). The grid owner then delivers two physical mails with different
// RFC Message-IDs, the same sender and the same interchange reference, but changed EDIFACT (a positive CONTRL, then a
// negative CONTRL under the same UNB reference). The ordinary engine (runInboundEdielMailEngine) polls, stores and processes.
import {randomUUID} from 'node:crypto'
import {expect, it, vi} from 'vitest'
vi.mock('server-only', () => ({}))
import {processEdielOutbox} from '@/lib/ediel/outbox/processEdielOutbox'
import {runInboundEdielMailEngine} from '@/lib/inbound-mail/edielMailboxPoller'
import {renderContrl2Ediel2} from '@/lib/ediel/contrlEngine'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {seedNormalSwitchNativeFixture, futureNativeSupplyDate, nativeSql as sql, literal} from './helpers/ediel-normal-switch-native-fixture'
import {configureEdielSmtpEnv} from './helpers/natMailSendChain'
import {SMTPS, purgeMailbox, seedPollMailbox, sha256} from './helpers/natMailFixture'
import type {EdielMessageRow} from '@/lib/ediel/types'

function contrl(original: EdielMessageRow, positive: boolean, interchangeReference: string, messageReference: string) {
  const envelope = EdifactEnvelopeCodec.decode(original.raw_payload!)
  return EdifactEnvelopeCodec.encode({sender: envelope.receiver!, receiver: envelope.sender!, senderQualifier: envelope.receiverQualifier,
    receiverQualifier: envelope.senderQualifier, senderSubAddress: envelope.receiverSubAddress, receiverSubAddress: envelope.senderSubAddress,
    applicationReference: envelope.applicationReference, acknowledgementRequest: false, environment: 'test', interchangeReference,
    messages: [{messageReference, messageTypeToken: 'CONTRL:2:2:UN:EDIEL2',
      businessSegments: renderContrl2Ediel2({source: {rawPayload: original.raw_payload}, outcome: positive ? 'positive' : 'negative'}).segments}]})
}

it('EDIEL02.02 keeps both physical originals and raises one visible reference-conflict signal without a new effect on the first', async () => {
  await purgeMailbox('recipient@example.invalid', 'recipient@example.invalid').catch(() => undefined)
  configureEdielSmtpEnv(SMTPS, (k, v) => vi.stubEnv(k, v)); vi.stubEnv('EMAIL_PROVIDER', 'resend')
  const f = await seedNormalSwitchNativeFixture({requestedStartDate: futureNativeSupplyDate()})
  const sent = await processEdielOutbox({actorUserId: f.actorUserId, companyId: f.companyId, environment: 'test', limit: 1})
  expect(sent.results).toMatchObject([{status: 'sent', delivery: 'new_acceptance'}])
  const inbox = seedPollMailbox(f.companyId)
  const {mailboxId, deliverRaw, edifactMail} = inbox
  await inbox.purgeMailbox()
  const engine = () => runInboundEdielMailEngine({companyId: f.companyId, environment: 'test', mailboxId, force: true, allowMissingMailboxConfig: true, actorUserId: f.actorUserId,
    // Proves the business chain with test-environment fixtures; the deployed test mailbox only stores and acknowledges (steg 8).
    allowTestEnvironmentBusinessEffects: true})
  const state = () => sql<{orig: Record<string, unknown>; sw: string; inboundEdiel: Array<{id: string; sha: string}>}>(`SELECT jsonb_build_object(
    'orig',(SELECT jsonb_build_object('status',status,'contrl',contrl_status,'aperak',aperak_status,'ack',ack_outcome) FROM public.ediel_messages WHERE id=${literal(f.originalZ03.id)}),
    'sw',(SELECT status FROM public.supplier_switch_requests WHERE id=${literal(f.switchId)}),
    'inboundEdiel',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'sha',encode(sha256(convert_to(raw_payload,'UTF8')),'hex')) ORDER BY created_at),'[]') FROM public.ediel_messages WHERE company_id=${literal(f.companyId)} AND direction='inbound'))`)

  const ref = `CF${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`
  const first = contrl(f.originalZ03, true, ref, 'M1')
  const changed = contrl(f.originalZ03, false, ref, 'M1')
  expect(sha256(first)).not.toBe(sha256(changed))

  await deliverRaw(edifactMail({messageId: `${randomUUID()}@example.invalid`, edifact: first}))
  expect(await engine()).toMatchObject({storedEmails: 1, failedJobs: 0})
  const afterFirst = state()
  expect(afterFirst.orig).toMatchObject({ack: 'positive'})
  expect(afterFirst.inboundEdiel).toHaveLength(1)
  expect(afterFirst.inboundEdiel[0].sha).toBe(sha256(first))

  await deliverRaw(edifactMail({messageId: `${randomUUID()}@example.invalid`, edifact: changed}))
  expect(await engine()).toMatchObject({storedEmails: 1, failedJobs: 0})
  const afterSecond = state()

  // Both physical originals are retained with their own bytes, same sender and interchange.
  const mails = sql<Array<{sha: string; ic: string; st: string; ms: string | null}>>(`SELECT coalesce(jsonb_agg(jsonb_build_object('sha',encode(sha256(convert_to(raw_edifact_payload,'UTF8')),'hex'),'ic',interchange_reference,'st',processing_status,'ms',match_status) ORDER BY created_at),'[]') FROM public.inbound_email_messages WHERE company_id=${literal(f.companyId)}`)
  expect(mails.map(m => m.sha)).toEqual([sha256(first), sha256(changed)])
  expect(mails.map(m => m.ic)).toEqual([ref, ref])
  // The later changed original is held for review, not processed as a new business answer.
  expect(mails[1].st).toBe('manual_review')

  // No new business effect on the earlier original or on the request.
  expect(afterSecond.orig).toEqual(afterFirst.orig)
  expect(afterSecond.sw).toBe(afterFirst.sw)
  expect(afterSecond.inboundEdiel).toEqual(afterFirst.inboundEdiel)

  // One visible, tenant-scoped conflict signal for the handler: the ACK identity guard (canonicalInboundAckStatusUpdater)
  // classifies the changed original as ack_identity_conflict and opens exactly one open task bound to the second mail.
  const secondMailId = sql<string>(`SELECT to_jsonb(id) FROM public.inbound_email_messages WHERE company_id=${literal(f.companyId)} AND interchange_reference=${literal(ref)} ORDER BY created_at DESC LIMIT 1`)
  expect(mails[1].ms).toBe('ack_identity_conflict')
  const tasks = sql<Array<{type: string; title: string; status: string; company: string; mail: string | null}>>(`SELECT coalesce(jsonb_agg(jsonb_build_object('type',task_type,'title',title,'status',status,'company',company_id,'mail',metadata->>'inboundEmailMessageId')),'[]')
    FROM public.customer_operation_tasks WHERE company_id=${literal(f.companyId)}`)
  expect(tasks).toEqual([{type: 'ediel_inbound_ack_conflict', title: 'Motstridigt CONTRL kräver manuell granskning', status: 'open', company: f.companyId, mail: secondMailId}])
  // Re-running the engine adds no second signal and still no effect.
  await engine()
  expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.customer_operation_tasks WHERE company_id=${literal(f.companyId)}`)).toBe(1)
  expect(state()).toEqual(afterSecond)
})
