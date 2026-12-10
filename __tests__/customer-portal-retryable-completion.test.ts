// AUD-API-2026-12-02 F2: the Customer Portal and Website error envelopes must set
// retryable=true for 503 idempotency_completion_uncertain, whose documented recovery
// is a retry with the same key (customer-portal-v1.json). Staff already does (API-26).
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ row: null as Row | null }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  logIntegrationApiRequest: vi.fn(async () => undefined),
  requireIntegrationApiAccess: vi.fn(),
  currentIntegrationApiResponseContext: vi.fn(() => null),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  if (table !== 'customer_portal_write_idempotency') throw Error(`unexpected table ${table}`)
  let action = 'read'
  let payload: Row = {}
  const terminal = async () => {
    if (action === 'insert') { m.row = { ...payload, id: 'ledger_synthetic' }; return { data: m.row, error: null } }
    // The business write succeeded, but its receipt cannot be stored or re-read.
    return { data: null, error: { code: '08006', message: 'synthetic receipt failure' } }
  }
  const builder = {
    insert(value: Row) { action = 'insert'; payload = value; return builder },
    update(value: Row) { action = 'update'; payload = value; return builder },
    delete() { action = 'delete'; return builder },
    select() { return builder },
    eq() { return builder },
    is() { return builder },
    maybeSingle: terminal,
    then(resolve: (value: unknown) => unknown) { return terminal().then(resolve) },
  }
  return builder
} } }))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({
    ok: true, startedAt: Date.now(),
    client: { id: 'client_synthetic', company_id: 'company_synthetic' },
    identity: { id: 'identity_synthetic', customer_id: 'customer_synthetic' },
  }),
}))
vi.mock('@/lib/customer-service/supportConversation', async (original) => ({
  ...await original<typeof import('@/lib/customer-service/supportConversation')>(),
  addCustomerSupportMessage: async () => ({ message_reference: 'support_message_synthetic', message: 'Hej' }),
}))

import { ApiInputError, IdempotentWriteCompletionUncertainError } from '@/lib/api/strictRequest'
import { withApiContractRepresentation } from '@/lib/integrations/apiResponseProfile'
import { postSupportMessage } from '@/lib/customer-service/supportApiHandlers'

beforeEach(() => { m.row = null })

describe('retryable flag for an unconfirmed idempotent write', () => {
  it('Customer Portal route answers 503 idempotency_completion_uncertain with retryable=true', async () => {
    const response = await postSupportMessage(new NextRequest('https://portal.example.invalid/api/v1/customer/support/cases/x/messages', {
      method: 'POST',
      headers: { 'idempotency-key': 'synthetic_completion_key_0001', 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Hej' }),
    }), { params: Promise.resolve({ reference: 'support_case_synthetic' }) })
    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body.error).toMatchObject({ code: 'idempotency_completion_uncertain', retryable: true })
    expect(body.error.message).toContain('samma Idempotency-Key')
  })

  it('the representation boundary keeps retryable=true for a thrown completion error', async () => {
    const handler = withApiContractRepresentation('website', async () => { throw new IdempotentWriteCompletionUncertainError() })
    const response = await handler(new NextRequest('https://api.example.invalid/api/v1/events', { method: 'POST' }))
    expect(response.status).toBe(503)
    expect((await response.json()).error).toMatchObject({ code: 'idempotency_completion_uncertain', retryable: true })
  })

  it.each([
    ['idempotency_reconciliation_required', 409],
    ['idempotency_previous_attempt_failed', 409],
    ['invalid_request', 422],
  ])('keeps retryable=false for %s', async (code, status) => {
    const handler = withApiContractRepresentation('website', async () => { throw new ApiInputError('x', code, status) })
    const response = await handler(new NextRequest('https://api.example.invalid/api/v1/events', { method: 'POST' }))
    expect((await response.json()).error).toMatchObject({ code, retryable: false })
  })
})
