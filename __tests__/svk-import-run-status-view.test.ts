/* eslint-disable @typescript-eslint/no-explicit-any -- finite read-only query port */
// Read-only platform-admin view of SVK geometry import runs (JOBS-03 follow-up).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  rows: [] as Record<string, any>[],
  queries: [] as Array<{ table: string; select: string; eq: Array<[string, unknown]> }>,
  admin: true,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: async () => {
    if (!db.admin) throw new Error('Endast platform admin kan utföra den här åtgärden.')
    return { userId: 'admin-1', isAdmin: true }
  },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    const query = { table, select: '', eq: [] as Array<[string, unknown]> }
    db.queries.push(query)
    const q: any = {
      select: (value: string) => { query.select = value; return q },
      eq: (key: string, value: unknown) => { query.eq.push([key, value]); return q },
      order: () => q,
      limit: () => q,
      then(resolve: (value: unknown) => unknown, reject: (value: unknown) => unknown) {
        const rows = db.rows.filter((row) => query.eq.every(([k, v]) => row[k] === v))
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject)
      },
    }
    return q
  },
} }))

import { loadSvkImportRunStatus } from '@/lib/energy/svkImportRunStatus'

function run(id: string, status: string, metadata: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    id, source: 'svk_arcgis', import_type: 'grid_area_geometries', status,
    started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:05:00Z',
    metadata, error_log: [], ...extra,
  }
}

beforeEach(() => {
  db.admin = true
  db.queries = []
  db.rows = [
    run('run-review', 'failed', { reconciliation_status: 'needs_review', reconciliation_attempts: 8, reconciliation_last_attempt_at: '2026-12-02T09:00:00Z' },
      { error_log: [{ message: 'raw payload with details', code: '23505', details: 'secret-ish detail', hint: 'h' }] }),
    run('run-retry', 'failed', { reconciliation_status: 'failed_retryable', reconciliation_attempts: '3', reconciliation_last_attempt_at: 'not-a-date' }),
    run('run-ok', 'completed', { reconciliation_status: 'completed', reconciliation_attempts: 1 }),
    run('run-running', 'running', {}, { completed_at: null }),
    run('other-source', 'failed', { reconciliation_status: 'needs_review' }, { source: 'actor_registry' }),
  ]
})

describe('loadSvkImportRunStatus', () => {
  it('maps runs to a safe view model with the error code only', async () => {
    const rows = await loadSvkImportRunStatus()
    expect(rows.map((r) => r.id)).toEqual(['run-review', 'run-retry', 'run-ok', 'run-running'])
    const review = rows[0]
    expect(review).toEqual({
      id: 'run-review', status: 'failed', reconciliationStatus: 'needs_review', needsAction: true,
      attempts: 8, lastAttemptAt: '2026-12-02T09:00:00Z',
      startedAt: '2026-12-01T10:00:00Z', finishedAt: '2026-12-01T10:05:00Z', errorCode: '23505',
    })
    expect(JSON.stringify(rows)).not.toMatch(/raw payload|secret-ish|"hint"|"message"|"details"/)
    expect(rows[1]).toMatchObject({ reconciliationStatus: 'failed_retryable', needsAction: true, attempts: 3, lastAttemptAt: null, errorCode: null })
    expect(rows[2]).toMatchObject({ needsAction: false, attempts: 1 })
    expect(rows[3]).toMatchObject({ reconciliationStatus: null, attempts: null, finishedAt: null, needsAction: false })
  })

  it('scopes the query to SVK geometry runs and never selects raw columns beyond what it maps', async () => {
    await loadSvkImportRunStatus()
    expect(db.queries).toHaveLength(1)
    expect(db.queries[0].table).toBe('platform_data_import_runs')
    expect(db.queries[0].eq).toEqual([['source', 'svk_arcgis'], ['import_type', 'grid_area_geometries']])
  })

  it('filters to runs that need action', async () => {
    const rows = await loadSvkImportRunStatus({ needsActionOnly: true })
    expect(rows.map((r) => r.id)).toEqual(['run-review', 'run-retry'])
  })

  it('denies non platform admins before any data read', async () => {
    db.admin = false
    await expect(loadSvkImportRunStatus()).rejects.toThrow(/platform admin/)
    expect(db.queries).toHaveLength(0)
  })
})
