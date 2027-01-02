import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { withAutomationLock } from '@/lib/automation/locks'
import { assertPlatformSchemaReady } from '@/lib/platform/schemaReadiness'
import { runProductionConsistencyChecks } from '@/lib/ops/reconciliation'
import { supabaseService } from '@/lib/supabase/service'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import type { Json } from '@/supabase/database.types'
import { serverErrorCode } from '@/lib/logging/serverErrorCode'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const COMPANY_PAGE_SIZE = 250
const POSTGRES_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

function clean(value: string | null): string | null {
  const normalized = String(value ?? '').trim()
  return normalized || null
}

function jsonObject(value: Json | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function canonicalChecksCompleted(result: Json, companyId: string): boolean {
  const companies = jsonObject(jsonObject(result)?.companies)
  const checks = jsonObject(companies?.[companyId.toLowerCase()])
  if (!checks) return false

  // The native function reports completed checks as counts and check failures as SQLSTATE strings.
  const outcomes = Object.values(checks)
  return outcomes.length > 0 && outcomes.every((count) => typeof count === 'number')
}

async function listReconciliationCompanyIds(): Promise<string[]> {
  const companyIds: string[] = []
  let after: string | undefined

  for (;;) {
    let query = supabaseService
      .from('companies')
      .select('id')
      .neq('status', 'deleted_test_only')
      .order('id')
      .limit(COMPANY_PAGE_SIZE)
    if (after !== undefined) query = query.gt('id', after)

    const { data, error } = await query
    if (error) throw error
    if (!Array.isArray(data) || data.length > COMPANY_PAGE_SIZE) {
      throw new Error('Daglig avstämning fick ett ogiltigt bolagsurval.')
    }
    // PostgREST may cap a page below the requested limit.
    if (data.length === 0) return companyIds

    for (const company of data) {
      const id = company?.id
      if (typeof id !== 'string' || !POSTGRES_UUID.test(id) || (after !== undefined && id <= after)) {
        throw new Error('Daglig avstämning fick ett ogiltigt bolagsurval.')
      }
      companyIds.push(id)
      after = id
    }
  }
}

async function run(request: NextRequest) {
  if (!authorizeScheduledRequest({
    request,
    dedicatedSecretEnv: 'RECONCILIATION_CRON_SECRET',
    allowVercelCron: true,
  })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  }

  const companyId = clean(request.nextUrl.searchParams.get('company_id'))
  try {
    await assertPlatformSchemaReady()
    const result = await withAutomationLock({
      lockKey: `reconciliation:daily:${companyId ?? 'all'}`,
      companyId,
      ttlSeconds: 3600,
      metadata: { source: 'daily_reconciliation_cron' },
      run: async () => {
        const companyIds = companyId ? [companyId] : await listReconciliationCompanyIds()
        const applicationChecks = await runProductionConsistencyChecks({ companyId })

        const companyResults = await mapWithConcurrency(companyIds, 4, async (scopedCompanyId) => {
          try {
            const canonicalResult = await supabaseService.rpc(
              'canonical_run_architecture_reconciliation',
              { p_company_id: scopedCompanyId },
            )
            if (canonicalResult.error) {
              return {
                company_id: scopedCompanyId,
                ok: false,
                error_code: canonicalResult.error.code ?? 'reconciliation_check_failed',
              }
            }
            return {
              company_id: scopedCompanyId,
              ok: canonicalChecksCompleted(canonicalResult.data, scopedCompanyId),
              checks: canonicalResult.data,
            }
          } catch {
            return { company_id: scopedCompanyId, ok: false, error_code: 'reconciliation_check_failed' }
          }
        })
        const failedCount = companyResults.filter((company) => !company.ok).length

        return {
          applicationChecks,
          canonicalArchitecture: {
            company_count: companyResults.length,
            failed_count: failedCount,
            ok: failedCount === 0,
            companies: companyResults,
          },
        }
      },
    })
    const ok = result.canonicalArchitecture.ok &&
      result.applicationChecks.checks.every((check) => check.error == null)
    return NextResponse.json({
      ok,
      ...(!ok ? { code: 'daily_reconciliation_incomplete' } : {}),
      result,
    }, { status: ok ? 200 : 503 })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'automation_already_running') {
      return NextResponse.json({ ok: false, code: error.code }, { status: 409 })
    }
    const traceId = randomUUID()
    console.error('[daily-reconciliation] failed', { traceId, code: serverErrorCode(error) })
    return NextResponse.json({
      ok: false,
      error: 'Den dagliga avstämningen kunde inte köras.',
      code: 'daily_reconciliation_failed',
      trace_id: traceId,
    }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => run(request))
}
export async function POST(request: NextRequest) { return run(request) }
