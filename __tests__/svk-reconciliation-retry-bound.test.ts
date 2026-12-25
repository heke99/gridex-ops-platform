/* eslint-disable @typescript-eslint/no-explicit-any -- finite stateful import-run port */
// JOBS-03 (audit 2026-12-02): an SVK grid-owner reconciliation that keeps failing was
// retried by the 10-minute cron forever, without backoff or a terminal state, and every
// such run returned before the geodata freshness check, blocking all later imports.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  runs: [] as Record<string, any>[],
  rpcCalls: [] as string[],
  reconcileError: { code: '23505', message: 'synthetic mapping conflict' } as { code: string; message: string } | null,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string) => {
    db.rpcCalls.push(name)
    if (name === 'gridex_acquire_automation_lock' || name === 'gridex_release_automation_lock') return { data: true, error: null }
    if (name === 'gridex_reconcile_grid_owner_mappings_v1') return { data: null, error: db.reconcileError }
    return { data: 0, error: null }
  },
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
        const rows = source().filter((row) => predicates.every((p) => p(row)))
        if (patch) rows.forEach((row) => Object.assign(row, patch))
        return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(resolve, reject)
      },
    }
    return q
  },
} }))

import {
  SVK_RECONCILIATION_MAX_ATTEMPTS,
  retrySvkGridOwnerReconciliation,
} from '@/lib/energy/svkGeometryImport'
import { GET as cron } from '@/app/api/internal/platform/grid-areas/import/cron/route'

const NOW = new Date('2026-12-02T12:00:00Z')

function failedRun(metadata: Record<string, unknown>) {
  return {
    id: 'run-1', source: 'svk_arcgis', import_type: 'grid_area_geometries', status: 'failed',
    started_at: '2026-12-01T00:00:00Z',
    metadata: { geodata_version: 'v1', reconciliation_status: 'failed_retryable', ...metadata },
  }
}

const reconcileCalls = () => db.rpcCalls.filter((name) => name === 'gridex_reconcile_grid_owner_mappings_v1').length

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-secret')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  db.rpcCalls = []
  db.reconcileError = { code: '23505', message: 'synthetic mapping conflict' }
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('SVK grid-owner reconciliation retry', () => {
  it('counts every failed automatic attempt and keeps it retryable below the limit', async () => {
    db.runs = [failedRun({ reconciliation_attempts: 1, reconciliation_last_attempt_at: '2026-12-01T00:00:00Z' })]
    await expect(retrySvkGridOwnerReconciliation('run-1', { automatic: true })).resolves.toMatchObject({ ok: false })
    expect(reconcileCalls()).toBe(1)
    expect(db.runs[0].metadata).toMatchObject({
      reconciliation_status: 'failed_retryable',
      reconciliation_attempts: 2,
      reconciliation_last_attempt_at: NOW.toISOString(),
    })
  })

  it('does not call the reconciliation again before its backoff has elapsed', async () => {
    db.runs = [failedRun({ reconciliation_attempts: 3, reconciliation_last_attempt_at: new Date(NOW.getTime() - 60_000).toISOString() })]
    await expect(retrySvkGridOwnerReconciliation('run-1', { automatic: true }))
      .resolves.toMatchObject({ ok: false, error: 'reconciliation_retry_not_due' })
    expect(reconcileCalls()).toBe(0)
    expect(db.runs[0].metadata.reconciliation_attempts).toBe(3)
  })

  it('moves the run to needs_review after the last allowed attempt and logs it', async () => {
    db.runs = [failedRun({ reconciliation_attempts: SVK_RECONCILIATION_MAX_ATTEMPTS - 1, reconciliation_last_attempt_at: '2026-11-01T00:00:00Z' })]
    await retrySvkGridOwnerReconciliation('run-1', { automatic: true })
    expect(db.runs[0].metadata).toMatchObject({ reconciliation_status: 'needs_review', reconciliation_attempts: SVK_RECONCILIATION_MAX_ATTEMPTS })
    expect(console.error).toHaveBeenCalledWith('[svk-geometry-import] grid-owner reconciliation retry failed', expect.objectContaining({
      event: 'svk_reconciliation_retry_failed', runId: 'run-1', attempts: SVK_RECONCILIATION_MAX_ATTEMPTS, terminal: true, code: '23505',
    }))
  })

  it('keeps an explicit platform-admin retry available after needs_review', async () => {
    db.runs = [failedRun({ reconciliation_status: 'needs_review', reconciliation_attempts: SVK_RECONCILIATION_MAX_ATTEMPTS, reconciliation_last_attempt_at: NOW.toISOString() })]
    await expect(retrySvkGridOwnerReconciliation('run-1', { automatic: true }))
      .resolves.toMatchObject({ ok: false, error: 'reconciliation_not_retryable' })
    expect(reconcileCalls()).toBe(0)
    db.reconcileError = null
    await expect(retrySvkGridOwnerReconciliation('run-1')).resolves.toMatchObject({ ok: true })
    expect(db.runs[0]).toMatchObject({ status: 'completed', metadata: { reconciliation_status: 'completed' } })
  })

  it('lets the cron wait out the backoff without calling the reconciliation', async () => {
    db.runs = [failedRun({ reconciliation_attempts: 2, reconciliation_last_attempt_at: new Date(NOW.getTime() - 60_000).toISOString() })]
    const response = await cron(new NextRequest('https://ops.example.test/api/internal/platform/grid-areas/import/cron', {
      headers: { authorization: 'Bearer synthetic-cron-secret' },
    }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, reconciliation_retry: false, reason: 'reconciliation_retry_backoff' })
    expect(reconcileCalls()).toBe(0)
  })
})
