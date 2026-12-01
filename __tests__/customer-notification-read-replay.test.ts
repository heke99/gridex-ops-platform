// API-177: the mounted route resolves references first and then hands the claim's
// ledger row to the atomic read-and-receipt function with the tenant scope.
import { NextRequest, NextResponse } from 'next/server'
import { expect, it, vi } from 'vitest'
import { publicReference } from '@/lib/integrations/publicReferences'

const state = vi.hoisted(() => ({
  companyId: 'company-one',
  customerId: 'customer-one',
  rpc: vi.fn(),
}))

vi.mock('@/lib/integrations/apiResponseProfile', () => ({
  withApiContractRepresentation: (_surface: string, handler: unknown) => handler,
}))
vi.mock('@/lib/customer-portal/externalApi', () => ({
  requireCustomerPortalApiContext: async () => ({
    ok: true, client: { company_id: state.companyId, id: 'api-client' },
    identity: { customer_id: state.customerId },
  }),
  customerPortalJson: (body: unknown, init?: ResponseInit) => NextResponse.json(body, init),
  logCustomerPortalSuccess: async () => {},
  handleCustomerPortalRouteError: ({ error }: { error: unknown }) => { throw error },
}))
vi.mock('@/lib/api/strictRequest', () => ({
  readJsonObject: (request: Request) => request.json(),
  executeIdempotentPortalWrite: async ({ execute }: { execute: (claim: { recordId: string }) => Promise<{ statusCode: number; body: unknown }> }) => ({
    ...await execute({ recordId: 'ledger-synthetic' }), replayed: false,
  }),
  IdempotentWriteNotStartedError: class extends Error {},
  ApiInputError: Error,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => { throw new Error(`Unexpected direct table access: ${table}`) },
    rpc: (...args: unknown[]) => state.rpc(...args),
  },
}))

it('forwards the claim ledger row and owned ids to the atomic read receipt', async () => {
  const reference = publicReference('notification', state.companyId, 'synthetic-notification')
  const receipt = { data: { updated_count: 1, notification_references: [reference], read_at: '2026-11-01T08:00:00.000Z' } }
  state.rpc.mockImplementation(async (name: string, parameters: Record<string, unknown>) => {
    if (name === 'gridex_resolve_customer_notification_references_v1') {
      expect(parameters).toEqual({ p_company_id: state.companyId, p_customer_id: state.customerId, p_references: [reference] })
      return { data: [{ id: 'synthetic-notification', notification_reference: reference }], error: null }
    }
    expect(name).toBe('gridex_mark_customer_notifications_read_v1')
    expect(parameters).toEqual({
      p_company_id: state.companyId, p_customer_id: state.customerId, p_api_client_id: 'api-client',
      p_idempotency_record_id: 'ledger-synthetic', p_notification_ids: ['synthetic-notification'], p_references: [reference],
    })
    return { data: { status: 200, body: receipt, replayed: true }, error: null }
  })
  const { POST } = await import('@/app/api/v1/customer/notifications/read/route')

  const response = await POST(new NextRequest('https://synthetic.example/api/v1/customer/notifications/read', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'operation-first', 'Content-Type': 'application/json' },
    body: JSON.stringify({ notification_references: [reference] }),
  }))

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual(receipt)
})

it('refuses an unconfirmed receipt shape', async () => {
  const reference = publicReference('notification', state.companyId, 'synthetic-notification')
  state.rpc.mockImplementation(async (name: string) => name === 'gridex_resolve_customer_notification_references_v1'
    ? { data: [{ id: 'synthetic-notification', notification_reference: reference }], error: null }
    : { data: { status: 200, body: { data: { updated_count: 1 } } }, error: null })
  const { POST } = await import('@/app/api/v1/customer/notifications/read/route')

  await expect(POST(new NextRequest('https://synthetic.example/api/v1/customer/notifications/read', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'operation-second', 'Content-Type': 'application/json' },
    body: JSON.stringify({ notification_references: [reference] }),
  }))).rejects.toThrow(/Unable to confirm persisted notification read state/)
})
