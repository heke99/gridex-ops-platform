import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { prepareManualMailReview } from './helpers/manualMailReview'

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite, platform: true, send: vi.fn(), failAfterSend: false,
  beforeWrite: vi.fn(), beforeRequestWrite: vi.fn(), beforeSiteWrite: vi.fn(), beforeCustomerWrite: vi.fn(),
  restriction: vi.fn(), failReviewRead: false, failedReads: 0, currentContact: null as string | null,
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db, {
  fault: ({ kind, target }) => {
    if (io.failReviewRead && kind === 'select' && target === 'tenant_email_outbox') throw new Error('review_read_failed')
    if (io.failedReads && kind === 'select' && target === 'manual_email_outbox') {
      io.failedReads--
      throw new Error('readback_unavailable')
    }
    if (kind === 'update' && ['tenant_email_outbox', 'manual_email_outbox'].includes(target)) io.beforeWrite(target)
    if (kind === 'update' && target === 'grid_owner_information_requests') io.beforeRequestWrite()
    if (kind === 'update' && target === 'customer_sites') io.beforeSiteWrite()
    if (kind === 'update' && target === 'customers') io.beforeCustomerWrite()
    if (io.failAfterSend && kind === 'update' && target === 'manual_email_outbox') {
      io.failAfterSend = false
      throw new Error('simulated_receipt_write_failure')
    }
  },
}) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: actor } } }) },
}) }))
vi.mock('@/lib/email/providers', () => ({ getEmailProvider: () => ({ sendEmail: io.send }) }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => {} }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/gdpr/restriction', () => ({ isOutboundItemProcessingRestricted: io.restriction }))
vi.mock('@/lib/email/manualOperationsMailbox', () => ({
  resolveManualMailboxEnvironment: () => io.currentContact ? 'production' : 'test', isEdielReservedSender: async () => false,
  resolveManualOperationsMailbox: async () => ({ fromEmail: 'sender@example.invalid', replyToEmail: null }),
}))
vi.mock('@/lib/customer-operations/manualGridOwnerSendGuards', async original => ({
  ...await original<object>(),
  findGridOwnerManualContact: async () => ({ email: io.currentContact ?? 'grid@example.invalid', contactChannelId: id(91) }),
}))
vi.mock('@/lib/customer-operations/requestMissingFacilityInformationCore', () => ({
  resolveManualRecipient: () => ({ selected_to_email: 'grid@example.invalid', resolution_mode: 'synthetic', environment: 'test' }),
}))
vi.mock('@/lib/ediel/calendar/marketCalendar', () => ({
  addBusinessDays: async (start: Date, count: number) => new Date(start.getTime() + count * 86_400_000),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageAccess: async () => ({ userId: actor, email: 'operator@example.invalid' }),
  isPlatformAdminContext: () => io.platform,
  requirePlatformAdminActionAccess: async () => { if (!io.platform) throw new Error('Forbidden') },
  requirePlatformAdminAccess: async () => { if (!io.platform) throw new Error('Forbidden') },
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: io.platform ? null : company }) }))
vi.mock('@/lib/launch/readiness', () => ({ safeCount: async () => 0, humanizeLaunchError: () => '' }))
vi.mock('@/lib/ops/reconciliation', () => ({ runProductionConsistencyChecks: async () => ({ checks: [], criticalCount: 0, warningCount: 0 }) }))
vi.mock('@/lib/ops/health', () => ({ getOpsHealth: async () => ({ rows: [] }) }))
vi.mock('@/lib/ops/contractHealth', () => ({ readContractHealth: async () => [0, 0] }))
vi.mock('@/app/admin/system-health/automationAccountPanel', () => ({ automationAccountPanel: async () => null }))
vi.mock('@/app/admin/system-health/internalJobPanel', () => ({ internalJobPanel: async () => null }))

import SystemHealthPage from '@/app/admin/system-health/page'
import { requeueUncertainEmailAction as requeue } from '@/app/admin/system-health/actions'
import { ResendEmailProvider } from '@/lib/email/providers/resendProvider'
import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'
import { processResendWebhookEvent } from '@/lib/email/resendWebhookEvents'
import { runManualGridOwnerFollowUpWatchdog as schedule } from '@/lib/customer-operations/manualGridOwnerFollowUps'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = id(1), other = id(2), actor = id(3), customer = id(4), log = id(5)
const ids = { tenant: id(6), manual: id(7) }
const requestId = id(9)
type Kind = keyof typeof ids
const time = '2026-10-01T10:00:00Z'

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await applyForwardMigration(io.db, '20270120679071_email_review_attempt')
  await prepareServiceRole(io.db)
  await prepareManualMailReview(io.db)
  await insertMigrationReferenceRows(io.db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  await insertMigrationReferenceRows(io.db, ['gridex_ediel_retention.record_class_catalog'], file => file.startsWith('20261001012305_'))
  await io.db.exec(`set request.jwt.claims='{"role":"service_role"}';
    set session_replication_role=replica;
    insert into auth.users(id) values ('${actor}');
    insert into user_profiles(id,user_status) values ('${actor}','active');
    insert into admin_users(user_id,role) values ('${actor}','platform_admin');
    insert into companies(id,name,status) values ('${company}','A','active'), ('${other}','B','active');
    insert into customers(id,company_id,status) values ('${customer}','${company}','active');
    insert into communication_logs(id,company_id,customer_id,event_key,recipient_email,provider,metadata)
      values ('${log}','${company}','${customer}','customer_notice','test@example.invalid','resend','{"company_email_revision":"${ids.tenant}"}');
    set session_replication_role=origin;`)
}, 300_000)
afterAll(async () => { await io.db?.close() })

beforeEach(async () => {
  io.platform = true
  io.currentContact = null
  io.send.mockReset()
  io.failAfterSend = false
  io.beforeWrite.mockReset()
  io.beforeRequestWrite.mockReset()
  io.beforeSiteWrite.mockReset()
  io.beforeCustomerWrite.mockReset()
  io.restriction.mockReset().mockResolvedValue(false)
  io.failReviewRead = false
  io.failedReads = 0
  await io.db.exec(`set session_replication_role=replica;
    delete from gridex_case_confirmation.withdrawal_provider_acceptances where outbox_id='${ids.tenant}';
    delete from gridex_case_confirmation.withdrawal_provider_entries where outbox_id='${ids.tenant}';
    delete from tenant_email_outbox where id='${ids.tenant}';
    delete from manual_email_outbox where id='${ids.manual}' or request_id='${requestId}';
    delete from communication_log_events where provider_event_id like 'review-%';
    delete from gridex_facility_diagnostics.request_diagnostics where request_id='${requestId}';
    delete from grid_owner_information_requests where id='${requestId}';
    insert into tenant_email_outbox(id,company_id,customer_id,communication_log_id,email_type,to_email,subject,html_body,status)
      values ('${ids.tenant}','${company}','${customer}','${log}','customer_notice','test@example.invalid','Test','Test','queued');
    insert into manual_email_outbox(id,company_id,to_email,subject,idempotency_key,status,recipient_resolution)
      values ('${ids.manual}','${company}','grid@example.invalid','Test','manual-test','queued','{"content_version":"secure-link/1"}');
    set session_replication_role=origin;`)
})

async function reviewForm(kind: Kind) {
  const html = renderToStaticMarkup(await SystemHealthPage())
  const form = html.match(/<form\b[\s\S]*?<\/form>/g)?.find(item => item.includes(ids[kind]))
  if (!form) throw new Error('Missing review form ' + kind)
  const data = new FormData()
  for (const [, name, value] of form.matchAll(/<input\b[^>]* name="([^"]*)" value="([^"]*)"/g)) data.set(name, value)
  expect(data.get('outbox_kind')).toBe(kind)
  return data
}

async function uncertain(kind: Kind, at = time) {
  const table = kind + '_email_outbox'
  await io.db.query(`update ${table} set status=$1 where id=$2`, [kind === 'manual' ? 'sending' : 'processing', ids[kind]])
  await io.db.query(`update ${table} set status='delivery_uncertain', delivery_uncertain_at=$1, updated_at=$1,
    ${kind === 'manual' ? "delivery_status='delivery_uncertain'," : ''} provider_message_id='saved-receipt'
    where id=$2`, [at, ids[kind]])
}

const snapshot = async (kind: Kind) => (await io.db.query(`select * from ${kind}_email_outbox where id=$1`, [ids[kind]])).rows[0]
const logRows = async () => (await io.db.query('select * from communication_logs where id=$1', [log])).rows
const approvals = async (kind: Kind) => (await io.db.query(`select id from audit_logs where action='email_delivery_uncertain_requeued'
  and entity_id=$1 and actor_user_id=$2`, [ids[kind], actor])).rows.length

