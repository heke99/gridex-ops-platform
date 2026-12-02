// scenarios: EDIEL03.01 (SMTP 4xx transient), OPS-1711-54 (verified transport + local follow-up error).
// EDIEL03.01 is proven on the merged OPS-D change (migration 20261202080010). OPS-1711-54 is implemented below by migration 202612021600xx.
import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest'
vi.mock('server-only', () => ({}))
import {processEdielOutbox} from '@/lib/ediel/outbox/processEdielOutbox'
import {readEdielOutboxReconciliation} from '@/lib/ediel/outbox/readDeliveryUncertain'
import {seedNormalSwitchNativeFixture, futureNativeSupplyDate, nativeSql as sql, literal} from './helpers/ediel-normal-switch-native-fixture'
import {configureEdielSmtpEnv} from './helpers/natMailSendChain'
import {startScriptedSmtp} from './helpers/scriptedSmtp'
import {purgeMailbox, readMailbox, SMTPS} from './helpers/natMailFixture'

type Fixture = Awaited<ReturnType<typeof seedNormalSwitchNativeFixture>>
const RECIPIENT = 'recipient@example.invalid'
let scripted: Awaited<ReturnType<typeof startScriptedSmtp>>
beforeAll(async () => { scripted = await startScriptedSmtp() })
afterAll(async () => { await scripted?.close() })
beforeEach(() => { scripted.reset(); Object.assign(scripted.script, {rcpt: undefined, mailFrom: undefined, afterData: undefined}) })

const drain = (f: Fixture) => processEdielOutbox({actorUserId: f.actorUserId, companyId: f.companyId, environment: 'test', limit: 1})
const outbox = (f: Fixture) => sql<{id: string; status: string; last_error: string | null; locked_at: string | null}>(
  `SELECT to_jsonb(o) FROM public.ediel_outbox o WHERE company_id=${literal(f.companyId)} AND ediel_message_id=${literal(f.originalZ03.id)}`)
async function chain(port: number) {
  configureEdielSmtpEnv(port, (k, v) => vi.stubEnv(k, v))
  vi.stubEnv('EMAIL_PROVIDER', 'resend')
  return seedNormalSwitchNativeFixture({requestedStartDate: futureNativeSupplyDate()})
}
function injectFollowUpFailure(companyId: string) {
  sql(`CREATE OR REPLACE FUNCTION public.natmail_fail_sent_projection() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
      IF NEW.status='sent' AND NEW.company_id='${companyId}' THEN RAISE EXCEPTION 'natmail_injected_local_followup_failure' USING ERRCODE='XX001'; END IF; RETURN NEW; END $f$;
    DROP TRIGGER IF EXISTS natmail_fail_sent ON public.ediel_outbox;
    CREATE TRIGGER natmail_fail_sent BEFORE UPDATE ON public.ediel_outbox FOR EACH ROW EXECUTE FUNCTION public.natmail_fail_sent_projection(); SELECT to_jsonb(true)`)
}
const removeInjection = () => sql(`DROP TRIGGER IF EXISTS natmail_fail_sent ON public.ediel_outbox; DROP FUNCTION IF EXISTS public.natmail_fail_sent_projection(); SELECT to_jsonb(true)`)

