// scenarios: EDIEL03.02, EDIEL03.03, EDIEL03.04, OPS-1811-18, OPS-1711-54 (EDIEL03.01 and the 4xx-after-DATA variant are in
// ediel-mail-smtp-semantics-native.test.ts: they depend on the OPS-D transport/outbox change).
// Real local PostgreSQL + GoTrue/PostgREST gateway, the product's own outbox worker, claim RPCs, transport journal and nodemailer
// transport over verified TLS. Success paths go to the owned GreenMail (SMTPS) and are read back over verified IMAPS. Explicit
// 5xx replies and a connection that ends after DATA come from a scriptable loopback SMTPS server on the same local CA.
// The chain is the product's normal-switch Z03 original (real owners, real queued outbox row); no SMTP result is faked.
import {randomUUID} from 'node:crypto'
import PostalMime from 'postal-mime'
import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest'
vi.mock('server-only', () => ({}))
import {processEdielOutbox} from '@/lib/ediel/outbox/processEdielOutbox'
import {claimEdielOutboxItemsWithProgress} from '@/lib/ediel/outbox/claimOutboxItems'
import {openEdielOutboxBatch} from '@/lib/ediel/outbox/batchJournal'
import {readEdielOutboxReconciliation} from '@/lib/ediel/outbox/readDeliveryUncertain'
import {seedNormalSwitchNativeFixture, futureNativeSupplyDate, nativeSql as sql, literal} from './helpers/ediel-normal-switch-native-fixture'
import {configureEdielSmtpEnv} from './helpers/natMailSendChain'
import {startScriptedSmtp} from './helpers/scriptedSmtp'
import {purgeMailbox, readMailbox, sha256, SMTPS} from './helpers/natMailFixture'

type Fixture = Awaited<ReturnType<typeof seedNormalSwitchNativeFixture>>
const RECIPIENT = 'recipient@example.invalid'
let scripted: Awaited<ReturnType<typeof startScriptedSmtp>>
beforeAll(async () => { scripted = await startScriptedSmtp() })
afterAll(async () => { await scripted?.close() })
beforeEach(() => { scripted.reset(); Object.assign(scripted.script, {rcpt: undefined, mailFrom: undefined, afterData: undefined}) })

const one = <T = unknown>(statement: string) => sql<T>(statement)
const outbox = (f: Fixture) => one<{id: string; status: string; last_error: string | null; attempts: number; current_send_attempt_id: string | null; locked_by: string | null}>(
  `SELECT to_jsonb(o) FROM public.ediel_outbox o WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(f.originalZ03.id)}`)
const attempts = (f: Fixture) => one<Array<{classification: string; entered: boolean; code: number | null}>>(
  `SELECT coalesce(jsonb_agg(jsonb_build_object('classification',classification,'entered',entered_at IS NOT NULL,'code',(provider_result->>'smtpCode')::int) ORDER BY created_at),'[]')
   FROM gridex_ediel_transport.attempts WHERE company_id=${literal(f.companyId)} AND message_id=${literal(f.originalZ03.id)}`)
const drain = (f: Fixture) => processEdielOutbox({actorUserId: f.actorUserId, companyId: f.companyId, environment: 'test', limit: 1})
async function chain(port: number) {
  configureEdielSmtpEnv(port, (k, v) => vi.stubEnv(k, v))
  vi.stubEnv('EMAIL_PROVIDER', 'resend')
  return seedNormalSwitchNativeFixture({requestedStartDate: futureNativeSupplyDate()})
}