for (const kind of ['tenant', 'manual'] as const) {
  it('allows a new review of a legacy ' + kind + ' row without a timestamp or attempt ID', async () => {
    await io.db.exec(`set session_replication_role=replica;
      update ${kind}_email_outbox set status='delivery_uncertain', delivery_uncertain_at=null,
        last_error='unclassified private@example.invalid',provider_message_id='legacy-receipt' where id='${ids[kind]}';
      set session_replication_role=origin;`)
    const old = await reviewForm(kind)
    old.delete('reviewed_email_attempt_id')
    await expect(requeue(old)).rejects.toThrow(/granska/)
    await requeue(await reviewForm(kind))
    const updated = await snapshot(kind)
    expect(updated).toMatchObject({ status: 'queued', provider_message_id: 'legacy-receipt' })
    expect(JSON.stringify(updated)).not.toContain('private@example.invalid')
  })

  it('rejects ' + kind + ' approval for another company or without platform access', async () => {
    await uncertain(kind)
    const before = await snapshot(kind)
    const foreign = await reviewForm(kind)
    foreign.set('company_id', other)
    await expect(requeue(foreign)).rejects.toThrow()
    const correct = await reviewForm(kind)
    io.platform = false
    await expect(requeue(correct)).rejects.toThrow('Forbidden')
    expect(renderToStaticMarkup(await SystemHealthPage())).not.toContain('Köa om efter granskning')
    expect(await snapshot(kind)).toEqual(before)
  })

  it('compares the reviewed ' + kind + ' version in the write even with unchanged timestamps', async () => {
    await uncertain(kind)
    const reviewed = await reviewForm(kind)
    const count = await approvals(kind)
    const commit = io.db.transaction.bind(io.db)
    io.beforeWrite.mockImplementationOnce(() => {
      vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
        await io.db.query(`update ${kind}_email_outbox set last_error='new outcome',provider_message_id='later-receipt'
          where id=$1 and status='delivery_uncertain'`, [ids[kind]])
        return commit(callback)
      })
    })
    try {
      await expect(requeue(reviewed)).rejects.toThrow()
      expect(await approvals(kind)).toBe(count)
      expect(await snapshot(kind)).toMatchObject({
        status: 'delivery_uncertain', provider_message_id: 'later-receipt', last_error: 'new outcome',
      })
    } finally { vi.restoreAllMocks() }
  })

  it.each([time, '2026-10-01T11:00:00Z'])('rejects old ' + kind + ' approval for another attempt at %s', async at => {
    const before = await logRows()
    const count = await approvals(kind)
    await uncertain(kind)
    const stale = await reviewForm(kind)
    expect(stale.get('reviewed_email_attempt_id')).toMatch(/^[a-f0-9-]{36}$/)
    await requeue(await reviewForm(kind))
    await uncertain(kind, at)
    const current = await snapshot(kind)
    await expect(requeue(stale)).rejects.toThrow()
    expect(await snapshot(kind)).toEqual(current)
    const forms = await Promise.all([reviewForm(kind), reviewForm(kind)])
    expect(forms[0].get('reviewed_email_attempt_id')).not.toBe(stale.get('reviewed_email_attempt_id'))
    const decisions = await Promise.allSettled(forms.map(form => requeue(form)))
    expect(decisions.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(await approvals(kind)).toBe(count + 2)
    expect(await snapshot(kind)).toMatchObject({ status: 'queued', provider_message_id: 'saved-receipt' })
    expect(await logRows()).toEqual(before)
    expect(io.send).not.toHaveBeenCalled()
  })
}

it('offers no stale decision on a version read failure', async () => {
  await uncertain('tenant')
  io.failReviewRead = true
  const html = renderToStaticMarkup(await SystemHealthPage())
  expect(html).toContain('Det aktuella transportförsöket kunde inte läsas')
  expect(html).not.toContain('Köa om efter granskning')
})

const evidence = async (kind: Kind, messageId: string) => (await io.db.query(`
  select old_values->>'provider_message_id' receipt,old_values->>'last_error' error,
    old_values->>'last_error_code' code,old_values->>'delivery_uncertain_at' uncertain_at
  from audit_logs where company_id=$1 and entity_id=$2 and old_values->>'provider_message_id'=$3
    and old_values->>'status'='delivery_uncertain' and new_values->>'status'='queued'`,
[company, ids[kind], messageId])).rows

it('preserves the manual receipt if the provider accepted before a local failure and a new send follows a fresh review', async () => {
  await io.db.query(`update manual_email_outbox set external_delivery=true, actual_recipient_email=to_email,
    from_email='sender@example.invalid' where id=$1`, [ids.manual])
  await uncertain('manual')
  const stale = await reviewForm('manual')
  await requeue(await reviewForm('manual'))
  io.send.mockImplementationOnce(async () => {
    io.failAfterSend = true
    return { providerMessageId: 'manual-accepted' }
  }).mockResolvedValueOnce({ providerMessageId: 'manual-retry' })
  const tick = () => processManualEmailOutbox({ companyId: company })
  expect(await tick()).toMatchObject({ deliveryUncertain: 1 })
  const before = await snapshot('manual')
  expect(before).toMatchObject({ status: 'delivery_uncertain', provider_message_id: 'manual-accepted',
    last_error: expect.stringContaining('simulated_receipt_write_failure'), last_error_code: 'delivery_uncertain' })
  const [decision] = await Promise.allSettled([requeue(stale)])
  const after = await snapshot('manual')
  if (decision.status === 'rejected') await requeue(await reviewForm('manual'))
  expect(await tick()).toMatchObject({ sent: 1 })
  expect(await snapshot('manual')).toMatchObject({ status: 'sent', provider_message_id: 'manual-retry', attempts: 2 })
  expect(await evidence('manual', 'manual-accepted')).toEqual([])
  const updated = await snapshot('manual') as { reviewed_delivery_attempts: unknown[] }
  expect(updated.reviewed_delivery_attempts).toMatchObject([
    { provider_message_id: 'saved-receipt' },
    { provider_message_id: 'manual-accepted', last_error_code: 'delivery_uncertain',
      failure_reason: 'delivery_uncertain_after_provider_acceptance', delivery_uncertain_at: expect.any(String) },
  ])
  expect(JSON.stringify(updated.reviewed_delivery_attempts)).not.toMatch(/simulated_receipt_write_failure|@|Test/)
  expect({ stale: decision.status, after }).toEqual({ stale: 'rejected', after: before })
})

it('keeps the existing tenant audit trail on a new, valid approval', async () => {
  await uncertain('tenant')
  await io.db.query(`update tenant_email_outbox set provider_message_id='tenant-accepted',last_error='synthetic_store_failure',
    failure_reason='delivery_uncertain_after_provider_send' where id=$1`, [ids.tenant])
  await requeue(await reviewForm('tenant'))
  expect(await evidence('tenant', 'tenant-accepted')).toEqual([
    { receipt: 'tenant-accepted', error: 'synthetic_store_failure', code: null, uncertain_at: expect.any(String) },
  ])
})

it('preserves the separate withdrawal review, including a late acceptance', async () => {
  const markUncertain = () => io.db.query(`update tenant_email_outbox set email_type='withdrawal_received',
    status='delivery_uncertain', delivery_uncertain_at=$1 where id=$2`, [time, ids.tenant])
  await markUncertain()
  const first = await reviewForm('tenant')
  expect(first.get('reviewed_withdrawal_attempt_id')).toMatch(/^[a-f0-9-]{36}$/)
  expect(first.has('reviewed_email_attempt_id')).toBe(false)
  await requeue(first)
  expect(await snapshot('tenant')).toMatchObject({ status: 'queued' })
  await markUncertain()
  const next = await reviewForm('tenant')
  expect(next.get('reviewed_withdrawal_attempt_id')).not.toBe(first.get('reviewed_withdrawal_attempt_id'))
  await expect(requeue(first)).rejects.toThrow(/ändrats/)
  await io.db.query(`insert into gridex_case_confirmation.withdrawal_provider_entries
    (company_id,outbox_id,lock_token,customer_id) values ($1,$2,$3,$4)`, [company, ids.tenant, id(8), customer])
  await io.db.query(`insert into gridex_case_confirmation.withdrawal_provider_acceptances
    (company_id,outbox_id,lock_token,provider_message_id) values ($1,$2,$3,'accepted-withdrawal')`, [company, ids.tenant, id(8)])
  await expect(requeue(next)).rejects.toThrow(/redan accepterat/)
  const html = renderToStaticMarkup(await SystemHealthPage())
  expect(html).toContain('Leverantören har tagit emot ångerbekräftelsen')
  expect(html).not.toContain('Köa om efter granskning')
  expect(await snapshot('tenant')).toMatchObject({ status: 'delivery_uncertain', delivery_review_id: null })
  expect((await io.db.query('select provider_message_id from gridex_case_confirmation.withdrawal_provider_acceptances')).rows)
    .toEqual([{ provider_message_id: 'accepted-withdrawal' }])
})

