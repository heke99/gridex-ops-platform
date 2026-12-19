import { NextRequest } from 'next/server'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { publicReference } from '@/lib/integrations/publicReferences'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, mutations: [] as string[], reads: [] as string[], rpc: vi.fn(), retiredInvoiceDocuments: new Set<string>(), missingContractColumns: null as Set<string> | null, failNotificationReadback: false, documentEventPort: null as null | {
  nextId: number
  loseDocumentReceipt: boolean
  rejectFirstOutbox: boolean
  atomicResult: 'normal' | 'unavailable' | 'lost_receipt' | 'existing'
  atomicCalls: number
} }))
// QB6-4: the v2 read's deduction columns for the synthetic invoice; null means nothing was deducted.
let creditDeduction: Row | null = null
const COMPANY = '00000000-0000-4000-8000-000000000001'
const CUSTOMER = '00000000-0000-4000-8000-000000000002'
const RESOURCE = '00000000-0000-4000-8000-000000000003'
const OTHER_COMPANY = '00000000-0000-4000-8000-000000000004'
const CREATED = '2026-10-12T12:00:00Z'
const ref = (kind: Parameters<typeof publicReference>[0]) => publicReference(kind, COMPANY, RESOURCE)
const identity = () => ({ id: 'synthetic-identity', company_id: COMPANY, customer_id: CUSTOMER, customer_number: 'synthetic-number', external_customer_id: 'tenant-customer-subject', email: 'synthetic@example.test', auth_user_id: RESOURCE, customer_portal_user_id: RESOURCE, provider: 'synthetic-provider', match_strength: 'strong', customer: m.tables.customers[0] })
function field(row: Row, key: string): unknown {
  const [column, child] = key.split('->>')
  return child ? String((row[column] as Row | undefined)?.[child]) : row[key]
}
function query(table: string) {
  m.reads.push(table)
  let mode = 'select'
  let pending: Row[] = []
  let patch: Row = {}
  let limit = Infinity
  let first = 0
  let last = Infinity
  let error: unknown = null
  let columns: string[] | undefined
  let countRequested = false
  const predicates: Array<(row: Row) => boolean> = []
  const matchingRows = () => mode === 'insert' ? pending : (m.tables[table] ?? []).filter((row) => predicates.every((p) => p(row)))
  const rows = (matching = matchingRows()) => {
    if (mode === 'insert') return matching
    const result = matching.slice(first, Math.min(last + 1, first + limit))
    if (mode === 'update') result.forEach((row) => Object.assign(row, patch))
    if (mode === 'delete') m.tables[table] = m.tables[table].filter((row) => !result.includes(row))
    return columns ? result.map(row => Object.fromEntries(columns!.map(key => [key, row[key]]))) : result
  }
  const q = {
    select: (value: string, options?: { count?: string }) => {
      if (options?.count === 'exact') countRequested = true
      if (table === 'powers_of_attorney') columns = value.split(',')
      if (table === 'customer_contracts' && m.missingContractColumns) {
        columns = value.split(',')
        if (columns.some(key => m.missingContractColumns?.has(key))) error = { code: '42703' }
      }
      return q
    },
    eq: (key: string, value: unknown) => { predicates.push((row) => field(row, key) === value); return q },
    not: (key: string, op: string, value: unknown) => {
      expect(op).toBe('is')
      predicates.push(row => field(row, key) !== value)
      return q
    },
    neq: (key: string, value: unknown) => { predicates.push((row) => field(row, key) !== value); return q },
    is: (key: string, value: unknown) => { predicates.push((row) => field(row, key) === value); return q },
    contains: (key: string, value: Row) => {
      predicates.push(row => Object.entries(value).every(([subkey, item]) => (row[key] as Row | undefined)?.[subkey] === item))
      return q
    },
    lt: (key: string, value: string) => { predicates.push(row => row[key] != null && String(row[key]) < value); return q },
    lte: (key: string, value: string) => { predicates.push(row => row[key] != null && String(row[key]) <= value); return q },
    gte: (key: string, value: string) => { predicates.push(row => row[key] != null && Date.parse(String(row[key])) >= Date.parse(value)); return q },
    in: (key: string, value: unknown[]) => { predicates.push((row) => value.includes(field(row, key))); return q },
    or: (expression: string) => {
      const clauses = [...expression.matchAll(/(\w+)\.in\.\(([^)]+)\)/g)]
      if (clauses.length) predicates.push((row) => clauses.some(([, key, values]) => values.split(',').includes(String(row[key]))))
      return q
    },
    gt: (key: string, value: string) => {
      predicates.push((row) => {
        const current = field(row, key)
        return typeof current === 'string' && current > value
      })
      return q
    },
    order: () => q,
    range: (start: number, end: number) => { first = start; last = end; return q },
    limit: (value: number) => { limit = value; return q },
    insert: (value: Row) => {
      mode = 'insert'; m.mutations.push(table)
      const port = m.documentEventPort
      const id = port ? '10000000-0000-4000-8000-' + String(++port.nextId).padStart(12, '0') : RESOURCE
      pending = [{ id, completion_reference: 'completion_synthetic', created_at: CREATED, ...value }]
      if (table === 'event_outbox' && port?.rejectFirstOutbox) {
        port.rejectFirstOutbox = false
        error = { code: '57014', message: 'synthetic outbox write timeout' }
        pending = []
        return q
      }
      if (table === 'customer_portal_write_idempotency' && (m.tables[table] ?? []).some((row) => row.idempotency_key === value.idempotency_key)) { error = { code: '23505' }; pending = [] }
      else m.tables[table] = [...(m.tables[table] ?? []), ...pending]
      return q
    },
    update: (value: Row) => { mode = 'update'; patch = value; m.mutations.push(table); return q },
    delete: () => { mode = 'delete'; m.mutations.push(table); return q },
    maybeSingle: async () => {
      const data = rows()[0] ?? null
      if (table === 'customer_documents' && mode === 'update' && m.documentEventPort?.loseDocumentReceipt) return { data: null, error }
      return { data, error }
    },
    single: async () => ({ data: rows()[0] ?? null, error }),
    then: (resolve: (value: unknown) => unknown) => {
      if (table === 'customer_notifications' && mode === 'select' && m.failNotificationReadback) {
        return resolve({ data: null, error: { code: '57014', message: 'synthetic notification readback timeout' } })
      }
      const count = countRequested ? (m.tables[table] ?? []).filter((row) => predicates.every((p) => p(row))).length : null
      return resolve({ data: rows(), error, count })
    },
  }
  return q
}
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: query, rpc: m.rpc } }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requirePortalRetentionAccess: vi.fn() }))
vi.mock('@/lib/ediel/retention/invoiceFileRetention', () => ({ requireInvoiceFileCopyAvailable: vi.fn() }))
vi.mock('@/lib/integrations/apiAuth', async (original) => ({ ...await original<typeof import('@/lib/integrations/apiAuth')>(), logIntegrationApiRequest: vi.fn(), currentIntegrationApiResponseContext: () => null }))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({ ok: true, client: { id: 'synthetic-client', company_id: COMPANY }, identity: identity(), startedAt: Date.now() }),
  requireCustomerPortalApiContextForIdentifiers: async () => ({ ok: true, client: { id: 'synthetic-client', company_id: COMPANY }, identity: identity(), startedAt: Date.now() }),
  logCustomerPortalSuccess: vi.fn(),
}))
beforeEach(() => {
  creditDeduction = null
  m.mutations = []
  m.reads = []
  m.missingContractColumns = null
  m.failNotificationReadback = false
  m.documentEventPort = null
  const base = { id: RESOURCE, company_id: COMPANY, customer_id: CUSTOMER, created_at: CREATED }
  m.tables = {
    customers: [{ id: CUSTOMER, company_id: COMPANY, customer_number: 'synthetic-number', customer_type: 'private', status: 'active', full_name: 'Synthetic customer', preferred_language: 'en' }],
    customer_contracts: [{ ...base, status: 'active', customer_contract_reference: ref('contract'), customer_site_id: RESOURCE, metering_point_id: RESOURCE, markup_ore_per_kwh: null, spot_markup_ore_per_kwh: 8.5, contract_name: 'Synthetic contract', price_plan_id: RESOURCE }],
    customer_sites: [{ ...base, status: 'active', facility_reference: ref('facility'), street: 'Synthetic 1', city: 'Synthetic', postal_code: '12345', facility_id: '735999000000001234' }],
    metering_points: [{ ...base, customer_site_id: RESOURCE, status: 'active', metering_point_id: '735999000000001234' }],
    customer_invoices: [{ ...base, invoice_reference: ref('invoice'), status: 'issued', amount_inc_vat: 125, currency: 'SEK', total_kwh: 100 }],
    customer_invoice_lines: [], customer_invoice_documents: [],
    normalized_metering_values: [{ ...base, metering_point_id: RESOURCE, quantity_kwh: 0.75, period_start: CREATED, period_end: '2026-10-12T12:15:00Z', resolution: 'PT15M', revision_status: 'current' }],
    customer_documents: [{ ...base, document_type: 'customer_document', status: 'uploaded', title: 'Synthetic document', storage_path: 'internal-never-public' }],
    customer_authorization_documents: [],
    customer_legal_acceptances: [{ ...base, acceptance_type: 'terms', accepted_at: CREATED }],
    powers_of_attorney: [{ ...base, status: 'signed', scope: 'supplier_switch', signed_at: CREATED }],
    customer_notifications: [{ ...base, type: 'information', title: 'Synthetic notification', status: 'unread', read_at: null, message: 'Synthetic message' }],
    customer_events: [{ ...base, event_type: 'customer.synthetic', occurred_at: CREATED, source: 'synthetic' }],
    domain_events: [], website_customer_applications: [], customer_portal_write_idempotency: [],
  }
  for (const table of ['customer_contracts', 'customer_sites', 'customer_invoices', 'customer_notifications', 'normalized_metering_values']) m.tables[table].push({ ...m.tables[table][0], company_id: OTHER_COMPANY, customer_id: 'foreign', contract_name: 'FOREIGN-MUST-NOT-APPEAR', title: 'FOREIGN-MUST-NOT-APPEAR' })
  m.rpc.mockReset()
  m.retiredInvoiceDocuments.clear()
  m.rpc.mockImplementation(async (name: string, args: Row) => {
    expect(args.p_company_id ?? (args.p_command as Row)?.company_id).toBe(COMPANY)
    if (name === 'gridex_portal_invoice_document_availability_v1') {
      return {
        data: m.tables.customer_invoice_documents
          .filter(row => row.company_id === args.p_company_id && row.invoice_id === args.p_invoice_id && (args.p_document_ids as string[]).includes(String(row.id)))
          .map(row => ({ document_id: row.id, retired: m.retiredInvoiceDocuments.has(String(row.id)) })),
        error: null,
      }
    }
    // Company-scoped: the invoice ids come from the route's own company+customer read.
    // QB6-4 (owner decision 2026-12-19): v2 adds the deduction columns; null when nothing was deducted.
    if (name === 'gridex_invoice_credit_totals_v1' || name === 'gridex_invoice_credit_totals_v2') {
      const ids = args.p_invoice_ids as string[]
      return { data: (m.tables.customer_invoices ?? [])
        .filter(row => row.company_id === args.p_company_id && ids.includes(String(row.id)))
        .map(row => ({ invoice_id: row.id, credited_amount_inc_vat: 0, remaining_amount_inc_vat: row.amount_inc_vat ?? null,
          ...(name === 'gridex_invoice_credit_totals_v2'
            ? creditDeduction ?? { credit_deducted_inc_vat: null, amount_to_pay_inc_vat: null, deducted_credit_notes: [] }
            : {}) })),
        error: null }
    }
    expect(args.p_customer_id ?? (args.p_command as Row)?.customer_id).toBe(CUSTOMER)
    if (name === 'gridex_portal_consumption_authority_v1') {
      // One active delivery on the customer's point covers the metering fixture.
      const points = m.tables.metering_points.filter(row => row.company_id === args.p_company_id && (args.p_site_ids as string[]).includes(String(row.customer_site_id)))
      const periods = points.map(point => ({ id: RESOURCE, company_id: COMPANY, customer_id: CUSTOMER, metering_point_id: point.id, status: 'active',
        actual_start_date: '2026-10-01', actual_end_date: null, end_date: null, market_start_at: '2026-09-30T22:00:00Z', market_end_at: null, market_state_version: 1 }))
      return { data: { points, point_count: points.length, periods, period_count: periods.length }, error: null }
    }
    if (name === 'gridex_resolve_customer_notification_references_v1') {
      const rows = m.tables.customer_notifications.filter(row => row.company_id === args.p_company_id && row.customer_id === args.p_customer_id)
      const data = rows.map(row => ({ id: row.id, notification_reference: publicReference('notification', COMPANY, row.id) }))
      return { data: data.filter(row => (args.p_references as string[]).includes(row.notification_reference!)), error: null }
    }
    if (name === 'gridex_mark_customer_notifications_read_v1') {
      // Finite port of the atomic SQL function (proved in customer-notification-read-atomic-receipt-sql.test.ts).
      const ledger = m.tables.customer_portal_write_idempotency.find(row => row.id === args.p_idempotency_record_id &&
        row.company_id === args.p_company_id && row.customer_id === args.p_customer_id &&
        row.api_client_id === args.p_api_client_id && row.route === '/api/v1/customer/notifications/read')
      if (ledger?.status === 'completed') return { data: { status: ledger.response_status, body: ledger.response_body, replayed: true }, error: null }
      if (!ledger || ledger.status !== 'processing') return { data: null, error: { code: '55000', message: 'customer_notification_read_ledger_unavailable' } }
      if (m.failNotificationReadback) return { data: null, error: { code: '57014', message: 'synthetic receipt write timeout' } }
      const ids = args.p_notification_ids as string[]
      const rows = m.tables.customer_notifications.filter(row => row.company_id === args.p_company_id && row.customer_id === args.p_customer_id && ids.includes(String(row.id)))
      if (rows.length !== ids.length) return { data: null, error: { code: 'P0002', message: 'customer_notification_read_incomplete' } }
      const now = new Date().toISOString()
      const unread = rows.filter(row => row.read_at === null)
      unread.forEach(row => Object.assign(row, { status: 'read', read_at: now, updated_at: now }))
      m.mutations.push('customer_notifications')
      const readAt = new Date(Math.max(...rows.map(row => Date.parse(String(row.read_at))))).toISOString()
      const body = { data: { updated_count: unread.length, notification_references: args.p_references, read_at: readAt } }
      Object.assign(ledger, { status: 'completed', response_status: 200, response_body: body })
      return { data: { status: 200, body, replayed: false }, error: null }
    }
    if (name === 'portal_customer_documents_page_v2') {
      expect(args).toMatchObject({ p_cursor_created_at: null, p_cursor_source_rank: null, p_cursor_id: null })
      return { data: m.tables.customer_documents
        .filter(row => row.company_id === args.p_company_id && row.customer_id === args.p_customer_id)
        .map(row => ({ ...row, public_reference_source: row.id, cursor_created_at: row.created_at, cursor_source_rank: 2, cursor_id: row.id })),
        error: null,
      }
    }
    if (name === 'portal_customer_documents_page_v1') return { data: m.tables.customer_documents, error: null }
    if (name === 'portal_customer_events_page_v1') return { data: m.tables.customer_events, error: null }
    if (name === 'gridex_submit_customer_move_out_v2') return { data: { completion_reference: 'completion_synthetic', customer_reference: 'tenant-customer-subject', facility_reference: ref('facility'), contract_reference: null, requested_move_out_date: '2026-10-13', status: 'submitted', submitted_at: CREATED, replayed: false }, error: null }
    throw new Error(`Unexpected RPC ${name}`)
  })
})
const { validateResponse } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs')
const spec = () => JSON.parse(readFileSync('docs/openapi/customer-portal-v1.json', 'utf8'))
const readOperations = [
  ['contracts', () => import('@/app/api/v1/customer/contracts/route')],
  ['documents', () => import('@/app/api/v1/customer/documents/route')],
  ['events', () => import('@/app/api/v1/customer/events/route')],
  ['invoices', () => import('@/app/api/v1/customer/invoices/route')],
  ['legal-acceptances', () => import('@/app/api/v1/customer/legal-acceptances/route')],
  ['me', () => import('@/app/api/v1/customer/me/route')],
  ['metering-values', () => import('@/app/api/v1/customer/metering-values/route')],
  ['notifications', () => import('@/app/api/v1/customer/notifications/route')],
  ['powers-of-attorney', () => import('@/app/api/v1/customer/powers-of-attorney/route')],
  ['sites', () => import('@/app/api/v1/customer/sites/route')],
  ['portal-bundle', () => import('@/app/api/v1/customer/portal-bundle/route')],
] as const
describe('finite synthetic mounted customer operation contract probes', () => {
  it.each(readOperations)('GET /customer/%s returns its public fixture under current OpenAPI', async (name, load) => {
    const path = `/api/v1/customer/${name}`
    const response = await (await load()).GET(new NextRequest(`https://synthetic.example${path}`))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(validateResponse(spec(), path, body, 'get', '200')).toEqual([])
    expect(body.data).toBeDefined()
    expect(JSON.stringify(body.data)).not.toContain('FOREIGN-MUST-NOT-APPEAR')
    expect(JSON.stringify(body.data)).not.toContain('internal-never-public')
    expect(m.mutations.filter((table) => table !== 'customer_portal_api_access_logs')).toEqual([])
    if (name === 'contracts') expect(body.data).toHaveLength(1)
    if (name === 'contracts') expect(body.data[0].markup_ore_per_kwh).toBe(8.5)
    if (name === 'documents') expect(body.data[0].document_reference).toBe(ref('document'))
    if (name === 'events') expect(body.data[0].event_type).toBe('customer.synthetic')
    if (name === 'invoices') {
      expect(body.data).toHaveLength(1)
      expect(body.data[0]).toMatchObject({ amount_inc_vat: 125, currency: 'SEK', credited_amount: 0, remaining_amount: 125 })
      // finding: BILLNEG01.04 — one batched credit read for the page, bound to the route's company.
      // QB6-4 (owner decision 2026-12-19): the v2 read (with deductions) is used; v1 only when v2 is missing.
      expect(m.rpc.mock.calls.filter(([name]) => String(name).startsWith('gridex_invoice_credit_totals_')))
        .toEqual([['gridex_invoice_credit_totals_v2', { p_company_id: COMPANY, p_invoice_ids: [RESOURCE] }]])
    }
    if (name === 'legal-acceptances') expect(body.data[0]).toMatchObject({ acceptance_type: 'terms', accepted_at: CREATED })
    if (name === 'me') expect(body.data).toMatchObject({ display_name: 'Synthetic customer', customer_number: 'synthetic-number', language_code: 'en' })
    if (name === 'metering-values') expect(body.data[0].quantity_kwh).toBe(0.75)
    if (name === 'notifications') expect(body.data[0].title).toBe('Synthetic notification')
    if (name === 'powers-of-attorney') expect(body.data[0]).toMatchObject({ scope: 'supplier_switch', status: 'signed' })
    if (name === 'sites') {
      expect(body.data.sites).toHaveLength(1)
      expect(body.data.sites[0].address.street).toBe('Synthetic 1')
      expect(body.page.sites).toMatchObject({ returned: 1, has_more: false })
    } else if (name !== 'me' && name !== 'portal-bundle') {
      expect(body.page).toMatchObject({ returned: 1, has_more: false })
    }
    if (name === 'portal-bundle') {
      expect(body.data.bundle_status.status).toBe('complete')
      expect(body.data.contracts).toHaveLength(1)
      expect(body.data.invoices[0].amount_inc_vat).toBe(125)
    }
  })
  // QB6-4 and QB8-1 (owner decisions 2026-12-19), documentation 2026-12-19.1: remaining_amount is the
  // invoice's own amount to pay; deducted credit notes and the amount to pay are additive optional fields.
  it.each(['invoices', 'portal-bundle'])('documents deducted credit notes and the amount to pay for %s', async name => {
    creditDeduction = { credit_deducted_inc_vat: '25.00', amount_to_pay_inc_vat: '100.00',
      deducted_credit_notes: [{ creditNumber: 'KR-000123', originalInvoiceNumber: 'F-1001', amountIncVat: '25.00', released: false }] }
    const path = `/api/v1/customer/${name}`
    const load = readOperations.find(([resource]) => resource === name)![1]
    const response = await (await load()).GET(new NextRequest(`https://synthetic.example${path}`))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(validateResponse(spec(), path, body, 'get', '200')).toEqual([])
    const invoice = name === 'invoices' ? body.data[0] : body.data.invoices[0]
    expect(invoice).toMatchObject({ amount_inc_vat: 125, credited_amount: 0, remaining_amount: 100,
      amount_to_pay: 100, credit_deducted_amount: 25,
      deducted_credit_notes: [{ credit_number: 'KR-000123', original_invoice_number: 'F-1001', amount_inc_vat: 25, released: false }] })
  })
  it('leaves the deduction fields out of an invoice without deducted credit notes', async () => {
    const response = await (await readOperations.find(([resource]) => resource === 'invoices')![1]()).GET(
      new NextRequest('https://synthetic.example/api/v1/customer/invoices'))
    const invoice = (await response.json()).data[0]
    expect(invoice.remaining_amount).toBe(125)
    for (const key of ['amount_to_pay', 'credit_deducted_amount', 'deducted_credit_notes']) expect(invoice).not.toHaveProperty(key)
  })
  it.each(['contracts', 'portal-bundle'])('negotiates separate contract dates for %s', async name => {
    const dates = { requested_start_date: '2026-12-05', confirmed_start_date: '2026-12-14', actual_start_date: null }
    Object.assign(m.tables.customer_contracts[0], dates)
    const path = `/api/v1/customer/${name}`
    const load = readOperations.find(([resource]) => resource === name)![1]
    const { GET } = await load()
    const req = (headers?: HeadersInit) => new NextRequest(`https://synthetic.example${path}`, { headers })
    const legacy = await GET(req())
    expect(legacy.headers.get('Preference-Applied')).toBeNull()
    const legacyBody = await legacy.json()
    const legacyContract = name === 'contracts' ? legacyBody.data[0] : legacyBody.data.contracts[0]
    expect(legacyContract.start_date).toBe('2026-12-14')
    expect(legacyContract).not.toHaveProperty('confirmed_start_date')
    const modern = await GET(req({ Prefer: 'contract-start-dates' }))
    expect(modern.status).toBe(200)
    expect(modern.headers.get('Preference-Applied')).toBe('contract-start-dates')
    const body = await modern.json()
    expect(name === 'contracts' ? body.data[0] : body.data.contracts[0]).toMatchObject(dates)
  })
  it.each([
    ['contracts', 'production', true, false],
    ['contracts', 'consumption', false, false],
    ['portal-bundle', 'production', true, false],
    ['portal-bundle', 'consumption', false, false],
    ['contracts', 'production', true, true],
    ['portal-bundle', 'production', true, true],
    ['contracts', undefined, undefined, false],
    ['portal-bundle', undefined, undefined, false],
  ] as const)('projects stored contract terms through %s (%s, %s)', async (name, direction, renewal, legacy) => {
    const row = m.tables.customer_contracts[0]
    Object.assign(row, { energy_direction: direction, auto_renew_enabled: renewal })
    m.missingContractColumns = new Set(direction === undefined
      ? ['customer_contract_reference', 'energy_direction', 'auto_renew_enabled']
      : legacy ? ['customer_contract_reference'] : [])
    const path = `/api/v1/customer/${name}`
    const { GET } = await readOperations.find(([resource]) => resource === name)![1]()
    const response = await GET(new NextRequest(`https://synthetic.example${path}`))
    expect(response.status).toBe(200)
    const body = await response.json()
    const contract = name === 'contracts' ? body.data[0] : body.data.contracts[0]
    if (direction === undefined) {
      expect(contract).not.toHaveProperty('energy_direction')
      expect(contract).not.toHaveProperty('auto_renew_enabled')
    } else {
      expect(contract).toMatchObject({ energy_direction: direction, auto_renew_enabled: renewal })
    }
    expect(validateResponse(spec(), path, body, 'get', '200')).toEqual([])
  })
  it.each(['contracts', 'portal-bundle'])('negotiates separate contract prices for %s', async name => {
    const path = `/api/v1/customer/${name}`
    const { GET } = await readOperations.find(([resource]) => resource === name)![1]()
    const request = (headers?: HeadersInit) => new NextRequest(`https://synthetic.example${path}`, { headers })
    const contract = (body: { data: Row[] | { contracts: Row[] } }) => Array.isArray(body.data) ? body.data[0] : body.data.contracts[0]
    const row = m.tables.customer_contracts[0]
    m.missingContractColumns = new Set()
    Object.assign(row, { markup_ore_per_kwh: 3, variable_fee_ore_per_kwh: 7, confirmed_start_date: '2026-12-14' })
    const headers = { 'X-Gridex-Contract-Pricing': 'separate-variable-fee', Prefer: 'contract-start-dates' }
    const modern = await GET(request(headers))
    expect(modern.headers.get('X-Gridex-Contract-Pricing')).toBe('separate-variable-fee')
    expect(modern.headers.get('Preference-Applied')).toBe('contract-start-dates')
    expect(contract(await modern.json())).toMatchObject({
      markup_ore_per_kwh: 3, variable_fee_ore_per_kwh: 7, confirmed_start_date: '2026-12-14',
    })

    Object.assign(row, { markup_ore_per_kwh: null, spot_markup_ore_per_kwh: null })
    expect(contract(await (await GET(request(headers))).json())).toMatchObject({
      markup_ore_per_kwh: null, variable_fee_ore_per_kwh: 7,
    })
    const legacy = await GET(request())
    expect(legacy.headers.get('X-Gridex-Contract-Pricing')).toBeNull()
    const legacyBody = await legacy.json()
    expect(contract(legacyBody)).toMatchObject({ markup_ore_per_kwh: 7 })
    expect(contract(legacyBody)).not.toHaveProperty('variable_fee_ore_per_kwh')
    expect(validateResponse(spec(), path, legacyBody, 'get', '200')).toEqual([])
  })
  it.each(['powers-of-attorney', 'portal-bundle'])('publishes signed purposes through %s', async name => {
    const row = m.tables.powers_of_attorney[0]
    const scopes = ['supplier_switch', 'facility_information_lookup']
    Object.assign(row, {
      signed_scope_snapshot: [...scopes, 'supplier_switch', 'unrecognized'],
      scope_summary: { scopes: ['unverified_summary'] },
    })
    const path = `/api/v1/customer/${name}`
    const { GET } = await readOperations.find(([resource]) => resource === name)![1]()
    const request = () => new NextRequest(`https://synthetic.example${path}`)
    const getPoa = (body: { data: Row[] | { powers_of_attorney: Row[] } }) =>
      Array.isArray(body.data) ? body.data[0] : body.data.powers_of_attorney[0]
    const response = await GET(request())
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(getPoa(body)).toMatchObject({ scope: 'supplier_switch', scopes })
    expect(getPoa(body)).not.toHaveProperty('signed_scope_snapshot')
    expect(getPoa(body)).not.toHaveProperty('scope_summary')
    expect(validateResponse(spec(), path, body, 'get', '200')).toEqual([])

    Object.assign(row, { status: 'draft', signed_at: null })
    expect(getPoa(await (await GET(request())).json())).not.toHaveProperty('scopes')
  })
  it('limits the contract bundle to eight events without querying optional heavy tables', async () => {
    const meter = m.tables.normalized_metering_values[0]
    m.tables.normalized_metering_values = Array.from({ length: 500 }, (_, index) => ({ ...meter, quantity_kwh: index }))
    const event = m.tables.customer_events[0]
    m.tables.customer_events = Array.from({ length: 15 }, (_, index) => ({ ...event, id: `00000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`, title: `Event ${index}` }))
    const { POST } = await import('@/app/api/v1/customer/portal-bundle/route')
    const path = 'https://synthetic.example/api/v1/customer/portal-bundle'
    const request = (url: string) => new NextRequest(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ external_customer_id: 'tenant-customer-subject' }),
    })
    const full = await POST(request(path))
    const fullBody = await full.text()
    expect(JSON.parse(fullBody).data.metering_values).toHaveLength(500)
    const fullReads = m.reads.length

    m.reads = []
    const projected = await POST(request(`${path}?include=events&events_limit=8`))
    expect(projected.status).toBe(200)
    const projectedBody = await projected.text()
    const { data } = JSON.parse(projectedBody)
    expect(data.contracts).toHaveLength(1)
    expect(data.events).toHaveLength(8)
    expect(data.metering_values).toEqual([])
    expect(m.reads).not.toContain('normalized_metering_values')
    expect(m.reads.length).toBeLessThan(fullReads)
    expect(Buffer.byteLength(projectedBody)).toBeLessThan(Buffer.byteLength(fullBody))
    process.stdout.write(`contract bundle measurement: ${Buffer.byteLength(fullBody)} to ${Buffer.byteLength(projectedBody)} bytes, ${fullReads} to ${m.reads.length} table calls\n`)
  })
  it('GET invoice detail resolves the public invoice reference then projects detail fields', async () => {
    const { GET } = await import('@/app/api/v1/customer/invoices/[id]/route')
    const path = '/api/v1/customer/invoices/{id}'
    const response = await GET(new NextRequest(`https://synthetic.example/api/v1/customer/invoices/${ref('invoice')}`), { params: Promise.resolve({ id: ref('invoice')! }) })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.invoice.amount_inc_vat).toBe(125)
    expect(validateResponse(spec(), path, body, 'get', '200')).toEqual([])
  })
  it('opens one invoice attachment without reading lines and still checks file retention', async () => {
    const ownInvoice = m.tables.customer_invoices[0]
    const ownDocument = { id: RESOURCE, invoice_id: ownInvoice.id, company_id: COMPANY, public_url: 'https://files.example.test/own.pdf' }
    const secondDocument = { ...ownDocument, id: '00000000-0000-4000-8000-000000000005' }
    const unrelatedDocument = { ...ownDocument, id: OTHER_COMPANY, invoice_id: OTHER_COMPANY }
    m.tables.customer_invoice_documents = [ownDocument, secondDocument, unrelatedDocument]

    const { GET } = await import('@/app/api/v1/customer/invoices/[id]/route')
    const id = ref('invoice')!
    const open = (reference: string) => GET(
      new NextRequest(`https://synthetic.example/api/v1/customer/invoices/${id}?document_reference=${reference}`),
      { params: Promise.resolve({ id }) },
    )
    const reference = publicReference('document', COMPANY, ownDocument.id)!
    const response = await open(reference)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.lines).toEqual([])
    expect(body.data.documents).toHaveLength(1)
    expect(body.data.documents[0]).toMatchObject({ document_reference: reference, secure_url: ownDocument.public_url })
    expect(m.reads).not.toContain('customer_invoice_lines')
    expect(m.rpc).toHaveBeenCalledWith('gridex_portal_invoice_document_availability_v1', {
      p_company_id: COMPANY, p_invoice_id: ownInvoice.id, p_document_ids: [ownDocument.id],
    })
    expect(validateResponse(spec(), '/api/v1/customer/invoices/{id}', body, 'get', '200')).toEqual([])

    expect((await open(publicReference('document', COMPANY, unrelatedDocument.id)!)).status).toBe(404)
    expect(m.rpc.mock.calls.filter(([name]) => name === 'gridex_portal_invoice_document_availability_v1')).toHaveLength(1)
    m.retiredInvoiceDocuments.add(ownDocument.id)
    const retired = await open(reference)
    expect(retired.status).toBe(200)
    expect((await retired.json()).data.documents[0].secure_url).toBeNull()
  })
  it('looks up a document moved beyond the first owned page by public reference', async () => {
    const target = { ...m.tables.customer_documents[0], id: RESOURCE, public_url: 'https://files.example.test/document.pdf', source_rank: 2 }
    const newer = Array.from({ length: 100 }, (_, index) => ({
      ...target, id: `00000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`,
    }))
    m.tables.customer_documents = [...newer, target, { ...target, company_id: OTHER_COMPANY }]
    m.rpc.mockImplementation(async (name: string, args: Row) => {
      expect(name).toBe('portal_customer_document_reference_v2')
      expect(args).toEqual({
        p_company_id: COMPANY,
        p_customer_id: CUSTOMER,
        p_public_reference: expect.stringMatching(/^document_[A-Za-z0-9_-]{32}$/),
      })
      const document = m.tables.customer_documents.find(row =>
        row.company_id === args.p_company_id && row.customer_id === args.p_customer_id
        && publicReference('document', COMPANY, row.id) === args.p_public_reference,
      )
      return { data: document ? { kind: 'matched', document } : { kind: 'unmatched' }, error: null }
    })
    const { GET } = await import('@/app/api/v1/customer/documents/route')
    const request = (reference: string) => new NextRequest(`https://synthetic.example/api/v1/customer/documents?document_reference=${reference}`)
    const targetReference = publicReference('document', COMPANY, target.id)!
    const response = await GET(request(targetReference))
    expect(response.status).toBe(200)
    expect(m.rpc).toHaveBeenCalledTimes(1)
    const body = await response.json()
    expect(body.data).toHaveLength(1)
    expect(body.data[0]).toMatchObject({ document_reference: targetReference, secure_url: target.public_url })
    expect(validateResponse(spec(), '/api/v1/customer/documents', body, 'get', '200')).toEqual([])
    expect((await GET(request(publicReference('document', OTHER_COMPANY, target.id)!))).status).toBe(404)
  })
  it('POST portal bundle uses a JSON identifier and returns the public combined data', async () => {
    const { POST } = await import('@/app/api/v1/customer/portal-bundle/route')
    const path = '/api/v1/customer/portal-bundle'
    const response = await POST(new NextRequest(`https://synthetic.example${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ external_customer_id: 'tenant-customer-subject' }) }))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.bundle_status.status).toBe('complete')
    expect(validateResponse(spec(), path, body, 'post', '200')).toEqual([])
  })
  it('POST sync of an already-linked subject returns a durable synced receipt', async () => {
    const { POST } = await import('@/app/api/v1/customer/sync/route')
    const path = '/api/v1/customer/sync'
    const response = await POST(new NextRequest(`https://synthetic.example${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-sync-happy-001' }, body: JSON.stringify({ authenticated_user_reference: 'tenant-owned-account-subject-42' }) }))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.status).toBe('synced')
    expect(validateResponse(spec(), path, body, 'post', '200')).toEqual([])
    expect(m.tables.customer_portal_write_idempotency[0].status).toBe('completed')
  }, 20_000)
  it('links only the exact locked legal version accepted by the verified customer', async () => {
    const older = '00000000-0000-4000-8000-000000000021'
    const newer = '00000000-0000-4000-8000-000000000022'
    const foreign = '00000000-0000-4000-8000-000000000023'
    const oldHash = 'a'.repeat(64)
    const base = m.tables.customer_legal_acceptances[0]
    const acceptance = (id: string, hash: string) => ({
      ...base, legal_bundle_version_document_id: id, legal_module_key: 'general_consumer_terms',
      legal_document_sha256: hash, legal_document_version: 'v1',
    })
    m.tables.customer_legal_acceptances = [acceptance(older, oldHash), acceptance(newer, oldHash), acceptance(foreign, oldHash)]
    m.tables.companies = [{ id: COMPANY, slug: 'synthetic-company' }]
    m.tables.legal_bundle_versions = [
      { id: older, company_id: COMPANY, status: 'replaced', locked_at: CREATED },
      { id: newer, company_id: COMPANY, status: 'published', locked_at: CREATED },
      { id: foreign, company_id: OTHER_COMPANY, status: 'published', locked_at: CREATED },
    ]
    m.tables.legal_bundle_version_documents = [older, newer, foreign].map(id => ({
      id, legal_bundle_version_id: id, module_key: 'general_consumer_terms', template_version: id === newer ? 'v2' : 'v1',
      content_sha256: id === newer ? 'b'.repeat(64) : oldHash, rendered_body: 'Exact terms', unresolved_variables: [],
    }))
    m.tables.customer_legal_acceptances[1].id = newer
    m.tables.customer_legal_acceptances[2].id = foreign
    const { GET } = await import('@/app/api/v1/customer/legal-acceptances/route')
    const response = await GET(new NextRequest('https://synthetic.example/api/v1/customer/legal-acceptances'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.map((row: Row) => row.verified_document_path)).toEqual([
      `/legal/synthetic-company/general-consumer-terms/${older}`, undefined, undefined,
    ])
    expect(JSON.stringify(body)).not.toContain('Exact terms')
    expect(validateResponse(spec(), '/api/v1/customer/legal-acceptances', body, 'get', '200')).toEqual([])
  })

  function notificationReadRequest(key: string, references: Array<string | null> = [ref('notification')]) {
    return new NextRequest('https://synthetic.example/api/v1/customer/notifications/read', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify({ notification_references: references }),
    })
  }

  it('POST notification read resolves a public reference and updates only its owning customer row', async () => {
    const { POST } = await import('@/app/api/v1/customer/notifications/read/route')
    const path = '/api/v1/customer/notifications/read'
    const response = await POST(new NextRequest(`https://synthetic.example${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-notification-happy-001' }, body: JSON.stringify({ notification_references: [ref('notification')] }) }))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.updated_count).toBe(1)
    expect(m.tables.customer_notifications[0].status).toBe('read')
    expect(m.tables.customer_notifications[1].status).toBe('unread')
    expect(validateResponse(spec(), path, body, 'post', '200')).toEqual([])
  })
  it('retries the same notification read after a resolver timeout and replays the completed receipt', async () => {
    const { POST } = await import('@/app/api/v1/customer/notifications/read/route')
    const request = () => notificationReadRequest('notification-lookup-retry-001')
    m.rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'synthetic resolver timeout' } })

    const failed = await POST(request())
    const failureBody = await failed.json()
    const attemptedLedger = m.tables.customer_portal_write_idempotency.map(({ status }) => status)
    const attemptedNotificationWrites = m.mutations.filter((table) => table === 'customer_notifications').length
    const retry = await POST(request())

    expect({
      firstStatus: failed.status,
      firstError: failureBody.error.code,
      attemptedLedger,
      attemptedNotificationWrites,
      retryStatus: retry.status,
    }).toEqual({
      firstStatus: 500,
      firstError: 'customer_portal_internal_error',
      attemptedLedger: [],
      attemptedNotificationWrites: 0,
      retryStatus: 200,
    })

    const receipt = await retry.json()
    const replay = await POST(request())
    expect(replay.status).toBe(200)
    const replayed = await replay.json()
    expect(replayed.data).toEqual(receipt.data)
    expect(replayed.request_id).not.toBe(receipt.request_id)
    expect(m.rpc.mock.calls.filter(([name]) => name === 'gridex_resolve_customer_notification_references_v1')).toHaveLength(2)
    expect(m.mutations.filter((table) => table === 'customer_notifications')).toHaveLength(1)
    expect(m.tables.customer_portal_write_idempotency).toMatchObject([{
      status: 'completed',
      response_body: { data: receipt.data },
    }])
    expect(m.tables.customer_notifications[0]).toMatchObject({ status: 'read', read_at: receipt.data.read_at })
    expect(m.tables.customer_notifications[1]).toMatchObject({ status: 'unread', read_at: null })
  })

  it('keeps a scoped missing notification at 404 on the same key without marking a known sibling', async () => {
    const { POST } = await import('@/app/api/v1/customer/notifications/read/route')
    const absent = publicReference('notification', COMPANY, '00000000-0000-4000-8000-000000000099')
    const request = () => notificationReadRequest('notification-absent-retry-001', [ref('notification'), absent])
    const first = await POST(request())
    const second = await POST(request())

    expect([first.status, second.status]).toEqual([404, 404])
    for (const response of [first, second]) {
      expect(await response.json()).toMatchObject({ error: {
        code: 'notification_reference_not_found',
        field: 'notification_references',
      } })
    }
    expect(m.tables.customer_portal_write_idempotency).toEqual([])
    expect(m.mutations).not.toContain('customer_notifications')
    expect(m.tables.customer_notifications[0]).toMatchObject({ status: 'unread', read_at: null })
  })

  it('leaves notifications unread when the receipt fails and completes them on the same key (API-177)', async () => {
    const { POST } = await import('@/app/api/v1/customer/notifications/read/route')
    const alreadyReadId = '00000000-0000-4000-8000-000000000077'
    const alreadyReadRef = publicReference('notification', COMPANY, alreadyReadId)
    m.tables.customer_notifications.push({
      ...m.tables.customer_notifications[0],
      id: alreadyReadId,
      status: 'read',
      read_at: CREATED,
    })
    m.failNotificationReadback = true
    const request = () => notificationReadRequest('notification-after-write-001', [ref('notification'), alreadyReadRef])
    const first = await POST(request())
    const afterFailure = { ...m.tables.customer_notifications[0] }
    m.failNotificationReadback = false
    // The failed attempt committed nothing, so the ledger row is retryable at once.
    const retry = await POST(request())
    const receipt = await retry.json()
    const replay = await POST(request())

    expect(first.status).toBe(500)
    expect(afterFailure).toMatchObject({ status: 'unread', read_at: null })
    expect(retry.status).toBe(200)
    expect(receipt.data).toMatchObject({ updated_count: 1 })
    expect((await replay.json()).data).toEqual(receipt.data)
    expect(m.tables.customer_portal_write_idempotency).toMatchObject([{ status: 'completed', response_body: { data: receipt.data } }])
    expect(m.mutations.filter((table) => table === 'customer_notifications')).toHaveLength(1)
    expect(m.tables.customer_notifications[2]).toMatchObject({ status: 'read', read_at: CREATED })
  })

  it('POST move-out forwards the owning graph to the transaction and stores its201receipt', async () => {
    const { POST } = await import('@/app/api/v1/customer/move-out/route')
    const path = '/api/v1/customer/move-out'
    const response = await POST(new NextRequest(`https://synthetic.example${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-move-out-happy-001' }, body: JSON.stringify({ facility_reference: ref('facility'), requested_move_out_date: '2026-10-13' }) }))
    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body.data.status).toBe('submitted')
    expect(validateResponse(spec(), path, body, 'post', '201')).toEqual([])
    expect(m.tables.customer_portal_write_idempotency[0].status).toBe('completed')
  })
})

describe('tenant customer sync documented document event identity', () => {
  const path = '/api/v1/customer/sync'
  const document = (ref: string) => ({ document_reference: ref, title: 'Synthetic agreement', document_type: 'agreement' })
  const first = document('external-document-one')
  const second = document('external-document-two')
  const network = vi.fn(async () => { throw new Error('Network is outside the local fixture') })
  const request = (key: string, documents: Array<ReturnType<typeof document>>) =>
    new NextRequest('https://synthetic.example' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify({ authenticated_user_reference: 'tenant-owned-account-subject-42', documents }),
    })
  const events = () => m.tables.domain_events.filter(row => row.event_type === 'document.created')
  const receipts = () => m.tables.customer_portal_write_idempotency
  const outbox = () => m.tables.event_outbox

  let postSync: typeof import('@/app/api/v1/customer/sync/route').POST
  beforeAll(async () => {
    postSync = (await import('@/app/api/v1/customer/sync/route')).POST
  }, 20_000)
  beforeEach(() => {
    m.documentEventPort = {
      nextId: 100, loseDocumentReceipt: false, rejectFirstOutbox: false, atomicResult: 'normal', atomicCalls: 0,
    }
    m.tables.customer_documents = []
    m.tables.event_outbox = []
    m.tables.webhook_subscriptions = []
    m.tables.webhook_deliveries = []
    m.tables.companies = [{ id: COMPANY, external_tenant_reference: 'tenant_synthetic_document_0123456789abcdef', status: 'active' }]
    network.mockClear()
    vi.stubGlobal('fetch', network)
    m.rpc.mockImplementation(async (name: string, args: Row) => {
      expect(name).toBe('gridex_create_customer_sync_document_v1')
      const port = m.documentEventPort!
      port.atomicCalls += 1
      expect(args).toMatchObject({
        p_company_id: COMPANY, p_customer_id: CUSTOMER, p_api_client_id: 'synthetic-client',
        p_customer_number: 'synthetic-number', p_external_customer_id: 'tenant-customer-subject',
      })
      const documentId = String(args.p_document_id)
      const document = args.p_document as Row
      expect(documentId).toMatch(/^[0-9a-f-]{36}$/)
      expect(document).not.toHaveProperty('company_id')
      if (port.atomicResult === 'unavailable') return { data: null, error: { code: 'PGRST202' } }

      // The fixture only models this boundary response. Actual SQL transaction
      // and SDK/PostgREST checks cover the native rollback and concurrent writes.
      const id = (next: number) => '40000000-0000-4000-8000-' + String(next).padStart(12, '0')
      const eventId = id(++port.nextId)
      const outboxId = id(++port.nextId)
      const existing = port.atomicResult === 'existing'
      const persistedId = existing ? id(++port.nextId) : documentId
      m.tables.customer_documents.push({ ...document, id: persistedId, company_id: COMPANY, customer_id: CUSTOMER })
      m.tables.domain_events.push({
        id: eventId, company_id: COMPANY, event_type: 'document.created', aggregate_type: 'customer',
        aggregate_id: CUSTOMER, subject_customer_id: CUSTOMER, source: 'tenant_customer_sync_api',
        idempotency_key: 'tenant-sync:document-created:v1:' + COMPANY + ':' + CUSTOMER + ':' + persistedId,
        payload: { document_id: persistedId, document_type: document.document_type },
      })
      m.tables.event_outbox.push({
        id: outboxId, company_id: COMPANY, domain_event_id: eventId,
        destination_type: 'webhook', destination_key: 'webhook_fanout_v1', status: 'queued', attempts: 0,
        max_attempts: 12, available_at: CREATED,
      })
      if (port.atomicResult === 'lost_receipt') return { data: null, error: null }
      const scope = { companyId: COMPANY, customerId: CUSTOMER, documentId: persistedId }
      return { data: existing ? { kind: 'existing', ...scope }
        : { kind: 'created', ...scope, eventId, outboxId, replayed: false }, error: null }
    })
  })
  afterEach(() => {
    expect(network).not.toHaveBeenCalled()
    expect(m.tables.webhook_deliveries).toEqual([])
    vi.unstubAllGlobals()
  })

  it('records each persisted document and its own outbox then replays the completed API receipt', async () => {
    const firstCall = await postSync(request('document-sync-two-new-001', [first, second]))
    expect(firstCall.status).toBe(200)
    const response = await firstCall.json()
    expect(response.data.summary.documents).toEqual({ created: 2, updated: 0, skipped: 0 })
    expect(response.data.summary.events).toEqual(['document.created', 'document.created'])
    expect(m.tables.customer_documents).toHaveLength(2)
    expect(events()).toHaveLength(2)
    expect(outbox().map(row => row.domain_event_id)).toEqual(events().map(row => row.id))
    expect(events().every(row => row.company_id === COMPANY && row.subject_customer_id === CUSTOMER)).toBe(true)
    expect(events().map(row => (row.payload as Row).document_type)).toEqual(['agreement', 'agreement'])
    expect(events().map(row => (row.payload as Row).document_id)).toEqual(m.tables.customer_documents.map(row => row.id))
    expect(validateResponse(spec(), path, response, 'post', '200')).toEqual([])

    const writes = [...m.mutations]
    const replay = await postSync(request('document-sync-two-new-001', [first, second]))
    expect(replay.status).toBe(200)
    expect((await replay.json()).data).toEqual(response.data)
    expect(m.mutations.slice(writes.length).every(table => table === 'customer_portal_write_idempotency')).toBe(true)
    expect(receipts().map(row => row.status)).toEqual(['completed'])
    expect(m.documentEventPort!.atomicCalls).toBe(2)
  })

  it('reuses only a historical event that proves it owns the updated document', async () => {
    m.tables.customer_documents = [
      { id: RESOURCE, company_id: COMPANY, customer_id: CUSTOMER, metadata: { document_reference: first.document_reference } },
      { id: '30000000-0000-4000-8000-000000000010', company_id: COMPANY, customer_id: CUSTOMER, metadata: { document_reference: second.document_reference } },
    ]
    const historical = {
      id: '20000000-0000-4000-8000-000000000010', company_id: COMPANY, subject_customer_id: CUSTOMER,
      aggregate_type: 'customer', aggregate_id: CUSTOMER, source: 'tenant_customer_sync_api', event_type: 'document.created',
      idempotency_key: 'tenant-sync:synthetic-client:' + CUSTOMER + ':document.created:' + RESOURCE,
      payload: { document_type: 'agreement', document_id: RESOURCE },
    }
    m.tables.domain_events = [historical]
    m.tables.event_outbox = [{
      id: '20000000-0000-4000-8000-000000000011', domain_event_id: historical.id,
      destination_type: 'webhook', destination_key: 'webhook_fanout_v1', status: 'sent',
    }]
    const response = await postSync(request('document-sync-history-001', [first, second]))
    expect(response.status).toBe(200)
    expect((await response.json()).data.summary).toMatchObject({
      documents: { created: 0, updated: 2, skipped: 0 }, events: ['document.created'],
    })
    expect(events()).toEqual([historical])
    expect(outbox()).toHaveLength(1)

    const third = document('external-document-three')
    const mixed = await postSync(request('document-sync-history-and-new-002', [first, third]))
    expect(mixed.status).toBe(200)
    expect((await mixed.json()).data.summary).toMatchObject({
      documents: { created: 1, updated: 1, skipped: 0 }, events: ['document.created', 'document.created'],
    })
    expect(events()).toHaveLength(2)
    expect(events()[0]).toEqual(historical)
    expect((events()[1].payload as Row).document_id).toBe(m.tables.customer_documents[2].id)
    expect(outbox().map(row => row.domain_event_id)).toEqual(events().map(row => row.id))
  })

  it('updates an unbound existing document without creating a historical surrogate event', async () => {
    m.tables.customer_documents = [{ id: RESOURCE, company_id: COMPANY, customer_id: CUSTOMER, metadata: { document_reference: first.document_reference } }]
    const response = await postSync(request('document-sync-update-no-event-001', [first]))
    expect(response.status).toBe(200)
    expect((await response.json()).data.summary).toMatchObject({
      documents: { created: 0, updated: 1, skipped: 0 }, events: [],
    })
    expect(events()).toEqual([])
    expect(outbox()).toEqual([])
  })

  it.each([
    { company_id: OTHER_COMPANY },
    { subject_customer_id: RESOURCE },
    { source: 'another_document_event_source' },
    { payload: { document_type: 'agreement' } },
  ])('cannot reuse an event lacking exact tenant, customer, producer and document evidence (%j)', async (otherScope) => {
    m.tables.customer_documents = [
      { id: RESOURCE, company_id: COMPANY, customer_id: CUSTOMER, metadata: { document_reference: first.document_reference } },
    ]
    m.tables.domain_events = [{
      id: '20000000-0000-4000-8000-000000000010', company_id: COMPANY, subject_customer_id: CUSTOMER,
      aggregate_type: 'customer', aggregate_id: CUSTOMER, source: 'tenant_customer_sync_api', event_type: 'document.created',
      idempotency_key: 'tenant-sync:synthetic-client:' + CUSTOMER + ':document.created:' + RESOURCE,
      payload: { document_type: 'agreement', document_id: RESOURCE },
      ...otherScope,
    }]
    const response = await postSync(request('document-sync-stale-evidence-001', [first]))
    expect(response.status).toBe(200)
    expect((await response.json()).data.summary).toMatchObject({
      documents: { created: 0, updated: 1, skipped: 0 }, events: [],
    })
    expect(events()).toHaveLength(1)
    expect(outbox()).toEqual([])
  })

  it('keeps a committed document and event when its outbox fails, then repairs the same event after reconciliation', async () => {
    m.tables.customer_documents = [
      { id: RESOURCE, company_id: COMPANY, customer_id: CUSTOMER, metadata: { document_reference: first.document_reference } },
    ]
    m.tables.domain_events = [{
      id: '20000000-0000-4000-8000-000000000010', company_id: COMPANY, subject_customer_id: CUSTOMER,
      aggregate_type: 'customer', aggregate_id: CUSTOMER, source: 'tenant_customer_sync_api', event_type: 'document.created',
      idempotency_key: 'tenant-sync:document-created:v1:' + COMPANY + ':' + CUSTOMER + ':' + RESOURCE,
      payload: { document_type: 'agreement', document_id: RESOURCE },
    }]
    m.documentEventPort!.rejectFirstOutbox = true
    const failed = await postSync(request('document-sync-no-outbox-001', [first]))
    expect(failed.status).toBe(500)
    expect(m.tables.customer_documents).toHaveLength(1)
    expect(events()).toHaveLength(1)
    expect(outbox()).toEqual([])
    expect(receipts().map(row => row.status)).toEqual(['failed'])
    const persisted = events()[0]
    const writes = [...m.mutations]
    const failedReplay = await postSync(request('document-sync-no-outbox-001', [first]))
    expect(failedReplay.status).toBe(409)
    expect((await failedReplay.json()).error.code).toBe('idempotency_previous_attempt_failed')
    expect(m.mutations.slice(writes.length).every(table => table === 'customer_portal_write_idempotency')).toBe(true)

    const reconciled = await postSync(request('document-sync-reconciled-002', [first]))
    expect(reconciled.status).toBe(200)
    expect((await reconciled.json()).data.summary.documents).toEqual({ created: 0, updated: 1, skipped: 0 })
    expect(events()).toEqual([persisted])
    expect(outbox().map(row => row.domain_event_id)).toEqual([persisted.id])
    expect(m.tables.customer_documents).toHaveLength(1)
  })

  it('gets the native existing match through the ordinary scope-bound update', async () => {
    m.documentEventPort!.atomicResult = 'existing'
    const response = await postSync(request('document-sync-racing-reference-001', [first]))
    expect(response.status).toBe(200)
    expect((await response.json()).data.summary).toMatchObject({
      documents: { created: 0, updated: 1, skipped: 0 }, events: ['document.created'],
    })
    expect(m.documentEventPort!.atomicCalls).toBe(1)
    expect(m.tables.customer_documents).toHaveLength(1)
    expect(events()).toHaveLength(1)
    expect(outbox()).toHaveLength(1)
    expect(m.mutations.filter(table => table === 'customer_documents')).toHaveLength(1)
  })

  it('requires the atomic create schema instead of reviving separate writes', async () => {
    m.documentEventPort!.atomicResult = 'unavailable'
    const response = await postSync(request('document-sync-missing-capability-001', [first]))
    expect(response.status).toBe(500)
    expect(receipts().map(row => row.status)).toEqual(['failed'])
    expect(m.tables.customer_documents).toEqual([])
    expect(events()).toEqual([])
    expect(outbox()).toEqual([])
  })

  it('holds a lost atomic response without discarding committed document and event', async () => {
    m.documentEventPort!.atomicResult = 'lost_receipt'
    const response = await postSync(request('document-sync-lost-create-receipt-001', [first]))
    expect(response.status).toBe(500)
    expect(receipts().map(row => row.status)).toEqual(['failed'])
    expect(m.tables.customer_documents).toHaveLength(1)
    expect(events()).toHaveLength(1)
    expect(outbox().map(row => row.domain_event_id)).toEqual(events().map(row => row.id))
    const [persisted] = m.tables.customer_documents
    const [event] = events()
    const [job] = outbox()
    const sameKey = await postSync(request('document-sync-lost-create-receipt-001', [first]))
    expect(sameKey.status).toBe(409)
    expect((await sameKey.json()).error.code).toBe('idempotency_previous_attempt_failed')
    expect(m.documentEventPort!.atomicCalls).toBe(1)

    const reconciled = await postSync(request('document-sync-lost-create-reconciled-002', [first]))
    expect(reconciled.status).toBe(200)
    expect((await reconciled.json()).data.summary.documents).toEqual({ created: 0, updated: 1, skipped: 0 })
    expect(m.tables.customer_documents.map(row => row.id)).toEqual([persisted.id])
    expect(events().map(row => row.id)).toEqual([event.id])
    expect(outbox().map(row => row.id)).toEqual([job.id])
    expect(m.documentEventPort!.atomicCalls).toBe(1)
  })

  it('does not invent a creation event when an update receipt is unavailable', async () => {
    m.tables.customer_documents = [
      { id: RESOURCE, company_id: COMPANY, customer_id: CUSTOMER, metadata: { document_reference: first.document_reference } },
    ]
    m.documentEventPort!.loseDocumentReceipt = true
    const response = await postSync(request('document-sync-lost-update-receipt-001', [first]))
    expect(m.tables.customer_documents).toHaveLength(1)
    expect(response.status).toBe(500)
    expect(receipts().map(row => row.status)).toEqual(['failed'])
    expect(events()).toEqual([])
    expect(outbox()).toEqual([])
  })
})

