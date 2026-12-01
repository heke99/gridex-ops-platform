// API-68 variant: a refused support case (customer 24 h quota) carries Retry-After.
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ error: null as unknown }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/api/strictRequest', async (original) => ({
  ...await original<typeof import('@/lib/api/strictRequest')>(),
  executeIdempotentPortalWrite: async ({ execute }: { execute: (claim: { recordId: string }) => Promise<unknown> }) => execute({ recordId: 'ledger' }),
}))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({ ok: true, client: { id: 'client', company_id: 'company' }, identity: { id: 'identity', customer_id: 'customer' }, startedAt: Date.now() }),
}))
vi.mock('@/lib/integrations/apiAuth', async (original) => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: vi.fn(),
}))
vi.mock('@/lib/customer-service/supportConversation', async (original) => ({
  ...await original<typeof import('@/lib/customer-service/supportConversation')>(),
  createCustomerSupportCase: async () => { throw state.error },
}))

import { POST } from '@/app/api/v1/customer/support/cases/route'
import { SupportConversationError } from '@/lib/customer-service/supportConversation'

const post = () => POST(new NextRequest('https://app.synthetic.example/api/v1/customer/support/cases', {
  method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-case-key' },
  body: JSON.stringify({ title: 'Faktura', message: 'Fel belopp' }),
}))

describe('support case quota Retry-After', () => {
  it('sets Retry-After on 429 support_quota_exceeded', async () => {
    state.error = new SupportConversationError('support_quota_exceeded', 'För många nya ärenden.', 429)
    const response = await post()
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('86400')
  })

  it('does not set Retry-After on other refusals', async () => {
    state.error = new SupportConversationError('support_title_required', 'Rubrik krävs.')
    const response = await post()
    expect(response.status).toBe(422)
    expect(response.headers.has('Retry-After')).toBe(false)
  })
})
