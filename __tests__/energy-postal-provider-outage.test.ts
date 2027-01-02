import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const http = vi.hoisted(() => ({ provider: vi.fn<typeof fetch>(), database: vi.fn<typeof fetch>() }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('http://127.0.0.1:1', 'local-test', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: http.database },
  }) }
})
import { resolveEnergyContext } from '@/lib/energy/resolver'

const input = { postalCode: '11122' }
beforeEach(() => {
  vi.stubGlobal('fetch', http.provider)
  vi.stubEnv('PAPILITE_GEOCODE_URL', 'http://127.0.0.1:2/')
  vi.stubEnv('PAPILITE_API_KEY', 'local-test')
  http.database.mockImplementation(async (url, init) => {
    switch (new URL(String(url)).pathname.split('/').pop()) {
      case 'platform_address_lookup_cache': return init?.method === 'POST' ? new Response(null, { status: 201 }) : Response.json([])
      case 'platform_postal_code_grid_mappings': return Response.json([])
      case 'energy_geodata_versions': return Response.json([{ version_key: 'local', verified_at: new Date().toISOString() }])
      case 'gridex_lonlat_to_grid_area': return Response.json([{ price_area: 'SE3', confidence: 1 }])
      default: throw new Error('unexpected_database_call')
    }
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it.each([[401, 'unauthorized'], [403, 'unauthorized'], [429, 'rate_limited'], [503, 'provider_unavailable']] as const)(
  'bevarar driftfelet HTTP %i utan att ändra anläggning eller be om kunduppgifter', async (status, geocodeStatus) => {
    http.provider.mockResolvedValueOnce(new Response(null, { status }))
    const result = await resolveEnergyContext({ ...input, companyId: 'company', customerSiteId: 'site' })
    expect(result).toMatchObject({
      resolutionStatus: 'failed', automationAllowed: false,
      diagnostics: { geocodeStatus, providerHttpStatus: status, providerErrorCode: 'http_' + status },
    })
    expect(result.warnings).not.toContain('no_energy_resolution_candidate')
    expect(http.database.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true)
  },
)
it.each(['{', 'null', '["invalid"]', '{"error":"invalid"}', '{"postal_code":"22222","lat":59,"lon":18}'])('skiljer trasigt svar %s från tom träfflista', async body => {
  http.provider.mockResolvedValueOnce(new Response(body))
  expect(await resolveEnergyContext(input)).toMatchObject({
    resolutionStatus: 'failed', diagnostics: { geocodeStatus: 'invalid_response' },
  })
})
it.each(['[]', '{"results":[]}', '{"features":[]}', '{"items":[]}', '{"data":[]}'])('godtar tom träfflista %s', async body => {
  http.provider.mockResolvedValueOnce(new Response(body))
  expect(await resolveEnergyContext(input)).toMatchObject({
    resolutionStatus: 'postal_suggested', diagnostics: { geocodeStatus: 'no_match' },
    warnings: expect.arrayContaining(['papilite_no_result']),
  })
})
it('bevarar utebliven konfiguration utan att försöka nå tjänsten', async () => {
  vi.stubEnv('PAPILITE_API_KEY', '')
  expect(await resolveEnergyContext(input)).toMatchObject({
    resolutionStatus: 'postal_suggested', diagnostics: { geocodeStatus: 'missing_api_key' },
  })
  expect(http.provider).not.toHaveBeenCalled()
})
it('skiljer avbrott från en ny lyckad träff som bara får ge ett uppskattat elområde', async () => {
  http.provider.mockRejectedValueOnce(new Error('interrupted'))
    .mockResolvedValueOnce(Response.json({ results: [{ postal_code: '11122', latitude: 59.33, longitude: 18.06 }] }))
  expect(await resolveEnergyContext(input)).toMatchObject({ resolutionStatus: 'failed', diagnostics: { geocodeStatus: 'provider_unavailable' } })
  expect(await resolveEnergyContext(input)).toMatchObject({
    resolutionStatus: 'postal_suggested', priceArea: 'SE3', gridOwnerId: null, automationAllowed: false,
    priceAreaAssurance: { status: 'estimated', source: 'postal_centroid' },
  })
})
