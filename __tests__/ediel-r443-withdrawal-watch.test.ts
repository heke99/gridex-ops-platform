// r443: PROV.A27
// Rad 230. En osäker leverans i den riktiga sändvägen öppnar bevakningen i databasen.
// Kontakt och avtalsfrist registreras genom sidans åtgärd, och cronen prövar fristen.
// Hela GEN-schemat körs i PGlite. Bara själva SMTP-anropet och dess spärrar är ersatta.
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), ADMIN = id(10), OPERATOR = id(11), MESSAGE = id(20), OUTBOX = id(21), ATTEMPT = id(22)
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, send: vi.fn(), scope: '' as string | null }))
class Redirect extends Error {}
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Redirect(url) }, notFound: () => { throw new Error('notFound') } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: '00000000-0000-4000-8000-000000000010' }) }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: io.scope }) }))
vi.mock('@/lib/customer-operations/automationConfig', () => ({ validateAutomationUserConfig: async () => ({ ok: true, userId: '00000000-0000-4000-8000-000000000010' }) }))
// Svepet av aktörstestärenden provas i r4456-actor-test-watch*.test.ts.
vi.mock('@/lib/ediel/sla/actorTestWatch', () => ({ sweepActorTestWatch: async () => ({ opened: 0, closed: 0, failed: 0 }) }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: io.send }))
vi.mock('@/lib/ediel/transport/smtpThrottle', () => ({ takeEdielSmtpToken: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => ({ ok: true, blocker: null, fingerprint: 'f', checks: [] }) }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))

import { recordWithdrawalFactAction } from '@/app/admin/ediel/outbox/[id]/attempt/[attemptId]/actions'
import { GET } from '@/app/api/cron/ediel/ack-deadlines/route'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { advanceWithdrawalWatches, readWithdrawalWatch, readWithdrawalWatchForOutbox } from '@/lib/ediel/sla/withdrawalWatch'
import { SmtpDeliveryUncertainError } from '@/lib/ediel/transport/smtpOutcome'
import { applyForwardMigration } from './helpers/forwardMigration'

const RAW = "UNB+UNOC:3+11111:ZZ+22222:ZZ+261118:1100+X'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+X+9'UNT+3+1'UNZ+1+X'"
const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const tasks = () => rows<{ title: string; assigned_to: string | null; status: string; company_id: string }>(
  `select title, assigned_to, status, company_id from customer_operation_tasks where task_type='ediel_response_risk'`)
const originals = () => rows(`select id, raw_payload, status, updated_at from ediel_messages order by id`)
const queue = () => rows(`select id, status from ediel_outbox order by id`)
const watch = (at: string) => readWithdrawalWatch({ companyId: COMPANY, messageId: MESSAGE, checkedAt: at })

