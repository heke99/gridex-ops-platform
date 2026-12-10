/* eslint-disable @typescript-eslint/no-explicit-any -- finite stateful import-run port */
// audit: JOBS-03 (SVK backoff; not a masterplan-v2 ID)
// Review follow-up on PR #1355: when a reconciliation bookkeeping write fails, the run
// must stay retryable (import path) and the retry must stay bounded (retry path).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  runs: [] as Record<string, any>[],
  versions: [] as Record<string, any>[],
  rpcCalls: [] as string[],
  failUpdate: (() => false) as (patch: Record<string, any>) => boolean,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/runtime/dependencyCircuit', () => ({ withDependencyCircuit: (_name: string, fn: () => unknown) => fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string) => {
    db.rpcCalls.push(name)
    if (name === 'gridex_reconcile_grid_owner_mappings_v1') return { data: null, error: { code: '23505', message: 'synthetic mapping conflict' } }
    if (name === 'gridex_stage_energy_geodata_features_v2') return { data: [{ rows_upserted: 0 }], error: null }
    return { data: null, error: null }
  },
  from(table: string) {
    const predicates: Array<(row: Record<string, any>) => boolean> = []
    let patch: Record<string, any> | null = null
    let single = false
    const source = () => (table === 'platform_data_import_runs' ? db.runs : table === 'energy_geodata_versions' ? db.versions : [])
    const q: any = {
      select: () => q, order: () => q, limit: () => q, single: () => { single = true; return q },
      update: (value: Record<string, any>) => { patch = value; return q },
      eq: (key: string, value: unknown) => { predicates.push((row) => row[key] === value); return q },
      maybeSingle: () => { single = true; return q },
      then(resolve: (value: unknown) => unknown, reject: (value: unknown) => unknown) {
        if (patch && table === 'platform_data_import_runs' && db.failUpdate(patch)) {
          return Promise.resolve({ data: null, error: { code: '08006', message: 'synthetic write failure' } }).then(resolve, reject)
        }
        const rows = source().filter((row) => predicates.every((p) => p(row)))
        if (patch) rows.forEach((row) => Object.assign(row, patch))
        return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(resolve, reject)
      },
    }
    return q
  },
} }))

import { retrySvkGridOwnerReconciliation, runSvkGeometryImport } from '@/lib/energy/svkGeometryImport'

const NOW = new Date('2026-12-02T12:00:00Z')
const reconcileCalls = () => db.rpcCalls.filter((name) => name === 'gridex_reconcile_grid_owner_mappings_v1').length

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ features: [] }), { headers: { 'content-type': 'application/json' } }))
  db.rpcCalls = []
  db.failUpdate = () => false
  db.versions = [{ id: 'gv-1', version_key: 'v1', status: 'importing' }]
  db.runs = [{ id: 'run-1', source: 'svk_arcgis', import_type: 'grid_area_geometries', status: 'running', metadata: { geodata_version: 'v1' } }]
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('SVK import path: reconciliation metadata write fails', () => {
  it('keeps the run failed_retryable with the attempt recorded and rethrows', async () => {
    let failed = false
    db.failUpdate = (patch) => {
      if (!failed && patch.metadata?.reconciliation_status === 'failed_retryable') { failed = true; return true }
      return false
    }
    await expect(runSvkGeometryImport({ runId: 'run-1' })).rejects.toMatchObject({ message: 'synthetic write failure' })
    expect(db.runs[0]).toMatchObject({
      status: 'failed',
      metadata: { geodata_version: 'v1', reconciliation_status: 'failed_retryable', reconciliation_attempts: 1, reconciliation_last_attempt_at: NOW.toISOString() },
    })
  })

  it('still rethrows the original error when the failure write also fails', async () => {
    db.failUpdate = (patch) => patch.status === 'failed'
    await expect(runSvkGeometryImport({ runId: 'run-1' })).rejects.toMatchObject({ message: 'synthetic write failure' })
  })
})

describe('SVK retry path: post-attempt write fails', () => {
  it('counts the attempt before calling the reconciliation, so the next tick waits for backoff', async () => {
    db.runs = [{ id: 'run-1', source: 'svk_arcgis', import_type: 'grid_area_geometries', status: 'failed', metadata: {
      geodata_version: 'v1', reconciliation_status: 'failed_retryable', reconciliation_attempts: 1, reconciliation_last_attempt_at: '2026-11-01T00:00:00Z',
    } }]
    db.failUpdate = (patch) => Array.isArray(patch.error_log)
    await expect(retrySvkGridOwnerReconciliation('run-1', { automatic: true })).rejects.toBeTruthy()
    expect(reconcileCalls()).toBe(1)
    expect(db.runs[0].metadata).toMatchObject({ reconciliation_attempts: 2, reconciliation_last_attempt_at: NOW.toISOString() })
    await expect(retrySvkGridOwnerReconciliation('run-1', { automatic: true })).resolves.toMatchObject({ error: 'reconciliation_retry_not_due' })
    expect(reconcileCalls()).toBe(1)
  })

  it('does not call the reconciliation when the attempt cannot be claimed', async () => {
    db.runs = [{ id: 'run-1', source: 'svk_arcgis', import_type: 'grid_area_geometries', status: 'failed', metadata: {
      geodata_version: 'v1', reconciliation_status: 'failed_retryable', reconciliation_attempts: 1, reconciliation_last_attempt_at: '2026-11-01T00:00:00Z',
    } }]
    db.failUpdate = () => true
    await expect(retrySvkGridOwnerReconciliation('run-1', { automatic: true })).rejects.toMatchObject({ message: 'synthetic write failure' })
    expect(reconcileCalls()).toBe(0)
  })
})
