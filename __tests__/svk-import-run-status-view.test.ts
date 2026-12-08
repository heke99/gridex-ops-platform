/* eslint-disable @typescript-eslint/no-explicit-any -- finite read-only query port */
// Read-only platform-admin view of SVK geometry import runs (JOBS-03 follow-up).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  rows: [] as Record<string, any>[],
  queries: [] as Array<{ table: string; select: string; head: boolean; eq: Array<[string, unknown]>; in: Array<[string, unknown[]]>; limit: number | null }>,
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
    const query = { table, select: '', head: false, eq: [] as Array<[string, unknown]>, in: [] as Array<[string, unknown[]]>, limit: null as number | null }
    db.queries.push(query)
    const read = (row: Record<string, any>, key: string) => {
      const json = /^(\w+)->>(\w+)$/.exec(key)
      return json ? row[json[1]]?.[json[2]] : row[key]
    }
    const q: any = {
      select: (value: string, opts?: { head?: boolean; count?: string }) => { query.select = value; query.head = opts?.head === true && opts?.count === 'exact'; return q },
      eq: (key: string, value: unknown) => { query.eq.push([key, value]); return q },
      in: (key: string, values: unknown[]) => { query.in.push([key, values]); return q },
      order: () => q,
      limit: (n: number) => { query.limit = n; return q },
      then(resolve: (value: unknown) => unknown, reject: (value: unknown) => unknown) {
        const matched = db.rows
          .filter((row) => query.eq.every(([k, v]) => read(row, k) === v))
          .filter((row) => query.in.every(([k, vs]) => vs.includes(read(row, k))))
          .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))
        const result = query.head
          ? { data: null, count: matched.length, error: null }
          : { data: query.limit == null ? matched : matched.slice(0, query.limit), error: null }
        return Promise.resolve(result).then(resolve, reject)
      },
    }
    return q
  },
} }))

import { loadSvkImportRunStatus } from '@/lib/energy/svkImportRunStatus'

function run(id: string, status: string, metadata: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    id, source: 'svk_arcgis', import_type: 'grid_area_geometries', status,
    started_at: `2026-12-01T10:0${5 - db.rows.length}:00Z`, completed_at: '2026-12-01T10:05:00Z',
    metadata, error_log: [], ...extra,
  }
}

beforeEach(() => {
  db.admin = true
  db.queries = []
  db.rows = []
  ;[
    () => run('run-review', 'failed', { reconciliation_status: 'needs_review', reconciliation_attempts: 8, reconciliation_last_attempt_at: '2026-12-02T09:00:00Z' },
      { error_log: [{ message: 'raw payload with details', code: '23505', details: 'secret-ish detail', hint: 'h' }] }),
    () => run('run-retry', 'failed', { reconciliation_status: 'failed_retryable', reconciliation_attempts: '3', reconciliation_last_attempt_at: 'not-a-date' }),
    () => run('run-ok', 'completed', { reconciliation_status: 'completed', reconciliation_attempts: 1 }),
    () => run('run-running', 'running', {}, { completed_at: null }),
    () => run('other-source', 'failed', { reconciliation_status: 'needs_review' }, { source: 'actor_registry' }),
  ].forEach((make) => db.rows.push(make()))
})

describe('loadSvkImportRunStatus', () => {
  it('maps runs to a safe view model with the error code only', async () => {
    const { rows, needsActionCount } = await loadSvkImportRunStatus()
    expect(needsActionCount).toBe(2)
    expect(rows.map((r) => r.id)).toEqual(['run-review', 'run-retry', 'run-ok', 'run-running'])
    const review = rows[0]
    expect(review).toEqual({
      id: 'run-review', status: 'failed', reconciliationStatus: 'needs_review', needsAction: true,
      attempts: 8, lastAttemptAt: '2026-12-02T09:00:00Z',
      startedAt: '2026-12-01T10:05:00Z', finishedAt: '2026-12-01T10:05:00Z', errorCode: '23505',
    })
    expect(JSON.stringify(rows)).not.toMatch(/raw payload|secret-ish|"hint"|"message"|"details"/)
    expect(rows[1]).toMatchObject({ reconciliationStatus: 'failed_retryable', needsAction: true, attempts: 3, lastAttemptAt: null, errorCode: null })
    expect(rows[2]).toMatchObject({ needsAction: false, attempts: 1 })
    expect(rows[3]).toMatchObject({ reconciliationStatus: null, attempts: null, finishedAt: null, needsAction: false })
  })

  it('scopes the query to SVK geometry runs and never selects raw columns beyond what it maps', async () => {
    await loadSvkImportRunStatus()
    for (const query of db.queries) {
      expect(query.table).toBe('platform_data_import_runs')
      expect(query.eq).toEqual([['source', 'svk_arcgis'], ['import_type', 'grid_area_geometries']])
      expect(query.select).not.toMatch(/\*/)
    }
  })

  it('filters to runs that need action', async () => {
    const { rows } = await loadSvkImportRunStatus({ needsActionOnly: true })
    expect(rows.map((r) => r.id)).toEqual(['run-review', 'run-retry'])
  })

  it('finds old needs-action runs beyond the limit and counts all of them', async () => {
    db.rows = [
      ...Array.from({ length: 10 }, (_, i) => ({ ...run(`new-${i}`, 'completed', { reconciliation_status: 'completed' }), started_at: `2026-12-0${(i % 5) + 3}T1${i % 10}:00:00Z` })),
      { ...run('old-review', 'failed', { reconciliation_status: 'needs_review', reconciliation_attempts: 8 }), started_at: '2026-01-01T00:00:00Z' },
      { ...run('older-retry', 'failed', { reconciliation_status: 'failed_retryable', reconciliation_attempts: 2 }), started_at: '2025-12-01T00:00:00Z' },
    ]
    const all = await loadSvkImportRunStatus({ limit: 5 })
    expect(all.rows).toHaveLength(5)
    expect(all.rows.some((r) => r.id === 'old-review')).toBe(false)
    expect(all.needsActionCount).toBe(2)
    const filtered = await loadSvkImportRunStatus({ needsActionOnly: true, limit: 1 })
    expect(filtered.rows.map((r) => r.id)).toEqual(['old-review'])
    expect(filtered.needsActionCount).toBe(2)
  })

  it('denies non platform admins before any data read', async () => {
    db.admin = false
    await expect(loadSvkImportRunStatus()).rejects.toThrow(/platform admin/)
    expect(db.queries).toHaveLength(0)
  })
})