describe('OPS-1711-54: transport verified, local follow-up failed', () => {
  it('baseline: one real copy at GreenMail, accepted journal, message sent, outbox held for reconciliation, never retried', async () => {
    await purgeMailbox(RECIPIENT, RECIPIENT).catch(() => undefined)
    const f = await chain(SMTPS)
    injectFollowUpFailure(f.companyId)
    try {
      const run = await drain(f)
      expect(run).toMatchObject({sent: 0, failed: 0, deliveryUncertain: 1})
      expect(outbox(f)).toMatchObject({status: 'delivery_uncertain', last_error: expect.stringContaining('natmail_injected_local_followup_failure')})
      expect(sql(`SELECT to_jsonb(classification) FROM gridex_ediel_transport.attempts WHERE message_id=${literal(f.originalZ03.id)}`)).toBe('accepted')
      expect(sql(`SELECT to_jsonb(status) FROM public.ediel_messages WHERE id=${literal(f.originalZ03.id)}`)).toBe('sent')
      expect((await readEdielOutboxReconciliation(f.companyId))?.rows.map(r => r.id)).toContain(outbox(f).id)
      removeInjection()
      expect((await drain(f)).results).toEqual([])
      expect(await readMailbox(RECIPIENT, RECIPIENT)).toHaveLength(1)
    } finally { removeInjection() }
  })

  it('the journal outcome names verified transport + local follow-up failure and a reconciliation task is opened once (OPS-1711-54)', async () => {
    const f = await chain(SMTPS)
    injectFollowUpFailure(f.companyId)
    try {
      await drain(f)
      const outcome = sql<string>(`SELECT to_jsonb(outcome) FROM gridex_ediel_outbox_batches.items WHERE company_id=${literal(f.companyId)}`)
      expect(outcome).toBe('transport_verified_local_followup_failed')
      expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.customer_operation_tasks WHERE company_id=${literal(f.companyId)} AND task_type='ediel_outbox_reconciliation'`)).toBe(1)
    } finally { removeInjection() }
  })
})

describe('EDIEL03.01: explicit SMTP 4xx is transient, separate from unknown outcome', () => {
  it('baseline: the journal records the explicit refusal as explicit_negative with the code and nothing was received', async () => {
    scripted.script.rcpt = '450 4.2.0 mailbox busy, try later'
    const f = await chain(scripted.port)
    await drain(f)
    expect(sql(`SELECT to_jsonb(jsonb_build_object('c',classification,'code',(provider_result->>'smtpCode')::int)) FROM gridex_ediel_transport.attempts WHERE message_id=${literal(f.originalZ03.id)}`)).toEqual({c: 'explicit_negative', code: 450})
    expect(scripted.messages).toHaveLength(0)
  })

  const refusals = (f: Fixture) => sql<Array<{smtp_code: number; retry_number: number; waiting: boolean; consumed: boolean}>>(
    `SELECT coalesce(jsonb_agg(jsonb_build_object('smtp_code',smtp_code,'retry_number',retry_number,'waiting',not_before>clock_timestamp(),'consumed',consumed_at IS NOT NULL) ORDER BY retry_number),'[]')
     FROM gridex_ediel_transport.transient_refusals_v1 WHERE message_id=${literal(f.originalZ03.id)}`)
  // The observation is immutable, so the first backoff (1 minute) is waited out for real.
  const waitUntilDue = async (f: Fixture) => { for (let i = 0; i < 40 && refusals(f)[0]?.waiting; i++) await new Promise(r => setTimeout(r, 2000)) }

  it('450 at RCPT is a scheduled transient refusal: queued with the retry wait, no early resend, one retry once due and then sent', {timeout: 150000}, async () => {
    scripted.script.rcpt = '450 4.2.0 mailbox busy, try later'
    const f = await chain(scripted.port)
    const run = await drain(f)
    expect(run.deliveryUncertain).toBe(0)
    expect(outbox(f)).toMatchObject({status: 'queued', locked_at: null, last_error: 'ediel_smtp_transient_refusal_retry_wait'})
    expect(refusals(f)).toEqual([{smtp_code: 450, retry_number: 1, waiting: true, consumed: false}])
    const contacts = scripted.stats.connections
    expect((await drain(f)).results).toEqual([]) // not yet due: the claim fence holds it
    expect(scripted.stats.connections).toBe(contacts)
    await waitUntilDue(f); scripted.script.rcpt = undefined
    expect((await drain(f)).results).toMatchObject([{status: 'sent'}])
    expect(scripted.messages).toHaveLength(1)
    expect(refusals(f)).toMatchObject([{consumed: true}])
  })

  it('451 after DATA (explicit refusal, nothing stored) is transient as well', async () => {
    scripted.script.afterData = '451 4.3.0 local error in processing'
    const f = await chain(scripted.port)
    const run = await drain(f)
    expect(run.deliveryUncertain).toBe(0)
    expect(outbox(f)).toMatchObject({status: 'queued', last_error: 'ediel_smtp_transient_refusal_retry_wait'})
    expect(refusals(f)).toMatchObject([{smtp_code: 451, retry_number: 1}])
  })

  it('a connection dropped after DATA stays delivery_uncertain and never enters the transient retry schedule', async () => {
    scripted.script.afterData = 'drop'
    const f = await chain(scripted.port)
    await drain(f)
    expect(outbox(f).status).toBe('delivery_uncertain')
    expect(refusals(f)).toEqual([])
  })
})
