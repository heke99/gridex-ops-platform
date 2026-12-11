// AUD-API-2026-12-02 F5: when a quote is rejected (OfferQuoteError) the route stores the
// rejection as the key's receipt. If that receipt write fails, the IntegrationWriteIdempotencyError
// escaped the catch block, so the client got a framework 500 without the canonical envelope,
// request id or retry instruction. It must answer the documented 503 with retryable=true.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ row: null as Row | null, failCompletion: true }))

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
  const terminal = async () => {
    if (action === 'insert') { m.row = { ...payload, id: 'ledger_synthetic' }; return { data: { id: 'ledger_synthetic' }, error: null } }
    if (action === 'update') {
      if (payload.status === 'completed' && m.failCompletion) return { data: null, error: { code: '08006' } }
      Object.assign(m.row!, payload)
      return { data: { id: 'ledger_synthetic' }, error: null }
    }
    return { data: m.row, error: null }
  }
  const builder = {
    insert(value: Row) { action = 'insert'; payload = value; return builder },
    update(value: Row) { action = 'update'; payload = value; return builder },
    select() { return builder },
    eq() { return builder },
    maybeSingle: terminal,
    then(resolve: (value: unknown) => unknown) { return terminal().then(resolve) },
  }
  return builder
} } }))
vi.mock('@/lib/pricing/offerQuote', async (original) => {
  const actual = await original<typeof import('@/lib/pricing/offerQuote')>()
  return { ...actual, calculateOfferQuote: async () => { throw new actual.OfferQuoteError('Erbjudandet hittades inte.', 'offer_not_found', 404, 'offer_reference') } }
})

import { POST } from '@/app/api/v1/website/quote/route'

function quote() {
  return POST(new NextRequest('https://api.example.invalid/api/v1/website/quote', {
    method: 'POST',
    headers: { 'idempotency-key': 'synthetic_quote_key_0001', 'content-type': 'application/json' },
    body: JSON.stringify({
      offer_reference: 'offer_missing', customer_type: 'private', annual_consumption_kwh: 5000,
      invoice_delivery_method: 'email', selected_component_references: [], site_count: 1,
    }),
  }))
}

beforeEach(() => { m.row = null; m.failCompletion = true; vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('website quote rejection whose receipt cannot be stored', () => {
  it('answers 503 idempotency_completion_unavailable in the canonical envelope', async () => {
    const response = await quote()
    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body.error).toMatchObject({ code: 'idempotency_completion_unavailable', retryable: true, field: 'Idempotency-Key' })
    expect(typeof body.request_id).toBe('string')
    expect(response.headers.get('X-Request-ID')).toBe(body.request_id)
  })

  it('still answers the business rejection when the receipt is stored', async () => {
    m.failCompletion = false
    const response = await quote()
    expect(response.status).toBe(404)
    expect((await response.json()).error).toMatchObject({ code: 'offer_not_found', field: 'offer_reference' })
    expect(m.row).toMatchObject({ status: 'completed', response_status: 404 })
  })
})
