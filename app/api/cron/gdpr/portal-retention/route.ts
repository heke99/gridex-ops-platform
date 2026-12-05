import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { withAutomationLock } from '@/lib/automation/locks'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { getBaseAppUrl } from '@/lib/auth/urls'
import { sendCompanyEmail } from '@/lib/email/sendCompanyEmail'
import {
  readPortalRetentionCronConfig,
  runPortalRetentionForCompanies,
  type Rpc,
  type SendClosureNotice,
} from '@/lib/gdpr/portalRetentionCron'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const COMPANY_PAGE_SIZE = 250
const POSTGRES_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

async function listCompanyIds(): Promise<string[]> {
  const ids: string[] = []
  let after: string | undefined
  for (;;) {
    let query = supabaseService.from('companies').select('id').neq('status', 'deleted_test_only').order('id').limit(COMPANY_PAGE_SIZE)
    if (after !== undefined) query = query.gt('id', after)
    const { data, error } = await query
    if (error) throw error
    if (!Array.isArray(data) || data.length === 0) return ids
    for (const row of data) {
      const id = row?.id
      if (typeof id !== 'string' || !POSTGRES_UUID.test(id) || (after !== undefined && id <= after)) {
        throw new Error('portal_retention_invalid_company_selection')
      }
      ids.push(id)
      after = id
    }
  }
}

const serviceRpc: Rpc = async <T,>(fn: string, args: Record<string, unknown>) => {
  const { data, error } = await supabaseService.rpc(fn as never, args as never)
  return { data: (data ?? null) as T | null, error: error ? { message: error.message, code: error.code } : null }
}

type CustomerLookup = {
  eq: (column: string, value: string) => {
    maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>
  }
}

// Aviseringsmejl via befintlig tenant-mejlkedja (mall, avsändarprofil, outbox).
const sendNotice: SendClosureNotice = async ({ companyId, customerId, accessClosureDate, idempotencyKey }) => {
  const db = tenantDb(companyId)
  const [{ data: customer, error: customerError }, { data: company, error: companyError }] = await Promise.all([
    (db.from('customers').select('id,email,first_name,full_name,name,customer_number') as CustomerLookup).eq('id', customerId).maybeSingle(),
    db.unscoped().from('companies').select('id,name,support_email').eq('id', companyId).maybeSingle(),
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
      portal_url: getBaseAppUrl(),
    },
    metadata: { source: 'portal_retention_cron', customer_number: customer.customer_number ?? null },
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
  const config = readPortalRetentionCronConfig(process.env, request.nextUrl.searchParams.get('dry_run'))
  if (!config.enabled) {
    log('disabled', {})
    return NextResponse.json({ ok: true, skipped: 'disabled' })
  }
  const runId = randomUUID()
  try {
    const companies = await withAutomationLock({
      lockKey: 'gdpr:portal-retention:daily',
      ttlSeconds: 3600,
      metadata: { source: 'portal_retention_cron', dry_run: config.dryRun },
      run: async () => {
        const companyIds = await listCompanyIds()
        log('started', { runId, dryRun: config.dryRun, companyCount: companyIds.length })
        return runPortalRetentionForCompanies({
          companyIds,
          actorUserId: config.actorUserId,
          dryRun: config.dryRun,
          rpc: serviceRpc,
          sendNotice,
          log: (event, fields) => log(event, { runId, ...fields }),
        })
      },
    })
    const failed = companies.filter(company => !company.ok).length
    log('finished', { runId, dryRun: config.dryRun, companyCount: companies.length, failedCount: failed })
    return NextResponse.json(
      { ok: failed === 0, run_id: runId, dry_run: config.dryRun, failed_count: failed, companies },
      { status: failed === 0 ? 200 : 207 },
    )
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'automation_already_running'
      ? 'automation_already_running' : 'portal_retention_cron_failed'
    log('failed', { runId, code })
    return NextResponse.json({ ok: false, code, run_id: runId }, { status: code === 'automation_already_running' ? 409 : 500 })
  }
}

export async function GET(request: NextRequest) { return run(request) }
export async function POST(request: NextRequest) { return run(request) }
