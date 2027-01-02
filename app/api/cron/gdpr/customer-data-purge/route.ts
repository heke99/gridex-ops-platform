import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { withAutomationLock } from '@/lib/automation/locks'
import { supabaseService } from '@/lib/supabase/service'
import { listRetentionCronCompanyIds } from '@/lib/gdpr/retentionCronCompanies'
import { supabasePurgeStorage, type Rpc } from '@/lib/gdpr/customerDataFileDeletionJob'
import { CUSTOMER_DATA_PURGE_BATCH_DEFAULTS, readCustomerDataPurgeCronConfig, runCustomerDataPurgeForCompanies } from '@/lib/gdpr/customerDataPurgeCron'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const listPurgeCompanyIds = () => listRetentionCronCompanyIds('customer_data_purge_invalid_company_selection')

const serviceRpc: Rpc = async <T,>(fn: string, args: Record<string, unknown>) => {
  const { data, error } = await supabaseService.rpc(fn as never, args as never)
  return { data: (data ?? null) as T | null, error: error ? { message: error.message, code: error.code } : null }
}

function log(event: string, fields: Record<string, unknown>) {
  console.info(JSON.stringify({ source: 'customer_data_purge_cron', event, ...fields }))
}

async function run(request: NextRequest) {
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'CUSTOMER_DATA_PURGE_CRON_SECRET', allowVercelCron: true })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  }
  const config = readCustomerDataPurgeCronConfig(process.env, request.nextUrl.searchParams.get('dry_run'))
  if (!config.enabled) {
    log('disabled', {})
    return NextResponse.json({ ok: true, skipped: 'disabled' })
  }
  const startedAt = Date.now()
  const runId = randomUUID()
  try {
    const companies = await withAutomationLock({
      lockKey: 'gdpr:customer-data-purge:daily',
      ttlSeconds: 3600,
      metadata: { source: 'customer_data_purge_cron', dry_run: config.dryRun },
      run: async () => {
        const companyIds = await listPurgeCompanyIds()
        log('started', { runId, dryRun: config.dryRun, companyCount: companyIds.length })
        return runCustomerDataPurgeForCompanies({
          companyIds,
          batch: { timeBudgetMs: Math.max(0, CUSTOMER_DATA_PURGE_BATCH_DEFAULTS.timeBudgetMs - (Date.now() - startedAt)) },
          actorUserId: config.actorUserId,
          dryRun: config.dryRun,
          rpc: serviceRpc,
          storage: supabasePurgeStorage(supabaseService),
          log: (event, fields) => log(event, { runId, ...fields }),
        })
      },
    })
    const ok = companies.every(company => company.ok)
    const failed = companies.filter(company => company.status === 'failed' || company.status === 'check_unavailable').length
    // Varje bolag räknas i högst en grupp: 'failed'/'check_unavailable' går före ofullständigt.
    const incomplete = companies.filter(company => company.status === 'work_remaining').length
    const unavailableChecks = companies.reduce((total, company) => total + (company.files?.recheckUnavailable ?? 0), 0)
    const httpStatus = ok ? 200 : 207
    log('finished', {
      httpStatus, elapsedMs: Date.now() - startedAt,
      runId, ok, dryRun: config.dryRun, companyCount: companies.length,
      failedCount: failed, incompleteCount: incomplete, unavailableCheckCount: unavailableChecks,
    })
    return NextResponse.json(
      { ok, run_id: runId, dry_run: config.dryRun, failed_count: failed, incomplete_count: incomplete, unavailable_check_count: unavailableChecks, companies },
      { status: httpStatus },
    )
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === 'automation_already_running'
      ? 'automation_already_running' : 'customer_data_purge_cron_failed'
    log('failed', { runId, code })
    return NextResponse.json({ ok: false, code, run_id: runId }, { status: code === 'automation_already_running' ? 409 : 500 })
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => run(request))
}
export async function POST(request: NextRequest) { return run(request) }
