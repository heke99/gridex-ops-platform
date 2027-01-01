// r4456: 19.1
import { existsSync, readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { vi } from 'vitest'
import { createNativeRestStack } from './nativeRestStack'
import { loadRetentionCatalogs } from './registeredSupplyBasisFixture'
import { applyForwardMigration } from './forwardMigration'
import { applyProductionOffset } from './productionOffsetMigrations'
import { insertMigrationReferenceRows } from './migrationReferenceRows'
import { addProductionConstraints } from './r443ProductionForm'
import { A, B, C, ADMIN } from './alarmMailDatabase'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('nodemailer', () => ({
  default: {
    createTransport() {
      throw Error('delivery_forbidden')
    },
  },
}))
vi.mock('imapflow', () => ({
  ImapFlow: class {
    constructor() {
      throw Error('mailbox_forbidden')
    }
  },
}))
const s = createNativeRestStack()
// Shared with 19.2. The alarm and period receipts were added after the initial base.
const periods = '20270120544000_internal_job_periods'
const recipient = '20270120545100_alarm_delivery_recipient'
const tracked = existsSync(`supabase/migrations/${periods}.sql`)
const scheduler = 'local-scheduler-19-1'
const routes: Record<string, () => Promise<{ GET: (req: NextRequest) => Promise<Response> }>> = {
  '/api/internal/inbound-mail/cron': () => import('../../app/api/internal/inbound-mail/cron/route'),
  '/api/cron/ediel/drift-alarms': () => import('../../app/api/cron/ediel/drift-alarms/route'),
  '/api/ediel/outbox/process': () => import('../../app/api/ediel/outbox/process/route'),
  '/api/internal/email/outbox/process': () => import('../../app/api/internal/email/outbox/process/route'),
  '/api/internal/manual-email/outbox/process': () => import('../../app/api/internal/manual-email/outbox/process/route'),
  '/api/internal/manual-inbound/cron': () => import('../../app/api/internal/manual-inbound/cron/route'),
  '/api/cron/pricing/spot-prices': () => import('../../app/api/cron/pricing/spot-prices/route'),
  '/api/cron/pricing/spot-settlement': () => import('../../app/api/cron/pricing/spot-settlement/route'),
  '/api/cron/ediel/actor-readiness': () => import('../../app/api/cron/ediel/actor-readiness/route'),
  '/api/cron/ediel/ack-deadlines': () => import('../../app/api/cron/ediel/ack-deadlines/route'),
  '/api/cron/ediel/alarm-mail': () => import('../../app/api/cron/ediel/alarm-mail/route'),
  '/api/cron/ediel/crl-refresh': () => import('../../app/api/cron/ediel/crl-refresh/route'),
  '/api/cron/ediel/crl-source-proposals': () => import('../../app/api/cron/ediel/crl-source-proposals/route'),
  '/api/cron/ediel/recipient-checks': () => import('../../app/api/cron/ediel/recipient-checks/route'),
  '/api/cron/ediel/recipient-certificate-refresh': () =>
    import('../../app/api/cron/ediel/recipient-certificate-refresh/route'),
  '/api/internal/webhooks/dispatch': () => import('../../app/api/internal/webhooks/dispatch/route'),
  '/api/internal/customer-operations/cron': () => import('../../app/api/internal/customer-operations/cron/route'),
  '/api/internal/system/health': () => import('../../app/api/internal/system/health/route'),
  '/api/internal/platform/grid-areas/import/cron': () =>
    import('../../app/api/internal/platform/grid-areas/import/cron/route'),
  '/api/cron/billing/monthly': () => import('../../app/api/cron/billing/monthly/route'),
  '/api/cron/billing/invoice-export-retry': () => import('../../app/api/cron/billing/invoice-export-retry/route'),
  '/api/cron/billing/invoice-file-reconciliation': () =>
    import('../../app/api/cron/billing/invoice-file-reconciliation/route'),
  '/api/cron/billing/invoice-dispatch-period': () => import('../../app/api/cron/billing/invoice-dispatch-period/route'),
  '/api/cron/analytics/daily': () => import('../../app/api/cron/analytics/daily/route'),
  '/api/cron/analytics/monthly': () => import('../../app/api/cron/analytics/monthly/route'),
  '/api/cron/forecast/run': () => import('../../app/api/cron/forecast/run/route'),
  '/api/cron/metering/deadline': () => import('../../app/api/cron/metering/deadline/route'),
  '/api/cron/data-quality/scan': () => import('../../app/api/cron/data-quality/scan/route'),
  '/api/cron/reconciliation/daily': () => import('../../app/api/cron/reconciliation/daily/route'),
  '/api/cron/reconciliation/end-to-end': () => import('../../app/api/cron/reconciliation/end-to-end/route'),
  '/api/cron/gdpr/customer-data-purge': () => import('../../app/api/cron/gdpr/customer-data-purge/route'),
  '/api/cron/gdpr/ai-retention': () => import('../../app/api/cron/gdpr/ai-retention/route'),
  '/api/cron/gdpr/portal-retention': () => import('../../app/api/cron/gdpr/portal-retention/route'),
  '/api/cron/maintenance/test-customer-wipe-storage': () =>
    import('../../app/api/cron/maintenance/test-customer-wipe-storage/route'),
  '/api/internal/tenant-provisioning/cron': () => import('../../app/api/internal/tenant-provisioning/cron/route'),
}
const jobs = JSON.parse(readFileSync('vercel.json', 'utf8')).crons as { path: string; schedule: string }[]
let cutAt = 0
let off = false
const provider = vi.hoisted(() => vi.fn(async () => ({ status: 'sent', providerMessageId: 'unit' })))
vi.mock('@/lib/email/providers', () => ({
  EmailProviderBeforeRequestError: class extends Error {},
  getEmailProvider: () => ({ sendEmail: provider }),
}))
let calls = 0
const errors: string[] = []
async function start(time: Date) {
  vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', ADMIN)
  vi.stubEnv('GRIDEX_AUTOMATION_USER_ID', ADMIN)
  vi.stubEnv('CRON_SECRET', scheduler)
  vi.stubEnv('EDIEL_CAPABILITY_MIGRATION_HEAD', '20270120571001')
  vi.stubEnv('EDIEL_CAPABILITY_BUNDLE_HASH', '1'.repeat(64))
  vi.stubEnv('PLATFORM_FALLBACK_FROM_EMAIL', 'cron@example.invalid')
  for (const name of ['PORTAL_RETENTION', 'CUSTOMER_DATA_PURGE']) {
    vi.stubEnv(name + '_ENABLED', '1')
    vi.stubEnv(name + '_DRY_RUN', '1')
  }
  await s.start(async (db) => {
    await loadRetentionCatalogs(db)
    await db.exec(addProductionConstraints())
    await db.exec(
      readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8'),
    )
    await insertMigrationReferenceRows(db, ['public.ediel_retention_bounds', 'public.ediel_new_business_gate_settings'])
    if (tracked) {
      await applyForwardMigration(db, periods)
      await db.query('update gridex_internal_jobs.tracking set since=$1', [time.toISOString()])
    }
    if (existsSync(`supabase/migrations/${recipient}.sql`)) await applyForwardMigration(db, recipient)
    await applyForwardMigration(db, '20270120571001_last_resort_area_retry')
    // Jobben anropar funktionerna för godkännande och utbetalning vid varje start.
    await applyForwardMigration(db, '20270120655001_production_attestation')
    await applyForwardMigration(db, '20270120680628_automatic_recipient_checks')
    await applyProductionOffset(db)
    await applyForwardMigration(db, '20270120660001_production_settings_balance_payouts')
    for (const name of ['20270120656001_ediel_unsent_outbox_retry', '20270120656101_ediel_smtp_mailbox_hold', '20270120663001_ediel_outbox_turns',
      '20270120673001_inbound_answers_waiting', '20270120679653_analytics_completed_run_and_actuals', '20270120679850_metering_mail_cases'])
      await applyForwardMigration(db, name)
    await db.exec(
      readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8').split(
        'create or replace function private.gridex_normalize_fixed_area_snapshot_v1',
      )[0],
    )
    await db.exec(`insert into gridex_correction_process.epochs(table_name)
    select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing;
   set session_replication_role=replica;
   insert into auth.users(id,email,email_confirmed_at) values('${ADMIN}','test@example.invalid',now());
   insert into user_profiles(id,email,user_status) values('${ADMIN}','test@example.invalid','active');
   insert into permissions(key,name) select k,k from unnest(array['ediel.send','communication.read','communication.write','billing_underlay.export','billing_underlay.write']) k on conflict do nothing;
   insert into roles(key,name,is_active) values('operations_manager','Driftchef',true) on conflict do nothing;
   insert into admin_users(user_id,role,is_active) values('${ADMIN}','super_admin',true);
   ${[A, B, C]
     .map(
       (c, i) => `
     insert into companies(id,name,status,lifecycle_status,is_active) values('${c}','Prov ${i}','active','active',true);
     update companies set created_at='2026-01-01',billing_automation_enabled=true,invoice_export_enabled=true,
       billing_provider_environment='test',invoice_export_target_system='file_export' where id='${c}';
     insert into billing_provider_connections(company_id,provider,environment,status) values('${c}','file_export','test','active');
     insert into user_permissions(company_id,user_id,permission_id,permission_key,effect,status,is_active)
       select '${c}','${ADMIN}',id,key,'allow','active',true from permissions;
     insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from) values('${c}','production','electricity',true,'2026-01-01');
     insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values('${c}','${ADMIN}','active',true,now(),'operations');
     insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values('${c}','email_outbound',true,'ready');
     insert into tenant_email_outbox(company_id,email_type,to_email,subject,html_body,status,locked_at,locked_by)
       values('${c}','test','example@example.invalid','Prov','Prov','processing','2026-11-30T12:00Z','lost');
     insert into manual_email_outbox(company_id,to_email,subject,idempotency_key,status,locked_at,locked_by)
       values('${c}','example@example.invalid','Prov','case-${i}','sending','2026-11-30T12:00Z','lost');
     insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,status,rule_profile_version_id,rule_pack_checksum)
       values('19100000-0000-4000-8000-00000000000${i}','${c}','outbound','PRODAT','Z03','test','queued',gen_random_uuid(),repeat('a',64));
     insert into ediel_outbox(company_id,ediel_message_id,status,lock_key,environment,locked_at,locked_by,current_send_attempt_id)
       values('${c}','19100000-0000-4000-8000-00000000000${i}','sending','key-${i}','test','2026-11-30T12:00Z','lost',gen_random_uuid());
     insert into customers(id,company_id,customer_type,full_name,customer_number,status)
       values('19000000-0000-4000-8000-00000000000${i}','${c}','private','Testkund','PROV-1','active');`,
     )
     .join('')}
   insert into ops_alarm_mail_settings(recipient_email,sending_company_id,updated_by) values('ops@example.invalid','${A}','${ADMIN}');
   set session_replication_role=origin;`)
  })
  const local = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    vi.setSystemTime(Date.now() + 10)
    let req = new Request(input, init)
    const { pathname } = new URL(req.url)
    if (off) return Response.json({ code: '57014', message: 'local interruption' }, { status: 400 })
    calls++
    if (pathname === '/auth/v1/admin/users/' + ADMIN)
      return Response.json({
        id: ADMIN,
        email_confirmed_at: '2025-01-01T00:00:00Z',
        app_metadata: {},
        user_metadata: {},
      })
    const spot = /prices\/(\d{4})\/(\d\d-\d\d)_SE[1-4]\.json/.exec(pathname)
    if (spot) {
      const day = Date.parse(spot[1] + '-' + spot[2] + 'T00:00:00+01:00')
      const time = (i: number) => new Date(day + i * 900000).toISOString()
      return Response.json(
        Array.from({ length: 96 }, (_, i) => ({ SEK_per_kWh: 0.75, time_start: time(i), time_end: time(i + 1) })),
      )
    }
    if (pathname.endsWith('/query')) {
      const id = 1 + Number(new URL(req.url).searchParams.get('resultOffset'))
      return Response.json({
        features: [
          {
            id,
            properties: { OBJECTID: id, Natomrade: 'TES', Namn: 'Prov', Agare: 'Bolaget', Elomrade: 'SE3' },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [15, 60],
                  [15, 61],
                  [16, 60],
                  [15, 60],
                ],
              ],
            },
          },
        ],
        exceededTransferLimit: true,
      })
    }
    if (!pathname.startsWith('/rest/v1/')) return Response.json({ error: 'local_only' }, { status: 503 })
    // PostgreSQL has its own wall clock. Supply just the scheduler time for the two real RPCs.
    if (tracked && /\/rpc\/gridex_internal_job_(claim|watch)_v1$/.test(pathname)) {
      const args = await req.json()
      req = new Request(req.url, {
        method: req.method,
        headers: req.headers,
        body: JSON.stringify({ ...args, p_at: new Date().toISOString() }),
      })
    }
    const result = await local(req)
    if (cutAt && calls >= cutAt) {
      off = true
      return Response.json({ code: '57014', message: 'response lost' }, { status: 400 })
    }
    if (!result.ok) errors.push(pathname + ' ' + (await result.clone().text()).slice(0, 125))
    return result
  }
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(time)
}
async function stop() {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  await s.stop()
}

function reset() {
  calls = 0
  errors.length = 0
  s.calls.length = 0
  s.unsupported.length = 0
}
async function run(path: string) {
  const { GET } = await routes[path.split('?')[0]]()
  const r = await GET(
    new NextRequest('https://unit.invalid' + path, { headers: { authorization: 'Bearer ' + scheduler } }),
  )
  return { status: r.status, body: await r.json() }
}
// Lose a committed database response, then deny the rest of that invocation.
async function interrupt(path: string, at: number) {
  reset()
  cutAt = at
  try {
    await run(path).catch(() => null)
    return off
  } finally {
    cutAt = 0
    off = false
    reset()
  }
}
export const cron = { tracked, start, stop, run, reset, interrupt, errors, provider, db: s.db, unsupported: s.unsupported }
export { jobs }