async function uncertain() {
  io.send.mockRejectedValue(new SmtpDeliveryUncertainError(new Error('SMTP_TIMEOUT'), '<x@example.test>'))
  return sendOutboxItem({ actorUserId: ADMIN, outboxItemId: OUTBOX, workerId: 'w', sendAttemptId: ATTEMPT, alreadyClaimed: true })
}
async function submit(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ outboxId: OUTBOX, attemptId: ATTEMPT, offset: '', ...values })) data.set(key, value)
  try { await recordWithdrawalFactAction(data) } catch (error) {
    if (error instanceof Redirect) return Object.fromEntries(new URL(error.message, 'https://ops.test').searchParams)
    throw error
  }
  return null
}
const now = () => vi.setSystemTime(new Date('2026-11-18T11:00:00Z'))
const deadline = { kind: 'deadline', expiresAt: '2026-11-18T12:30', agreementReference: 'EDI-avtal 2026 p. 7.5', prescribed: 'no' }
const contact = { kind: 'contact', contactedAt: '2026-11-18T11:45', counterpartyContact: 'Nätbolaget', reference: 'ärende 7', outcome: 'missing',
  channel: 'phone', confirmation: 'Filen saknas i deras system' }

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  for (const file of ['20261223310000_ediel_response_risk_notice', '20261223320000_ediel_withdrawal_watch', '20261230100000_ediel_resend_requires_proof_of_loss', '20270120571001_last_resort_area_retry']) await applyForwardMigration(io.db, file)
  await io.db.exec(`insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks');
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture')`)
  await seed(`insert into auth.users(id,email) values ('${ADMIN}','admin@example.test'),('${OPERATOR}','drift@example.test');
    insert into user_profiles(id,email,user_status) values ('${ADMIN}','admin@example.test','active'),('${OPERATOR}','drift@example.test','active');
    insert into admin_users(user_id,role,is_active) values ('${ADMIN}','super_admin',true);
    insert into companies(id,name,operations_contact) values ('${COMPANY}','A','{"email":"drift@example.test"}'),('${OTHER}','B','{}');
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values ('${COMPANY}','${OPERATOR}','active',true,now(),'operations')`)
}, 240_000)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-18T10:05:00Z') })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.scope = COMPANY
  // Försöket ligger före databasens egen klocka, som kontakttiden prövas mot.
  await seed(`delete from customer_operation_tasks; delete from ediel_manual_review_items; delete from audit_logs; delete from ediel_outbox; delete from ediel_messages;
    insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,transaction_reference,sender_ediel_id,receiver_ediel_id,rule_profile_version_id,rule_pack_checksum)
      values ('${MESSAGE}','${COMPANY}','production','outbound','edifact','PRODAT','Z03','queued','${RAW.replaceAll("'", "''")}','T1','11111','22222','${id(23)}','sum');
    insert into ediel_outbox(id,company_id,ediel_message_id,environment,status,lock_key,message_family,message_code,locked_by,locked_at,current_send_attempt_id)
      values ('${OUTBOX}','${COMPANY}','${MESSAGE}','production','sending','k','PRODAT','Z03','w','2026-11-18T10:04:00Z','${ATTEMPT}')`)
}, 30_000)
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('PROV.A27 återkallelsebevakning', () => {
  it('binder försök 1 till kontakten och avtalsfristen utan ny köpost eller ändrat original', async () => {
    const before = await originals()
    expect(await uncertain()).toEqual({ status: 'delivery_uncertain', messageId: '<x@example.test>', error: expect.any(String) })
    expect(await queue()).toEqual([{ id: OUTBOX, status: 'delivery_uncertain' }])
    expect((await watch('2026-11-18T10:06:00Z'))).toMatchObject({ attempts: [{ outboxId: OUTBOX, attemptId: ATTEMPT }], delivery: 'unknown', review: { state: 'uncertain', authorizeSend: false } })

    now()
    expect(await submit(contact)).toEqual({ status: 'ok', message: 'saved' })
    expect(await submit(deadline)).toEqual({ status: 'ok', message: 'saved' })
    // Fristen 12.30 svensk tid är 11.30 UTC. Bedömningen följer den sparade fristen.
    expect((await watch('2026-11-18T11:29:59Z'))?.review.state).toBe('waiting')
    expect((await watch('2026-11-18T11:30:00Z'))).toMatchObject({ delivery: 'missing', review: { state: 'review_now', channel: 'email', authorizeSend: false } })
    expect(await rows(`select action, actor_user_id from audit_logs where action like 'ediel_withdrawal_%' order by action`)).toEqual([
      { action: 'ediel_withdrawal_contact_recorded', actor_user_id: ADMIN }, { action: 'ediel_withdrawal_deadline_recorded', actor_user_id: ADMIN }])

    expect(await originals()).toEqual(before)
    expect(await queue()).toEqual([{ id: OUTBOX, status: 'delivery_uncertain' }])
    expect(io.send).toHaveBeenCalledOnce()
  }, 30_000)

  it('cronen aviserar den ansvariga exakt en gång när fristen har gått ut', async () => {
    vi.stubEnv('CRON_SECRET', 'secret')
    vi.stubEnv('EDIEL_CRON_SECRET', '')
    await uncertain()
    now()
    await submit(deadline)
    const cron = () => GET(new NextRequest('https://ops.test/api/cron/ediel/ack-deadlines', { headers: { authorization: 'Bearer secret' } }))
    vi.setSystemTime(new Date('2026-11-18T11:29:00Z'))
    expect(await (await cron()).json()).toMatchObject({ ok: true, withdrawals: { checked: 1, notified: 0, failed: 0 } })
    expect(await tasks()).toEqual([])
    vi.setSystemTime(new Date('2026-11-18T11:30:00Z'))
    await Promise.all([cron(), cron()])
    vi.setSystemTime(new Date('2026-11-18T11:31:00Z'))
    await cron()
    expect(await tasks()).toEqual([{ title: 'Avtalsfristen har gått ut och leveransen är okänd', assigned_to: OPERATOR, status: 'open', company_id: COMPANY }])
  }, 30_000)

  it('ett kopplat svar avgör leveransen före motpartens uppgift', async () => {
    await uncertain()
    now()
    await submit(contact)
    await submit(deadline)
    const reply = (at: string) => seed(`delete from ediel_messages where id='${id(30)}'; insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,related_message_id,message_received_at)
      values ('${id(30)}','${COMPANY}','production','inbound','edifact','CONTRL','CONTRL','received','${MESSAGE}','${at}')`)
    await reply('2026-11-18T11:30:00.000001Z')
    expect(await watch('2026-11-18T12:00:00Z')).toMatchObject({ delivery: 'late', review: { state: 'review_now' } })
    await advanceWithdrawalWatches({ now: '2026-11-18T12:00:00Z' })
    expect(await tasks()).toEqual([expect.objectContaining({ title: 'Pröva återkallelse: meddelandet togs inte emot i tid', status: 'open' })])
    await reply('2026-11-18T11:30:00Z')
    expect(await watch('2026-11-18T12:01:00Z')).toMatchObject({ delivery: 'in_time', review: { state: 'not_applicable' } })
    await advanceWithdrawalWatches({ now: '2026-11-18T12:01:00Z' })
    expect(await tasks()).toEqual([expect.objectContaining({ status: 'done' })])
  }, 30_000)

  it('stoppar ofullständiga uppgifter, fel försök, fel bolag och obehöriga', async () => {
    await uncertain()
    now()
    for (const patch of [{ ...deadline, agreementReference: '' }, { ...deadline, prescribed: '' }, { ...deadline, expiresAt: '' }, { ...contact, reference: '' },
      { ...contact, outcome: 'received' }, { ...contact, outcome: 'x' },
      { ...contact, channel: '' }, { ...contact, confirmation: '' }]) expect(await submit(patch)).toEqual({ status: 'error', message: 'withdrawal_watch_facts_invalid' })
    expect(await submit({ ...contact, contactedAt: '2026-11-18T10:00' })).toEqual({ status: 'error', message: 'withdrawal_watch_contact_before_attempt' })
    expect(await submit({ ...contact, attemptId: id(99) })).toEqual({ status: 'error', message: 'withdrawal_watch_not_found' })
    io.scope = OTHER
    expect(await readWithdrawalWatchForOutbox({ outboxId: OUTBOX, companyId: OTHER })).toBeNull()
    expect(await submit(contact)).toEqual({ status: 'error', message: 'withdrawal_watch_not_found' })
    expect((await watch('2026-11-18T11:00:00Z'))).toMatchObject({ contact: null, deadline: null })
    expect(await rows(`select bool_or(has_function_privilege(r, f, 'execute')) ok from unnest(array['anon','authenticated']) r, unnest(array[
      'gridex_record_ediel_withdrawal_fact_v1(uuid,uuid,text,jsonb,uuid)','gridex_save_ediel_withdrawal_review_v1(uuid,uuid,jsonb,timestamptz)','gridex_prepare_ediel_withdrawal_sweep_v1(integer)','gridex_ediel_withdrawal_watch_scope_v1(uuid,uuid)']) f`)).toEqual([{ ok: false }])
  }, 30_000)

  it('svepet öppnar en bevakning som saknas, men aldrig för en CONTRL', async () => {
    await uncertain()
    await seed('delete from ediel_manual_review_items')
    expect(await advanceWithdrawalWatches({ now: '2026-11-18T10:10:00Z' })).toMatchObject({ opened: 1, checked: 1, failed: 0 })
    expect(await advanceWithdrawalWatches({ now: '2026-11-18T10:11:00Z' })).toMatchObject({ opened: 0 })
    await seed(`delete from ediel_manual_review_items; update ediel_messages set message_family='CONTRL', message_code='CONTRL'; update ediel_outbox set message_family='CONTRL'`)
    expect(await advanceWithdrawalWatches({ now: '2026-11-18T10:12:00Z' })).toMatchObject({ opened: 0, checked: 0 })
  }, 30_000)
})