describe('published portal list and bundle representations (API-16, API-18)', () => {
  it('GET notifications honours the documented limit and returns a next cursor', async () => {
    m.tables.customer_notifications.push({ ...m.tables.customer_notifications[0], id: '00000000-0000-4000-8000-000000000031', title: 'Second notification' })
    const { GET } = await import('@/app/api/v1/customer/notifications/route')
    const response = await GET(new NextRequest('https://synthetic.example/api/v1/customer/notifications?limit=1'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.page).toMatchObject({ returned: 1, has_more: true })
    expect(body.page.next_cursor).toEqual(expect.any(String))
    expect(validateResponse(spec(), '/api/v1/customer/notifications', body, 'get', '200')).toEqual([])
  })

  it.each(['get', 'post'] as const)('%s portal-bundle returns the documented 503 data when a required section is unavailable', async (method) => {
    m.missingContractColumns = new Set(['id'])
    const route = await import('@/app/api/v1/customer/portal-bundle/route')
    const url = 'https://synthetic.example/api/v1/customer/portal-bundle'
    const response = method === 'get'
      ? await route.GET(new NextRequest(url))
      : await route.POST(new NextRequest(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ external_customer_id: 'tenant-customer-subject' }) }))
    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body.data.bundle_status).toMatchObject({ status: 'unavailable', complete: false })
    expect(body.data.bundle_status.unavailable_sections).toContain('contracts')
    expect(validateResponse(spec(), '/api/v1/customer/portal-bundle', body, method, '503')).toEqual([])
  })
})

