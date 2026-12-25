// API-94: the existing energy platform cron purges expired lookup cache rows in a bounded batch.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), runs: 0 }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/energy/svkGeometryImport', () => ({
  DEFAULT_SVK_GRID_AREA_LAYER_ID: 1,
  DEFAULT_SVK_GRID_AREA_SERVICE_URL: 'https://svk.example.test',
  retrySvkGridOwnerReconciliation: vi.fn(),
  runSvkGeometryImport: vi.fn(async () => { io.runs += 1; return { ok: true } }),
  updateSvkImportRun: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => {
  const query = (data: unknown) => {
    const q: Record<string, unknown> = {}
    for (const name of ['select', 'eq', 'order', 'limit']) q[name] = () => q
    q.maybeSingle = async () => ({ data, error: null })
    q.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null })
    return q
  }
  return { supabaseService: {
    rpc: (name: string, ...args: unknown[]) => name === 'gridex_acquire_automation_lock' || name === 'gridex_release_automation_lock'
      ? Promise.resolve({ data: true, error: null }) : io.rpc(name, ...args),
    from: (table: string) => query(table === 'energy_geodata_versions'
      ? { version_key: 'v1', verified_at: new Date().toISOString(), source_url: 'https://svk.example.test', metadata: { layer_id: 1 } }
      : null),
  } }
})

import { GET } from '@/app/api/internal/platform/grid-areas/import/cron/route'

const call = () => GET(new NextRequest('https://ops.example.test/api/internal/platform/grid-areas/import/cron', {
  headers: { authorization: 'Bearer synthetic-cron-secret' },
}))

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-secret')
  io.rpc.mockReset()
  io.runs = 0
})

describe('energy lookup cache purge in the energy cron', () => {
  it('purges one bounded batch and continues the geodata check', async () => {
    io.rpc.mockResolvedValue({ data: 3, error: null })
    const response = await call()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, reason: 'verified_geodata_is_fresh' })
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_purge_expired_energy_lookup_cache_v1', { p_limit: 500 })
  })

  it('does not let a failed purge stop the geodata import', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'synthetic timeout' } })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const response = await call()
    expect(response.status).toBe(200)
    expect(warn).toHaveBeenCalledWith('[website-energy-resolution-cache] expired purge failed', { code: '57014' })
  })

  it('does not purge for unauthorized calls', async () => {
    const response = await GET(new NextRequest('https://ops.example.test/api/internal/platform/grid-areas/import/cron'))
    expect(response.status).toBe(401)
    expect(io.rpc).not.toHaveBeenCalled()
  })
})
