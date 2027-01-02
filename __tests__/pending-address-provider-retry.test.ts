import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(), configured: true, postal: vi.fn(), exact: vi.fn(), resolve: vi.fn(),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://address.example.invalid', 'test', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: ports.fetch },
  }) }
})
vi.mock('@/lib/energy/opsPrecisionGridOwnerResolution', () => ({
  resolveOpsPapiliteGridOwnerForSite: ports.postal, DEFAULT_OPS_PAPILITE_GRID_OWNER_MIN_CONFIDENCE: 0.95,
}))
vi.mock('@/lib/energy/lantmaterietExactAddress', () => ({
  lantmaterietExactAddressConfigured: () => ports.configured, ensureLantmaterietExactAddressPoint: ports.exact,
}))
vi.mock('@/lib/energy/resolver', () => ({ resolveEnergyContext: ports.resolve }))
import { processPendingExactAddressResolutions as run } from '@/lib/energy/pendingExactAddressResolution'

const job = {
  id: 'job', company_id: 'company', customer_id: 'customer', customer_site_id: 'site', status: 'queued',
  result: {} as Record<string, unknown>,
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  job.result = { dependency_code: 'grid_owner_resolution', dependency_wait: true }
  ports.configured = true
  ports.postal.mockResolvedValue({ status: 'papilite_no_match' })
  const site = { id: 'site' }
  ports.resolve.mockImplementation(async () => {
    Object.assign(site, { grid_owner_id: 'owner', grid_area_code: 'area' })
    return { resolutionStatus: 'grid_area_master_validated' }
  })
  ports.fetch.mockImplementation(async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/customer_sites')) return Response.json([site])
    if (url.pathname.endsWith('/grid_owner_information_requests')) return Response.json([])
    if (!url.pathname.endsWith('/customer_operation_jobs')) throw Error('unexpected_table')
    if (init?.method !== 'PATCH') return Response.json([job])
    if (url.searchParams.get('id') !== 'eq.job' || url.searchParams.get('status') !== 'eq.queued') throw Error('wrong_job')
    job.result = JSON.parse(String(init.body)).result
    return new Response(null, { status: 204 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it('larmar vid avbrott utan reservväg och försöker igen när väntetiden gått ut', async () => {
  ports.configured = false
  ports.postal.mockResolvedValueOnce({ status: 'papilite_unavailable' })
  expect(await run()).toMatchObject({ errors: 1, woken: 0 })
  expect(job.result).toMatchObject({
    dependency_wait: true, exact_address_status: 'technical_error', papilite_precision_status: 'papilite_unavailable',
  })
  expect((await run()).scanned).toBe(0)
  vi.setSystemTime(Date.now() + 55 * 60_000)
  expect(await run()).toMatchObject({ errors: 0, scanned: 1 })
  expect(job.result.papilite_precision_status).toBe('papilite_no_match')
  expect(ports.exact).not.toHaveBeenCalled()
})

it.each(['unauthorized', 'invalid_response', 'provider_unavailable', 'invalid_address', 'no_match', 'ambiguous'])(
  'bevarar resultatet %s från reservvägen och larmar enbart vid driftfel', async status => {
    ports.postal.mockResolvedValueOnce({ status: 'papilite_unavailable' })
    ports.exact.mockResolvedValueOnce({ status })
    const errors = ['invalid_address', 'no_match', 'ambiguous'].includes(status) ? 0 : 1
    expect(await run()).toMatchObject({ errors, woken: 0, attempted: 1 })
    expect(job.result).toMatchObject({ dependency_code: 'grid_owner_resolution', exact_address_status: status })
    expect((await run()).scanned).toBe(0)
    expect(ports.resolve).not.toHaveBeenCalled()
  },
)

it('går vidare genom fungerande reservväg när första adressuppslaget ligger nere', async () => {
  ports.postal.mockResolvedValueOnce({ status: 'papilite_unavailable' })
  ports.exact.mockResolvedValueOnce({ status: 'cached' })
  expect(await run()).toMatchObject({ errors: 0, woken: 1, canonicalized: 1 })
  expect(job.result).toMatchObject({
    dependency_wait: false, grid_owner_resolution_mode: 'canonical_svk_exact_point', canonical_grid_owner_id: 'owner',
  })
})
