// AUD-API-2026-12-02 O2: POST /api/v1/website/quote answers an unexpected failure with
// 500 website_quote_failed and retryable=true. The ledger row was marked `failed`, so the
// documented retry with the same key answered 409 idempotency_previous_attempt_failed. The
// claim is now released (a quote is a recalculation without customer commitment), like the
// Staff attachment path releases its key (F1). Payload conflicts keep their 409.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ row: null as Row | null, calls: 0, failNext: false, failDelete: false, calculate: vi.fn<() => Promise<unknown>>() }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/audit/actionLogger', () => ({ scheduleUsageEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/integrations/apiAuth', () => ({
  logIntegrationApiRequest: vi.fn(async () => undefined),
  currentIntegrationApiResponseContext: vi.fn(() => null),
  requireIntegrationApiAccess: vi.fn(async () => ({
    ok: true,
    client: { id: 'client_synthetic', company_id: 'company_synthetic', metadata: {} },
    context: { companyId: 'company_synthetic', correlationId: 'correlation_synthetic' },
    rateLimit: { limit: 120, remaining: 119, resetAt: null },
  })),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  if (table !== 'integration_api_write_idempotency') throw Error(`unexpected table ${table}`)
  let action = 'read'
  let payload: Row = {}
  const filters: Row = {}
  const matches = () => Boolean(m.row) && Object.entries(filters).every(([key, value]) => m.row![key] === value)
  const terminal = async () => {
    if (action === 'insert') {
      if (m.row) return { data: null, error: { code: '23505' } }
      m.row = { ...payload, id: 'ledger_synthetic' }
      return { data: { id: 'ledger_synthetic' }, error: null }
    }
    if (action === 'update') {
      if (!matches()) return { data: null, error: null }
      Object.assign(m.row!, payload)
      return { data: { id: 'ledger_synthetic' }, error: null }
    }
    if (action === 'delete') {
      if (m.failDelete) return { data: null, error: { code: '08006' } }
      if (!matches()) return { data: null, error: null }
      const id = m.row!.id
      m.row = null
      return { data: { id }, error: null }
    }
    return { data: matches() ? m.row : null, error: null }
  }
  const builder = {
    insert(value: Row) { action = 'insert'; payload = value; return builder },
    update(value: Row) { action = 'update'; payload = value; return builder },
    delete() { action = 'delete'; return builder },
    select() { return builder },
    eq(key: string, value: unknown) { filters[key] = value; return builder },
    maybeSingle: terminal,
    then(resolve: (value: unknown) => unknown) { return terminal().then(resolve) },
  }
  return builder
} } }))
vi.mock('@/lib/pricing/offerQuote', async (original) => {
  const actual = await original<typeof import('@/lib/pricing/offerQuote')>()
  return {
    ...actual,
    calculateOfferQuote: async () => {
      m.calls += 1
      if (m.calculate.getMockImplementation()) return m.calculate()
      if (m.failNext) { m.failNext = false; throw new Error('synthetic transient failure') }
      throw new actual.OfferQuoteError('Erbjudandet hittades inte.', 'offer_not_found', 404, 'offer_reference')
    },
  }
})

import { OfferQuoteError } from '@/lib/pricing/offerQuote'
import { POST } from '@/app/api/v1/website/quote/route'

const body = (offer = 'offer_missing') => JSON.stringify({
  offer_reference: offer, customer_type: 'private', annual_consumption_kwh: 5000,
  invoice_delivery_method: 'email', selected_component_references: [], site_count: 1,
})
const quote = (payload = body()) => POST(new NextRequest('https://api.example.invalid/api/v1/website/quote', {
  method: 'POST', headers: { 'idempotency-key': 'synthetic_quote_key_0001', 'content-type': 'application/json' }, body: payload,
}))

beforeEach(() => { m.row = null; m.calculate.mockReset(); m.failDelete = false; m.calls = 0; m.failNext = false; vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('website quote unexpected failure', () => {
  it('answers 500 retryable and the same key runs again', async () => {
    m.failNext = true
    const first = await quote()
    expect(first.status).toBe(500)
    expect((await first.json()).error).toMatchObject({ code: 'website_quote_failed', retryable: true })
    expect(m.row).toBeNull()

    const retry = await quote()
    expect(retry.status).toBe(404)
    expect(m.calls).toBe(2)
    expect(m.row).toMatchObject({ status: 'completed', response_status: 404 })
  })

  it('a different payload under a stored key is still a conflict', async () => {
    await quote()
    const conflict = await quote(body('offer_other'))
    expect(conflict.status).toBe(409)
    expect((await conflict.json()).error.code).toBe('idempotency_conflict')
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function calculatedQuote(reference: string) {
  return {
    quote_reference: reference, offer_reference: 'offer_missing', valid_until: '2030-01-01T00:00:00Z',
    offer: { contract_type: 'variable_monthly' },
    input: { resolution_id: 'synthetic_resolution', price_area: 'SE3' },
    price_option_reference: 'standard', invoice_delivery_method: 'email', site_count: 1,
  }
}

describe('PROD-223: a late quote must not replace a newer attempt on the same ledger row', () => {
  it.each(['success', 'rejection', 'release', 'failed release'])('keeps the replacement processing after late %s', async outcome => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const firstStarted = Promise.withResolvers<void>()
    const secondStarted = Promise.withResolvers<void>()
    const firstResult = Promise.withResolvers<unknown>()
    const secondResult = Promise.withResolvers<unknown>()
    m.calculate.mockImplementation(() => {
      if (m.calls === 1) {
        firstStarted.resolve()
        return firstResult.promise
      }
      secondStarted.resolve()
      return secondResult.promise
    })

    const first = quote()
    await firstStarted.promise
    vi.setSystemTime(Date.now() + 61_000)
    const second = quote()
    await secondStarted.promise
    const replacement = structuredClone(m.row)
    m.failDelete = outcome === 'failed release'
    if (outcome === 'success') firstResult.resolve(calculatedQuote('quote_late'))
    else if (outcome === 'rejection') firstResult.reject(new OfferQuoteError('Missing offer', 'offer_not_found', 404, 'offer_reference'))
    else firstResult.reject(new Error('temporary calculation failure'))
    const late = await first
    const afterLate = structuredClone(m.row)
    secondResult.resolve(calculatedQuote('quote_current'))
    const current = await second

    expect(afterLate).toEqual(replacement)
    const receipt = outcome === 'success' || outcome === 'rejection'
    expect(late.status).toBe(receipt ? 503 : 500)
    expect((await late.json()).error).toMatchObject({
      code: receipt ? 'idempotency_completion_unavailable' : 'website_quote_failed', retryable: true,
    })
    expect(current.status).toBe(201)
    const replay = await quote()
    expect(replay.headers.get('Idempotency-Replayed')).toBe('true')
    expect((await replay.json()).data.quote_reference).toBe('quote_current')
    expect(m.calls).toBe(2)
  })
})
