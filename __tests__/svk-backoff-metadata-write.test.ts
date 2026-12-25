/* eslint-disable @typescript-eslint/no-explicit-any -- finite stateful import-run port */
// audit: JOBS-03 (SVK backoff; not a masterplan-v2 ID)
// Follow-up to PR #1347: a failed write of the reconciliation backoff metadata
// (attempt counter / last attempt time) must fail the run, not be swallowed.
// Otherwise the counter never advances and the bounded retry never reaches needs_review.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  runs: [] as Record<string, any>[],
  updateError: null as { code: string; message: string } | null,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/energy/websiteResolutionCache', () => ({ purgeExpiredEnergyLookupCache: async () => {} }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string) => (name === 'gridex_reconcile_grid_owner_mappings_v1'
    ? { data: null, error: { code: '23505', message: 'synthetic mapping conflict' } }
    : { data: name === 'gridex_acquire_automation_lock' || name === 'gridex_release_automation_lock' ? true : 0, error: null }),
  from(table: string) {
    const predicates: Array<(row: Record<string, any>) => boolean> = []
    let patch: Record<string, any> | null = null
    let single = false
    const source = () => (table === 'platform_data_import_runs' ? db.runs : [])
    const q: any = {
      select: () => q, order: () => q, limit: () => q,
      update: (value: Record<string, any>) => { patch = value; return q },
      eq: (key: string, value: unknown) => { predicates.push((row) => row[key] === value); return q },
      maybeSingle: () => { single = true; return q },
      then(resolve: (value: unknown) => unknown, reject: (value: unknown) => unknown) {
        if (patch && db.updateError) return Promise.resolve({ data: null, error: db.updateError }).then(resolve, reject)
        const rows = source().filter((row) => predicates.every((p) => p(row)))
        if (patch) rows.forEach((row) => Object.assign(row, patch))
        return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(resolve, reject)
      },
    }
    return q
  },
} }))

import { retrySvkGridOwnerReconciliation } from '@/lib/energy/svkGeometryImport'
import { GET as cron } from '@/app/api/internal/platform/grid-areas/import/cron/route'

function failedRun() {
  return {
    id: 'run-1', source: 'svk_arcgis', import_type: 'grid_area_geometries', status: 'failed',
    started_at: '2026-12-01T00:00:00Z',
    metadata: { geodata_version: 'v1', reconciliation_status: 'failed_retryable', reconciliation_attempts: 1, reconciliation_last_attempt_at: '2026-11-01T00:00:00Z' },
  }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-secret')
  db.runs = [failedRun()]
  db.updateError = { code: '08006', message: 'synthetic write failure' }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('SVK reconciliation backoff metadata write', () => {
  it('rejects the retry and logs an error when the backoff metadata cannot be written', async () => {
    await expect(retrySvkGridOwnerReconciliation('run-1', { automatic: true })).rejects.toMatchObject({ message: 'synthetic write failure' })
    expect(console.error).toHaveBeenCalledWith('[svk-geometry-import] could not write import run', expect.objectContaining({
      event: 'svk_import_run_write_failed', runId: 'run-1', code: '08006',
    }))
  })

  it('makes the cron run fail instead of reporting a normal retry result', async () => {
    const response = await cron(new NextRequest('https://ops.example.test/api/internal/platform/grid-areas/import/cron', {
      headers: { authorization: 'Bearer synthetic-cron-secret' },
    }))
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ ok: false, code: 'svk_import_resume_failed' })
  })

  it('still records the attempt when the write succeeds', async () => {
    db.updateError = null
    await expect(retrySvkGridOwnerReconciliation('run-1', { automatic: true })).resolves.toMatchObject({ ok: false })
    expect(db.runs[0].metadata).toMatchObject({ reconciliation_status: 'failed_retryable', reconciliation_attempts: 2 })
  })
})
