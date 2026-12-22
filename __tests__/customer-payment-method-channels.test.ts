// masterplan-free: ellagen 9 kap. 29 § / elmarknadslagen 12 kap. 30 §. Every channel (customer card, Mina
// sidor, staff API) uses the one payment method command, bound to its own company, customer and actor.
import { createRequire } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rpc: vi.fn(), rows: {} as Record<string, Record<string, unknown>[]>, reads: [] as { company: string; table: string; filters: unknown[][] }[],
  run: vi.fn(), find: vi.fn(), write: vi.fn(), access: vi.fn(), operational: vi.fn(), scope: vi.fn(), user: vi.fn(), context: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ SUPABASE_SERVICE_URL: 'https://example.supabase.co', supabaseService: { rpc: (...args: unknown[]) => h.rpc(...args) } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company: string, table: string) => {
  const read = { company, table, filters: [] as unknown[][] }
  h.reads.push(read)
  const query: Record<string, unknown> = {}
  for (const name of ['eq', 'order', 'limit', 'not', 'in']) query[name] = (...args: unknown[]) => { read.filters.push([name, ...args]); return query }
  query.maybeSingle = async () => ({ data: h.rows[table]?.[0] ?? null, error: null })
  query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: h.rows[table] ?? [], error: null, count: 0 }).then(resolve)
  return query
} }))
vi.mock('@/lib/staff-api/http', () => ({
  staffApiJson: (body: Record<string, unknown>, init?: ResponseInit) =>
    Response.json({ ...body, request_id: 'test-request', contract_schema_version: '2026-10-09.1' }, init),
  withStaffApi: (...args: unknown[]) => h.run(...args),
}))
vi.mock('@/lib/staff-api/customers', async (original) => ({ ...await original<typeof import('@/lib/staff-api/customers')>(), findStaffCustomer: (...args: unknown[]) => h.find(...args) }))
vi.mock('@/lib/api/strictRequest', async (original) => ({ ...await original<typeof import('@/lib/api/strictRequest')>(), executeIdempotentPortalWrite: (...args: unknown[]) => h.write(...args) }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: (...args: unknown[]) => h.access(...args), requireCompanyOperationalActionAccess: (...args: unknown[]) => h.operational(...args) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: () => h.scope() }))
vi.mock('@/lib/tenant/governance', () => ({ listCompanyUsersForGovernance: async () => [] }))
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: () => h.context() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: h.user() }, error: null }) } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`) }, unstable_rethrow: () => undefined }))

import document from '@/docs/openapi/staff-payment-methods-v1.json'
import { GET, PATCH } from '@/app/api/v1/staff/customers/[ref]/payment-method/route'
import { GET as getDocument } from '@/app/api/v1/openapi/staff-payment-methods-v1.json/route'
import { acknowledgePaymentMethodAction, changeCustomerPaymentMethodAction, recordPaymentMethodConsentAction } from '@/app/admin/customers/[id]/payment-method-actions'
import { changePortalPaymentMethodAction } from '@/app/portal/betalsatt/actions'
import PortalPaymentMethodPage from '@/app/portal/betalsatt/page'
import { CustomerPaymentMethodCardView } from '@/components/admin/customers/CustomerPaymentMethodCard'
import { readCustomerPaymentMethod } from '@/lib/billing/paymentMethods/customerPaymentMethod'
import { publicRouteContract } from '@/lib/api/publicRouteRegistry'

const { validateSchema, validateResponse } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs')
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(1), B = uid(2), CUSTOMER = uid(11), OTHER = uid(12), STAFF = uid(21), PORTAL = uid(22), CLIENT = uid(31), CHANGE = uid(41), OPEN = uid(42), REQUEST = uid(51)
const PATH = '/api/v1/staff/customers/{ref}/payment-method'
const REF = 'customer_12345678901234567890123456789012'
const params = { params: Promise.resolve({ ref: REF }) }
const base = { company_id: A, customer_id: CUSTOMER, valid_to: null, failure_reason: null, api_client_id: null }
const active = { ...base, id: CHANGE, method: 'direct_debit', status: 'active', requested_at: '2026-11-01T10:00:00Z', valid_from: '2026-11-03', actor_kind: 'staff',
  channel: 'ops', actor_user_id: STAFF, consent_status: 'confirmed', consent_given_on: '2026-11-01', consent_reference_masked: '••••1234' }
const open = { ...base, id: OPEN, method: 'swish', status: 'requested', requested_at: '2026-12-01T10:00:00Z', valid_from: null, actor_kind: 'customer',
  channel: 'portal', actor_user_id: PORTAL, consent_status: 'not_required', consent_given_on: null, consent_reference_masked: null }
const result = (over = {}) => ({ data: { change_id: OPEN, method: 'swish', status: 'requested', valid_from: null, version: 3, replayed: false, unchanged: false, ...over }, error: null })
const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
const idle = { status: 'idle' as const, message: '' }
const command = () => h.rpc.mock.calls.filter(([name]) => !String(name).includes('version'))
const patch = (body: unknown, key: string | null = 'change-key-1') => PATCH(new NextRequest(`https://example.test/api/v1/staff/customers/${REF}/payment-method`, {
  method: 'PATCH', headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, body: JSON.stringify(body) }), params)

