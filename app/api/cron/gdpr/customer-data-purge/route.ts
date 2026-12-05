import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { withAutomationLock } from '@/lib/automation/locks'
import { supabaseService } from '@/lib/supabase/service'
import { supabasePurgeStorage, type Rpc } from '@/lib/gdpr/customerDataFileDeletionJob'
import { readCustomerDataPurgeCronConfig, runCustomerDataPurgeForCompanies } from '@/lib/gdpr/customerDataPurgeCron'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const COMPANY_PAGE_SIZE = 250
const POSTGRES_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

async function listPurgeCompanyIds(): Promise<string[]> {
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
        throw new Error('customer_data_purge_invalid_company_selection')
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
          actorUserId: config.actorUserId,
          dryRun: config.dryRun,
          rpc: serviceRpc,
          storage: supabasePurgeStorage(supabaseService),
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
      ? 'automation_already_running' : 'customer_data_purge_cron_failed'
    log('failed', { runId, code })
    return NextResponse.json({ ok: false, code, run_id: runId }, { status: code === 'automation_already_running' ? 409 : 500 })
  }
}

export async function GET(request: NextRequest) { return run(request) }
export async function POST(request: NextRequest) { return run(request) }