describe('EDIEL03 sender against local TLS mail infrastructure', () => {
  it('delivers the exact original over verified SMTPS to GreenMail: one copy, hash of the received EDIFACT equals the stored original', async () => {
    await purgeMailbox(RECIPIENT, RECIPIENT).catch(() => undefined)
    const f = await chain(SMTPS)
    const run = await drain(f)
    expect(run.results).toMatchObject([{status: 'sent', delivery: 'new_acceptance'}])
    expect(run).toMatchObject({sent: 1, failed: 0, deliveryUncertain: 0})
    expect(outbox(f)).toMatchObject({status: 'sent', last_error: null})
    expect(attempts(f)).toMatchObject([{classification: 'accepted', entered: true}])
    const received = await readMailbox(RECIPIENT, RECIPIENT)
    expect(received).toHaveLength(1)
    const mime = await PostalMime.parse(received[0].source)
    const parts = [...mime.attachments.map(a => Buffer.from(a.content as ArrayBuffer).toString('utf8')), mime.text ?? '']
    const wire = parts.find(p => p.includes("UNH+")) ?? ''
    expect(sha256(wire.trim())).toBe(sha256(f.originalZ03.raw_payload!.trim()))
    // a second drain has nothing to send and creates no second copy
    expect((await drain(f)).results).toEqual([])
    expect(await readMailbox(RECIPIENT, RECIPIENT)).toHaveLength(1)
  })

  it('EDIEL03.02: explicit SMTP 550 is a verified permanent refusal: failed, journal explicit_negative with the code, no retry, distinct from uncertain', async () => {
    scripted.script.rcpt = '550 5.1.1 no such user'
    const f = await chain(scripted.port)
    const run = await drain(f)
    expect(run).toMatchObject({failed: 1, deliveryUncertain: 0, sent: 0})
    expect(run.results).toMatchObject([{status: 'failed', error: expect.stringContaining('550')}])
    expect(outbox(f)).toMatchObject({status: 'failed', last_error: expect.stringContaining('550')})
    expect(attempts(f)).toEqual([{classification: 'explicit_negative', entered: true, code: 550}])
    expect(scripted.messages).toHaveLength(0)
    const before = scripted.stats.rcptAttempts
    expect((await drain(f)).results).toEqual([])
    expect(scripted.stats.rcptAttempts).toBe(before)
    expect(one<string>(`SELECT to_jsonb(status) FROM public.ediel_messages WHERE id=${literal(f.originalZ03.id)}`)).not.toMatch(/^(sent|provider_accepted|delivered)$/)
  })

  it('EDIEL03.03: the receiver stores DATA but the connection ends before the final reply: delivery_uncertain, journal unknown, never retried automatically', async () => {
    scripted.script.afterData = 'drop'
    const f = await chain(scripted.port)
    const run = await drain(f)
    expect(run).toMatchObject({deliveryUncertain: 1, sent: 0, failed: 0})
    expect(outbox(f)).toMatchObject({status: 'delivery_uncertain', locked_by: null})
    expect(attempts(f)).toMatchObject([{classification: 'unknown', entered: true}])
    expect(scripted.messages).toHaveLength(1) // the receiver really holds exactly one copy
    expect(sha256(scripted.messages[0].raw.toString('utf8'))).toMatch(/^[0-9a-f]{64}$/)
    const connections = scripted.stats.connections
    for (let i = 0; i < 2; i++) expect(await drain(f)).toMatchObject({claimed: 0, sent: 0, stoppedBy: 'queue_empty'})
    expect(scripted.stats.connections).toBe(connections)
    expect(scripted.messages).toHaveLength(1)
    const reconciliation = await readEdielOutboxReconciliation(f.companyId)
    expect(reconciliation?.rows.map(r => r.id)).toContain(outbox(f).id)
  })

  it('EDIEL03.04 / OPS-1811-18: an expired claim before any transport entry is returned to a safe retake and sent exactly once', async () => {
    await purgeMailbox(RECIPIENT, RECIPIENT).catch(() => undefined)
    const f = await chain(SMTPS)
    const id = outbox(f).id
    // The ordinary worker claim: an open batch run whose claim is recorded with no dispatch note (the worker died right after the claim).
    const journal = await openEdielOutboxBatch({actorUserId: f.actorUserId, companyId: f.companyId, environment: 'test'})
    const claimed = await claimEdielOutboxItemsWithProgress({workerId: `crashed-${randomUUID()}`, companyId: f.companyId, environment: 'test', limit: 1, batchRunId: journal.runId})
    expect(claimed.items.map(i => i.id)).toEqual([id])
    expect(outbox(f).status).toBe('sending')
    expect(attempts(f)).toEqual([]) // verified unsent: no journal entry exists
    expect(one<number>(`WITH a AS(UPDATE gridex_ediel_outbox_batches.items SET started_at=started_at-interval '11 minutes' WHERE outbox_id=${literal(id)} AND dispatch_started_at IS NULL RETURNING started_at),
      u AS(UPDATE public.ediel_outbox o SET locked_at=a.started_at FROM a WHERE o.id=${literal(id)} AND o.status='sending' RETURNING 1) SELECT to_jsonb(count(*)) FROM u`)).toBe(1)
    const run = await drain(f)
    expect(run).toMatchObject({sent: 1, staleDeliveryUncertain: 0})
    expect(run.results).toMatchObject([{status: 'sent'}])
    expect(outbox(f)).toMatchObject({status: 'sent'})
    expect(await readMailbox(RECIPIENT, RECIPIENT)).toHaveLength(1)
  })

  it('EDIEL03.04 / OPS-1811-18: an expired claim whose transport attempt had been entered is never sent again blindly', async () => {
    scripted.script.afterData = 'drop'
    const f = await chain(scripted.port)
    await drain(f) // entered attempt, connection lost: delivery_uncertain
    const id = outbox(f).id
    expect(scripted.messages).toHaveLength(1)
    // simulate the worker dying before it could record the outcome: the row is still `sending` with an old lease
    sql(`UPDATE public.ediel_outbox SET status='sending',locked_by='crashed-worker',locked_at=clock_timestamp()-interval '11 minutes' WHERE id=${literal(id)}; SELECT to_jsonb(true)`)
    scripted.script.afterData = undefined
    const run = await drain(f)
    expect(run.sent).toBe(0)
    expect(outbox(f).status).toBe('delivery_uncertain')
    expect(scripted.messages).toHaveLength(1) // no second transmission
    expect(run.staleDeliveryUncertain + run.deliveryUncertain).toBeGreaterThanOrEqual(1)
  })
})
