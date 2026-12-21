// Two-tenant step 2: every /api/v1/staff/cases/[reference]/* route and
// /api/v1/staff/customers/[ref]/identity-change resolve the request reference
// through findStaffCase / findStaffCustomer bound to the authenticated API
// client's company. A company B client naming a company A reference gets 404
// and no read or write reaches the company A row.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiInputError } from '@/lib/api/strictRequest'
import { publicReference } from '@/lib/integrations/publicReferences'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  companyId: '',
  db: {} as Record<string, Row[]>,
  effects: [] as Array<{ effect: string; input: Row }>,
}))

const companyA = '15000000-0000-4000-8000-00000000000a'
const companyB = '15000000-0000-4000-8000-00000000000b'
const customerA = '15000000-0000-4000-8000-0000000000c1'
const customerB = '15000000-0000-4000-8000-0000000000c2'
const caseA = '15000000-0000-4000-8000-0000000000e1'
const caseB = '15000000-0000-4000-8000-0000000000e2'
const actor = '15000000-0000-4000-8000-0000000005a1'
const client = '15000000-0000-4000-8000-000000000ca1'

function read(row: Row, key: string): unknown {
  const path = /^(\w+)->>(\w+)$/.exec(key)
  if (!path) return row[key]
  const nested = (row[path[1]] as Row | null)?.[path[2]]
  return nested === undefined || nested === null ? null : String(nested)
}
function from(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  const rows = () => (io.db[table] ?? []).filter(row => filters.every(filter => filter(row)))
  const api = {
    select: () => api,
    eq: (key: string, expected: unknown) => { filters.push(row => read(row, key) === expected); return api },
    in: (key: string, expected: unknown[]) => { filters.push(row => expected.includes(read(row, key))); return api },
    like: (key: string, pattern: string) => { filters.push(row => String(row[key]).startsWith(pattern.slice(0, -1).replace(/\\_/g, '_'))); return api },
    order: () => api,
    is: () => api,
    limit: () => api,
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (result: { data: Row[]; error: null }) => unknown) => resolve({ data: rows(), error: null }),
  }
  return api
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from,
  rpc: async (name: string, args: Row) => {
    if (name === 'gridex_staff_customer_id_for_reference_v1') {
      // Native resolver: the reference hash is matched only within p_company_id.
      const row = (io.db.customers ?? []).find(customer => customer.company_id === args.p_company_id &&
        publicReference('customer', String(args.p_company_id), customer.id) === args.p_reference)
      return { data: row?.id ?? null, error: null }
    }
    io.effects.push({ effect: `rpc:${name}`, input: args })
    const row = (io.db.customer_cases ?? []).find(candidate => candidate.company_id === args.p_company_id && candidate.id === args.p_case_id)
    return row ? { data: row, error: null } : { data: null, error: { code: 'P0002' } }
  },
} }))
vi.mock('@/lib/staff-api/http', () => ({
  staffApiJson: (body: unknown, init: ResponseInit = {}) => Response.json(body, init),
  // Authentication is out of scope here: the authenticated client belongs to io.companyId.
  withStaffApi: async (_request: NextRequest, _options: unknown, handler: (context: Row) => Promise<Response>) => {
    try {
      return await handler({ companyId: io.companyId, actorUserId: actor, apiClientId: client, permissions: ['cases.read', 'cases.write', 'customers.write'], startedAt: Date.now() })
    } catch (error) {
      if (error instanceof ApiInputError) return Response.json({ error: { code: error.code } }, { status: error.status })
      throw error
    }
  },
}))
vi.mock('@/lib/api/strictRequest', async original => ({
  ...await original<typeof import('@/lib/api/strictRequest')>(),
  executeIdempotentPortalWrite: async (input: { execute: () => Promise<Row> }) => ({ ...await input.execute(), replayed: false }),
}))
function record(effect: string) {
  return async (input: Row) => {
    io.effects.push({ effect, input })
    return { id: '15000000-0000-4000-8000-0000000000f1', event_type: 'support_internal_note', message: 'ok', payload: {}, created_by: actor, created_at: '2026-12-01T08:00:00Z' }
  }
}
vi.mock('@/lib/customer-service/supportAttachments', async original => ({
  ...await original<typeof import('@/lib/customer-service/supportAttachments')>(),
  listSupportAttachmentsPage: async (input: Row) => { io.effects.push({ effect: 'attachments.list', input }); return { items: [], page: { returned: 0, has_more: false } } },
  downloadSupportAttachment: async (input: Row) => { io.effects.push({ effect: 'attachments.download', input }); return { row: { file_name: 'a.pdf', detected_mime_type: 'application/pdf', sha256: 'a'.repeat(64) }, bytes: Buffer.from('%PDF company A') } },
  addSupportAttachment: async (input: Row) => { io.effects.push({ effect: 'attachments.add', input }); return { public_reference: 'support_attachment_x', file_name: 'a.pdf', detected_mime_type: 'application/pdf', byte_size: 4, sha256: 'a'.repeat(64), scan_status: 'released', visibility: 'internal', uploaded_by_kind: 'staff', created_at: '2026-12-01T08:00:00Z' } },
}))
vi.mock('@/lib/customer-service/supportConversation', async original => ({
  ...await original<typeof import('@/lib/customer-service/supportConversation')>(),
  replyToCustomer: record('reply'), addInternalNote: record('note'), recordPhoneInteraction: record('phone'),
}))
vi.mock('@/lib/customer-cases/db', async original => ({
  ...await original<typeof import('@/lib/customer-cases/db')>(),
  updateCustomerCaseStatus: async (input: Row) => { io.effects.push({ effect: 'status', input }); return (io.db.customer_cases ?? [])[0] },
}))
vi.mock('@/lib/customer-service/identityChange', async original => ({
  ...await original<typeof import('@/lib/customer-service/identityChange')>(),
  requestCustomerIdentityChange: async (input: Row) => { io.effects.push({ effect: 'identity-change', input }); return { requestId: '15000000-0000-4000-8000-0000000000d1', status: 'pending_customer_approval', recipientMasked: 'x', expiresAt: null, contractCount: 0, takeoverRequired: false } },
}))

