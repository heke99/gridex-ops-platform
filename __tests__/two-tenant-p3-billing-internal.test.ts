// two-tenant matrix: INV-10, INV-12, INV-13, INV-14, INV-16, INV-17, INV-18
// A tenant B admin calls the real internal billing handlers with tenant A's
// invoice, export item and export run ids. The real admin API guard
// (lib/admin/apiGuards.ts) and tenant scope (lib/tenant/scope.ts) run; only the
// boundary is replaced:
// - the session client: auth.getUser + canonical_authenticated_tenant_context,
//   modelled on canonical_authenticated_tenant_context_v1_scoped (a selection
//   the user is not an active member of resolves to no company and no
//   permissions; no selection falls back to the user's own membership);
// - supabaseService: the filter-evaluating store of helpers/twoTenantBillingStore,
//   so every company filter the routes and lib code add is applied to real rows.
//   Its RPCs model the native functions' company scoping: the correction RPC
//   (gridex_register_invoice_correction_v1) checks billing_underlay.export in
//   p_company_id (42501) and resolves the invoice by (company_id, id) (P0002);
// - the Capway provider client, the purchase call and the domain event bus.
// Each case asserts the observed outcome, that no tenant A row crossed the
// client boundary, that no tenant A row was written and that no provider call
// was made. A tenant A admin reaching the same rows is the positive control.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TwoTenantBillingStore, type Row, type RpcHandler } from './helpers/twoTenantBillingStore'

const companyA = '31000000-0000-4000-8000-00000000000a'
const companyB = '31000000-0000-4000-8000-00000000000b'
const adminA = '31000000-0000-4000-8000-0000000000a1'
const adminB = '31000000-0000-4000-8000-0000000000b1'
const invoiceA = '31000000-0000-4000-8000-0000000000e1'
const itemA = '31000000-0000-4000-8000-0000000000c1'
const failedItemA = '31000000-0000-4000-8000-0000000000c2'
const runA = '31000000-0000-4000-8000-0000000000d1'
const caseA = '31000000-0000-4000-8000-0000000000f1'
const SECRET = 'TENANT-A-SECRET'
const PERMISSIONS = ['billing_underlay.read', 'billing_underlay.export']

const io = vi.hoisted(() => ({
  userId: '',
  cookieCompany: null as string | null,
  store: null as unknown as TwoTenantBillingStore,
  provider: [] as Array<{ operation: string; companyId: string }>,
}))

const members: Record<string, string> = { [adminA]: companyA, [adminB]: companyB }

function canonicalContext(selected: string | null) {
  const own = members[io.userId]
  const resolved = selected ? (selected === own ? own : null) : own
  return {
    authorized: true, user_id: io.userId, is_platform_admin: false, selected_company_id: resolved,
    roles: resolved ? ['finance'] : [], permissions: resolved ? PERMISSIONS : [],
    active_permission_keys: PERMISSIONS, denied_permissions: [],
  }
}

vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (io.cookieCompany ? { value: io.cookieCompany } : undefined) }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: io.userId } }, error: null }) },
    rpc: async (name: string, args: { p_selected_company_id: string | null }) => {
      if (name !== 'canonical_authenticated_tenant_context') throw new Error(`Unexpected session rpc ${name}`)
      return { data: canonicalContext(args.p_selected_company_id), error: null }
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => table === 'audit_logs'
      ? { insert: async (patch: Row) => {
        io.store.writes.push({ table, id: patch.entity_id, companyId: patch.company_id, patch })
        return { error: null }
      } }
      : io.store.client().from(table),
    rpc: (name: string, args: Record<string, unknown>) => io.store.client().rpc(name, args),
  },
}))
const providerCall = (operation: string, companyId: string) => {
  io.provider.push({ operation, companyId })
  return { status: 1, financeStatus: 2, operation }
}
vi.mock('@/lib/integrations/billing/capway/client', () => ({
  createCapwayApticClient: async ({ companyId }: { companyId: string }) => ({
    dispute: async () => providerCall('dispute', companyId),
    getInvoice: async () => providerCall('getInvoice', companyId),
    getFinancialDetails: async () => providerCall('getFinancialDetails', companyId),
    getPurchase: async () => providerCall('getPurchase', companyId),
    getRecourse: async () => providerCall('getRecourse', companyId),
  }),
}))
vi.mock('@/lib/integrations/billing/capway/purchase', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/integrations/billing/capway/purchase')>(),
  requestCapwayInvoicePurchase: async ({ companyId }: { companyId: string }) => providerCall('purchase', companyId),
}))
vi.mock('@/lib/events/domainEvents', () => ({ emitDomainEvent: async () => undefined }))

