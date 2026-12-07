// API-178: the mounted route applies the published CustomerNotificationReadRequest
// rules (raw maxItems 100, uniqueItems, additionalProperties false) before any write.
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { publicReference } from '@/lib/integrations/publicReferences'

const state = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiResponseProfile', () => ({
  withApiContractRepresentation: (_surface: string, handler: unknown) => handler,
}))
vi.mock('@/lib/customer-portal/externalApi', async () => {
  const { ApiInputError } = await import('@/lib/api/strictRequest')
  return {
    requireCustomerPortalApiContext: async () => ({
      ok: true, client: { company_id: 'company-one', id: 'api-client' }, identity: { customer_id: 'customer-one' },
    }),
    customerPortalJson: (body: unknown, init?: ResponseInit) => NextResponse.json(body, init),
    logCustomerPortalSuccess: async () => {},
    handleCustomerPortalRouteError: ({ error }: { error: unknown }) => {
      if (error instanceof ApiInputError) return NextResponse.json({ code: error.code, field: error.field }, { status: error.status })
      throw error
    },
  }
})
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: new Proxy({}, { get: (_target, key) => { state.calls.push(String(key)); throw new Error('No write expected') } }),
}))

const reference = (n: number) => publicReference('notification', 'company-one', `synthetic-${n}`)!

async function post(body: unknown) {
  const { POST } = await import('@/app/api/v1/customer/notifications/read/route')
  return POST(new NextRequest('https://synthetic.example/api/v1/customer/notifications/read', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'synthetic-operation', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

beforeEach(() => { state.calls = [] })

describe('notification read request contract', () => {
  it('rejects more than 100 raw elements even when they repeat one reference', async () => {
    const response = await post({ notification_references: Array.from({ length: 101 }, () => reference(1)) })
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ code: 'notification_references_limit_exceeded', field: 'notification_references' })
    expect(state.calls).toEqual([])
  })

  it('rejects duplicate references instead of silently deduplicating', async () => {
    const response = await post({ notification_references: [reference(1), reference(2), reference(1)] })
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ code: 'notification_references_duplicate', field: 'notification_references' })
    expect(state.calls).toEqual([])
  })

  it('rejects top-level fields outside the published request', async () => {
    const response = await post({ notification_references: [reference(1)], mark_all: true })
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ code: 'unknown_field', field: 'mark_all' })
    expect(state.calls).toEqual([])
  })

  it('still rejects a non-reference element', async () => {
    const response = await post({ notification_references: [reference(1), 42] })
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ code: 'notification_reference_invalid' })
  })
})
