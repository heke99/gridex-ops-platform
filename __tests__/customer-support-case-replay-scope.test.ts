// API-67: the SQL support-case lookup is keyed by company, customer and key
// only. A reused case must belong to the same API client and match the stored
// content; otherwise the request is an idempotency conflict, never a merge.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ rpc: vi.fn() }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { rpc: (...args: unknown[]) => state.rpc(...args) },
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantInsert: () => { throw new Error('unexpected insert') },
  tenantSelect: () => { throw new Error('unexpected select') },
}))

import { createCustomerSupportCase } from '@/lib/customer-service/supportConversation'
import { toSupportApiError } from '@/lib/customer-service/supportApi'

const storedCase = (metadata: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) => ({
  id: 'case-1', company_id: 'company', customer_id: 'customer', status: 'open',
  title: 'Faktura', description: 'Fel belopp', source: 'tenant_support_customer_portal',
  metadata: { support_case: true, api_client_id: 'client-a', support_idempotency_key: 'key-1', description_visibility: 'customer', ...metadata },
  created_at: '2026-11-20T08:00:00.000Z', updated_at: '2026-11-20T08:00:00.000Z', resolved_at: null, closed_at: null,
  ...overrides,
})

const create = (apiClientId: string, title = 'Faktura', message = 'Fel belopp') => createCustomerSupportCase({
  companyId: 'company', customerId: 'customer', apiClientId, portalIdentityId: null, title, message, idempotencyKey: 'key-1',
})

beforeEach(() => state.rpc.mockReset())

describe('support case replay scope (API-67)', () => {
  it('replays a reused case for the same API client and content', async () => {
    state.rpc.mockResolvedValue({ data: { case: storedCase(), reused: true }, error: null })
    await expect(create('client-a')).resolves.toMatchObject({ reused: true, case: { title: 'Faktura' } })
  })

  it('treats a case reused under another API client as an idempotency conflict', async () => {
    state.rpc.mockResolvedValue({ data: { case: storedCase(), reused: true }, error: null })
    const error = await create('client-b').catch((caught) => caught)
    expect(toSupportApiError(error)).toMatchObject({ code: 'idempotency_conflict', status: 409 })
  })

  it.each([
    { title: 'Annan rubrik', message: 'Fel belopp' },
    { title: 'Faktura', message: 'Annan text' },
  ])('treats a reused case with different content as a conflict ($title)', async ({ title, message }) => {
    state.rpc.mockResolvedValue({ data: { case: storedCase(), reused: true }, error: null })
    const error = await create('client-a', title, message).catch((caught) => caught)
    expect(toSupportApiError(error)).toMatchObject({ code: 'idempotency_conflict', status: 409 })
  })

  it('does not apply the replay check to a newly created case', async () => {
    state.rpc.mockResolvedValue({ data: { case: storedCase({ api_client_id: 'client-b' }), reused: false }, error: null })
    await expect(create('client-b')).resolves.toMatchObject({ reused: false })
  })
})