const hasExport = (actor: unknown, company: unknown) => members[String(actor)] === company
const rpc: RpcHandler = (name, args, store) => {
  if (name === 'gridex_get_user_roles') return { data: ['finance'], error: null }
  if (name === 'gridex_register_invoice_correction_v1') {
    if (!hasExport(args.p_actor_user_id, args.p_company_id)) return { data: null, error: { code: '42501', message: 'invoice_correction_permission_denied' } }
    const invoice = store.rows('customer_invoices').find(row => row.company_id === args.p_company_id && row.id === args.p_invoice_id)
    if (!invoice) return { data: null, error: { code: 'P0002', message: 'invoice_correction_original_not_found' } }
    store.writes.push({ table: 'billing_adjustment_cases', id: caseA, companyId: invoice.company_id, patch: { original_invoice_id: invoice.id } })
    return { data: { caseId: caseA, originalInvoiceId: invoice.id, replayed: false }, error: null }
  }
  if (name === 'gridex_reserve_manual_capway_purchase_v1') {
    if (!hasExport(args.p_actor_user_id, args.p_company_id)) return { data: null, error: { code: '42501', message: 'invoice_purchase_actor_forbidden' } }
    const item = store.rows('invoice_export_items').find(row => row.company_id === args.p_company_id && row.id === args.p_invoice_export_item_id)
    if (!item) return { data: false, error: null }
    store.writes.push({ table: 'invoice_export_items', id: item.id, companyId: item.company_id, patch: { purchase_status: 'requested' } })
    return { data: true, error: null }
  }
  if (name === 'gridex_record_invoice_purchase_request_v1') {
    store.writes.push({ table: 'invoice_events', id: null, companyId: args.p_company_id, patch: {} })
    return { data: { event_id: '31000000-0000-4000-8000-0000000000aa' }, error: null }
  }
  throw new Error(`Unexpected rpc ${name}`)
}

function seed(): Record<string, Row[]> {
  const item = {
    company_id: companyA, export_run_id: runA, provider: 'capway_aptic', environment: 'test', provider_invoice_guid: `${SECRET}-GUID`,
    customer_number: `${SECRET}-CUSTOMER`, customer_id: null, provider_status: null, purchase_status: null, provider_purchase_confirmed_at: null,
    response_payload: {}, status_payload: null, metadata: { approval: { status: 'approved' } }, updated_at: '2026-12-01T08:00:00Z',
    created_at: '2026-12-01T08:00:00Z',
  }
  return {
    companies: [
      { id: companyA, name: 'Synthetic A', status: 'active' },
      { id: companyB, name: 'Synthetic B', status: 'active' },
    ],
    company_memberships: [
      { user_id: adminA, company_id: companyA, membership_role: 'finance', status: 'active' },
      { user_id: adminB, company_id: companyB, membership_role: 'finance', status: 'active' },
    ],
    customer_invoices: [{ id: invoiceA, company_id: companyA, invoice_number: `${SECRET}-INVOICE` }],
    invoice_export_runs: [{ id: runA, company_id: companyA, status: 'completed', label: `${SECRET}-RUN` }],
    invoice_export_items: [
      { ...item, id: itemA, status: 'sent' },
      { ...item, id: failedItemA, status: 'failed', provider_invoice_guid: null, metadata: { approval: { status: 'pending' } } },
    ],
  }
}

function actAs(userId: string, cookieCompany: string) {
  io.userId = userId
  io.cookieCompany = cookieCompany
}