describe('published error statuses for customer JSON writes (API-66, API-75, API-87)', () => {
  const oversized = JSON.stringify({ external_customer_id: 'tenant-customer-subject', padding: 'x'.repeat(256_001) })
  it.each([
    ['/api/v1/customer/profile-update', () => import('@/app/api/v1/customer/profile-update/route')],
    ['/api/v1/customer/move-out', () => import('@/app/api/v1/customer/move-out/route')],
    ['/api/v1/customer/notifications/read', () => import('@/app/api/v1/customer/notifications/read/route')],
    ['/api/v1/customer/sync', () => import('@/app/api/v1/customer/sync/route')],
    ['/api/v1/customer/support/cases', () => import('@/app/api/v1/customer/support/cases/route')],
    ['/api/v1/customer/support/cases/{reference}/messages', () => import('@/app/api/v1/customer/support/cases/[reference]/messages/route')],
  ] as const)('POST %s returns the documented 413 for an oversized JSON body', async (path, load) => {
    const { POST } = await load() as unknown as { POST: (request: NextRequest, context: unknown) => Promise<Response> }
    const concrete = path.replace('{reference}', 'support_case_synthetic-reference-0000000000')
    const response = await POST(new NextRequest(`https://synthetic.example${concrete}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'oversized-body-001' },
      body: oversized,
    }), { params: Promise.resolve({ reference: 'support_case_synthetic-reference-0000000000' }) })
    expect(response.status).toBe(413)
    expect(validateResponse(spec(), path, await response.json(), 'post', '413')).toEqual([])
    expect(m.mutations.filter((table) => table !== 'customer_portal_api_access_logs')).toEqual([])
  }, 30_000)

  it('POST notifications/read returns the documented 404 for a reference outside the customer', async () => {
    const { POST } = await import('@/app/api/v1/customer/notifications/read/route')
    const absent = publicReference('notification', COMPANY, '00000000-0000-4000-8000-000000000099')
    const response = await POST(new NextRequest('https://synthetic.example/api/v1/customer/notifications/read', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'notification-absent-doc-001' },
      body: JSON.stringify({ notification_references: [absent] }),
    }))
    expect(response.status).toBe(404)
    expect(validateResponse(spec(), '/api/v1/customer/notifications/read', await response.json(), 'post', '404')).toEqual([])
  })
})
