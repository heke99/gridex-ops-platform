// Two-tenant step 2: customer portal routes that take no path id but act on the
// authenticated client company + resolved customer:
// - GET /api/v1/customer/events (native page RPC bound to the context)
// - POST /api/v1/customer/notifications/read (references resolved inside the context)
// - GET /api/v1/customer/support/cases (list of own cases)
// A company B client never sees or marks company A rows, and hostile
// ?company_id / customer_id parameters or body fields never select the tenant.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CUSTOMER_A1, TENANT_A, TENANT_B, db, resetSupportDb } from './helpers/supportPortalHarness'
import { publicReference } from '@/lib/integrations/publicReferences'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ customerId: '', companyId: '', rpc: [] as Array<{ name: string; args: Row }> }))
const CUSTOMER_B1 = '000000b1-0000-4000-8000-000000000000'
const notificationA = '1d000000-0000-4000-8000-0000000000a1'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const harness = (await import('./helpers/supportPortalHarness')).serviceMock
  return { supabaseService: { ...harness.supabaseService,
    rpc: async (name: string, args: Row) => {
      io.rpc.push({ name, args })
      if (name === 'gridex_resolve_customer_notification_references_v1') {
        // Native: the reference hash is matched only inside (p_company_id, p_customer_id).
        const rows = (db.customer_notifications ?? []).filter(row => row.company_id === args.p_company_id && row.customer_id === args.p_customer_id)
          .map(row => ({ id: row.id, notification_reference: publicReference('notification', String(row.company_id), row.id) }))
          .filter(row => (args.p_references as string[]).includes(String(row.notification_reference)))
        return { data: rows, error: null }
      }
      if (name === 'gridex_mark_customer_notifications_read_v1') {
        // Native receipt: the read update and the replayable receipt commit together.
        return { data: { status: 200, body: { data: { updated_count: (args.p_notification_ids as string[]).length,
          read_at: '2026-12-01T09:00:00.000Z', notification_references: args.p_references } } }, error: null }
      }
      if (name === 'portal_customer_events_page_v1') {
        return { data: (db.customer_events ?? []).filter(row => row.company_id === args.p_company_id && row.customer_id === args.p_customer_id), error: null }
      }
      return { data: null, error: null }
    },
    from: (table: string) => {
      const query = harness.supabaseService.from(table) as Record<string, unknown>
      query.lte = () => query
      query.gt = () => query
      return query
    } } }
})
vi.mock('@/lib/integrations/apiAuth', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: async () => ({ ok: true, client: { id: `client-${io.companyId.slice(7, 8)}`, company_id: io.companyId,
    scopes: ['customer_events.read', 'customer_notifications.write', 'customer_support.read', 'customer_power_of_attorney.read', 'customer_documents.read'] }, context: {}, rateLimit: null }),
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/customer-portal/customerResolver', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/customer-portal/customerResolver')>(),
  resolvePortalCustomer: async () => ({ ok: true, binding: 'portal_account', customer: {
    id: 'ident', company_id: io.companyId, customer_id: io.customerId, external_customer_id: null, customer_number: 'N-1', email: null,
    auth_user_id: '1d000000-0000-4000-8000-0000000000e1', customer_portal_user_id: '1d000000-0000-4000-8000-0000000000e1', match_strength: 'strong', match_method: 'test', provider: 'test' } }),
}))
vi.mock('@/lib/api/strictRequest', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/api/strictRequest')>()
  // Receipt ledger stand-in: a not-started write releases its key and surfaces the cause, as the real helper does.
  return { ...original, executeIdempotentPortalWrite: async (input: { execute: (claim: { recordId: string }) => Promise<Row> }) => {
    try { return { ...await input.execute({ recordId: '1d000000-0000-4000-8000-0000000000c1' }), replayed: false } }
    catch (error) { throw error instanceof original.IdempotentWriteNotStartedError ? (error as Error).cause : error }
  } }
})

type Get = (request: NextRequest) => Promise<Response>
let events: Get, notificationsRead: Get, supportCases: Get
beforeAll(async () => {
  events = (await import('@/app/api/v1/customer/events/route')).GET as unknown as Get
  notificationsRead = (await import('@/app/api/v1/customer/notifications/read/route')).POST as unknown as Get
  supportCases = (await import('@/app/api/v1/customer/support/cases/route')).GET as unknown as Get
}, 120_000)