beforeEach(() => {
  vi.clearAllMocks()
  h.reads.length = 0
  h.rows = {
    company_payment_method_settings: [{ company_id: A, methods: ['bankgiro_ocr', 'direct_debit', 'swish'], version: 1 }],
    customer_payment_method_changes: [open, active],
    customer_payment_method_syncs: [{ company_id: A, customer_id: CUSTOMER, change_id: OPEN, status: 'waiting_provider_field', provider: 'capway_aptic', acknowledged_at: null, note: null }],
  }
  h.rpc.mockImplementation(async (name: string) => name === 'gridex_customer_payment_method_version_v1' ? { data: 5, error: null } : result())
  h.run.mockImplementation(async (_request, _requirements, handler) => handler({ companyId: A, actorUserId: STAFF, apiClientId: CLIENT }))
  h.find.mockResolvedValue({ id: CUSTOMER })
  h.write.mockImplementation(async (input) => ({ ...await input.execute(), replayed: false }))
  h.access.mockResolvedValue({ userId: STAFF })
  h.operational.mockResolvedValue({ userId: STAFF })
  h.scope.mockResolvedValue({ companyId: A, isPlatformAdmin: false })
  h.user.mockReturnValue({ id: PORTAL })
  h.context.mockResolvedValue({ companyId: A, customerIds: [CUSTOMER, OTHER], requestResponseCustomerIds: [CUSTOMER] })
})

