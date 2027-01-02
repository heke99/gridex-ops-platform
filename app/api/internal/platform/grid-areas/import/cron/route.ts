import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import {
  DEFAULT_SVK_GRID_AREA_LAYER_ID,
  DEFAULT_SVK_GRID_AREA_SERVICE_URL,
  retrySvkGridOwnerReconciliation,
  runSvkGeometryImport,
  updateSvkImportRun,
} from '@/lib/energy/svkGeometryImport'
import { purgeExpiredEnergyLookupCache } from '@/lib/energy/websiteResolutionCache'
import { withAutomationLock } from '@/lib/automation/locks'
import { supabaseService } from '@/lib/supabase/service'
import { serverErrorCode } from '@/lib/logging/serverErrorCode'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function sameSecret(candidate: string | null, expected: string) {
  if (!candidate) return false
  const left = Buffer.from(candidate)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

function authorized(request: NextRequest) {
  const expected = [process.env.GRID_AREA_IMPORT_CRON_SECRET, process.env.CRON_SECRET]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ')
    ? header.slice('bearer '.length).trim()
    : request.headers.get('x-cron-secret')?.trim() ?? null
  return expected.some((secret) => sameSecret(token, secret))
}

function importMetadata(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => executeScheduledJob(request))
}

async function executeScheduledJob(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  // API-94: this energy platform cron also retires expired resolver cache rows (bounded, non-blocking).
  await purgeExpiredEnergyLookupCache()
  try {
    // The cursor read, the import and its reconciliation belong to one run.
    return await withAutomationLock({
      lockKey: 'platform:svk:grid-area-import',
      ttlSeconds: 600,
      run: importNextPage,
    })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'automation_already_running') {
      return NextResponse.json({ ok: false, code: error.code }, { status: 409 })
    }
    const traceId = randomUUID()
    console.error('[svk-geometry-import-cron] failed', { traceId, code: serverErrorCode(error) })
    return NextResponse.json({ ok: false, error: 'Importen kunde inte återupptas.', code: 'svk_import_resume_failed', trace_id: traceId }, { status: 500 })
  }
}

async function importNextPage() {
  const retryCandidates = await supabaseService
    .from('platform_data_import_runs')
    .select('id,metadata')
    .eq('source', 'svk_arcgis')
    .eq('import_type', 'grid_area_geometries')
    .eq('status', 'failed')
    .order('started_at', { ascending: false })
    .limit(10)
  if (retryCandidates.error) throw retryCandidates.error
  const retryable = retryCandidates.data?.find((run) => importMetadata(run.metadata).reconciliation_status === 'failed_retryable')
  if (retryable?.id) {
    const retryResult = await retrySvkGridOwnerReconciliation(String(retryable.id), { automatic: true })
    if (retryResult.error === 'reconciliation_retry_not_due') {
      // JOBS-03: the reconciliation still has priority, but waits out its backoff.
      return NextResponse.json({ ok: true, resumed: false, started: false, reconciliation_retry: false, reason: 'reconciliation_retry_backoff', run_id: retryResult.runId })
    }
    return NextResponse.json(
      { ok: retryResult.ok, resumed: false, started: false, reconciliation_retry: true, result: retryResult },
      { status: retryResult.ok ? 200 : 502 },
    )
  }

  const { data, error } = await supabaseService
    .from('platform_data_import_runs')
    .select('id,metadata')
    .eq('source', 'svk_arcgis')
    .eq('import_type', 'grid_area_geometries')
    .eq('status', 'running')
    .order('started_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  if (data?.id) {
    const metadata = importMetadata(data.metadata)
    const currentSource = String(metadata.service_url ?? '').replace(/\/$/, '') === DEFAULT_SVK_GRID_AREA_SERVICE_URL
      && Number(metadata.layer_id) === DEFAULT_SVK_GRID_AREA_LAYER_ID
    if (currentSource) {
      const result = await runSvkGeometryImport({
        runId: String(data.id),
        serviceUrl: metadata.service_url,
        layerId: metadata.layer_id,
        limit: metadata.page_size,
        offset: metadata.next_offset,
        actorUserId: process.env.GRIDEX_AUTOMATION_USER_ID ?? null,
      })
      return NextResponse.json(
        { ok: result.ok, resumed: true, started: false, result },
        { status: result.ok ? 200 : 502 },
      )
    }

    const now = new Date().toISOString()
    await updateSvkImportRun(String(data.id), {
      status: 'failed',
      completed_at: now,
      error_log: [{
        message: 'Pågående SVK-import avbröts eftersom källtjänsten har ersatts.',
        code: 'svk_import_source_superseded',
        details: String(metadata.service_url ?? ''),
        hint: DEFAULT_SVK_GRID_AREA_SERVICE_URL,
      }],
    })
    if (typeof metadata.geodata_version === 'string') {
      await supabaseService
        .from('energy_geodata_versions')
        .update({ status: 'failed', coverage_status: 'failed', completed_at: now, updated_at: now })
        .eq('version_key', metadata.geodata_version)
        .eq('status', 'importing')
    }
  }

  const maxAgeDaysRaw = Number(process.env.ENERGY_GEODATA_MAX_AGE_DAYS ?? '30')
  const maxAgeDays = Number.isFinite(maxAgeDaysRaw) ? Math.min(Math.max(maxAgeDaysRaw, 1), 365) : 30
  const latest = await supabaseService
    .from('energy_geodata_versions')
    .select('version_key,verified_at,completed_at,source_url,metadata')
    .eq('provider', 'svk_arcgis')
    .eq('status', 'verified')
    .order('verified_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (latest.error) throw latest.error
  const verifiedAt = latest.data?.verified_at ?? latest.data?.completed_at ?? null
  const latestMetadata = importMetadata(latest.data?.metadata)
  const sourceCurrent = String(latest.data?.source_url ?? '').replace(/\/$/, '') === DEFAULT_SVK_GRID_AREA_SERVICE_URL
    && Number(latestMetadata.layer_id) === DEFAULT_SVK_GRID_AREA_LAYER_ID
  const stale = !sourceCurrent || !verifiedAt || Date.now() - Date.parse(String(verifiedAt)) > maxAgeDays * 24 * 60 * 60 * 1000
  if (!stale) {
    return NextResponse.json({ ok: true, resumed: false, started: false, reason: 'verified_geodata_is_fresh', geodata_version: latest.data?.version_key ?? null })
  }

  const result = await runSvkGeometryImport({
    actorUserId: process.env.GRIDEX_AUTOMATION_USER_ID ?? null,
  })
  return NextResponse.json(
    { ok: result.ok, resumed: false, started: true, reason: 'geodata_missing_or_stale', result },
    { status: result.ok ? 200 : 502 },
  )
}