beforeEach(() => {
  io.store = new TwoTenantBillingStore(seed(), rpc)
  io.provider = []
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

const routes = {
  corrections: () => import('@/app/api/internal/invoices/[id]/corrections/route'),
  dispute: () => import('@/app/api/internal/invoices/[id]/dispute/route'),
  providerStatus: () => import('@/app/api/internal/invoices/[id]/provider-status/route'),
  purchase: () => import('@/app/api/internal/invoices/[id]/purchase/route'),
  exportRead: () => import('@/app/api/internal/invoice-exports/[id]/route'),
  exportRetry: () => import('@/app/api/internal/invoice-exports/[id]/retry/route'),
  exportSend: () => import('@/app/api/internal/invoice-exports/[id]/send/route'),
}

type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>
async function post(route: keyof typeof routes, id: string, body: Row) {
  const handler = (await routes[route]() as unknown as { POST: Handler }).POST
  const { NextRequest } = await import('next/server')
  return handler(new NextRequest(`https://ops.example.test/api/internal/x/${id}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) })
}
async function get(route: keyof typeof routes, id: string, query = '') {
  const handler = (await routes[route]() as unknown as { GET: Handler }).GET
  return handler(new Request(`https://ops.example.test/api/internal/x/${id}${query}`), { params: Promise.resolve({ id }) })
}

async function expectNothingOfA(response: Response) {
  expect(await response.text()).not.toContain(SECRET)
  expect(io.store.exposedCompanies()).not.toContain(companyA)
  expect(io.store.writes.filter(write => write.companyId === companyA)).toEqual([])
  expect(io.store.rows('invoice_export_items').map(row => row.status)).toEqual(['sent', 'failed'])
  expect(io.provider).toEqual([])
}

const correction = { original_underlay_id: '31000000-0000-4000-8000-000000000101', corrected_underlay_id: '31000000-0000-4000-8000-000000000102',
  source_value_id: '31000000-0000-4000-8000-000000000103', reason: 'Fel mätvärde' }

describe('INV-10 POST /api/internal/invoices/[id]/corrections', () => {
  it('tenant B admin on a tenant A invoice: 404, native call bound to company B, no A case written', async () => {
    actAs(adminB, companyB)
    const response = await post('corrections', invoiceA, correction)
    expect(response.status).toBe(404)
    expect(io.store.rpcCalls.filter(call => call.name === 'gridex_register_invoice_correction_v1').map(call => call.args.p_company_id)).toEqual([companyB])
    await expectNothingOfA(response)
  })
  it('tenant B admin with a tenant A selection cookie: 403 before any native call', async () => {
    actAs(adminB, companyA)
    const response = await post('corrections', invoiceA, correction)
    expect(response.status).toBe(403)
    expect(io.store.rpcCalls.filter(call => call.name.startsWith('gridex_register'))).toEqual([])
    await expectNothingOfA(response)
  })
  it('tenant A admin registers the correction (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await post('corrections', invoiceA, correction)
    expect(response.status).toBe(201)
    expect(io.store.writes).toContainEqual(expect.objectContaining({ table: 'billing_adjustment_cases', companyId: companyA }))
  })
})

describe('INV-12 POST /api/internal/invoices/[id]/dispute', () => {
  it('tenant B admin on a tenant A export item: generic 500 (lookup misses in company B), no A data, no write, no provider call', async () => {
    actAs(adminB, companyB)
    const response = await post('dispute', itemA, { reason: 'test' })
    expect(response.status).toBe(500)
    expect(await response.clone().json()).toMatchObject({ code: 'invoice_dispute_failed' })
    await expectNothingOfA(response)
  })
  it('tenant B admin naming company A: 403 before any read', async () => {
    actAs(adminB, companyB)
    const response = await post('dispute', itemA, { companyId: companyA, reason: 'test' })
    expect(response.status).toBe(403)
    expect(io.store.exposed).toEqual([])
    await expectNothingOfA(response)
  })
  it('tenant A admin disputes the item (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await post('dispute', itemA, { reason: 'test' })
    expect(response.status).toBe(200)
    expect(io.provider).toEqual([{ operation: 'dispute', companyId: companyA }])
    expect(io.store.rows('invoice_export_items')[0].provider_status).toBe('disputed')
  })
})

describe('INV-13 GET /api/internal/invoices/[id]/provider-status', () => {
  it('tenant B admin on a tenant A export item: generic 500 (lookup misses in company B), no A data, no provider call', async () => {
    actAs(adminB, companyB)
    const response = await get('providerStatus', itemA)
    expect(response.status).toBe(500)
    expect(await response.clone().json()).toMatchObject({ code: 'invoice_provider_status_failed' })
    await expectNothingOfA(response)
  })
  it('tenant B admin naming company A: 403 before any read', async () => {
    actAs(adminB, companyB)
    const response = await get('providerStatus', itemA, `?companyId=${companyA}`)
    expect(response.status).toBe(403)
    await expectNothingOfA(response)
  })
  it('tenant A admin reads the provider status (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await get('providerStatus', itemA)
    expect(response.status).toBe(200)
    expect(io.provider.every(call => call.companyId === companyA)).toBe(true)
    expect(io.provider).toHaveLength(4)
    expect(io.store.writes).toMatchObject([{ table: 'audit_logs', id: itemA, companyId: companyA }])
  })
})

describe('INV-14 POST /api/internal/invoices/[id]/purchase', () => {
  it('tenant B admin on a tenant A export item: generic 500 (lookup misses in company B), no reservation, no purchase', async () => {
    actAs(adminB, companyB)
    const response = await post('purchase', itemA, { financingMode: 'factoring_with_recourse' })
    expect(response.status).toBe(500)
    expect(await response.clone().json()).toMatchObject({ code: 'invoice_purchase_failed' })
    expect(io.store.rpcCalls.map(call => call.name).filter(name => name.startsWith('gridex_re'))).toEqual([])
    await expectNothingOfA(response)
  })
  it('tenant B admin naming company A: 403 before any read', async () => {
    actAs(adminB, companyB)
    const response = await post('purchase', itemA, { companyId: companyA, financingMode: 'factoring_with_recourse' })
    expect(response.status).toBe(403)
    await expectNothingOfA(response)
  })
  it('tenant A admin requests the purchase (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await post('purchase', itemA, { financingMode: 'factoring_with_recourse' })
    expect(response.status).toBe(200)
    expect(io.provider).toEqual([{ operation: 'purchase', companyId: companyA }])
  })
})