async function prepareManualDispatch() {
  await io.db.exec(`set session_replication_role=replica;
    insert into grid_owner_information_requests(id,company_id,status,requires_poa,channel)
      values ('${requestId}','${company}','manual_email_queued',false,'manual_email');
    update manual_email_outbox set request_id='${requestId}', external_delivery=true,
      actual_recipient_email=to_email, next_attempt_at=now()-interval '1 minute',from_email='sender@example.invalid'
      where id='${ids.manual}';
    set session_replication_role=origin;`)
}
const requestState = async () => (await io.db.query('select * from grid_owner_information_requests where id=$1', [requestId])).rows[0]
const tick = () => processManualEmailOutbox({ companyId: company })
const notice = (type: string, receipt = 'saved-receipt') =>
  processResendWebhookEvent({ type, created_at: time, data: { email_id: receipt } } as never,
    { id: 'review-' + type, timestamp: '1', signature: 'v1,x' })

it.each(['email.failed', 'email.bounced', 'email.delivered', 'email.complained', 'email.suppressed', 'email.delivery_delayed'])(
  'an older %s cannot modify the replacement receipt or its linked request', async type => {
    await prepareManualDispatch()
    await uncertain('manual')
    const form = await reviewForm('manual')
    const commit = io.db.transaction.bind(io.db)
    io.send.mockResolvedValueOnce({ providerMessageId: 'new-receipt' })
    let sent, waiting
    io.beforeWrite.mockImplementationOnce(() => {
      vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
        await requeue(form)
        expect(await tick()).toMatchObject({ sent: 1 })
        sent = await snapshot('manual')
        waiting = await requestState()
        return commit(callback)
      })
    })
    try {
      await notice(type)
      expect(sent).toMatchObject({ status: 'sent', provider_message_id: 'new-receipt', delivery_status: 'sent',
        reviewed_delivery_attempts: [{ provider_message_id: 'saved-receipt' }] })
      expect(waiting).toMatchObject({ status: 'waiting_manual_response', metadata: { manual_email_provider_message_id: 'new-receipt' } })
      expect(await snapshot('manual')).toEqual(sent)
      expect(await requestState()).toEqual(waiting)
      expect(io.send).toHaveBeenCalledTimes(1)
      expect((await io.db.query('select provider_message_id from communication_log_events')).rows)
        .toEqual([{ provider_message_id: 'saved-receipt' }])
    } finally { vi.restoreAllMocks() }
  })

it.each(['before', 'queued', 'sending'])('keeps a failure received %s for the same provider receipt until it is sent', async phase => {
  await prepareManualDispatch()
  await uncertain('manual')
  if (phase === 'before') await notice('email.failed')
  await requeue(await reviewForm('manual'))
  if (phase === 'queued') await notice('email.failed')
  io.send.mockImplementationOnce(async () => {
    if (phase === 'sending') await notice('email.failed')
    return { providerMessageId: 'saved-receipt' }
  })
  expect(await tick()).toMatchObject({ sent: 1 })
  expect(await snapshot('manual')).toMatchObject({ status: 'sent', delivery_status: 'failed', provider_message_id: 'saved-receipt' })
  expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed' })
  expect((await io.db.query('select processed_at is not null processed from communication_log_events')).rows).toEqual([{ processed: true }])
  expect(io.send).toHaveBeenCalledTimes(1)
})

it.each(['two_errors', 'lost_sent_reply', 'lost_sent_with_reads', 'lost_uncertain_reply'])('saves an acceptance without sending again (%s)', async mode => {
  await prepareManualDispatch()
  await uncertain('manual')
  await requeue(await reviewForm('manual'))
  const commit = io.db.transaction.bind(io.db)
  const reject = () => { throw new Error('brief_write_failure') }
  const lost = () => {
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      await commit(callback)
      throw new Error('lost_write_reply')
    })
  }
  io.send.mockImplementationOnce(async () => {
    if (mode === 'lost_sent_with_reads') io.failedReads = 2
    if (mode.startsWith('lost_sent')) io.beforeWrite.mockImplementationOnce(lost)
    else io.beforeWrite.mockImplementationOnce(reject).mockImplementationOnce(mode === 'two_errors' ? reject : lost)
    return { providerMessageId: 'accepted-despite-errors' }
  })
  try {
    const result = await tick()
    const sent = mode.startsWith('lost_sent')
    expect(await snapshot('manual')).toMatchObject({
      status: sent ? 'sent' : 'delivery_uncertain', provider_message_id: 'accepted-despite-errors', attempts: 1,
      reviewed_delivery_attempts: [{ provider_message_id: 'saved-receipt' }],
    })
    expect(result).toMatchObject({ sent: sent ? 1 : 0, deliveryUncertain: sent ? 0 : 1, failed: 0 })
    expect(result.errors.join(' ')).not.toMatch(/claim_lost|delivery-uncertain-update/)
    expect(await requestState()).toMatchObject({ status: sent ? 'waiting_manual_response' : 'needs_review' })
    expect(await tick()).toMatchObject({ scanned: 0 })
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it.each(['before', 'between', 'follow-up'])('does not reopen an updated request (%s)', async mode => {
  await prepareManualDispatch()
  io.send.mockResolvedValueOnce({ providerMessageId: 'saved-receipt' })
  expect(await tick()).toMatchObject({ sent: 1 })
  const next = mode === 'follow-up'
    ? { last_follow_up_outbox_id: id(42), last_follow_up_provider_message_id: 'reminder' }
    : { manual_email_outbox_id: ids.manual, manual_email_provider_message_id: 'new-receipt' }
  const replace = () => io.db.query(`update grid_owner_information_requests set metadata=metadata || $1::jsonb
    where id=$2`, [JSON.stringify(next), requestId])
  const commit = io.db.transaction.bind(io.db)
  if (mode === 'between') {
    io.beforeRequestWrite.mockImplementationOnce(() => {
      vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
        await replace()
        return commit(callback)
      })
    })
  } else await replace()
  try {
    await notice('email.failed')
    expect(await snapshot('manual')).toMatchObject({ status: 'sent', delivery_status: 'failed' })
    expect(await requestState()).toMatchObject({ status: 'waiting_manual_response', metadata: next })
  } finally { vi.restoreAllMocks() }
})

it.each(['other-worker', 'under-a-minute'])('rechecks the reservation immediately before transport (%s)', async mode => {
  await prepareManualDispatch()
  io.restriction.mockImplementationOnce(async () => {
    await io.db.query(mode === 'other-worker'
      ? 'update manual_email_outbox set locked_by=\'different-worker\' where id=$1'
      : 'update manual_email_outbox set locked_at=now()-interval \'14 minutes 1 second\' where id=$1', [ids.manual])
    return false
  })
  expect(await tick()).toMatchObject({ skipped: 1, failed: 0 })
  expect(io.send).not.toHaveBeenCalled()
  expect(await snapshot('manual')).toMatchObject({ status: 'sending', attempts: 0 })
  expect(await requestState()).toMatchObject({ status: 'manual_email_queued' })
})

it('keeps the previous receipt and makes a persistent outage visible without changing the request or sending again', async () => {
  await prepareManualDispatch()
  await uncertain('manual')
  await requeue(await reviewForm('manual'))
  io.send.mockImplementationOnce(async () => {
    io.beforeWrite.mockImplementation(() => { throw new Error('persistent_outage') })
    return { providerMessageId: 'accepted-during-outage' }
  })
  const result = await tick()
  expect(result).toMatchObject({ deliveryUncertain: 1, sent: 0, failed: 0 })
  expect(result.errors.join(' ')).toContain('delivery-uncertain-update')
  expect(await snapshot('manual')).toMatchObject({ status: 'sending', provider_message_id: 'saved-receipt',
    reviewed_delivery_attempts: [{ provider_message_id: 'saved-receipt' }] })
  expect(await requestState()).toMatchObject({ status: 'manual_email_queued' })
  io.beforeWrite.mockReset()
  expect(await tick()).toMatchObject({ scanned: 0 })
  expect(io.send).toHaveBeenCalledTimes(1)
})

