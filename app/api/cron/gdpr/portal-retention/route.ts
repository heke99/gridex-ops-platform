import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { withAutomationLock } from '@/lib/automation/locks'
import { supabaseService } from '@/lib/supabase/service'
import { listRetentionCronCompanyIds } from '@/lib/gdpr/retentionCronCompanies'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { customerPortalUrlOf } from '@/lib/tenant/emailBranding'
import { sendCompanyEmail } from '@/lib/email/sendCompanyEmail'
import {
  readPortalRetentionCronConfig,
  runPortalRetentionForCompanies,
  type Rpc,
  type SendClosureNotice,
} from '@/lib/gdpr/portalRetentionCron'
import { previewRetentionBatch } from '@/lib/gdpr/retentionPreviewBatch'
import { runEnergySharingRetentionForCompanies } from '@/lib/gdpr/energySharingRetention'
import { runDataAttributionRetentionForCompanies, runUnattributedAnomalyRetention } from '@/lib/gdpr/dataAttributionRetention'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const listCompanyIds = () => listRetentionCronCompanyIds('portal_retention_invalid_company_selection')

const serviceRpc: Rpc = async <T,>(fn: string, args: Record<string, unknown>, range?: { from: number; to: number; orderBy: string }) => {
  const call = supabaseService.rpc(fn as never, args as never)
  const { data, error } = await (range ? call.order(range.orderBy as never).range(range.from, range.to) : call)
  return { data: (data ?? null) as T | null, error: error ? { message: error.message, code: error.code } : null }
}

type CustomerLookup = {
  eq: (column: string, value: string) => {
    maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>
  }
}

// Aviseringsmejl via befintlig tenant-mejlkedja (mall, avsändarprofil, outbox).
const sendNotice: SendClosureNotice = async ({ companyId, customerId, accessClosureDate, idempotencyKey, replacesCommunicationLogId }) => {
  const db = tenantDb(companyId)
  const [{ data: customer, error: customerError }, { data: company, error: companyError }] = await Promise.all([
    (db.from('customers').select('id,email,first_name,full_name,name,customer_number') as CustomerLookup).eq('id', customerId).maybeSingle(),
    db.unscoped().from('companies').select('id,name,support_email,customer_portal_url,branding').eq('id', companyId).maybeSingle(),
  ])
  if (customerError || companyError || !customer || !company) return { ok: false, errorCode: 'portal_retention_notice_lookup_failed' }
  const to = typeof customer.email === 'string' ? customer.email.trim() : ''
  if (!to) return { ok: false, errorCode: 'portal_retention_notice_no_customer_email' }
  const result = await sendCompanyEmail({
    companyId,
    customerId,
    eventKey: 'portal.access_closure_notice',
    templateKey: 'portal.access_closure_notice',
    to,
    legalOrCritical: true,
    idempotencyKey,
    variables: {
      customer_name: String(customer.full_name ?? customer.name ?? customer.first_name ?? ''),
      first_name: String(customer.first_name ?? ''),
      customer_number: String(customer.customer_number ?? ''),
      company_name: String(company.name ?? ''),
      access_closure_date: accessClosureDate,
      support_email: String(company.support_email ?? ''),
      portal_url: customerPortalUrlOf(company),
    },
    metadata: { source: 'portal_retention_cron', customer_number: customer.customer_number ?? null,
      ...(replacesCommunicationLogId ? { replaces_communication_log_id: replacesCommunicationLogId } : {}) },
  })
  const logId = result.log && typeof result.log === 'object' ? (result.log as { id?: unknown }).id : null
  if (!result.ok || typeof logId !== 'string') return { ok: false, errorCode: 'portal_retention_notice_queue_failed' }
  return { ok: true, communicationLogId: logId }
}

function log(event: string, fields: Record<string, unknown>) {
  console.info(JSON.stringify({ source: 'portal_retention_cron', event, ...fields }))
}