describe('INV-16 GET /api/internal/invoice-exports/[id]', () => {
  it('tenant B admin on a tenant A export run: 404, no A run or item returned', async () => {
    actAs(adminB, companyB)
    const response = await get('exportRead', runA)
    expect(response.status).toBe(404)
    expect(await response.clone().json()).toMatchObject({ code: 'invoice_export_not_found' })
    await expectNothingOfA(response)
  })
  it('tenant B admin naming company A: 403 before any read', async () => {
    actAs(adminB, companyB)
    const response = await get('exportRead', runA, `?company_id=${companyA}`)
    expect(response.status).toBe(403)
    await expectNothingOfA(response)
  })
  it('tenant A admin reads the run and its items (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await get('exportRead', runA)
    expect(response.status).toBe(200)
    const body = await response.json() as { data: { run: Row; items: Row[] } }
    expect(body.data.run.id).toBe(runA)
    expect(body.data.items).toHaveLength(2)
  })
})

describe('INV-17 POST /api/internal/invoice-exports/[id]/retry', () => {
  it('tenant B admin on a tenant A export run: 200 no-op, zero A rows reset', async () => {
    actAs(adminB, companyB)
    const response = await post('exportRetry', runA, {})
    expect(response.status).toBe(200)
    expect(io.store.writes).toEqual([])
    await expectNothingOfA(response)
  })
  it('tenant B admin naming company A: 403 before any write', async () => {
    actAs(adminB, companyB)
    const response = await post('exportRetry', runA, { companyId: companyA })
    expect(response.status).toBe(403)
    await expectNothingOfA(response)
  })
  it('tenant A admin resets the failed A item (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await post('exportRetry', runA, {})
    expect(response.status).toBe(200)
    expect(io.store.writes.map(write => write.id)).toEqual([failedItemA])
    expect(io.store.rows('invoice_export_items')[1].status).toBe('pending')
  })
})

describe('INV-18 POST /api/internal/invoice-exports/[id]/send', () => {
  it('tenant B admin on a tenant A export run: generic 500 (no sendable items in company B), no A item read or sent', async () => {
    actAs(adminB, companyB)
    const response = await post('exportSend', runA, {})
    expect(response.status).toBe(500)
    expect(await response.clone().json()).toMatchObject({ code: 'approved_invoice_export_send_failed' })
    await expectNothingOfA(response)
  })
  it('tenant B admin naming company A: 403 before any read', async () => {
    actAs(adminB, companyB)
    const response = await post('exportSend', runA, { companyId: companyA })
    expect(response.status).toBe(403)
    await expectNothingOfA(response)
  })
  it('tenant A admin reaches the A run items (positive control: the dispatch read is company A)', async () => {
    actAs(adminA, companyA)
    await post('exportSend', runA, {})
    expect(io.store.exposed.filter(entry => entry.table === 'invoice_export_items').map(entry => entry.row.id)).toContain(failedItemA)
  })
})