describe('staff API', () => {
  it('reads with the read scope and answers exactly the published contract, without internal or consent details', async () => {
    const response = await GET(new NextRequest('https://example.test/x'), params)
    expect(h.run.mock.calls[0][1]).toEqual({ scopes: ['staff_customers.read'], permission: 'customers.read' })
    const body = await response.json()
    expect(validateResponse(document, PATH, body, 'get')).toEqual([])
    expect(body.data).toMatchObject({ version: 5, current: { method: 'direct_debit', status: 'active' }, pending: { method: 'swish', provider_status: 'waiting_provider_field' } })
    expect(JSON.stringify(body)).not.toMatch(/1234|00000000-0000-4000|capway/)
  })

  it('changes with the write scope and masterdata.write, bound to company, customer, client and actor', async () => {
    const response = await patch({ method: 'swish', expected_version: 5 })
    expect(h.run.mock.calls[0][1]).toEqual({ scopes: ['staff_customers.write'], permission: 'masterdata.write' })
    expect(validateResponse(document, PATH, await response.json(), 'patch')).toEqual([])
    expect(h.write.mock.calls[0][0]).toMatchObject({ companyId: A, clientId: CLIENT, customerId: CUSTOMER, payload: { method: 'swish', expected_version: 5, ref: REF, actor_user_id: STAFF } })
    expect(command()[0]).toEqual(['gridex_request_customer_payment_method_v1', expect.objectContaining({
      p_company_id: A, p_customer_id: CUSTOMER, p_method: 'swish', p_expected_version: 5, p_channel: 'staff_api', p_actor_user_id: STAFF, p_api_client_id: CLIENT })])
    expect(String((command()[0][1] as Record<string, unknown>).p_idempotency_key)).toMatch(new RegExp(`^staff_api:${CLIENT}:${STAFF}:${CUSTOMER}:[0-9a-f]{64}$`))
  })

  it.each([
    [{ method: 'bitcoin', expected_version: 5 }, 'invalid_field'], [{ method: 'swish' }, 'invalid_field'], [{ method: 'swish', expected_version: '5' }, 'invalid_field'],
    [{ method: 'direct_debit', expected_version: 5, account_number: '83279123456' }, 'field_not_allowed'],
  ])('refuses %j before anything is saved', async (body, code) => {
    await expect(patch(body)).rejects.toMatchObject({ code, status: 422 })
    expect(h.rpc).not.toHaveBeenCalled()
    expect(validateSchema(document, body, document.components.schemas.StaffPaymentMethodChangeRequest)).not.toEqual([])
  })

  it('needs an idempotency key and turns database refusals into Swedish API errors', async () => {
    await expect(patch({ method: 'swish', expected_version: 5 }, null)).rejects.toMatchObject({ status: 400 })
    for (const [message, status] of [['payment_method_not_offered', 422], ['payment_method_version_conflict', 409], ['staff_api_actor_not_authorized', 403], ['deadlock detected', 503]] as const) {
      h.rpc.mockResolvedValueOnce({ data: null, error: { message } })
      const error = await patch({ method: 'card', expected_version: 5 }).catch((caught) => caught)
      expect(error.status).toBe(status)
      expect(error.message).not.toMatch(/_|deadlock/)
    }
  })

  it('is registered and served as its own contract', async () => {
    expect(publicRouteContract('PATCH', '/api/v1/staff/customers/[ref]/payment-method')).toMatchObject({ scopes: ['staff_customers.write'], idempotencyRequired: true })
    const response = await getDocument(new NextRequest('https://example.test/api/v1/openapi/staff-payment-methods-v1.json'))
    expect((await response.json()).info.version).toBe('2026-12-22.1')
  })
})

describe('reading', () => {
  it('reads only the customer in the company and drops foreign rows', async () => {
    h.rows.customer_payment_method_changes = [open, { ...active, company_id: B }, { ...active, customer_id: OTHER }]
    const view = await readCustomerPaymentMethod(A, CUSTOMER)
    expect(view.history.map((change) => change.id)).toEqual([OPEN])
    expect(h.reads.every((read) => read.company === A)).toBe(true)
    expect(h.reads.filter((read) => read.table.startsWith('customer_')).every((read) => JSON.stringify(read.filters).includes(CUSTOMER))).toBe(true)
  })
})