async function run(request: NextRequest) {
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'PORTAL_RETENTION_CRON_SECRET', allowVercelCron: true })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  }
  // Ett separat val, av som standard. Kan aldrig välja skarp körning.
  const previewBatch = process.env.PORTAL_RETENTION_BATCH_PREVIEW === '1'
  const config = readPortalRetentionCronConfig(process.env, previewBatch ? '1' : request.nextUrl.searchParams.get('dry_run'))
  if (!config.enabled) {
    log('disabled', {})
    return NextResponse.json({ ok: true, skipped: 'disabled' })
  }
  const runId = randomUUID()
  try {
    const result = await withAutomationLock({
      lockKey: 'gdpr:portal-retention:daily',
      ttlSeconds: 3600,
      metadata: { source: 'portal_retention_cron', dry_run: config.dryRun },
      run: async () => {
        const companyIds = await listCompanyIds()
        log('started', { runId, dryRun: config.dryRun, companyCount: companyIds.length })
        if (previewBatch) {
          const preview = await previewRetentionBatch({ companyIds, actorUserId: config.actorUserId, runId, rpc: serviceRpc })
          for (const row of preview.portal) {
            log('company_preview', { runId, companyId: row.companyId, ok: row.ok, errorCode: row.errorCode })
          }
          const unattributed = await runUnattributedAnomalyRetention({ actorUserId: config.actorUserId, dryRun: true, rpc: serviceRpc })
          return { ...preview, unattributed }
        }
        const portal = await runPortalRetentionForCompanies({
          companyIds,
          actorUserId: config.actorUserId,
          dryRun: config.dryRun,
          rpc: serviceRpc,
          sendNotice,
          log: (event, fields) => log(event, { runId, ...fields }),
        })
        // Energidelningsregistret (V2-ED-DDQ) gallras i samma körning och styrning.
        const energySharing = await runEnergySharingRetentionForCompanies({
          companyIds, actorUserId: config.actorUserId, dryRun: config.dryRun, rpc: serviceRpc,
        })
        log('energy_sharing_completed', { runId, dryRun: config.dryRun, failedCount: energySharing.filter(row => !row.ok).length })
        // Steg 9: avvikelser, bevakning och DGI-mätvärden per tillstånd (ägarbeslut 2026-12-10).
        const dataAttribution = await runDataAttributionRetentionForCompanies({
          companyIds, actorUserId: config.actorUserId, dryRun: config.dryRun, rpc: serviceRpc,
        })
        log('data_attribution_completed', { runId, dryRun: config.dryRun, failedCount: dataAttribution.filter(row => !row.ok).length })
        // Avvikelser utan bolag gallras en gång per körning (inte per bolag).
        const unattributed = await runUnattributedAnomalyRetention({ actorUserId: config.actorUserId, dryRun: config.dryRun, rpc: serviceRpc })
        log('data_attribution_unattributed_completed', { runId, dryRun: config.dryRun, ok: unattributed.ok })
        return { portal, energySharing, dataAttribution, unattributed }
      },
    })
    const { portal: companies, energySharing, dataAttribution, unattributed } = result
    const failed = companies.filter(company => !company.ok).length + (unattributed.ok ? 0 : 1)
      + (previewBatch ? 0 : energySharing.filter(company => !company.ok).length + dataAttribution.filter(company => !company.ok).length)
    log('finished', { runId, dryRun: config.dryRun, companyCount: companies.length, failedCount: failed })
    return NextResponse.json(
      { ok: failed === 0, run_id: runId, dry_run: config.dryRun, failed_count: failed, companies, energy_sharing: energySharing, data_attribution: dataAttribution, data_attribution_unattributed: unattributed },
      { status: failed === 0 ? 200 : 207 },
    )
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'automation_already_running'
      ? 'automation_already_running' : 'portal_retention_cron_failed'
    log('failed', { runId, code })
    return NextResponse.json({ ok: false, code, run_id: runId }, { status: code === 'automation_already_running' ? 409 : 500 })
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => run(request))
}
export async function POST(request: NextRequest) { return run(request) }
