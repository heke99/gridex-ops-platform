import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite, platform: true, send: vi.fn(), failAfterSend: false,
  beforeWrite: vi.fn(), failReviewRead: false,
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db, {
  fault: ({ kind, target }) => {
    if (io.failReviewRead && kind === 'select' && target === 'tenant_email_outbox') throw new Error('review_read_failed')
    if (kind === 'update' && ['tenant_email_outbox', 'manual_email_outbox'].includes(target)) io.beforeWrite(target)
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
vi.mock('@/lib/email/resendWebhookEvents', () => ({ replayPendingResendEventsForMessage: vi.fn() }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => {} }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/gdpr/restriction', () => ({ isOutboundItemProcessingRestricted: async () => false }))
vi.mock('@/lib/email/manualOperationsMailbox', () => ({
  resolveManualMailboxEnvironment: () => 'test', isEdielReservedSender: async () => false,
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageAccess: async () => ({ userId: actor, email: 'operator@example.invalid' }),
  isPlatformAdminContext: () => io.platform,
  requirePlatformAdminActionAccess: async () => { if (!io.platform) throw new Error('Forbidden') },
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
import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = id(1), other = id(2), actor = id(3), customer = id(4), log = id(5)
const ids = { tenant: id(6), manual: id(7) }
type Kind = keyof typeof ids
const time = '2026-10-01T10:00:00Z'

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await applyForwardMigration(io.db, '20270120679071_email_review_attempt')
  await prepareServiceRole(io.db)
  await insertMigrationReferenceRows(io.db, ['gridex_correction_process.epochs'])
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
  io.send.mockReset()
  io.failAfterSend = false
  io.beforeWrite.mockReset()
  io.failReviewRead = false
  await io.db.exec(`set session_replication_role=replica;
    delete from gridex_case_confirmation.withdrawal_provider_acceptances where outbox_id='${ids.tenant}';
    delete from gridex_case_confirmation.withdrawal_provider_entries where outbox_id='${ids.tenant}';
    delete from tenant_email_outbox where id='${ids.tenant}';
    delete from manual_email_outbox where id='${ids.manual}';
    insert into tenant_email_outbox(id,company_id,customer_id,communication_log_id,email_type,to_email,subject,html_body,status)
      values ('${ids.tenant}','${company}','${customer}','${log}','customer_notice','test@example.invalid','Test','Test','queued');
    insert into manual_email_outbox(id,company_id,to_email,subject,idempotency_key,status)
      values ('${ids.manual}','${company}','grid@example.invalid','Test','manual-test','queued');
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
