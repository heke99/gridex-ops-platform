import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const cache = vi.hoisted(() => ({ write: vi.fn(async () => ({ error: null })) }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      if (!['platform_address_lookup_cache', 'energy_geodata_versions'].includes(table)) throw Error('unexpected_table')
      const query = {
        select: () => query, eq: () => query, or: () => query, order: () => query, limit: () => query,
        maybeSingle: async () => ({ data: null, error: null }), upsert: cache.write,
      }
      return query
    },
  },
}))

import { resolveOpsPapiliteGridOwnerForSite } from '@/lib/energy/opsPrecisionGridOwnerResolution'

const fetchProvider = vi.fn<typeof fetch>()
beforeEach(() => {
  vi.stubGlobal('fetch', fetchProvider)
  vi.stubEnv('PAPILITE_GEOCODE_URL', 'https://postal.example.invalid/')
  vi.stubEnv('PAPILITE_API_KEY', 'local-test')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

async function resolve(response: Response) {
  fetchProvider.mockResolvedValueOnce(response)
  const result = await resolveOpsPapiliteGridOwnerForSite({
    companyId: 'company', customerId: 'customer', siteId: 'site', postalCode: '111 22',
  })
  expect(fetchProvider).toHaveBeenCalledTimes(1)
  expect(new URL(String(fetchProvider.mock.calls[0][0])).searchParams.get('query')).toBe('11122')
  return result
}

it.each([401, 429, 500])('räknar HTTP %i som driftfel utan att spara svaret', async status => {
  const result = await resolve(new Response('provider-details', { status }))
  expect(result.status).toBe('papilite_unavailable')
  expect(JSON.stringify(result)).not.toContain('provider-details')
  expect(cache.write).not.toHaveBeenCalled()
})

it.each([
  '{invalid', 'null', '{"error":"bad"}', '{"results":[null]}', '[{"lat":59}]',
  '[{"lat":59,"lon":80}]', '[{"postal_code":"22222","lat":59,"lon":18}]',
])(
  'skiljer ogiltigt svar från en tom träfflista, %s', async body => {
    expect((await resolve(new Response(body))).status).toBe('papilite_invalid_response')
    expect(cache.write).not.toHaveBeenCalled()
  },
)

it.each(['[]', '{"results":[]}', '{"data":[]}', '{"items":[]}', '{"features":[]}'])(
  'godtar tom lista utan driftlarm, %s', async body => {
    expect((await resolve(new Response(body))).status).toBe('papilite_no_match')
    expect(cache.write).not.toHaveBeenCalled()
  },
)

it('sparar en giltig träff men kräver fortfarande aktuellt nätregister', async () => {
  const response = Response.json({ results: [{ postal_code: '11122', lat: 59.33, lng: 18.06 }] })
  expect((await resolve(response)).status).toBe('svk_geodata_stale')
  expect(cache.write).toHaveBeenCalledWith(expect.objectContaining({ latitude: 59.33, longitude: 18.06 }), expect.anything())
})