it('cannot flag a replacement dispatch while reporting an earlier uncertain acceptance', async () => {
  await prepareManualDispatch()
  const commit = io.db.transaction.bind(io.db)
  let replacement
  io.send.mockImplementationOnce(async () => {
    io.failAfterSend = true
    io.beforeRequestWrite.mockImplementationOnce(() => {
      vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
        await requeue(await reviewForm('manual'))
        expect(await tick()).toMatchObject({ sent: 1 })
        replacement = await requestState()
        return commit(callback)
      })
    })
    return { providerMessageId: 'earlier-acceptance' }
  }).mockResolvedValueOnce({ providerMessageId: 'replacement-acceptance' })
  try {
    expect(await tick()).toMatchObject({ deliveryUncertain: 1 })
    expect(replacement).toMatchObject({ status: 'waiting_manual_response',
      metadata: { manual_email_provider_message_id: 'replacement-acceptance' } })
    expect(await requestState()).toEqual(replacement)
    expect(await snapshot('manual')).toMatchObject({ status: 'sent', provider_message_id: 'replacement-acceptance',
      reviewed_delivery_attempts: [{ provider_message_id: 'earlier-acceptance' }] })
    expect(io.send).toHaveBeenCalledTimes(2)
  } finally { vi.restoreAllMocks() }
})

it.each(['before', 'after'])('handles a current failure %s a new direct dispatch replaces an older reminder on the request', async phase => {
  await prepareManualDispatch()
  await io.db.query(`update grid_owner_information_requests set metadata=$1::jsonb where id=$2`,
    [JSON.stringify({ last_follow_up_outbox_id: id(42), last_follow_up_provider_message_id: 'reminder',
      last_follow_up_sent_at: '2000-01-01T10:00:00Z' }), requestId])
  const commit = io.db.transaction.bind(io.db)
  if (phase === 'before') {
    io.beforeRequestWrite.mockImplementationOnce(() => {
      vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
        await notice('email.failed')
        return commit(callback)
      })
    })
  }
  io.send.mockResolvedValueOnce({ providerMessageId: 'saved-receipt' })
  try {
    expect(await tick()).toMatchObject({ sent: 1 })
    if (phase === 'after') await notice('email.failed')
    expect(await snapshot('manual')).toMatchObject({ status: 'sent', delivery_status: 'failed' })
    expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed',
      metadata: { manual_email_provider_message_id: 'saved-receipt', last_follow_up_provider_message_id: 'reminder' } })
    expect((await io.db.query('select processed_at is not null processed from communication_log_events')).rows).toEqual([{ processed: true }])
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

const linkedSite = id(205)
async function prepareSiteDispatch() {
  await prepareManualDispatch()
  const owner = id(206)
  await io.db.exec(`set session_replication_role=replica;
    delete from customer_sites where id='${linkedSite}';
    delete from grid_owners where id='${owner}';
    insert into grid_owners(id,company_id,name,owner_code)
      values ('${owner}','${company}','Synthetic owner','SYN');
    insert into customer_sites(id,company_id,customer_id,site_name,status,grid_owner_id,grid_area_code,resolution_status)
      values ('${linkedSite}','${company}','${customer}','Synthetic','active','${owner}','ABC','grid_area_master_validated');
    update grid_owner_information_requests set customer_id='${customer}',customer_site_id='${linkedSite}',grid_owner_id='${owner}'
      where id='${requestId}';
    set session_replication_role=origin;`)
}

const linkedState = async () => (await io.db.query(`select s.next_action, s.facility_data_status,
  c.latest_customer_action, c.updated_at from customer_sites s join customers c on c.id=s.customer_id and c.company_id=s.company_id
  where s.id=$1`, [linkedSite])).rows[0]

async function prepareAddressChange() {
  await prepareSiteDispatch()
  await io.db.query(`update customer_sites set address_hash='before' where company_id=$1 and id=$2`, [company, linkedSite])
  await io.db.query(`update grid_owner_information_requests set request_type='facility_identifier_lookup',site_address_hash='before'
    where company_id=$1 and id=$2`, [company, requestId])
}

const changeAddress = () => io.db.query(`select public.gridex_commit_customer_site_address(
  $1,$2,$3,'Test 2','12345','Test','SE',null,null,'Test 2','after','manual_intake',null)`, [company, customer, linkedSite])

it('does not claim a real contact in preview when the route changes after scanning', async () => {
  await prepareAddressChange()
  io.beforeWrite.mockImplementationOnce(() => {}) // stale-claim sweep before the queue scan
  interruptWrite(io.beforeWrite, () => io.db.query(`update manual_email_outbox
    set recipient_resolution='{"content_version":"secure-link/1","resolution_mode":"real_grid_owner_contact"}' where id=$1`, [ids.manual]))
  try {
    expect(await tick()).toMatchObject({ scanned: 1, claimed: 0, sent: 0 })
    expect(await snapshot('manual')).toMatchObject({ status: 'queued', locked_by: null })
    expect(io.send).not.toHaveBeenCalled()
  } finally { vi.restoreAllMocks() }
})

it.each(['sent', 'same id', 'address change', 'uncertain then reviewed'])(
  'retains a receipt on a manual retry queued before review history existed (%s)', async mode => {
    await prepareAddressChange()
    // The old approval changed status, leaving the receipt on the queue row.
    // The review migration leaves these already queued rows untouched.
    await io.db.query(`update manual_email_outbox set provider_message_id='legacy-receipt',
      delivery_status='queued', attempts=1 where id=$1`, [ids.manual])
    await io.db.query("update grid_owner_information_requests set status='needs_review' where id=$1", [requestId])
    const receipt = mode === 'same id' ? 'legacy-receipt' : 'new-acceptance'
    io.send.mockImplementationOnce(async () => {
      if (mode === 'address change') await changeAddress()
      if (mode === 'uncertain then reviewed') io.failAfterSend = true
      return { providerMessageId: receipt }
    })
    io.beforeWrite.mockImplementationOnce(() => {}) // stale-claim sweep before the queue scan
    interruptWrite(io.beforeWrite, () => io.db.query(`update manual_email_outbox
      set recipient_resolution='{"content_version":"secure-link/1","selected_to_email":"grid@example.invalid","source":"after_scan"}' where id=$1`, [ids.manual]))
    try {
      const retry = mode === 'uncertain then reviewed'
      expect(await tick()).toMatchObject(retry ? { deliveryUncertain: 1 } : { sent: 1 })
      const initial = await snapshot('manual')
      expect(initial).toMatchObject({
        status: retry ? 'delivery_uncertain' : 'sent', provider_message_id: receipt, attempts: 2,
        reviewed_delivery_attempts: null, recipient_resolution: { source: 'after_scan', selected_to_email: 'grid@example.invalid' },
      })
      expect(JSON.stringify(initial).split('legacy-receipt')).toHaveLength(2)
      if (retry) {
        await requeue(await reviewForm('manual'))
        io.send.mockResolvedValueOnce({ providerMessageId: 'approved-acceptance' })
        expect(await tick()).toMatchObject({ sent: 1 })
        const latest = await snapshot('manual')
        expect(latest).toMatchObject({ provider_message_id: 'approved-acceptance', attempts: 3,
          reviewed_delivery_attempts: [{ provider_message_id: receipt }],
          recipient_resolution: { legacy_provider_message_ids: ['legacy-receipt'] } })
        expect(JSON.stringify(latest).split(receipt)).toHaveLength(2)
      }
      if (receipt !== 'legacy-receipt') {
        const current = await snapshot('manual'), decision = await requestState()
        await notice('email.bounced', 'legacy-receipt')
        expect(await snapshot('manual')).toEqual(current)
        expect(await requestState()).toEqual(decision)
      }
      expect(io.send).toHaveBeenCalledTimes(retry ? 2 : 1)
    } finally { vi.restoreAllMocks() }
  })

it('does not send if the address changes before transport', async () => {
  await prepareAddressChange()
  io.restriction.mockImplementationOnce(async () => { await changeAddress(); return false })
  expect(await tick()).toMatchObject({ sent: 0, skipped: 1 })
  expect(io.send).not.toHaveBeenCalled()
  expect(await snapshot('manual')).toMatchObject({ status: 'failed', provider_message_id: null })
  expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'site_address_changed' })
})