describe('customer card', () => {
  const ids = { company_id: A, customer_id: CUSTOMER, expected_version: '5' }

  it('sends the choice with staff as the actor and refuses another company’s card', async () => {
    expect(await changeCustomerPaymentMethodAction(idle, form({ ...ids, method: 'swish', request_id: REQUEST }))).toMatchObject({ status: 'success', message: expect.stringContaining('kvittera') })
    expect(h.access).toHaveBeenCalledWith(['masterdata.write'])
    expect(command()[0][1]).toMatchObject({ p_channel: 'ops', p_actor_user_id: STAFF, p_api_client_id: null, p_idempotency_key: `ops:${CUSTOMER}:${STAFF}:${REQUEST}` })
    h.rpc.mockClear()
    expect(await changeCustomerPaymentMethodAction(idle, form({ ...ids, company_id: B, method: 'swish', request_id: REQUEST }))).toMatchObject({ status: 'error' })
    h.access.mockRejectedValueOnce(new Error('Forbidden'))
    expect(await changeCustomerPaymentMethodAction(idle, form({ ...ids, method: 'swish', request_id: REQUEST }))).toEqual({ status: 'error', message: 'Du saknar behörighet att ändra kundens betalsätt.' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('stores at most four masked characters of the consent reference', async () => {
    const consent = { ...ids, change_id: OPEN, outcome: 'confirmed', consent_form: 'electronic', consent_given_on: '2026-12-01' }
    expect(await recordPaymentMethodConsentAction(idle, form({ ...consent, reference_last: '83279123456' }))).toMatchObject({ status: 'error', message: expect.stringContaining('kontonumret får aldrig') })
    expect(h.rpc).not.toHaveBeenCalled()
    expect(await recordPaymentMethodConsentAction(idle, form({ ...consent, reference_last: '3456' }))).toMatchObject({ status: 'success' })
    expect(command()[0][1]).toMatchObject({ p_reference_masked: '••••3456', p_consent_form: 'electronic' })
  })

  it('acknowledges only after an explicit confirmation', async () => {
    const values = { ...ids, change_id: OPEN, outcome: 'done' }
    expect(await acknowledgePaymentMethodAction(idle, form(values))).toMatchObject({ status: 'error' })
    expect(h.rpc).not.toHaveBeenCalled()
    expect(await acknowledgePaymentMethodAction(idle, form({ ...values, confirm: 'yes' }))).toMatchObject({ status: 'success' })
    expect(command()[0][0]).toBe('gridex_acknowledge_customer_payment_method_sync_v1')
  })

  it('shows the method in use, the waiting provider change and the history, and forms only to editors', async () => {
    const view = await readCustomerPaymentMethod(A, CUSTOMER)
    const render = (canEdit: boolean, over = {}) => renderToStaticMarkup(createElement(CustomerPaymentMethodCardView, {
      data: { view: { ...view, ...over }, providerLabel: 'Capway', names: new Map([[STAFF, 'Kim Test']]) }, companyId: A, customerId: CUSTOMER, canEdit, requestId: REQUEST }))
    const editor = render(true)
    expect(editor).toContain('Autogiro, från 2026-11-03')
    expect(editor).toContain('Väntar på bekräftat fält hos leverantören')
    expect(editor).toContain('Kunden på Mina sidor')
    expect(editor).toContain('Kim Test')
    expect(editor).toContain('••••1234')
    expect(editor).toContain('data-testid="payment-method-acknowledge"')
    expect(render(false)).not.toContain('<form')
    expect(render(true, { offered: [], active: null, open: null, history: [] })).toContain('href="/admin/company-settings/betalsatt"')
  })
})

describe('Mina sidor', () => {
  const values = { customer_id: CUSTOMER, expected_version: '5', request_id: REQUEST, method: 'swish' }
  const submit = (over = {}) => changePortalPaymentMethodAction(form({ ...values, ...over })).catch((error: Error) => error.message)

  it('lets the account owner choose, as the customer', async () => {
    expect(await submit()).toBe('REDIRECT /portal/betalsatt?byte=klar')
    expect(command()[0][1]).toMatchObject({ p_company_id: A, p_customer_id: CUSTOMER, p_channel: 'portal', p_actor_user_id: PORTAL })
    h.rpc.mockResolvedValueOnce(result({ method: 'direct_debit', status: 'awaiting_consent' }))
    expect(await submit({ method: 'direct_debit' })).toBe('REDIRECT /portal/betalsatt?byte=medgivande')
  })

  it('refuses a customer the account does not own, and a signed-out visitor', async () => {
    expect(await submit({ customer_id: OTHER })).toBe('REDIRECT /portal/betalsatt?byte=saknas')
    h.user.mockReturnValue(null)
    expect(await submit()).toMatch(/^REDIRECT \/login/)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('shows the company’s methods to the owner only, in plain Swedish', async () => {
    const markup = renderToStaticMarkup(await PortalPaymentMethodPage({ searchParams: Promise.resolve({ byte: 'klar' }) }))
    expect(markup).toContain('Bankgiro med OCR-nummer')
    expect(markup).not.toContain('Kunden betalar fakturan med kort')
    expect(markup).toContain('Betala som vanligt tills det är klart')
    expect(markup).not.toMatch(/waiting_provider|awaiting_consent|direct_debit(?!")|Capway/)
    h.context.mockResolvedValue({ companyId: A, customerIds: [CUSTOMER], requestResponseCustomerIds: [] })
    const viewer = renderToStaticMarkup(await PortalPaymentMethodPage())
    expect(viewer).toContain('Bara den som äger kundkontot')
    expect(viewer).not.toContain('<form')
  })
})
