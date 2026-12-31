// API-73: customer support text above the documented limit is rejected with a
// field-specific error instead of being silently truncated before SQL.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ rpc: vi.fn(), selects: [] as string[] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { rpc: (...args: unknown[]) => state.rpc(...args) },
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantInsert: () => { throw new Error('unexpected insert') },
  tenantSelect: (_company: string, table: string) => {
    state.selects.push(table)
    throw new Error('stop-after-validation')
  },
}))

import { addCustomerSupportMessage, addInternalNote, createCustomerSupportCase, recordPhoneInteraction, replyToCustomer, SupportConversationError } from '@/lib/customer-service/supportConversation'
import { toSupportApiError } from '@/lib/customer-service/supportApi'

const scope = { companyId: 'company', customerId: 'customer', apiClientId: 'client', portalIdentityId: null }

beforeEach(() => {
  state.rpc.mockReset()
  state.rpc.mockRejectedValue(new Error('stop-at-sql'))
  state.selects = []
})

describe('support text limits (API-73)', () => {
  it.each([
    { field: 'title', input: { title: 'R'.repeat(181), message: 'Hej' } },
    { field: 'message', input: { title: 'Rubrik', message: 'M'.repeat(8001) } },
  ])('rejects an over-long case $field before SQL', async ({ field, input }) => {
    const error = await createCustomerSupportCase({ ...scope, ...input, idempotencyKey: 'key-1' }).catch((caught) => caught)
    expect(error).toBeInstanceOf(SupportConversationError)
    expect(error).toMatchObject({ code: 'support_text_too_long', status: 422, field })
    expect(toSupportApiError(error)).toMatchObject({ code: 'support_text_too_long', status: 422, field })
    expect(state.rpc).not.toHaveBeenCalled()
  })

  it('passes text exactly at the limits (after trimming) to SQL unchanged', async () => {
    const title = 'R'.repeat(180)
    const message = 'M'.repeat(8000)
    await expect(createCustomerSupportCase({ ...scope, title: `  ${title} `, message, idempotencyKey: 'key-2' }))
      .rejects.toThrow('stop-at-sql')
    expect(state.rpc).toHaveBeenCalledWith('gridex_create_customer_support_case_v1', expect.objectContaining({ p_title: title, p_message: message }))
  })

  it('counts characters, not UTF-16 units, like the SQL length check', async () => {
    const message = '😀'.repeat(8000)
    await expect(createCustomerSupportCase({ ...scope, title: 'Rubrik', message, idempotencyKey: 'key-3' }))
      .rejects.toThrow('stop-at-sql')
    expect(state.rpc).toHaveBeenCalledWith('gridex_create_customer_support_case_v1', expect.objectContaining({ p_message: message }))
  })

  it('rejects an over-long follow-up message before looking up the case', async () => {
    const error = await addCustomerSupportMessage({ ...scope, caseReference: 'support_case_x', message: 'M'.repeat(8001), idempotencyKey: 'key-4' })
      .catch((caught) => caught)
    expect(error).toMatchObject({ code: 'support_text_too_long', status: 422, field: 'message' })
    expect(state.selects).toEqual([])
    expect(state.rpc).not.toHaveBeenCalled()
  })
})

describe('category and staff text limits (API-73 variants)', () => {
  const staff = { companyId: 'company', customerId: 'customer', caseId: 'case', actorUserId: 'user' }

  it('rejects an over-long category before SQL', async () => {
    const error = await createCustomerSupportCase({ ...scope, title: 'Rubrik', message: 'Hej', category: 'c'.repeat(121), idempotencyKey: 'key-4' })
      .catch((caught) => caught)
    expect(error).toMatchObject({ code: 'support_text_too_long', status: 422, field: 'category' })
    expect(state.rpc).not.toHaveBeenCalled()
  })

  it.each([
    { field: 'message', call: () => replyToCustomer({ ...staff, message: 'M'.repeat(8001) }) },
    { field: 'message', call: () => addInternalNote({ ...staff, message: 'M'.repeat(8001) }) },
    { field: 'summary', call: () => recordPhoneInteraction({ ...staff, direction: 'inbound', summary: 'S'.repeat(8001), verificationMethod: 'unverified' }) },
    { field: 'verification_reference', call: () => recordPhoneInteraction({ ...staff, direction: 'inbound', summary: 'ok', verificationMethod: 'strong_eid', verificationReference: 'r'.repeat(121) }) },
    { field: 'representative_name', call: () => recordPhoneInteraction({ ...staff, direction: 'inbound', summary: 'ok', verificationMethod: 'unverified', representative: { name: 'n'.repeat(161) } }) },
    { field: 'representative_mandate_reference', call: () => recordPhoneInteraction({ ...staff, direction: 'inbound', summary: 'ok', verificationMethod: 'unverified', representative: { mandateReference: 'm'.repeat(121) } }) },
  ])('rejects over-long staff $field before any database access', async ({ field, call }) => {
    const error = await call().catch((caught) => caught)
    expect(error).toMatchObject({ code: 'support_text_too_long', status: 422, field })
    expect(state.selects).toEqual([])
  })
})