it('keeps a newer outbox version if it changes during address recovery', async () => {
  await prepareAddressChange()
  let latest: unknown
  io.send.mockImplementationOnce(async () => {
    await changeAddress()
    io.beforeWrite.mockImplementationOnce(() => {})
    interruptWrite(io.beforeWrite, async () => {
      await io.db.query("update manual_email_outbox set updated_at=updated_at+interval '1 second' where id=$1", [ids.manual])
      latest = await snapshot('manual')
    })
    return { providerMessageId: 'old-receipt' }
  })
  try {
    expect(await tick()).toMatchObject({ sent: 0, deliveryUncertain: 1 })
    expect(latest).toBeDefined()
    expect(await snapshot('manual')).toEqual(latest)
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it('a late bounce on an address-invalidated acceptance cannot affect another active dispatch', async () => {
  await prepareAddressChange()
  io.send.mockImplementationOnce(async () => {
    await changeAddress()
    return { providerMessageId: 'obsolete-receipt' }
  })
  expect(await tick()).toMatchObject({ sent: 1 })
  await io.db.query(`update grid_owner_information_requests set status='manual_email_queued',
    dispatch_status='queued',last_error_code=null,updated_at=clock_timestamp() where id=$1`, [requestId])
  const active = await requestState()
  expect(await notice('email.bounced', 'obsolete-receipt')).toMatchObject({ tracked: true })
  expect(await snapshot('manual')).toMatchObject({ delivery_status: 'bounced', provider_message_id: 'obsolete-receipt' })
  expect(await requestState()).toEqual(active)
})

it('keeps the new dispatch and customer decision when the site returns to its former address', async () => {
  await prepareAddressChange()
  io.send.mockImplementationOnce(async () => {
    await changeAddress()
    return { providerMessageId: 'earlier-acceptance' }
  }).mockResolvedValueOnce({ providerMessageId: 'later-acceptance' })
  expect(await tick()).toMatchObject({ sent: 1 })
  const later = id(208)
  await io.db.exec(`select public.gridex_commit_customer_site_address('${company}','${customer}','${linkedSite}',
    'Test 1','12345','Test','SE',null,null,'Test 1','before','manual_intake',null);
    -- Fixture for completed grid area verification after the second change.
    set session_replication_role=replica;
    update customer_sites set grid_owner_id='${id(206)}',grid_area_code='ABC',resolution_status='grid_area_master_validated'
      where id='${linkedSite}' and company_id='${company}';
    set session_replication_role=origin;
    insert into grid_owner_information_requests(id,company_id,customer_id,customer_site_id,grid_owner_id,
      request_type,status,requires_poa,channel,site_address_hash)
      values ('${later}','${company}','${customer}','${linkedSite}','${id(206)}',
        'facility_lookup','manual_email_queued',false,'manual_email','before');
    insert into manual_email_outbox(company_id,request_id,to_email,actual_recipient_email,from_email,subject,
      idempotency_key,status,external_delivery,recipient_resolution,next_attempt_at)
      values ('${company}','${later}','grid@example.invalid','grid@example.invalid','sender@example.invalid',
        'New','distinct-request','queued',true,'{"content_version":"secure-link/1"}',now()-interval '1 minute');`)
  try {
    expect(await tick()).toMatchObject({ sent: 1, errors: [] })
    const active = await linkedState()
    expect(await notice('email.bounced', 'earlier-acceptance')).toMatchObject({ tracked: true })
    expect(await notice('email.delivered', 'later-acceptance')).toMatchObject({ tracked: true })
    expect(await linkedState()).toEqual(active)
    expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'site_address_changed' })
    expect((await io.db.query(`select r.status, o.delivery_status from grid_owner_information_requests r
      join manual_email_outbox o on o.company_id=r.company_id and o.request_id=r.id where r.id=$1`, [later])).rows)
      .toEqual([{ status: 'waiting_manual_response', delivery_status: 'delivered' }])
    expect(io.send).toHaveBeenCalledTimes(2)
  } finally {
    await io.db.query('delete from manual_email_outbox where request_id=$1', [later])
    await io.db.query('delete from grid_owner_information_requests where id=$1', [later])
  }
})

it.each(['accepted', 'reviewed', 'same receipt', 'rejected writes', 'lost reply', 'early failure', 'late failure', 'new decision'])(
  'retains a provider acceptance during a site address change (%s)', async mode => {
    await prepareAddressChange()
    const reviewed = mode === 'reviewed' || mode === 'same receipt'
    if (reviewed) {
      await uncertain('manual')
      await requeue(await reviewForm('manual'))
    }
    const receipt = mode === 'same receipt' ? 'saved-receipt' : 'address-change-receipt'
    let decision: unknown, site: unknown, interrupted = false
    io.send.mockImplementationOnce(async () => {
      await changeAddress()
      if (mode === 'new decision') {
        await io.db.query("update grid_owner_information_requests set last_error_code='poa_not_valid' where id=$1", [requestId])
      }
      decision = await requestState()
      site = await linkedState()
      if (mode === 'early failure') await notice('email.failed', receipt)
      if (mode === 'rejected writes') {
        const fail = () => { interrupted = true; throw new Error('simulated_write_failure') }
        io.beforeWrite.mockImplementationOnce(fail).mockImplementationOnce(fail)
      }
      if (mode === 'lost reply') {
        const commit = io.db.transaction.bind(io.db)
        io.beforeWrite.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
          vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
            await commit(callback)
            interrupted = true
            throw new Error('simulated_lost_write_reply')
          })
        })
      }
      return { providerMessageId: receipt }
    })
    try {
      const result = await tick()
      expect(decision, result.errors.join(' ')).toMatchObject({ status: 'needs_review', metadata: { stale: true, stale_reason: 'site_address_changed' } })
      expect(result).toMatchObject({ sent: 1, deliveryUncertain: 0, errors: [] })
      if (mode === 'lost reply' || mode === 'rejected writes') expect(interrupted).toBe(true)
      if (mode === 'late failure') await notice('email.failed', receipt)
      const failed = mode.endsWith('failure')
      if (failed) expect(await notice('email.failed', receipt)).toMatchObject({ duplicate: true })
      else expect(await notice('email.delivered', receipt)).toMatchObject({ tracked: true })
      expect(await snapshot('manual')).toMatchObject({
        status: 'sent', provider_message_id: receipt, attempts: 1, delivery_status: failed ? 'failed' : 'delivered',
        locked_by: null, locked_at: null, recipient_resolution: { stale_reason: 'site_address_changed' },
        reviewed_delivery_attempts: reviewed ? [{ provider_message_id: 'saved-receipt' }] : null,
      })
      expect(await tick()).toMatchObject({ scanned: 0 })
      expect(await requestState()).toEqual(decision)
      expect(await linkedState()).toEqual(site)
      expect(io.send).toHaveBeenCalledTimes(1)
    } finally { vi.restoreAllMocks() }
  })

it.each(["locked_by='other-worker'", "locked_at=locked_at+interval '1 second'", 'attempts=attempts+1',
  "last_error='Different failure'", "last_error_code='delivery_failed'", "provider_message_id='newer'", "delivery_status='delivered'",
  "to_email='new@example.invalid',actual_recipient_email='new@example.invalid'", 'request_id=null',
  "request_id=null,company_id='" + other + "'"])('an address change cannot release another attempt (%s)', async changed => {
  await prepareAddressChange()
  let after: unknown
  io.send.mockImplementationOnce(async () => {
    await changeAddress()
    await io.db.query(`update manual_email_outbox set ${changed} where id=$1`, [ids.manual])
    after = await snapshot('manual')
    return { providerMessageId: 'old-receipt' }
  })
  expect(await tick()).toMatchObject({ sent: 0, deliveryUncertain: 1 })
  expect(after).toBeDefined()
  expect(await snapshot('manual')).toEqual(after)
  expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'site_address_changed' })
  expect(io.send).toHaveBeenCalledTimes(1)
})

function interruptWrite(mock: typeof io.beforeSiteWrite, change: () => Promise<unknown>, after = false) {
  const commit = io.db.transaction.bind(io.db)
  mock.mockImplementationOnce(() => {
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      if (!after) await change()
      const result = await commit(callback)
      if (after) await change()
      return result
    })
  })
}

it.each(['first', 'retry', 'site write', 'after', 'reverse'])('preserves a concurrent failure on the site and customer (%s)', async mode => {
  await prepareSiteDispatch()
  if (mode === 'retry') await requeue(await acceptedWithUncertainDelivery())
  const fail = () => notice('email.failed')
  if (mode === 'first' || mode === 'retry') interruptWrite(io.beforeRequestWrite, fail, true)
  if (mode === 'site write') interruptWrite(io.beforeSiteWrite, fail)
  if (mode === 'reverse') {
    // The webhook sees the old site. The sender's waiting update lands
    // between the webhook's request update and its guarded site update.
    const commit = io.db.transaction.bind(io.db)
    io.beforeSiteWrite.mockImplementationOnce(() => {
      vi.spyOn(io.db, 'transaction').mockImplementationOnce(async waitingWrite => {
        let saved: unknown
        interruptWrite(io.beforeSiteWrite, async () => { saved = await commit(waitingWrite) })
        await fail()
        return saved
      })
    })
  }
  io.send.mockResolvedValueOnce({ providerMessageId: 'saved-receipt' })
  try {
    expect(await tick()).toMatchObject({ sent: 1, errors: [] })
    if (mode === 'after') {
      expect(await linkedState()).toMatchObject({ facility_data_status: 'waiting_manual_response' })
      await fail()
    }
    expect(await fail()).toMatchObject({ duplicate: true })
    expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed' })
    expect(await snapshot('manual')).toMatchObject({ provider_message_id: 'saved-receipt', delivery_status: 'failed' })
    expect(await linkedState()).toMatchObject({ facility_data_status: 'needs_review',
      next_action: expect.stringMatching(/Kontrollera kontaktväg/), latest_customer_action: expect.stringMatching(/Kontrollera kontaktväg/) })
    expect(io.send).toHaveBeenCalledTimes(mode === 'retry' ? 2 : 1)
  } finally { vi.restoreAllMocks() }
})