type Handler = (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>
const staffRoutes: Record<string, { method: string; load: () => Promise<Record<string, unknown>>; body?: unknown; contentType?: string; effect: string }> = {
  'GET cases/[reference]': { method: 'GET', load: () => import('@/app/api/v1/staff/cases/[reference]/route'), effect: 'attachments.list' },
  'GET cases/[reference]/events': { method: 'GET', load: () => import('@/app/api/v1/staff/cases/[reference]/events/route'), effect: '' },
  'GET cases/[reference]/attachments': { method: 'GET', load: () => import('@/app/api/v1/staff/cases/[reference]/attachments/route'), effect: 'attachments.list' },
  'POST cases/[reference]/attachments': { method: 'POST', load: () => import('@/app/api/v1/staff/cases/[reference]/attachments/route'), body: '%PDF-1.7 synthetic', contentType: 'application/pdf', effect: 'attachments.add' },
  'GET cases/[reference]/attachments/[attachmentReference]/file': { method: 'GET', load: () => import('@/app/api/v1/staff/cases/[reference]/attachments/[attachmentReference]/file/route'), effect: 'attachments.download' },
  'POST cases/[reference]/messages': { method: 'POST', load: () => import('@/app/api/v1/staff/cases/[reference]/messages/route'), body: { message: 'hi' }, effect: 'reply' },
  'POST cases/[reference]/notes': { method: 'POST', load: () => import('@/app/api/v1/staff/cases/[reference]/notes/route'), body: { message: 'hi' }, effect: 'note' },
  'POST cases/[reference]/phone-interactions': { method: 'POST', load: () => import('@/app/api/v1/staff/cases/[reference]/phone-interactions/route'), body: { direction: 'inbound', summary: 'call', verification_method: 'bankid' }, effect: 'phone' },
  'PATCH cases/[reference]/status': { method: 'PATCH', load: () => import('@/app/api/v1/staff/cases/[reference]/status/route'), body: { status: 'resolved' }, effect: 'status' },
  'PATCH cases/[reference]/assignee': { method: 'PATCH', load: () => import('@/app/api/v1/staff/cases/[reference]/assignee/route'), body: { assignee_user_id: actor }, effect: 'rpc:gridex_assign_customer_case' },
}
const handlers: Record<string, Handler> = {}
let identityChange: Handler
let phoneMethod = 'bankid'
beforeAll(async () => {
  for (const [name, route] of Object.entries(staffRoutes)) handlers[name] = (await route.load())[route.method] as Handler
  identityChange = (await import('@/app/api/v1/staff/customers/[ref]/identity-change/route')).POST as unknown as Handler
  const { PHONE_VERIFICATION_METHODS } = await import('@/lib/customer-service/supportConversation')
  phoneMethod = Object.keys(PHONE_VERIFICATION_METHODS)[0]
}, 120_000)

function supportCase(id: string, companyId: string, customerId: string): Row {
  return { id, company_id: companyId, customer_id: customerId, status: 'open', priority: 'normal', title: `case of ${companyId.slice(-1)}`,
    description: 'secret', reason_category: 'support', assigned_to: null, source: 'tenant_support_admin', case_type: 'other',
    billing_blocked: false, billing_manual_review: false, cancellation_required: false,
    metadata: { support_case: true, support_public_reference: publicReference('support_case', companyId, id) },
    created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-01T08:00:00Z', resolved_at: null, closed_at: null }
}
beforeEach(() => {
  io.effects = []
  io.db = {
    customers: [{ id: customerA, company_id: companyA, customer_type: 'private' }, { id: customerB, company_id: companyB, customer_type: 'private' }],
    customer_cases: [supportCase(caseA, companyA, customerA), supportCase(caseB, companyB, customerB)],
    customer_case_events: [{ id: '15000000-0000-4000-8000-0000000000ee', company_id: companyA, customer_id: customerA, customer_case_id: caseA, event_type: 'support_internal_note', message: 'company A note', payload: {}, created_by: actor, created_at: '2026-12-01T08:00:00Z' }],
  }
})

function call(name: string, companyId: string, caseId: string) {
  const route = staffRoutes[name]
  const reference = publicReference('support_case', companyId, caseId) as string
  const body = route.body === undefined ? undefined : typeof route.body === 'string' ? route.body
    : JSON.stringify(name.includes('phone') ? { ...route.body as Row, verification_method: phoneMethod } : route.body)
  const request = new NextRequest(`https://app.gridex.se/api/v1/staff/cases/${reference}`, {
    method: route.method, body, headers: { 'content-type': route.contentType ?? 'application/json', 'idempotency-key': 'two-tenant-s2-key-1' },
  })
  return handlers[name](request, { params: Promise.resolve({ reference, attachmentReference: 'support_attachment_x' }) })
}

describe.each(Object.keys(staffRoutes))('/api/v1/staff/%s', name => {
  it('returns 404 to a company B client for a company A case and touches nothing', async () => {
    io.companyId = companyB
    const response = await call(name, companyA, caseA)
    expect(response.status).toBe(404)
    const text = await response.text()
    expect(text).not.toContain('company A')
    expect(text).not.toContain('secret')
    expect(io.effects).toEqual([])
  })

  it('serves the same route for the owning company (positive control)', async () => {
    io.companyId = companyB
    const response = await call(name, companyB, caseB)
    expect(response.status).not.toBe(404)
    if (staffRoutes[name].effect) {
      const effect = io.effects.find(entry => entry.effect === staffRoutes[name].effect)
      expect(effect).toBeDefined()
      expect(JSON.stringify(effect?.input)).toContain(companyB)
      expect(JSON.stringify(effect?.input)).not.toContain(companyA)
    }
  })
})

describe('/api/v1/staff/customers/[ref]/identity-change', () => {
  function change(companyId: string, customerId: string) {
    const ref = publicReference('customer', companyId, customerId) as string
    return identityChange(new NextRequest(`https://app.gridex.se/api/v1/staff/customers/${ref}/identity-change`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'two-tenant-s2-key-2' },
      body: JSON.stringify({ field: 'personal_number', new_value: '199001011234', reason: 'correction' }),
    }), { params: Promise.resolve({ ref }) })
  }

  it('returns 404 to a company B client for a company A customer and requests no change', async () => {
    io.companyId = companyB
    expect((await change(companyA, customerA)).status).toBe(404)
    expect(io.effects).toEqual([])
  })

  it('requests the change for the owning company (positive control)', async () => {
    io.companyId = companyB
    expect((await change(companyB, customerB)).status).toBe(201)
    expect(io.effects).toEqual([{ effect: 'identity-change', input: expect.objectContaining({ companyId: companyB, customerId: customerB }) }])
  })
})
