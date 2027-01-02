import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { withAutomationLock } from '@/lib/automation/locks'
import { assertPlatformSchemaReady } from '@/lib/platform/schemaReadiness'
import { supabaseService } from '@/lib/supabase/service'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function clean(value: string | null): string | null {
  const text = String(value ?? '').trim()
  return text || null
}

// The old unscoped SQL call included every company regardless of status.
// Read the entire selection before writing, even if PostgREST caps the pages.
async function allCompanyIds() {
  const ids: string[] = []
  for (;;) {
    let after = ids.at(-1)
    let query = supabaseService.from('companies').select('id').order('id').limit(250)
    if (after) query = query.gt('id', after)
    const { data, error } = await query
    if (error || !Array.isArray(data)) throw new Error('company_selection_failed')
    if (!data.length) return ids
    for (const row of data) {
      const id = row?.id
      if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) || (after && id <= after)) {
        throw new Error('company_selection_invalid')
      }
      ids.push(id)
      after = id
    }
  }
}

async function reconcile(companyId: string) {
  const { data, error } = await supabaseService.rpc('gridex_run_end_to_end_reconciliation', { p_company_id: companyId })
  const row = Array.isArray(data) && data.length === 1 ? data[0] : null
  if (error || !row || typeof row.run_at !== 'string' || !Number.isFinite(Date.parse(row.run_at)) ||
      ![row.findings_opened, row.findings_resolved, row.total_open].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('end_to_end_reconciliation_failed')
  }
  const { findings_opened, findings_resolved, total_open, run_at } = row
  return { findings_opened, findings_resolved, total_open, run_at }
}

async function reconcileAll() {
  const ids = await allCompanyIds()
  // Each company resolves and reopens its own findings in one transaction.
  const rows = await mapWithConcurrency(ids, 4, async id => {
    try { return await reconcile(id) }
    catch { return null }
  })
  const failed = ids.filter((_, index) => !rows[index])
  const total = { findings_opened: 0, findings_resolved: 0, total_open: 0, run_at: '' }
  for (const row of rows) {
    if (!row) continue
    total.findings_opened += row.findings_opened
    total.findings_resolved += row.findings_resolved
    total.total_open += row.total_open
    if (!total.run_at || Date.parse(row.run_at) < Date.parse(total.run_at)) total.run_at = row.run_at
  }
  if (!ids.length) total.run_at = new Date().toISOString()
  if (!failed.length) return { ok: true, result: [total] }
  return {
    ok: false, code: 'end_to_end_reconciliation_incomplete',
    company_count: ids.length, failed_count: failed.length, failed_company_ids: failed,
    result: total.run_at ? [total] : [],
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
      lockKey: `reconciliation:end-to-end:${companyId ?? 'all'}`,
      companyId,
      ttlSeconds: 3600,
      metadata: { source: 'reconciliation_cron' },
      run: async () => companyId ? { ok: true, result: [await reconcile(companyId)] } : reconcileAll(),
    })
    return NextResponse.json(result, { status: result.ok ? 200 : 503 })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'automation_already_running') {
      return NextResponse.json({ ok: false, code: error.code }, { status: 409 })
    }
    const traceId = randomUUID()
    console.error('[end-to-end-reconciliation] failed', { traceId })
    return NextResponse.json({
      ok: false,
      error: 'End-to-end-avstämningen kunde inte köras.',
      code: 'end_to_end_reconciliation_failed',
      trace_id: traceId,
    }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => run(request))
}
export async function POST(request: NextRequest) { return run(request) }
