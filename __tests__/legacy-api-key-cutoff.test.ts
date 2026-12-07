// API-08 (owner decision 2026-12-02): x-api-key is rejected from 2027-04-01 00:00
// Europe/Stockholm = 2027-03-31T22:00:00Z. Real credential parser, real
// requireIntegrationApiAccess and a real website route; only the database port and
// schema readiness are synthetic. The clock is faked just before/at/after the cutoff.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({ rpc: [] as Array<{ name: string; args: Record<string, unknown> }> }))

vi.mock('@/lib/supabase/service', () => {
  const chain: Record<string, unknown> = {}
  for (const key of ['update', 'eq', 'insert', 'select', 'maybeSingle']) chain[key] = () => chain
  chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve)
  return {
    supabaseService: {
      from: () => chain,
      rpc: async (name: string, args: Record<string, unknown>) => {
        m.rpc.push({ name, args })
        if (name === 'authenticate_integration_request_v1') {
          return { data: [{ auth_outcome: 'denied', error_code: 'invalid_api_token', tenant_status: 'active' }], error: null }
        }
        return { data: null, error: null }
      },
    },
  }
})
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))

import { integrationCredential, requireIntegrationApiAccess } from '@/lib/integrations/apiAuth'
import {
  LEGACY_API_KEY_RETIRED_ERROR_CODE,
  LEGACY_API_KEY_SUNSET_AT,
  legacyApiKeyHeaderRetired,
} from '@/lib/integrations/legacyCompatibilityStatus'
import { buildOpenApiReleaseManifest } from '@/lib/integrations/openApiReleaseManifest'
import { publicApiErrorDefinition } from '@/lib/integrations/publicApiErrorRegistry'
import { POST as resolveEnergyArea } from '@/app/api/v1/website/energy-area/resolve/route'

const CUTOFF = '2027-03-31T22:00:00.000Z'
const TOKEN = `gx_live_test_${'s'.repeat(40)}`

function request(headers: Record<string, string>) {
  return new NextRequest('https://synthetic.example/api/v1/website/energy-area/resolve', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ postal_code: '11122' }),
  })
}

beforeEach(() => {
  m.rpc.length = 0
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => { vi.useRealTimers() })

describe('x-api-key cutoff 2027-04-01 00:00 Europe/Stockholm', () => {
  it('has one source of truth: the Stockholm midnight instant, also in the release manifest', () => {
    expect(LEGACY_API_KEY_SUNSET_AT).toBe(CUTOFF)
    expect(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'medium' })
      .format(new Date(LEGACY_API_KEY_SUNSET_AT))).toBe('2027-04-01 00:00:00')
    const entry = buildOpenApiReleaseManifest().deprecated_features.find((feature) => feature.feature === 'x-api-key request header')
    expect(entry?.sunset_at).toBe(CUTOFF)
  })

  it('accepts x-api-key one millisecond before the cutoff', () => {
    vi.setSystemTime(Date.parse(CUTOFF) - 1)
    expect(legacyApiKeyHeaderRetired()).toBe(false)
    expect(integrationCredential(request({ 'x-api-key': TOKEN }))).toEqual({ ok: true, token: TOKEN, legacyApiKey: true })
  })

  it('rejects x-api-key at and after the cutoff without parsing it as a credential', () => {
    for (const at of [Date.parse(CUTOFF), Date.parse(CUTOFF) + 1, Date.parse('2027-06-01T12:00:00Z')]) {
      vi.setSystemTime(at)
      expect(legacyApiKeyHeaderRetired()).toBe(true)
      expect(integrationCredential(request({ 'x-api-key': TOKEN }))).toEqual({ ok: false, malformedAuthorization: false, retiredApiKeyHeader: true })
    }
  })

  it('keeps Bearer working after the cutoff, and Bearer still wins over x-api-key', () => {
    vi.setSystemTime(Date.parse(CUTOFF) + 60_000)
    expect(integrationCredential(request({ authorization: `Bearer ${TOKEN}` }))).toEqual({ ok: true, token: TOKEN, legacyApiKey: false })
    expect(integrationCredential(request({ authorization: `Bearer ${TOKEN}`, 'x-api-key': 'other' }))).toEqual({ ok: true, token: TOKEN, legacyApiKey: false })
    expect(integrationCredential(request({}))).toEqual({ ok: false, malformedAuthorization: false })
  })

  it('before the cutoff the x-api-key token still reaches authentication', async () => {
    vi.setSystemTime(Date.parse(CUTOFF) - 1)
    const auth = await requireIntegrationApiAccess(request({ 'x-api-key': TOKEN }), ['website_energy_area.resolve'])
    expect(auth.ok).toBe(false)
    expect(auth.ok ? null : auth.errorCode).toBe('invalid_api_token')
    expect(m.rpc.find((call) => call.name === 'authenticate_integration_request_v1')?.args.p_key_prefix).toBe(TOKEN.slice(0, 12))
  })

  it('after the cutoff the route answers 401 api_key_header_retired in the standard envelope, pointing to Bearer, without touching the database', async () => {
    vi.setSystemTime(Date.parse(CUTOFF))
    const response = await resolveEnergyArea(request({ 'x-api-key': TOKEN }))
    expect(response.status).toBe(401)
    const body = await response.json()
    expect(body.error.code).toBe('api_key_header_retired')
    expect(LEGACY_API_KEY_RETIRED_ERROR_CODE).toBe('api_key_header_retired')
    expect(body.error.message).toContain('Authorization: Bearer <GRIDEX_API_KEY>')
    expect(body.error.retryable).toBe(false)
    expect(typeof body.request_id).toBe('string')
    expect(m.rpc).toEqual([])
    const definition = publicApiErrorDefinition('api_key_header_retired')
    expect(definition).toMatchObject({ http_status: 401, retryable: false })
  })

  it('after the cutoff a Bearer call on the same route is authenticated as before', async () => {
    vi.setSystemTime(Date.parse(CUTOFF) + 1)
    const response = await resolveEnergyArea(request({ authorization: `Bearer ${TOKEN}` }))
    expect(response.status).toBe(401)
    expect((await response.json()).error.code).toBe('invalid_api_token')
    expect(m.rpc.some((call) => call.name === 'authenticate_integration_request_v1')).toBe(true)
  })
})
