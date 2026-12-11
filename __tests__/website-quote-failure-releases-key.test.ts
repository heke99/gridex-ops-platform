// AUD-API-2026-12-02 O2: POST /api/v1/website/quote answers an unexpected failure with
// 500 website_quote_failed and retryable=true. The ledger row was marked `failed`, so the
// documented retry with the same key answered 409 idempotency_previous_attempt_failed. The
// claim is now released (a quote is a recalculation without customer commitment), like the
// Staff attachment path releases its key (F1). Payload conflicts keep their 409.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ row: null as Row | null, calls: 0, failNext: false }))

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
    if (action === 'delete') { if (matches()) m.row = null; return { data: null, error: null } }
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
      if (m.failNext) { m.failNext = false; throw new Error('synthetic transient failure') }
      throw new actual.OfferQuoteError('Erbjudandet hittades inte.', 'offer_not_found', 404, 'offer_reference')
    },
  }
})

import { POST } from '@/app/api/v1/website/quote/route'

const body = (offer = 'offer_missing') => JSON.stringify({
  offer_reference: offer, customer_type: 'private', annual_consumption_kwh: 5000,
  invoice_delivery_method: 'email', selected_component_references: [], site_count: 1,
})
const quote = (payload = body()) => POST(new NextRequest('https://api.example.invalid/api/v1/website/quote', {
  method: 'POST', headers: { 'idempotency-key': 'synthetic_quote_key_0001', 'content-type': 'application/json' }, body: payload,
}))

beforeEach(() => { m.row = null; m.calls = 0; m.failNext = false; vi.spyOn(console, 'error').mockImplementation(() => undefined) })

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
