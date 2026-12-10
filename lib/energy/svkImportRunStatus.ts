import 'server-only'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'

// Read-only operator view of SVK geometry import runs. Only safe, mapped fields leave
// this module: error payloads are reduced to their code, never message/details/hint.
export const SVK_IMPORT_RUN_ACTION_STATUSES = ['needs_review', 'failed_retryable'] as const

export type SvkImportRunStatusRow = {
  id: string
  status: string
  reconciliationStatus: string | null
  needsAction: boolean
  attempts: number | null
  lastAttemptAt: string | null
  startedAt: string | null
  finishedAt: string | null
  errorCode: string | null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isoOrNull(value: unknown): string | null {
  const raw = text(value)
  return raw && Number.isFinite(Date.parse(raw)) ? raw : null
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function firstErrorCode(errorLog: unknown): string | null {
  if (!Array.isArray(errorLog)) return null
  for (const entry of errorLog) {
    const code = text(record(entry).code)
    if (code) return code
  }
  return null
}

export function mapSvkImportRun(row: Record<string, unknown>): SvkImportRunStatusRow {
  const metadata = record(row.metadata)
  const reconciliationStatus = text(metadata.reconciliation_status)
  const attempts = Number(metadata.reconciliation_attempts)
  return {
    id: String(row.id),
    status: text(row.status) ?? 'unknown',
    reconciliationStatus,
    needsAction: (SVK_IMPORT_RUN_ACTION_STATUSES as readonly string[]).includes(reconciliationStatus ?? ''),
    attempts: metadata.reconciliation_attempts != null && Number.isInteger(attempts) && attempts >= 0 ? attempts : null,
    lastAttemptAt: isoOrNull(metadata.reconciliation_last_attempt_at),
    startedAt: isoOrNull(row.started_at),
    finishedAt: isoOrNull(row.completed_at),
    errorCode: firstErrorCode(row.error_log),
  }
}

export type SvkImportRunStatusResult = {
  rows: SvkImportRunStatusRow[]
  // Exact count of all SVK runs needing action, independent of the row limit.
  needsActionCount: number
}

function svkRunsQuery(columns: string, options?: { head: true; count: 'exact' }) {
  return supabaseService
    .from('platform_data_import_runs')
    .select(columns, options)
    .eq('source', 'svk_arcgis')
    .eq('import_type', 'grid_area_geometries')
}

const RECONCILIATION_STATUS_PATH = 'metadata->>reconciliation_status'

export async function loadSvkImportRunStatus(options: { needsActionOnly?: boolean; limit?: number } = {}): Promise<SvkImportRunStatusResult> {
  // Same platform-admin gate as the SVK import API; throws before any read.
  await requirePlatformAdminActionAccess()
  // Platform-global operational data, read server-side after the gate (as the
  // network-owners import history does). Never imported into client code.
  // The needs-action filter runs in the query, before the limit, so older runs
  // needing action are never hidden behind newer ones.
  let rowsQuery = svkRunsQuery('id,status,started_at,completed_at,metadata,error_log')
  if (options.needsActionOnly) rowsQuery = rowsQuery.in(RECONCILIATION_STATUS_PATH, [...SVK_IMPORT_RUN_ACTION_STATUSES])
  const [rowsResult, countResult] = await Promise.all([
    rowsQuery
      .order('started_at', { ascending: false })
      .limit(Math.min(Math.max(options.limit ?? 50, 1), 200)),
    svkRunsQuery('id', { head: true, count: 'exact' })
      .in(RECONCILIATION_STATUS_PATH, [...SVK_IMPORT_RUN_ACTION_STATUSES]),
  ])
  if (rowsResult.error) throw rowsResult.error
  if (countResult.error) throw countResult.error
  return {
    rows: ((rowsResult.data ?? []) as unknown as Record<string, unknown>[]).map(mapSvkImportRun),
    needsActionCount: countResult.count ?? 0,
  }
}