function actAs(companyId: string, customerId: string) { io.companyId = companyId; io.customerId = customerId }
const hostile = `company_id=${TENANT_A}&customer_id=${CUSTOMER_A1}`
beforeEach(() => {
  resetSupportDb()
  io.rpc = []
  db.customer_notifications = [{ id: notificationA, company_id: TENANT_A, customer_id: CUSTOMER_A1 }]
  db.customer_events = [{ id: '1d000000-0000-4000-8000-0000000000a2', company_id: TENANT_A, customer_id: CUSTOMER_A1, event_type: 'company_a_secret_event',
    source: 'customer', payload: {}, occurred_at: '2026-12-01T08:00:00.000Z', created_at: '2026-12-01T08:00:00.000Z', source_rank: 1 }]
  db.customer_cases = [{ id: '1d000000-0000-4000-8000-0000000000a3', company_id: TENANT_A, customer_id: CUSTOMER_A1, title: 'company_a_secret_case',
    status: 'open', source: 'tenant_support_customer_portal', case_type: 'other', metadata: { support_case: true }, created_at: '2026-12-01T08:00:00.000Z', updated_at: '2026-12-01T08:00:00.000Z' }]
})

describe('GET /api/v1/customer/events', () => {
  it('binds the event page to the company B client and its customer, ignoring hostile parameters', async () => {
    actAs(TENANT_B, CUSTOMER_B1)
    const response = await events(new NextRequest(`https://app.gridex.se/api/v1/customer/events?${hostile}`))
    expect(await response.text()).not.toContain('company_a_secret_event')
    const page = io.rpc.find(call => call.name === 'portal_customer_events_page_v1')
    expect(page?.args).toMatchObject({ p_company_id: TENANT_B, p_customer_id: CUSTOMER_B1 })
  })
})

describe('POST /api/v1/customer/notifications/read', () => {
  function markRead() {
    return notificationsRead(new NextRequest(`https://app.gridex.se/api/v1/customer/notifications/read?${hostile}`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'two-tenant-s2-notify-0001' },
      body: JSON.stringify({ notification_references: [publicReference('notification', TENANT_A, notificationA)] }),
    }))
  }
  it('returns 404 to a company B client for a company A notification reference and marks nothing', async () => {
    actAs(TENANT_B, CUSTOMER_B1)
    expect((await markRead()).status).toBe(404)
    expect(io.rpc.find(call => call.name === 'gridex_resolve_customer_notification_references_v1')?.args)
      .toMatchObject({ p_company_id: TENANT_B, p_customer_id: CUSTOMER_B1 })
    expect(io.rpc.some(call => call.name === 'gridex_mark_customer_notifications_read_v1')).toBe(false)
  })
  it('marks the notification for the owning customer end to end (positive control)', async () => {
    actAs(TENANT_A, CUSTOMER_A1)
    const response = await markRead()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ data: { updated_count: 1,
      notification_references: [publicReference('notification', TENANT_A, notificationA)] } })
    expect(io.rpc.find(call => call.name === 'gridex_mark_customer_notifications_read_v1')?.args)
      .toMatchObject({ p_company_id: TENANT_A, p_customer_id: CUSTOMER_A1, p_notification_ids: [notificationA] })
  })
})

describe.each([
  ['support/cases', () => supportCases, 'company_a_secret_case'],
] as const)('GET /api/v1/customer/%s', (path, handler, marker) => {
  it('returns none of the company A customer rows to a company B client', async () => {
    actAs(TENANT_B, CUSTOMER_B1)
    const response = await handler()(new NextRequest(`https://app.gridex.se/api/v1/customer/${path}`))
    expect(response.status).toBeLessThan(500)
    expect(await response.text()).not.toContain(marker)
  })
  it('returns the company A customer its own row (positive control)', async () => {
    actAs(TENANT_A, CUSTOMER_A1)
    const response = await handler()(new NextRequest(`https://app.gridex.se/api/v1/customer/${path}`))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain(marker)
  })
})
