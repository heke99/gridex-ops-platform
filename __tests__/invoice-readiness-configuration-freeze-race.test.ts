// No Ediel masterplan ID: billing scenario BILLNEG01.01 (two concurrent prepares give exactly one draft and no false error)
// Proved through the real freezeUnderlayBillingConfiguration (the readiness owner's snapshot write) against a
// PostgREST-shaped fixture that behaves like PostgreSQL's re-checked conditional UPDATE:
// - an unfrozen underlay is frozen once with the computed configuration;
// - a concurrent preparation that loses the conditional UPDATE to an identical configuration is not an error;
// - a concurrent writer that froze a DIFFERENT configuration is still refused as changed (guard kept);
// - a row that is neither updated nor readable in this tenant still fails explicitly;
// - every write and re-read is scoped to the caller's company.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  /** Runs before the conditional UPDATE is evaluated: the competing transaction commits first. */
  beforeUpdate: null as null | (() => void),
  requests: [] as Array<{ method: string; companyFilter: string | null }>,
}))

vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:1', 'fixture', {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: fixtureFetch },
    }),
  }
})

import { freezeUnderlayBillingConfiguration } from '@/lib/billing/invoiceReadiness'

const companyId = '00000000-0000-4000-8000-000000000001'
const otherCompanyId = '00000000-0000-4000-8000-000000000009'
const underlayId = '00000000-0000-4000-8000-0000000000a1'
const snapshot = { schema: 'billing_configuration_v1', company_id: companyId, payment_terms: { days: 20 } }
const hash = 'a'.repeat(64)

function matches(row: Record<string, unknown>, params: URLSearchParams) {
  for (const [column, filter] of params) {
    if (column === 'select') continue
    if (filter.startsWith('eq.')) { if (String(row[column]) !== filter.slice(3)) return false }
    else if (filter === 'is.null') { if (row[column] !== null) return false }
    else throw new Error(`Unexpected fixture filter ${column} ${filter}`)
  }
  return true
}

function fixtureFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input))
  expect(url.pathname).toBe('/rest/v1/billing_underlays')
  const method = init?.method ?? 'GET'
  fixture.requests.push({ method, companyFilter: url.searchParams.get('company_id') })
  let rows: Record<string, unknown>[]
  if (method === 'PATCH') {
    fixture.beforeUpdate?.()
    rows = fixture.rows.filter(row => matches(row, url.searchParams))
    for (const row of rows) Object.assign(row, JSON.parse(String(init?.body)))
  } else if (method === 'GET') {
    rows = fixture.rows.filter(row => matches(row, url.searchParams))
  } else throw new Error(`Unexpected fixture operation ${method}`)
  const body = rows.map(row => ({ id: row.id, billing_configuration_snapshot_sha256: row.billing_configuration_snapshot_sha256 }))
  return Promise.resolve(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }))
}

const freeze = () => freezeUnderlayBillingConfiguration({ companyId, underlayId, snapshot, hash })

beforeEach(() => {
  fixture.beforeUpdate = null
  fixture.requests = []
  fixture.rows = [
    { id: underlayId, company_id: companyId, billing_configuration_snapshot_sha256: null },
    // Same id in another tenant, already frozen differently: never read or written for this company.
    { id: underlayId, company_id: otherCompanyId, billing_configuration_snapshot_sha256: 'f'.repeat(64) },
  ]
})

describe('BILLNEG01.01: the readiness owner freezes the billing configuration once under concurrent preparation', () => {
  it('freezes an unfrozen underlay with the computed configuration', async () => {
    await expect(freeze()).resolves.toBe('frozen')
    expect(fixture.rows[0]).toMatchObject({ billing_configuration_snapshot_sha256: hash, billing_configuration_snapshot: snapshot })
    expect(fixture.rows[1].billing_configuration_snapshot_sha256).toBe('f'.repeat(64))
  })

  it('a concurrent preparation that froze the identical configuration first is not an error', async () => {
    fixture.beforeUpdate = () => { fixture.rows[0].billing_configuration_snapshot_sha256 = hash }
    await expect(freeze()).resolves.toBe('frozen')
    expect(fixture.rows[0].billing_configuration_snapshot_sha256).toBe(hash)
    expect(fixture.requests.every(request => request.companyFilter === `eq.${companyId}`)).toBe(true)
  })

  it('a concurrent writer that froze a different configuration is refused as changed, and nothing is overwritten', async () => {
    fixture.beforeUpdate = () => { fixture.rows[0].billing_configuration_snapshot_sha256 = 'b'.repeat(64) }
    await expect(freeze()).resolves.toBe('changed')
    expect(fixture.rows[0].billing_configuration_snapshot_sha256).toBe('b'.repeat(64))
  })

  it('a row that is neither updated nor readable in this tenant fails explicitly', async () => {
    fixture.rows = [fixture.rows[1]]
    await expect(freeze()).rejects.toThrow(`Faktureringskonfigurationen för underlag ${underlayId} kunde inte låsas atomiskt.`)
    expect(fixture.rows[0].billing_configuration_snapshot_sha256).toBe('f'.repeat(64))
  })
})