it.each(['sending', 'linking', 'site write', 'failure', 'failure site write'])('preserves the operator decision during %s', async mode => {
  await prepareSiteDispatch()
  const change = () => io.db.query(`update customer_sites set facility_data_status='needs_review', next_action='Operator decision',
    updated_at=clock_timestamp() where id=$1`, [linkedSite])
  io.send.mockImplementationOnce(async () => {
    if (mode === 'sending') await change()
    return { providerMessageId: 'saved-receipt' }
  })
  if (mode === 'linking') interruptWrite(io.beforeRequestWrite, change, true)
  if (mode === 'site write') interruptWrite(io.beforeSiteWrite, change)
  try {
    expect(await tick()).toMatchObject({ sent: 1, errors: [] })
    if (mode.startsWith('failure')) {
      if (mode === 'failure') interruptWrite(io.beforeRequestWrite, change, true)
      else interruptWrite(io.beforeSiteWrite, change)
      expect(await notice('email.failed')).toMatchObject({ tracked: true })
      expect(await notice('email.failed')).toMatchObject({ duplicate: true })
      expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed' })
    }
    expect(await linkedState()).toMatchObject({ next_action: 'Operator decision', facility_data_status: 'needs_review',
      latest_customer_action: expect.stringMatching(/Operator decision/) })
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it.each(['linking', 'failure'])('preserves a concurrent reply changing only the request during %s', async mode => {
  await prepareSiteDispatch()
  const reply = () => io.db.query(`update grid_owner_information_requests set status='manual_response_received',
    dispatch_status='response_received',updated_at=clock_timestamp() where id=$1`, [requestId])
  io.send.mockResolvedValueOnce({ providerMessageId: 'saved-receipt' })
  try {
    if (mode === 'failure') expect(await tick()).toMatchObject({ sent: 1, errors: [] })
    const before = await linkedState()
    interruptWrite(io.beforeRequestWrite, reply, true)
    if (mode === 'failure') expect(await notice('email.failed')).toMatchObject({ tracked: true })
    else expect(await tick()).toMatchObject({ sent: 1, errors: [] })
    expect(await requestState()).toMatchObject({ status: 'manual_response_received' })
    expect(await linkedState()).toEqual(before)
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it.each([true, false])('retries a failed site write before acknowledging the provider event (new decision %s)', async newer => {
  await prepareSiteDispatch()
  io.send.mockResolvedValueOnce({ providerMessageId: 'saved-receipt' })
  expect(await tick()).toMatchObject({ sent: 1, errors: [] })
  io.beforeSiteWrite.mockImplementationOnce(() => { throw new Error('transient_site_write_error') })
  await expect(notice('email.failed')).rejects.toMatchObject({ stage: 'manual_outbox_status_failed' })
  expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed' })
  expect(await linkedState()).toMatchObject({ facility_data_status: 'waiting_manual_response' })
  if (newer) await io.db.query(`update customer_sites set facility_data_status='needs_review',next_action='Operator decision',
    updated_at=clock_timestamp() where id=$1`, [linkedSite])
  expect(await notice('email.failed')).toMatchObject({ duplicate: false, tracked: true })
  expect(await linkedState()).toMatchObject({ facility_data_status: 'needs_review',
    next_action: newer ? 'Operator decision' : expect.stringMatching(/Kontrollera kontaktväg/) })
  expect(await notice('email.failed')).toMatchObject({ duplicate: true })
  expect(io.send).toHaveBeenCalledTimes(1)
})

it('preserves a concurrent customer version when there is no linked site', async () => {
  await prepareManualDispatch()
  await io.db.query('update grid_owner_information_requests set customer_id=$1 where id=$2', [customer, requestId])
  let saved: unknown
  interruptWrite(io.beforeCustomerWrite, async () => {
    saved = (await io.db.query(`update customers set latest_customer_action='Customer decision',updated_at=clock_timestamp()
      where id=$1 returning latest_customer_action,updated_at`, [customer])).rows[0]
  })
  io.send.mockResolvedValueOnce({ providerMessageId: 'saved-receipt' })
  try {
    expect(await tick()).toMatchObject({ sent: 1, errors: [] })
    expect(saved).toBeTruthy()
    expect((await io.db.query('select latest_customer_action,updated_at from customers where id=$1', [customer])).rows[0]).toEqual(saved)
    expect(await requestState()).toMatchObject({ status: 'waiting_manual_response' })
  } finally { vi.restoreAllMocks() }
})

function betweenRequestReadAndWrite(change: () => Promise<unknown>) {
  const commit = io.db.transaction.bind(io.db)
  io.beforeRequestWrite.mockImplementationOnce(() => {
    vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
      await change()
      return commit(callback)
    })
  })
}

async function prepareDispatchWithPoa(siteId: string | null) {
  await prepareSiteDispatch()
  await io.db.exec(`set session_replication_role=replica;
    delete from powers_of_attorney where id='${id(90)}';
    insert into powers_of_attorney(id,company_id,customer_id,site_id,scope,status,signed_at,valid_from,valid_to,
      reference,source,signed_scope_snapshot,evidence_payload)
    values ('${id(90)}','${company}','${customer}',${siteId ? `'${siteId}'` : 'null'},'supplier_switch','signed',
      '2025-01-01T10:00:00Z','2025-01-01','2099-01-01','test-poa','admin_upload','["supplier_switch"]','{"verification_reference":"test"}');
    update grid_owner_information_requests set poa_id='${id(90)}',requires_poa=true where id='${requestId}';
    update powers_of_attorney set metadata='{"document_archive":{"sha256":"7301c20ae179debc9df46d5d95c1db5b5b823a98a174b26ce1024a6292a1fa33"}}' where id='${id(90)}';
update companies set org_number='559999-9984' where id='${company}';
    set session_replication_role=origin;`)
  const [poa] = (await io.db.query<Record<string, unknown>>('select to_jsonb(p) p from powers_of_attorney p where id=$1', [id(90)])).rows
  await io.db.query(`update manual_email_outbox set recipient_resolution=recipient_resolution||$1::jsonb where id=$2`, [JSON.stringify({ secure_link: {
    poa_id: id(90), poa_evidence_fingerprint: poaMailEvidenceFingerprint(poa.p as Record<string, unknown>),
    document_sha256: '7301c20ae179debc9df46d5d95c1db5b5b823a98a174b26ce1024a6292a1fa33' } }), ids.manual])
}

it('holds a signed POA without a site before contacting the provider', async () => {
  await prepareDispatchWithPoa(null)
  expect(await tick()).toMatchObject({ sent: 0, failed: 1 })
  expect(io.send).not.toHaveBeenCalled()
  expect(await requestState()).toMatchObject({ status: 'needs_review', dispatch_error_code: 'poa_not_valid' })
})

it.each(['email.failed', 'email.suppressed', 'email.complained', 'email.bounced'])(
  'keeps the active %s when a reminder is scheduled and sends no reminder at its due date', async type => {
    vi.stubEnv('MANUAL_GRID_OWNER_SAFE_RECIPIENT', 'safe@example.invalid')
    try {
      await prepareDispatchWithPoa(linkedSite)
      io.send.mockResolvedValueOnce({ providerMessageId: 'saved-receipt' }).mockResolvedValueOnce({ providerMessageId: 'reminder' })
      expect(await tick()).toMatchObject({ sent: 1 })
      betweenRequestReadAndWrite(async () => {
        expect(await schedule({ now: new Date(Date.now() + 10_000) })).toMatchObject({ scheduled: 1 })
      })
      expect(await notice(type)).toMatchObject({ tracked: true })
      const duplicate = await notice(type)
      const request = await requestState() as { next_follow_up_at: Date }
      const due = new Date(request.next_follow_up_at.getTime() + 10_000)
      const reminders = await schedule({ now: due })
      vi.setSystemTime(new Date(due.getTime() + 5_000))
      await tick()
      expect(io.send).toHaveBeenCalledTimes(1)
      expect(reminders).toMatchObject({ scanned: 0, reminders: 0 })
      expect(request).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed' })
      expect(await snapshot('manual')).toMatchObject({ provider_message_id: 'saved-receipt', delivery_status: type.slice(6) })
      expect(duplicate).toMatchObject({ duplicate: true })
    } finally { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers() }
  })

it.each([true, false])('keeps an operator note while applying the current failure (timestamp changed %s)', async changed => {
  await prepareManualDispatch()
  io.send.mockResolvedValueOnce({ providerMessageId: 'saved-receipt' })
  expect(await tick()).toMatchObject({ sent: 1 })
  betweenRequestReadAndWrite(() => io.db.query(`update grid_owner_information_requests
    set metadata=metadata || '{"operator_note":"kept"}'::jsonb, updated_at=case when $1 then clock_timestamp() else updated_at end
    where id=$2 and company_id=$3`, [changed, requestId, company]))
  try {
    await notice('email.failed')
    expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed',
      metadata: { operator_note: 'kept', manual_email_provider_message_id: 'saved-receipt' } })
    expect(await notice('email.failed')).toMatchObject({ duplicate: true })
  } finally { vi.restoreAllMocks() }
})

it('does not acknowledge a negative notice if the active request keeps changing', async () => {
  await prepareManualDispatch()
  io.send.mockResolvedValueOnce({ providerMessageId: 'saved-receipt' })
  expect(await tick()).toMatchObject({ sent: 1 })
  for (let n = 0; n < 3; n++) {
    betweenRequestReadAndWrite(() => io.db.query(`update grid_owner_information_requests
      set updated_at=updated_at+interval '1 second' where id=$1 and company_id=$2`, [requestId, company]))
  }
  try {
    await expect(notice('email.failed')).rejects.toMatchObject({ stage: 'manual_outbox_status_failed' })
    expect((await io.db.query('select processed_at from communication_log_events')).rows).toEqual([{ processed_at: null }])
    expect(await notice('email.failed')).toMatchObject({ tracked: true, duplicate: false })
    expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed' })
    expect(await notice('email.failed')).toMatchObject({ duplicate: true })
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

async function acceptedWithUncertainDelivery(receipt = 'initial') {
  io.send.mockImplementationOnce(async () => {
    io.failAfterSend = true
    return { providerMessageId: receipt }
  })
  const result = await tick()
  expect(result).toMatchObject({ deliveryUncertain: 1 })
  expect(result.errors.join(' ')).not.toMatch(/linked-request|delivery-uncertain-update/)
  expect(await snapshot('manual')).toMatchObject({ status: 'delivery_uncertain', delivery_review_id: expect.any(String) })
  expect(await requestState()).toMatchObject({ status: 'needs_review', dispatch_error_code: 'delivery_uncertain' })
  return reviewForm('manual')
}

it.each(['initial', 'replacement'])('links a reviewed retry to the request once for receipt %s', async receipt => {
  await prepareManualDispatch()
  const form = await acceptedWithUncertainDelivery()
  const approvals = await Promise.allSettled([requeue(form), requeue(form)])
  expect(approvals.filter(item => item.status === 'fulfilled')).toHaveLength(1)
  io.send.mockResolvedValueOnce({ providerMessageId: receipt })
  const result = await tick()
  expect(await snapshot('manual')).toMatchObject({ status: 'sent', provider_message_id: receipt,
    reviewed_delivery_attempts: [{ provider_message_id: 'initial' }] })
  expect(await requestState()).toMatchObject({ status: 'waiting_manual_response', dispatch_status: 'waiting_response',
    dispatch_error_code: null, metadata: { manual_email_provider_message_id: receipt, manual_email_outbox_id: ids.manual } })
  expect(result).toMatchObject({ sent: 1, errors: [] })
  expect(await tick()).toMatchObject({ scanned: 0 })
  expect(io.send).toHaveBeenCalledTimes(2)
})

it('recovers the latest of two reviewed local failures and keeps both receipts', async () => {
  await prepareManualDispatch()
  const first = await acceptedWithUncertainDelivery()
  await requeue(first)
  const second = await acceptedWithUncertainDelivery('second')
  await expect(requeue(first)).rejects.toThrow()
  await requeue(second)
  io.send.mockResolvedValueOnce({ providerMessageId: 'third' })
  expect(await tick()).toMatchObject({ sent: 1, errors: [] })
  expect(await snapshot('manual')).toMatchObject({ status: 'sent', provider_message_id: 'third',
    reviewed_delivery_attempts: [{ provider_message_id: 'initial' }, { provider_message_id: 'second' }] })
  expect(await requestState()).toMatchObject({ status: 'waiting_manual_response', dispatch_error_code: null,
    metadata: { manual_email_provider_message_id: 'third' } })
})

it.each(['before', 'between'])('keeps a negative notice arriving %s a reviewed retry is linked', async phase => {
  await prepareManualDispatch()
  const form = await acceptedWithUncertainDelivery('saved-receipt')
  if (phase === 'before') await notice('email.failed')
  await requeue(form)
  if (phase === 'between') betweenRequestReadAndWrite(() => notice('email.failed'))
  io.send.mockResolvedValueOnce({ providerMessageId: 'saved-receipt' })
  try {
    expect(await tick()).toMatchObject({ sent: 1 })
    expect(await snapshot('manual')).toMatchObject({ status: 'sent', delivery_status: 'failed' })
    expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'delivery_failed',
      metadata: { manual_email_provider_message_id: 'saved-receipt' } })
    expect(await notice('email.failed')).toMatchObject({ duplicate: true })
  } finally { vi.restoreAllMocks() }
})

it.each(['other review', 'other attempt', 'operator note'])('protects a concurrent %s on a reviewed retry', async cause => {
  await prepareManualDispatch()
  await requeue(await acceptedWithUncertainDelivery())
  io.send.mockResolvedValueOnce({ providerMessageId: 'replacement' })
  betweenRequestReadAndWrite(() => io.db.query(`update grid_owner_information_requests set
    updated_at=clock_timestamp(),last_error_code=case when $1='other review' then 'counterparty_reply_requires_review' else null end,
    metadata=metadata || $2::jsonb where id=$3 and company_id=$4`, [cause,
    JSON.stringify({ operator_note: 'keep', ...(cause === 'other attempt' ? { manual_email_review_id: id(89) } : {}) }),
    requestId, company]))
  try {
    expect(await tick()).toMatchObject({ sent: 1 })
    expect(await requestState()).toMatchObject({ status: cause === 'operator note' ? 'waiting_manual_response' : 'needs_review',
      metadata: { operator_note: 'keep' } })
    expect(io.send).toHaveBeenCalledTimes(2)
  } finally { vi.restoreAllMocks() }
})

it('keeps a concurrent reminder schedule while linking the receipt of the same reminder', async () => {
  await prepareManualDispatch()
  await io.db.query(`update grid_owner_information_requests set status='waiting_manual_response',dispatch_status='waiting_response',
    sent_at=$1,metadata=$2::jsonb where id=$3`, [time, JSON.stringify({ manual_email_outbox_id: id(21),
    manual_email_provider_message_id: 'direct', manual_email_sent_at: time }), requestId])
  await io.db.query(`update manual_email_outbox set recipient_resolution='{"content_version":"secure-link/1","follow_up_kind":"reminder","follow_up_number":1}'
    where id=$1`, [ids.manual])
  const reminder = { kind: 'reminder', outbox_id: ids.manual, number: 1, queued_at: time, idempotency_key: 'manual-test' }
  betweenRequestReadAndWrite(() => io.db.query(`update grid_owner_information_requests set
    follow_up_count=1, next_follow_up_at=now()+interval '72 hours', metadata=metadata || $1::jsonb, updated_at=clock_timestamp()
    where id=$2 and company_id=$3`, [JSON.stringify({ last_follow_up: reminder }), requestId, company]))
  io.send.mockResolvedValueOnce({ providerMessageId: 'reminder' })
  try {
    expect(await tick()).toMatchObject({ sent: 1, errors: [] })
    expect(await requestState()).toMatchObject({ status: 'waiting_manual_response', follow_up_count: 1,
      next_follow_up_at: expect.any(Date), metadata: { last_follow_up: reminder,
        manual_email_provider_message_id: 'direct', last_follow_up_provider_message_id: 'reminder' } })
    expect(io.send).toHaveBeenCalledTimes(1)
  } finally { vi.restoreAllMocks() }
})

it.each(['earlier refusal', 'different row', 'unbound review', 'other uncertain delivery'])(
  'leaves a separate hold untouched after an outbox retry (%s)', async mode => {
    await prepareManualDispatch()
    await requeue(await acceptedWithUncertainDelivery())
    if (mode === 'other uncertain delivery') {
      await io.db.query(`insert into manual_email_outbox(id,company_id,request_id,to_email,subject,idempotency_key,status)
        values ($1,$2,$3,'recipient@example.invalid','Test','other','delivery_uncertain')`, [id(77), company, requestId])
    } else {
      await io.db.query(`update grid_owner_information_requests set metadata=metadata || $1::jsonb
        where id=$2 and company_id=$3`, [JSON.stringify(mode === 'earlier refusal' ? { delivery_failed: true }
        : mode === 'different row' ? { manual_email_review_outbox_id: id(77) } : { manual_email_review_id: null }), requestId, company])
    }
    const before = await requestState()
    io.send.mockResolvedValueOnce({ providerMessageId: 'approved' })
    expect(await tick()).toMatchObject({ sent: 1 })
    expect(await requestState()).toEqual(before)
    expect(await snapshot('manual')).toMatchObject({ status: 'sent', provider_message_id: 'approved',
      reviewed_delivery_attempts: [{ provider_message_id: 'initial' }] })
  })

it('matches a reviewed hold projected while the approved second attempt is in transport', async () => {
  await prepareManualDispatch()
  const commit = io.db.transaction.bind(io.db)
  const started = Promise.withResolvers<void>()
  const accepted = Promise.withResolvers<void>()
  io.send.mockImplementationOnce(async () => {
    io.failAfterSend = true
    io.beforeRequestWrite.mockImplementationOnce(() => {
      vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
        await requeue(await reviewForm('manual'))
        const retry = tick()
        await Promise.race([started.promise, retry])
        const result = await commit(callback)
        accepted.resolve()
        expect(await retry).toMatchObject({ sent: 1 })
        return result
      })
    })
    return { providerMessageId: 'original' }
  }).mockImplementationOnce(async () => {
    started.resolve()
    await accepted.promise
    return { providerMessageId: 'later' }
  })
  try {
    expect(await tick()).toMatchObject({ deliveryUncertain: 1 })
    expect(await snapshot('manual')).toMatchObject({ status: 'sent', provider_message_id: 'later' })
    expect(await requestState()).toMatchObject({ status: 'waiting_manual_response',
      dispatch_error_code: null, metadata: { manual_email_provider_message_id: 'later' } })
    expect(io.send).toHaveBeenCalledTimes(2)
  } finally { accepted.resolve(); vi.restoreAllMocks() }
})

// Use the actual provider adapter and SDK. Only the HTTP peer is synthetic.
// It can accept the payload even if the worker never receives a readable id.
function manualTransport(remote: typeof fetch, configured = true) {
  vi.stubGlobal('fetch', remote)
  vi.stubEnv('RESEND_API_KEY', configured ? 'local-test-only' : '')
  const adapter = new ResendEmailProvider()
  io.send.mockImplementation(adapter.sendEmail.bind(adapter))
}

it.each(['timeout', 'missing', 'blank', 'broken', 'unavailable', 'prior', 'after_commit', 'interrupted', 'changed_site'])(
  'requires review after a missing transport receipt (%s)', async mode => {
    await prepareAddressChange()
    await io.db.query("update manual_email_outbox set recipient_resolution=jsonb_build_object('resolution_mode','real_grid_owner_contact','content_version','secure-link/1') where id=$1", [ids.manual])
    let previous: FormData | undefined
    if (mode === 'prior') {
      await uncertain('manual')
      previous = await reviewForm('manual')
      await requeue(previous)
    }
    const approvalsBefore = await approvals('manual')
    io.currentContact = 'first@example.invalid'
    const received: string[] = []
    const remote = vi.fn<typeof fetch>(async (_url, init) => {
      received.push(String(JSON.parse(String(init?.body)).to))
      if (mode === 'changed_site') await changeAddress()
      if (mode === 'interrupted') io.beforeWrite.mockImplementationOnce(() => { throw new Error('brief failure') })
      if (mode === 'after_commit') {
        const commit = io.db.transaction.bind(io.db)
        io.beforeWrite.mockImplementationOnce(() => {
          vi.spyOn(io.db, 'transaction').mockImplementationOnce(async callback => {
            await commit(callback)
            throw new Error('lost write reply')
          })
        })
      }
      if (mode === 'missing') return Response.json({})
      if (mode === 'blank') return Response.json({ id: '   ' })
      if (mode === 'broken') return new Response('{')
      if (mode === 'unavailable') return new Response('', { status: 503 })
      throw new Error('response lost after acceptance')
    })
    manualTransport(remote)
    try {
      const first = await tick()
      io.currentContact = 'second@example.invalid'
      const start = Date.now()
      for (const minutes of [1, 16, 1500]) {
        vi.setSystemTime(start + minutes * 60_000)
        await tick()
        await processManualEmailOutbox()
      }
      expect(received).toEqual(['first@example.invalid'])
      expect(remote).toHaveBeenCalledOnce()
      expect(first).toMatchObject({ deliveryUncertain: 1, failed: 0, sent: 0 })
      const held = await snapshot('manual') as Record<string, unknown>
      expect(held).toMatchObject({
        status: 'delivery_uncertain', delivery_status: 'delivery_uncertain', delivery_review_id: expect.any(String),
        provider_message_id: null, attempts: 1, sent_at: null, locked_by: null, next_attempt_at: null,
        recipient_resolution: { rfc_message_id: expect.any(String) },
      })
      expect(await approvals('manual')).toBe(approvalsBefore)
      if (previous) {
        expect(held.reviewed_delivery_attempts).toMatchObject([{ provider_message_id: 'saved-receipt' }])
        await expect(requeue(previous)).rejects.toThrow()
        expect(await snapshot('manual')).toEqual(held)
      }
      if (mode === 'changed_site') {
        expect(await requestState()).toMatchObject({ status: 'needs_review', last_error_code: 'site_address_changed' })
        await expect(requeue(await reviewForm('manual'))).rejects.toThrow()
      } else {
        expect(await requestState()).toMatchObject({
          status: 'needs_review', dispatch_error_code: 'delivery_uncertain',
          metadata: { manual_email_review_outbox_id: ids.manual, manual_email_review_id: held.delivery_review_id },
        })
      }
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals() }
  })

it('keeps a confirmed before-request failure retryable', async () => {
  await prepareManualDispatch()
  const transport = vi.fn<typeof fetch>(async () => Response.json({ id: 'after-configuration' }))
  manualTransport(transport, false)
  try {
    expect(await tick()).toMatchObject({ deliveryUncertain: 0, failed: 1, sent: 0 })
    expect(transport).not.toHaveBeenCalled()
    expect(await snapshot('manual')).toMatchObject({ status: 'queued', attempts: 1, last_error_code: 'send_retry' })
    vi.stubEnv('RESEND_API_KEY', 'local-test-only')
    vi.setSystemTime(Date.now() + 16 * 60_000)
    expect(await tick()).toMatchObject({ sent: 1 })
    expect(transport).toHaveBeenCalledOnce()
    expect(await snapshot('manual')).toMatchObject({ status: 'sent', provider_message_id: 'after-configuration' })
  } finally { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals() }
})

it('does not repeat an accepted message after all local writes failed and its lock expired', async () => {
  await prepareManualDispatch()
  const accepted: string[] = []
  io.send.mockImplementation(async () => {
    accepted.push('accepted')
    await io.db.exec('create function public.reject_receipt_test() returns trigger language plpgsql as $$ begin raise exception \'write outage\'; end; $$; ' +
      'create trigger reject_receipt_test before update on public.manual_email_outbox for each row execute function public.reject_receipt_test()')
    return { providerMessageId: 'accepted' }
  })
  try {
    expect(await tick()).toMatchObject({ sent: 0, failed: 0, deliveryUncertain: 1 })
    expect(await snapshot('manual')).toMatchObject({ status: 'sending', provider_message_id: null })
  } finally {
    await io.db.exec('drop trigger if exists reject_receipt_test on public.manual_email_outbox; drop function if exists public.reject_receipt_test()')
  }
  const start = Date.now()
  try {
    for (const minutes of [1, 14, 16, 60, 1500, 10080]) {
      vi.setSystemTime(start + minutes * 60_000)
      for (const result of await Promise.all([tick(), processManualEmailOutbox()])) {
        expect(result).toMatchObject({ scanned: 0, claimed: 0, sent: 0 })
      }
      expect(await snapshot('manual')).toMatchObject({ status: minutes < 15 ? 'sending' : 'delivery_uncertain' })
    }
    const held = await snapshot('manual') as Record<string, unknown>
    expect(held.delivery_review_id).toEqual(expect.any(String))
    expect(await requestState()).toMatchObject({ status: 'needs_review', dispatch_error_code: 'delivery_uncertain',
      metadata: { manual_email_review_outbox_id: ids.manual, manual_email_review_id: held.delivery_review_id } })
    expect(accepted).toEqual(['accepted'])
    expect(io.send).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
})
