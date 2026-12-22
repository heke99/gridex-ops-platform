// finding: OPS-1811-09
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { syntheticSellerCompanyColumns } from './helpers/capwaySellerFixture'
import { POST as sendInvoiceRun } from '@/app/api/internal/invoice-exports/[id]/send/route'
import { POST as resetInvoiceRun } from '@/app/api/internal/invoice-exports/[id]/retry/route'
import { POST as purchaseInvoice } from '@/app/api/internal/invoices/[id]/purchase/route'
import { approveAndSendReadyInvoicesForMonth, sendApprovedInvoiceExportRun } from '@/lib/billing/invoiceApprovedDispatch'
import { readInvoiceApprovalSelection } from '@/lib/billing/invoiceApprovalSelection'
// GDPR art. 18: no restriction in this billing test (proven in gdpr-invoice-export-*).
// Invoices listed in dueDate.realRecordFor go through the real recorder (and so the real RPC error mapping).
const dueDate = vi.hoisted(() => ({ realRecordFor: new Set<string>() }))
vi.mock('@/lib/billing/invoiceDueDateRecord', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/billing/invoiceDueDateRecord')>()
  const stub = (await import('./helpers/invoiceDueDateRecordStub')).noDueDayDeviation()
  return { ...real, recordInvoiceDueDateAtSend: (input: Parameters<typeof real.recordInvoiceDueDateAtSend>[0]) =>
    dueDate.realRecordFor.has(input.invoiceId) ? real.recordInvoiceDueDateAtSend(input) : stub.recordInvoiceDueDateAtSend(input) }
})
vi.mock('@/lib/gdpr/invoiceExportRestriction', async () => (await import('./helpers/invoiceExportRestrictionStub')).noInvoiceExportRestrictions())

const ids = vi.hoisted(() => ({
  company: 'a1000000-0000-4000-8000-000000000001',
  actor: 'a1000000-0000-4000-8000-000000000002',
  run: 'a1000000-0000-4000-8000-000000000003',
  item: 'a1000000-0000-4000-8000-000000000004',
  invoice: 'a1000000-0000-4000-8000-000000000005',
  customer: 'a1000000-0000-4000-8000-000000000006',
  contract: 'a1000000-0000-4000-8000-000000000007',
  underlay: 'a1000000-0000-4000-8000-000000000008',
  pricingRun: 'a1000000-0000-4000-8000-000000000009',
  partner: 'a1000000-0000-4000-8000-000000000010',
}))
const port = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), requireAccess: vi.fn(), rawSettings: {} as Record<string, unknown>,
  payloads: [] as Array<{ paymentConditionDays: number; dueDate: string; invoiceDate: string; delivery?: Record<string, unknown>; creditDeductions?: unknown[] }>,
  creditDeductions: [] as unknown[], creditDeductionReads: [] as unknown[], directReservations: [] as string[], directReservationError: null as string | null,
  purchaseReservations: [] as Record<string, unknown>[], creditReleases: [] as Record<string, unknown>[], releaseRefused: false }))

// FK-07: the legally required texts are proven in invoice-legal-information-channels.test.ts.
const legal = vi.hoisted(() => ({ atApproval: vi.fn<(input: { environment: string | null }) => Promise<unknown>>(async () => null) }))
vi.mock('@/lib/billing/invoiceApprovalLegalInformation', () => ({ invoiceLegalInformationAtApproval: legal.atApproval }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://invoice-db.example.invalid', 'synthetic-test-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: port.fetch },
  }) }
})
vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: port.requireAccess }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: async (_actor: string, companyId: string) => companyId }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: async () => undefined }))
vi.mock('@/lib/automation/locks', () => ({ withAutomationLock: ({ run }: { run: (lease: { lockToken: string }) => Promise<unknown> }) => run({ lockToken }) }))
vi.mock('@/lib/ediel/retention/financeCopyRetention', () => ({ requireInvoiceSourceCopiesAvailable: async () => undefined }))
vi.mock('@/lib/integrations/billing/capway/auth', () => ({
  resolveCapwayConnectionConfig: async () => ({
    rawSettings: port.rawSettings, baseUrl: 'https://synthetic-partner.example.invalid', authMode: 'apikey', apiKey: 'fake-key', apiKeyHeader: 'X-Example-Key',
  }),
}))
vi.mock('@/lib/integrations/billing/capway/payloadBuilder', () => ({ buildCapwayInvoicePayload: (input: { paymentConditionDays: number; dueDate: string; invoiceDate: string; delivery?: Record<string, unknown>; creditDeductions?: unknown[] }) => {
  port.payloads.push({ paymentConditionDays: input.paymentConditionDays, dueDate: input.dueDate, invoiceDate: input.invoiceDate, delivery: input.delivery, creditDeductions: input.creditDeductions })
  return { externalReferenceCode: 'invoice-dispatch-proof' }
} }))
vi.mock('@/lib/events/domainEvents', () => ({ emitDomainEvent: async () => undefined }))

const checkpointField = 'automatic_purchase_reconciliation'
const providerKey = 'invoice-dispatch-proof-key'
const lockToken = 'a1000000-0000-4000-8000-000000000011'
const entryIds: Record<string, string> = {
  create: 'a1000000-0000-4000-8000-000000000012',
  purchase: 'a1000000-0000-4000-8000-000000000013',
  direct: 'a1000000-0000-4000-8000-000000000014',
}
const enteredPhases = new Set<string>()
let directAcknowledged: boolean
type Row = Record<string, unknown>
let tables: Record<string, Row[]>
let checkpointFailure: 'before_commit' | 'after_commit' | null
let approvalResponse: { code: string; message: string } | null
let approvePendingFixture: boolean
let listingCap: number
let finalWriteFails: boolean
let changesCheckpointBeforeFinalize: boolean
const writes: Array<{ table: string; status: unknown }> = []

function seedRows(): Record<string, Row[]> {
  const company = { company_id: ids.company }
  const approval = { metadata: { approval: { status: 'approved', approved_by: ids.actor } } }
  const totals = { total_kwh: 20, amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125 }
  return {
    invoice_export_items: [{ ...company, ...approval, ...totals, id: ids.item, status: 'pending', export_run_id: ids.run, provider: 'capway_aptic', environment: 'test', attempt_count: 0, response_payload: {}, updated_at: '2026-11-01T00:00:00Z',
      customer_id: ids.customer, customer_contract_id: ids.contract, billing_underlay_id: ids.underlay,
      pricing_run_id: ids.pricingRun, provider_idempotency_key: providerKey }],
    invoice_export_runs: [{ ...company, id: ids.run, provider: 'capway_aptic', environment: 'test', status: 'pending', billing_month: '2026-11', financing_mode: 'factoring_with_recourse' }],
    pricing_runs: [{ ...company, id: ids.pricingRun, billing_underlay_id: ids.underlay,
      status: 'locked', locked_at: '2026-11-01T00:00:00Z', total_ex_vat: 100, vat_amount: 25, total_inc_vat: 125 }],
    // FK-03: a locked run carries lines that reconcile with the invoice on the öre.
    pricing_preview_lines: [{ ...company, id: 'line-1', pricing_run_id: ids.pricingRun, sort_order: 1, line_type: 'energy', description: 'El',
      quantity: 20, unit: 'kWh', unit_price_ex_vat: 5, amount_ex_vat: 100, vat_rate: 0.25, vat_amount: 25, amount_inc_vat: 125 }],
    customers: [{ ...company, id: ids.customer, customer_type: 'business' }],
    billing_underlays: [{ ...company, id: ids.underlay, underlay_year: 2026, underlay_month: 11, status: 'validated',
      readiness_status: 'ready', customer_id: ids.customer, customer_contract_id: ids.contract, price_area: 'SE3', total_kwh: 20 }],
    companies: [{ id: ids.company, invoice_export_target_system: 'capway_aptic', billing_provider_environment: 'test', invoice_export_enabled: true, ...syntheticSellerCompanyColumns }],
    customer_invoices: [{ ...company, ...approval, ...totals, id: ids.invoice, invoice_export_item_id: ids.item,
      status: 'draft', calculation_snapshot_sha256: 'a'.repeat(64) }],
    // FK-01: the prepared distribution row the Capway export reads.
    billing_export_run_items: [{ ...company, id: ids.item, status: 'pending', invoice_recipient: 'Kund AB', invoice_email: 'faktura@example.invalid',
      invoice_reference: null, invoice_address_snapshot: { recipient: 'Kund AB', email: 'faktura@example.invalid', reference: null,
        street: 'Kundgatan 1', postal_code: '11122', city: 'Stockholm', country: 'SE' } }],
    customer_contracts: [{ ...company, id: ids.contract }],
    billing_export_runs: [{ ...company, id: ids.run, status: 'pending' }],
    invoice_export_attempts: [],
    invoice_dead_letters: [],
  }
}

// Route all reads, writes and RPCs through the real SDK. Each request sees the last
// state accepted by this synthetic database, including the persisted attempt rows.
async function databasePort(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input))
  expect(url.origin).toBe('https://invoice-db.example.invalid')
  if (url.pathname === '/rest/v1/rpc/gridex_approve_invoice_export_item_v1') {
    const args = JSON.parse(String(init?.body)) as Row
    expect(args).toMatchObject({
      p_company_id: ids.company, p_actor_user_id: ids.actor,
      p_review_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    if (approvePendingFixture) {
      const context = args.p_expected_context as Row
      const reviewed = context.reviewed as Row
      const approved = {
        status: 'approved', approved_by: ids.actor, approved_at: '2026-11-30T12:00:00Z',
        review_hash: args.p_review_hash, calculation_snapshot_sha256: 'a'.repeat(64),
        invoice_snapshot: context.invoice_snapshot, invoice_snapshot_sha256: context.invoice_snapshot_sha256,
        selection_sha256: reviewed.selection_sha256,
      }
      const item = tables.invoice_export_items.find(row => row.id === args.p_export_item_id)
      const mirror = tables.customer_invoices.find(row => row.invoice_export_item_id === args.p_export_item_id)
      if (!item || !mirror) throw new Error('Unexpected approval item or mirror')
      item.metadata = { approval: approved }
      mirror.metadata = { approval: approved }
      return Response.json({ approved_now: true, approval: approved, event_id: entryIds.create })
    }
    expect(args.p_export_item_id).toBe(ids.item)
    if (!approvalResponse) throw new Error('Unexpected approval request')
    return Response.json(approvalResponse, { status: 400 })
  }
  if (url.pathname === '/rest/v1/rpc/gridex_project_direct_capway_ack_v1') {
    const body = JSON.parse(String(init?.body)) as Row
    expect(body).toEqual({ p_company: ids.company, p_item: ids.item, p_run: ids.run, p_actor: ids.actor, p_environment: 'test' })
    if (!directAcknowledged) return Response.json(null)
    Object.assign(tables.invoice_export_items[0], { status: 'sent', provider_invoice_guid: ids.partner, attempt_count: 1 })
    Object.assign(tables.customer_invoices[0], { status: 'sent', partner_invoice_reference: ids.partner })
    writes.push({ table: 'invoice_export_items', status: 'sent' })
    return Response.json({ id: ids.item, status: 'sent', invoiceGuid: ids.partner })
  }
  if (url.pathname === '/rest/v1/rpc/gridex_capway_credit_deductions_v2') {
    const body = JSON.parse(String(init?.body)) as Row
    port.creditDeductionReads.push(body)
    return Response.json(port.creditDeductions)
  }
  if (['/rest/v1/rpc/gridex_reserve_direct_capway_invoice_v1', '/rest/v1/rpc/gridex_reserve_direct_capway_invoice_v3'].includes(url.pathname)) {
    port.directReservations.push(url.pathname.slice('/rest/v1/rpc/'.length))
    if (port.directReservationError) return Response.json({ code: '40001', message: port.directReservationError }, { status: 400 })
    const body = JSON.parse(String(init?.body)) as Row
    expect(body).toMatchObject({ p_company: ids.company, p_item: ids.item, p_run: ids.run, p_actor: ids.actor,
      p_environment: 'test', p_wire_body: JSON.stringify([{ externalReferenceCode: 'invoice-dispatch-proof' }]) })
    expect(enteredPhases.has('direct')).toBe(false)
    enteredPhases.add('direct')
    return Response.json(entryIds.direct)
  }
  // QB21: the sale path with deducted credit notes reserves the create through the allocating reservation.
  if (url.pathname === '/rest/v1/rpc/gridex_reserve_purchase_capway_invoice_v1') {
    const body = JSON.parse(String(init?.body)) as Row
    port.purchaseReservations.push(body)
    expect(body).toMatchObject({ p_company: ids.company, p_item: ids.item, p_invoice: ids.invoice, p_run: ids.run,
      p_actor: ids.actor, p_lease: lockToken, p_provider_key: providerKey,
      p_wire_body: JSON.stringify([{ externalReferenceCode: 'invoice-dispatch-proof' }]) })
    if (enteredPhases.has('create')) return Response.json({ code: '23514', message: 'capway_dispatch_previous_effect_unresolved' }, { status: 400 })
    enteredPhases.add('create')
    return Response.json(entryIds.create)
  }
  if (url.pathname === '/rest/v1/rpc/gridex_release_capway_purchase_credit_v1') {
    const body = JSON.parse(String(init?.body)) as Row
    port.creditReleases.push(body)
    if (port.releaseRefused) return Response.json({ code: '55000', message: 'capway_purchase_credit_release_not_allowed' }, { status: 400 })
    Object.assign(tables.invoice_export_items[0], { status: 'needs_review', error_code: 'capway_purchase_credit_rejected' })
    return Response.json(1)
  }
  if (url.pathname === '/rest/v1/rpc/gridex_reserve_capway_dispatch_entry_v1') {
    const body = JSON.parse(String(init?.body)) as Row
    const phase = String(body.p_phase)
    expect(body).toMatchObject({
      p_company: ids.company, p_item: ids.item, p_invoice: ids.invoice, p_run: ids.run,
      p_actor: ids.actor, p_lease: lockToken, p_provider_key: providerKey,
      p_request_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    if (!entryIds[phase] || enteredPhases.has(phase)) {
      return Response.json({ code: '23514', message: 'capway_dispatch_previous_effect_unresolved' }, { status: 400 })
    }
    enteredPhases.add(phase)
    return Response.json(entryIds[phase])
  }
  if (['/rest/v1/rpc/gridex_record_capway_dispatch_ack_v1','/rest/v1/rpc/gridex_record_direct_capway_ack_v1'].includes(url.pathname)) {
    const body = JSON.parse(String(init?.body)) as Row
    expect(body).toMatchObject({ p_company: ids.company, p_item: ids.item, p_lease: lockToken })
    expect([...enteredPhases].map(phase => entryIds[phase])).toContain(body.p_entry)
    if (body.p_entry === entryIds.direct) { expect(body.p_http_status).toBe(201); directAcknowledged = true }
    return Response.json(body.p_entry)
  }
  if (url.pathname === '/rest/v1/rpc/gridex_finalize_automatic_invoice_purchase_ack_v1') {
    const args = JSON.parse(String(init?.body)) as Row
    const row = tables.invoice_export_items.find(item => item.id === args.p_invoice_export_item_id &&
      item.company_id === args.p_company_id && item.export_run_id === args.p_export_run_id &&
      item.environment === args.p_environment)
    const mirror = tables.customer_invoices.find(invoice => invoice.id === args.p_customer_invoice_id &&
      invoice.company_id === args.p_company_id && invoice.invoice_export_item_id === args.p_invoice_export_item_id)
    const previous = row?.response_payload as Row | undefined
    const held = previous?.[checkpointField] as Row | undefined
    if (!row || !mirror || !held || held.attempt_no !== args.p_attempt_no || held.invoice_guid !== args.p_invoice_guid ||
      row.last_attempt_at !== args.p_started_at || held.provider_idempotency_key !== args.p_provider_key) {
      return Response.json({ code: '23514', message: 'automatic_invoice_purchase_checkpoint_changed' }, { status: 400 })
    }
    if (finalWriteFails) {
      finalWriteFails = false
      return Response.json({ code: 'PGRST000', message: 'synthetic sent result write unavailable' }, { status: 503 })
    }
    const now = new Date().toISOString()
    Object.assign(row, {
      status: 'sent', provider_invoice_guid: args.p_invoice_guid, provider_invoice_id: args.p_invoice_guid,
      provider_request_id: args.p_provider_key, provider_idempotency_key: args.p_provider_key,
      provider_confirmed_at: now, sent_at: now, updated_at: now,
      request_payload: args.p_request_payload, next_retry_at: null, error_code: null, error_payload: {},
      response_payload: { create_invoice: previous?.create_invoice, purchase: args.p_purchase_ack },
    })
    Object.assign(mirror, {
      status: 'sent', partner_invoice_reference: args.p_invoice_guid, due_date: args.p_due_date,
      issued_at: args.p_issued_at, raw_payload: row.response_payload, updated_at: now,
    })
    writes.push({ table: 'invoice_export_items', status: row.status })
    return Response.json({ id: row.id, status: 'sent' })
  }
  if (url.pathname === '/rest/v1/rpc/gridex_set_billing_period_lock_v1') {
    const lock = JSON.parse(String(init?.body)) as Row
    expect(lock).toMatchObject({ p_company_id: ids.company, p_billing_month: '2026-11', p_status: 'exported', p_locked: true })
    expect(tables.invoice_export_items[0].status).toBe('sent')
    expect(tables.customer_invoices[0].status).toBe('sent')
    expect(tables.invoice_export_attempts.at(-1)).toMatchObject({ outcome: 'sent', attempt_no: tables.invoice_export_items[0].attempt_count })
      return Response.json({ lock: { status: 'exported' } })
  }

  const table = url.pathname.replace('/rest/v1/', '')
  if (!Object.hasOwn(tables, table)) throw new Error(`Unexpected test table ${table}`)
  const body = init?.body ? JSON.parse(String(init.body)) as Row : null
  const data = tables[table]
  if (init?.method === 'POST' && body) {
    data.push(body)
    writes.push({ table, status: body.outcome })
    return new Response(null, { status: 201 })
  }

  let rows = data
  for (const [field, filter] of url.searchParams) {
    if (['select', 'order', 'limit', 'offset'].includes(field)) continue
    const prefix = `response_payload->${checkpointField}->>`
    if (filter.startsWith('eq.')) rows = rows.filter(row => {
      const response = row.response_payload as Row | undefined
      const checkpoint = response?.[checkpointField] as Row | undefined
      const value = field.startsWith(prefix) ? checkpoint?.[field.slice(prefix.length)] : row[field]
      return String(value) === filter.slice(3)
    })
    else if (filter.startsWith('gt.')) rows = rows.filter(row => String(row[field]) > filter.slice(3))
    else if (filter.startsWith('in.(')) rows = rows.filter(row => filter.slice(4, -1).split(',').includes(String(row[field])))
    else if (filter === 'is.null') rows = rows.filter(row => row[field] === null || row[field] === undefined)
    else if (field === 'or' && /^\(\w+\.(neq\.[\w-]+|is\.null)(,\w+\.(neq\.[\w-]+|is\.null))*\)$/.test(filter)) {
      // OPS-1811-10: competing-draft read across other invoice paths, with SQL NULL semantics.
      const terms = filter.slice(1, -1).split(',').map(term => { const [column, op, ...rest] = term.split('.'); return { column, op, value: rest.join('.') } })
      rows = rows.filter(row => terms.some(({ column, op, value }) => {
        const cell = row[column] ?? null
        return op === 'is' ? cell === null : cell !== null && String(cell) !== value
      }))
    }
    else throw new Error(`Unexpected test filter ${field}`)
  }
  if (init?.method === 'PATCH' && body) {
    expect(url.searchParams.get('company_id')).toBe(`eq.${ids.company}`)
    const response = body.response_payload as Row | undefined
    if (table === 'invoice_export_items' && body.status === 'sent' && finalWriteFails) {
      finalWriteFails = false
      return Response.json({ code: 'PGRST000', message: 'synthetic sent result write unavailable' }, { status: 503 })
    }
    if (table === 'invoice_export_items' && response && Object.hasOwn(response, checkpointField) && checkpointFailure) {
      if (checkpointFailure === 'after_commit') rows.forEach(row => Object.assign(row, body))
      checkpointFailure = null
      return Response.json({ code: 'PGRST000', message: 'synthetic write response unavailable' }, { status: 503 })
    }
    writes.push({ table, status: body.status })
    // The native sent guard refuses a downgrade of a confirmed export item.
    if (table === 'invoice_export_items' &&
      ['pending', 'failed', 'failed_retryable'].includes(String(body.status)) &&
      rows.some(row => ['sent', 'credited'].includes(String(row.status)))) {
      return Response.json({ code: 'P0001', message: 'synthetic sent item downgrade refused' }, { status: 400 })
    }
    rows.forEach(row => Object.assign(row, body))
    if (!url.searchParams.has('select')) return new Response(null, { status: 204 })
  }
  const ordering = url.searchParams.get('order')
  if (ordering === 'created_at.asc' || ordering === 'id.asc') {
    const field = ordering.split('.')[0]
    rows = [...rows].sort((a, b) => String(a[field]).localeCompare(String(b[field])))
  }
  const offset = Number(url.searchParams.get('offset') ?? 0)
  const limit = Math.min(listingCap, Number(url.searchParams.get('limit') ?? rows.length))
  rows = rows.slice(offset, offset + limit)
  const accept = new Headers(init?.headers).get('accept')
  return Response.json(accept === 'application/vnd.pgrst.object+json' ? rows[0] : rows)
}

/** Approve the selection exactly as the billing page would show it now. */
async function approveShown(scope: { companyId: string; billingMonth: string; actorUserId: string }) {
  const company = tables.companies[0]
  const shown = await readInvoiceApprovalSelection({ companyId: scope.companyId, billingMonth: scope.billingMonth,
    provider: company.invoice_export_target_system as 'file_export', environment: company.billing_provider_environment as 'test' })
  return approveAndSendReadyInvoicesForMonth({ ...scope, reviewedSelectionSha256: shown.sha256 })
}

function send(companyId = ids.company) {
  return sendInvoiceRun(new Request(`https://local.example.invalid/api/internal/invoice-exports/${ids.run}/send`, {
    method: 'POST', body: JSON.stringify({ companyId }),
  }), { params: Promise.resolve({ id: ids.run }) })
}

beforeEach(() => {
  tables = seedRows()
  approvalResponse = null
  approvePendingFixture = false
  listingCap = 1000
  enteredPhases.clear()
  directAcknowledged = false
  checkpointFailure = null
  finalWriteFails = false
  changesCheckpointBeforeFinalize = false
  writes.length = 0
  port.payloads.length = 0
  port.creditDeductions = []
  port.creditDeductionReads.length = 0
  port.directReservations.length = 0
  port.directReservationError = null
  port.purchaseReservations.length = 0
  port.creditReleases.length = 0
  port.releaseRefused = false
  createRejectStatus = null
  purchaseRejectStatus = null
  for (const key of Object.keys(port.rawSettings)) delete port.rawSettings[key]
  port.fetch.mockReset().mockImplementation(databasePort)
  port.requireAccess.mockReset().mockResolvedValue({ guard: { userId: ids.actor } })
  partnerAcceptedCreate = false
  losesPurchaseResponse = false
  observedPurchaseReceipts.length = 0
  providerCalls.length = 0
  vi.stubGlobal('fetch', partnerPort)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

let partnerAcceptedCreate: boolean
let createRejectStatus: number | null
let purchaseRejectStatus: number | null
let losesPurchaseResponse: boolean
const providerCalls: Array<{ method: string; path: string }> = []
const observedPurchaseReceipts: Row[] = []

async function partnerPort(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input))
  expect(url.origin).toBe('https://synthetic-partner.example.invalid')
  const method = init?.method ?? 'GET'
  providerCalls.push({ method, path: url.pathname })
  if (url.pathname === '/v1/Invoices' && method === 'GET') {
    expect(url.searchParams.get('$filter')).toBe("externalReferenceCode eq 'invoice-dispatch-proof'")
    expect(url.searchParams.get('$top')).toBe('2')
    return Response.json({ value: partnerAcceptedCreate ? [{ invoiceGuid: ids.partner }] : [] })
  }
  if (url.pathname === '/v1/Invoices' && method === 'PUT') {
    expect(new Headers(init?.headers).get('idempotency-key')).toBe(providerKey)
    if (createRejectStatus !== null) return Response.json({ title: 'synthetic rejection' }, { status: createRejectStatus })
    partnerAcceptedCreate = true
    return Response.json({ invoiceGuids: [ids.partner] }, { status: 201 })
  }
  if (url.pathname === `/v1/Invoices/${ids.partner}/Purchase` && method === 'POST') {
    observedPurchaseReceipts.push(structuredClone(tables.invoice_export_items[0]))
    if (losesPurchaseResponse) throw new TypeError('synthetic lost purchase response')
    if (purchaseRejectStatus !== null) return Response.json({ title: 'synthetic purchase rejection' }, { status: purchaseRejectStatus })
    if (changesCheckpointBeforeFinalize) {
      const response = tables.invoice_export_items[0].response_payload as Row
      const checkpoint = response[checkpointField] as Row | undefined
      if (checkpoint) checkpoint.attempt_no = 2
    }
    return Response.json({ purchaseReference: 'synthetic-purchase-accepted' })
  }
  throw new Error(`Unexpected synthetic provider method ${method} ${url.pathname}`)
}

function purchaseCommands() {
  return providerCalls.filter(call => call.method === 'POST' && call.path.endsWith('/Purchase'))
}

function reset() {
  return resetInvoiceRun(new Request(`https://local.example.invalid/api/internal/invoice-exports/${ids.run}/retry`, {
    method: 'POST', body: JSON.stringify({ companyId: ids.company }),
  }), { params: Promise.resolve({ id: ids.run }) })
}

function manuallyPurchase() {
  return purchaseInvoice(new Request(`https://local.example.invalid/api/internal/invoices/${ids.item}/purchase`, {
    method: 'POST', body: JSON.stringify({ companyId: ids.company }),
  }), { params: Promise.resolve({ id: ids.item }) })
}


const expectedCheckpoint = {
  company_id: ids.company,
  export_run_id: ids.run,
  invoice_export_item_id: ids.item,
  provider: 'capway_aptic',
  environment: 'test',
  financing_mode: 'factoring_with_recourse',
  invoice_guid: ids.partner,
  attempt_no: 1,
  provider_idempotency_key: providerKey,
}

it('saves the exact create receipt before a purchase, then blocks replay after an unknown reply and an authorized reset', async () => {
  losesPurchaseResponse = true
  const initial = await send()
  await expect(initial.json()).resolves.toMatchObject({ data: { sent: 0, failed: 1, results: [{
    status: 'needs_review', errorCode: 'provider_purchase_reconciliation_required',
  }] } })
  expect(observedPurchaseReceipts).toMatchObject([{
    status: 'needs_review', next_retry_at: null,
    response_payload: {
      create_invoice: { invoiceGuids: [ids.partner] },
      [checkpointField]: expectedCheckpoint,
    },
  }])
  expect(tables.invoice_export_items[0].provider_invoice_guid).toBeUndefined()
  expect(tables.customer_invoices[0].status).toBe('draft')
  expect((await manuallyPurchase()).status).toBe(400)
  expect((await reset()).status).toBe(200)
  expect(tables.invoice_export_items[0].status).toBe('pending')
  const existingProviderCalls = providerCalls.length
  const repeated = await send()
  await expect(repeated.json()).resolves.toMatchObject({ data: { sent: 0, failed: 1, results: [{ status: 'needs_review' }] } })
  expect(tables.invoice_export_items[0].status).toBe('needs_review')
  expect(providerCalls).toHaveLength(existingProviderCalls)
  expect(purchaseCommands()).toHaveLength(1)

  expect((await reset()).status).toBe(200)
  tables.invoice_export_runs[0].financing_mode = 'invoice_service'
  const changedMode = await send()
  await expect(changedMode.json()).resolves.toMatchObject({ data: { results: [{ status: 'needs_review' }] } })
  expect(providerCalls).toHaveLength(existingProviderCalls)
})

it('leaves a provider observation for reconciliation when the earlier checkpoint was unconfirmed', async () => {
  checkpointFailure = 'before_commit'
  await send()
  expect(purchaseCommands()).toHaveLength(0)
  expect(providerCalls.filter(call => call.method === 'PUT')).toHaveLength(1)
  expect(tables.invoice_export_items[0].response_payload).toEqual({})
  expect((await reset()).status).toBe(200)
  const repeated = await send()
  await expect(repeated.json()).resolves.toMatchObject({ data: { sent: 0, failed: 1, results: [{
    status: 'needs_review', errorCode: 'provider_create_acceptance_unconfirmed',
  }] } })
  expect(providerCalls.filter(call => call.method === 'PUT')).toHaveLength(1)
  expect(purchaseCommands()).toHaveLength(0)
})

it('does not rearm a durable checkpoint when the process received no acknowledgement of that write', async () => {
  checkpointFailure = 'after_commit'
  await send()
  expect(purchaseCommands()).toHaveLength(0)
  expect(tables.invoice_export_items[0]).toMatchObject({ response_payload: { [checkpointField]: expectedCheckpoint } })
  expect((await reset()).status).toBe(200)
  const existingProviderCalls = providerCalls.length
  const repeated = await send()
  await expect(repeated.json()).resolves.toMatchObject({ data: { sent: 0, failed: 1, results: [{ status: 'needs_review' }] } })
  expect(providerCalls).toHaveLength(existingProviderCalls)
})

it('publishes the original partner identity after an accepted purchase and refuses a repeat send', async () => {
  const initial = await send()
  await expect(initial.json()).resolves.toMatchObject({ data: { sent: 1, failed: 0, results: [{ invoiceGuid: ids.partner }] } })
  expect(tables.invoice_export_items[0]).toMatchObject({ status: 'sent', provider_invoice_guid: ids.partner, response_payload: {
    create_invoice: { invoiceGuids: [ids.partner] }, purchase: { purchaseReference: 'synthetic-purchase-accepted' },
  } })
  expect(tables.invoice_export_items[0].response_payload).not.toHaveProperty(checkpointField)
  expect(tables.customer_invoices[0]).toMatchObject({ status: 'sent', partner_invoice_reference: ids.partner })
  expect((await send()).status).toBe(500)
  expect(purchaseCommands()).toHaveLength(1)
})

it('keeps ordinary invoice service on its existing create and send path', async () => {
  tables.invoice_export_runs[0].financing_mode = 'invoice_service'
  const initial = await send()
  await expect(initial.json()).resolves.toMatchObject({ data: { sent: 1, failed: 0 } })
  expect(writes.filter(write => write.table === 'invoice_export_items')).toEqual([{ table: 'invoice_export_items', status: 'sent' }])
  expect(providerCalls.filter(call => call.method === 'PUT')).toHaveLength(1)
  expect(purchaseCommands()).toHaveLength(0)
})

it('does not start purchase or create for a wrong tenant or a factoring item in another environment', async () => {
  await send('a1000000-0000-4000-8000-000000000099')
  expect(providerCalls).toHaveLength(0)
  tables.invoice_export_items[0].environment = 'production'
  const result = await send()
  await expect(result.json()).resolves.toMatchObject({ data: { sent: 0, failed: 1, results: [{ status: 'configuration_error' }] } })
  expect(providerCalls).toHaveLength(0)
})


it('keeps a purchase parked across an accepted provider response followed by a failed local commit', async () => {
  finalWriteFails = true
  const initial = await send()
  await expect(initial.json()).resolves.toMatchObject({ data: { sent: 0, failed: 1, results: [{ status: 'needs_review' }] } })
  expect(tables.invoice_export_items[0]).toMatchObject({ status: 'needs_review', response_payload: { [checkpointField]: expectedCheckpoint } })
  expect(tables.invoice_export_items[0].provider_invoice_guid).toBeUndefined()
  expect(purchaseCommands()).toHaveLength(1)
  expect((await reset()).status).toBe(200)
  const existingProviderCalls = providerCalls.length
  const repeated = await send()
  await expect(repeated.json()).resolves.toMatchObject({ data: { sent: 0, failed: 1, results: [{ status: 'needs_review' }] } })
  expect(providerCalls).toHaveLength(existingProviderCalls)
})

it('treats an existing provider invoice identity on a legacy factoring item as review-only', async () => {
  tables.invoice_export_items[0].provider_invoice_guid = ids.partner
  const result = await send()
  await expect(result.json()).resolves.toMatchObject({ data: { sent: 0, failed: 1, results: [{ status: 'needs_review' }] } })
  expect(tables.invoice_export_items[0].provider_invoice_guid).toBe(ids.partner)
  expect(providerCalls).toHaveLength(0)
})


it('does not apply a provider response to a different stored purchase attempt', async () => {
  changesCheckpointBeforeFinalize = true
  const response = await send()
  await expect(response.json()).resolves.toMatchObject({ data: { sent: 0, failed: 1, results: [{ status: 'needs_review' }] } })
  expect(tables.invoice_export_items[0].provider_invoice_guid).toBeUndefined()
  expect(tables.customer_invoices[0].status).toBe('draft')
  expect(purchaseCommands()).toHaveLength(1)
  expect((await reset()).status).toBe(200)
  const existingProviderCalls = providerCalls.length
  await send()
  expect(providerCalls).toHaveLength(existingProviderCalls)
})

it.each(['file_export', 'capway_aptic'])('reports price review, temporary locks and provider changes without dispatch in %s', async provider => {
  tables.companies[0].invoice_export_target_system = provider
  tables.invoice_export_runs[0].provider = provider
  tables.invoice_export_items[0].provider = provider
  for (const table of ['invoice_export_items', 'customer_invoices']) {
    tables[table][0].metadata = { approval: { status: 'pending_review' } }
  }
  const scope = { companyId: ids.company, billingMonth: '2026-11', actorUserId: ids.actor }
  approvalResponse = { code: '23514', message: 'price_timeline_invoice_review_required' }
  expect(await approveShown(scope)).toMatchObject({
    approved: 0, sent: 0, approvalPriceReview: 1, approvalBusy: 0, failed: 0,
  })
  approvalResponse = { code: '55P03', message: 'invoice_price_timeline_lock_busy' }
  expect(await approveShown(scope)).toMatchObject({
    approved: 0, sent: 0, approvalPriceReview: 0, approvalBusy: 1, failed: 0,
  })
  approvalResponse = { code: '23514', message: 'invoice_approval_provider_scope_changed' }
  expect(await approveShown(scope)).toMatchObject({
    approved: 0, sent: 0, approvalPriceReview: 0, approvalBusy: 0, approvalProviderReview: 1, failed: 0,
  })
  approvalResponse = { code: '22023', message: 'invoice_approval_provider_scope_changed' }
  expect(await approveShown(scope)).toMatchObject({
    approved: 0, sent: 0, approvalPriceReview: 0, approvalBusy: 0, failed: 1,
  })
  expect(enteredPhases.size).toBe(0)
  expect(writes).toEqual([])
})

it.each(['provider on run', 'environment on run', 'provider on item', 'environment on item'])(
  'leaves earlier reservations with a different %s out of the selected batch',
  async mismatch => {
    const [field, , location] = mismatch.split(' ')
    const table = location === 'run' ? 'invoice_export_runs' : 'invoice_export_items'
    const original = tables[table][0]
    tables.companies[0].invoice_export_target_system = 'file_export'
    tables.invoice_export_runs[0].provider = 'file_export'
    tables.invoice_export_items[0].provider = 'file_export'
    original[field] = field === 'provider' ? 'capway_aptic' : 'production'
    tables.invoice_export_items[0].metadata = { approval: { status: 'pending_review' } }
    tables.customer_invoices[0].metadata = { approval: { status: 'pending_review' } }
    approvalResponse = { code: '23514', message: 'price_timeline_invoice_review_required' }

    expect(await approveShown({
      companyId: ids.company, actorUserId: ids.actor, billingMonth: '2026-11',
    })).toMatchObject({ approved: 0, sent: 0, approvalPriceReview: 0, approvalBusy: 0, failed: 0 })
    expect(port.fetch.mock.calls.map(([target]) => String(target))).not.toContain(
      'https://invoice-db.example.invalid/rest/v1/rpc/gridex_approve_invoice_export_item_v1',
    )
    expect(writes).toEqual([])
    expect(providerCalls).toHaveLength(0)
  },
)


it.each(['run', 'item'] as const)('approves the eligible FILE invoice beyond the first capped %s page', async layer => {
  tables.companies[0].invoice_export_target_system = 'file_export'
  const item = tables.invoice_export_items[0]
  const run = tables.invoice_export_runs[0]
  Object.assign(item, { provider: 'file_export', created_at: '2026-11-30T10:00:00Z', metadata: { approval: { status: 'pending_review' } } })
  Object.assign(run, { provider: 'file_export', created_at: '2026-11-30T10:00:00Z' })
  tables.customer_invoices[0].metadata = item.metadata
  const old = { created_at: '2026-11-01T10:00:00Z' }
  if (layer === 'run') {
    tables.invoice_export_runs.push(...Array.from({ length: 1000 }, (_, index) => ({
      ...run, ...old, id: `91000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    })))
  } else {
    listingCap = 1
    tables.invoice_export_items.push({
      ...item, ...old, id: '91000000-0000-4000-8000-000000000001',
      metadata: { approval: { status: 'approved', approved_by: ids.actor } },
    })
  }
  tables.invoice_export_runs.push({ ...run, ...old, id: '91000000-0000-4000-8000-000000001001', environment: 'production' })
  tables.invoice_export_items.push({ ...item, ...old, id: '91000000-0000-4000-8000-000000001002', company_id: 'another-company' })
  approvePendingFixture = true
  const scope = { companyId: ids.company, billingMonth: '2026-11', actorUserId: ids.actor }
  await expect(approveShown(scope)).resolves.toMatchObject({ approved: 1, sent: 0, failed: 0, approveOnly: true })
  await expect(approveShown(scope)).resolves.toMatchObject({ approved: 0, sent: 0, failed: 0, approveOnly: true })
  expect(port.fetch.mock.calls.filter(([target]) => String(target).endsWith('/rpc/gridex_approve_invoice_export_item_v1'))).toHaveLength(1)
  expect(providerCalls).toEqual([])
  expect(writes).toEqual([])
})


it('keeps chronological approval order even when stable IDs have the inverse order', async () => {
  const laterItemId = '91000000-0000-4000-8000-000000000001'
  const laterUnderlayId = '91000000-0000-4000-8000-000000000002'
  const laterPriceId = '91000000-0000-4000-8000-000000000003'
  const laterInvoiceId = '91000000-0000-4000-8000-000000000004'
  tables.companies[0].invoice_export_target_system = 'file_export'
  tables.invoice_export_runs[0].provider = 'file_export'
  const item = tables.invoice_export_items[0]
  const metadata = { approval: { status: 'pending_review' } }
  Object.assign(item, { provider: 'file_export', created_at: '2026-11-01T10:00:00.000001Z', metadata })
  tables.customer_invoices[0].metadata = metadata
  tables.invoice_export_items.push({ ...item, id: laterItemId, billing_underlay_id: laterUnderlayId,
    pricing_run_id: laterPriceId, created_at: '2026-11-01T10:00:00.000002Z' })
  tables.customer_invoices.push({ ...tables.customer_invoices[0], id: laterInvoiceId, invoice_export_item_id: laterItemId })
  tables.billing_underlays.push({ ...tables.billing_underlays[0], id: laterUnderlayId })
  tables.pricing_runs.push({ ...tables.pricing_runs[0], id: laterPriceId, billing_underlay_id: laterUnderlayId })
  tables.pricing_preview_lines.push({ ...tables.pricing_preview_lines[0], id: `${laterPriceId}-line`, pricing_run_id: laterPriceId })
  listingCap = 1
  approvePendingFixture = true
  await expect(approveShown({ companyId: ids.company, billingMonth: '2026-11', actorUserId: ids.actor }))
    .resolves.toMatchObject({ approved: 2, sent: 0, failed: 0 })
  const approvals = port.fetch.mock.calls.filter(([target]) => String(target).endsWith('/rpc/gridex_approve_invoice_export_item_v1'))
  expect(approvals.map(([, init]) => JSON.parse(String(init?.body)).p_export_item_id)).toEqual([ids.item, laterItemId])
  expect(providerCalls).toEqual([])
})


const directRunScope = { companyId: ids.company, actorUserId: ids.actor, exportRunId: ids.run }

function addDirectRunSibling() {
  const itemId = '91000000-0000-4000-8000-000000000001'
  const underlayId = '91000000-0000-4000-8000-000000000002'
  const pricingId = '91000000-0000-4000-8000-000000000003'
  const invoiceId = '91000000-0000-4000-8000-000000000004'
  const item = { ...tables.invoice_export_items[0], id: itemId, billing_underlay_id: underlayId, pricing_run_id: pricingId }
  tables.invoice_export_items.push(item)
  tables.customer_invoices.push({ ...tables.customer_invoices[0], id: invoiceId, invoice_export_item_id: itemId })
  tables.billing_underlays.push({ ...tables.billing_underlays[0], id: underlayId })
  tables.pricing_runs.push({ ...tables.pricing_runs[0], id: pricingId, billing_underlay_id: underlayId })
  tables.pricing_preview_lines.push({ ...tables.pricing_preview_lines[0], id: `${pricingId}-line`, pricing_run_id: pricingId })
  tables.billing_export_run_items.push({ ...tables.billing_export_run_items[0], id: itemId })
  return item as Row
}

function isDirectItemContextRead(input: RequestInfo | URL) {
  const target = new URL(String(input))
  return target.pathname.endsWith('/invoice_export_items') && target.searchParams.getAll('id').some(value => value.startsWith('eq.'))
}

function directItemContextReads() {
  return port.fetch.mock.calls.filter(([input]) => isDirectItemContextRead(input))
}

it('rejects the whole direct run when an unapproved item is beyond the default response cap', async () => {
  tables.companies[0].invoice_export_enabled = false
  const first = tables.invoice_export_items[0]
  tables.invoice_export_items.push(...Array.from({ length: 999 }, (_, index) => ({
    ...first, id: `81000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  })))
  const late = addDirectRunSibling()
  late.metadata = { approval: { status: 'pending_review' } }
  // If the cap accidentally hides the late row, stop the first forbidden
  // dispatch-context read immediately. No provider or write can be reached.
  port.fetch.mockImplementation((input, init) => isDirectItemContextRead(input)
    ? Promise.resolve(Response.json({ code: '22023', message: 'synthetic_context_reached_before_complete_review' }, { status: 400 }))
    : databasePort(input, init))
  await expect(sendApprovedInvoiceExportRun(directRunScope)).rejects.toThrow('Fakturaexport blockerad: explicit godkännande saknas.')
  expect(directItemContextReads()).toEqual([])
  expect(providerCalls).toEqual([])
  expect(writes).toEqual([])
})

it('includes both already-approved items in a capped direct run without any provider call', async () => {
  tables.companies[0].invoice_export_enabled = false
  addDirectRunSibling()
  listingCap = 1
  await expect(sendApprovedInvoiceExportRun(directRunScope)).resolves.toMatchObject({ sent: 0, failed: 2 })
  expect(directItemContextReads()).toHaveLength(2)
  expect(providerCalls).toEqual([])
  expect(writes).toEqual([])
})

it('never starts sending when the complete test-center candidate list differs from the expected single item', async () => {
  tables.companies[0].invoice_export_enabled = false
  addDirectRunSibling()
  listingCap = 1
  await expect(sendApprovedInvoiceExportRun({ ...directRunScope, expectedOnlyItemId: ids.item }))
    .rejects.toThrow('Fakturatest blockerad: test-run måste innehålla exakt den valda testfakturan.')
  expect(directItemContextReads()).toEqual([])
  expect(providerCalls).toEqual([])
  expect(writes).toEqual([])
})

it('records a consumer-status mismatch on that invoice only and still sends the other invoice in the run', async () => {
  tables.invoice_export_runs[0].financing_mode = 'invoice_service'
  const sibling = addDirectRunSibling()
  const mismatchedInvoice = '91000000-0000-4000-8000-000000000004'
  dueDate.realRecordFor.add(mismatchedInvoice)
  const freezeCalls: unknown[] = []
  port.fetch.mockImplementation((input, init) => {
    const path = new URL(String(input)).pathname
    // The fixture acknowledges only its primary item; the sibling has no earlier provider acknowledgement.
    if (path.endsWith('/rpc/gridex_project_direct_capway_ack_v1') && JSON.parse(String(init?.body)).p_item === sibling.id) {
      return Promise.resolve(Response.json(null))
    }
    if (path.endsWith('/rpc/gridex_freeze_invoice_due_date_v1')) {
      freezeCalls.push(JSON.parse(String(init?.body)))
      return Promise.resolve(Response.json({ code: '22023', message: 'invoice_due_date_consumer_mismatch', details: null, hint: null }, { status: 400 }))
    }
    return databasePort(input, init)
  })
  try {
    const result = await sendApprovedInvoiceExportRun(directRunScope)
    expect(freezeCalls).toEqual([expect.objectContaining({ p_company: ids.company, p_invoice: mismatchedInvoice })])
    expect(result).toMatchObject({ sent: 1, failed: 1 })
    expect(result.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ itemId: ids.item, status: 'sent' }),
      expect.objectContaining({ itemId: sibling.id, status: 'configuration_error', errorCode: 'invoice_due_date_consumer_mismatch',
        error: 'Kundtypen har ändrats sedan fakturan godkändes – förbered fakturan på nytt innan den skickas.' }),
    ]))
    expect(tables.customer_invoices.find(row => row.id === mismatchedInvoice)?.status).not.toBe('sent')
    expect(sibling.status).not.toBe('sent')
  } finally {
    dueDate.realRecordFor.clear()
  }
})

// finding: OPS-1811-08, OPS-1711-71, OPS-1811B-05
function useFileApprovalFixture() {
  tables.companies[0].invoice_export_target_system = 'file_export'
  tables.invoice_export_runs[0].provider = 'file_export'
  tables.invoice_export_items[0].provider = 'file_export'
  for (const table of ['invoice_export_items', 'customer_invoices']) tables[table][0].metadata = { approval: { status: 'pending_review' } }
  Object.assign(tables.customers[0], { customer_type: 'private', name: 'Reviewed customer', personal_number: '19900101-1234', customer_number: 'A-1' })
  Object.assign(tables.billing_export_run_items[0], { invoice_recipient: 'Reviewed recipient', invoice_address_snapshot: { street: 'Reviewed street' } })
  approvePendingFixture = true
}
const monthScope = { companyId: ids.company, billingMonth: '2026-11', actorUserId: ids.actor }

it('OPS-1811-08: refuses with 409 when the shown selection changed before any approval', async () => {
  const { readInvoiceApprovalSelection, InvoiceApprovalSelectionChangedError } = await import('@/lib/billing/invoiceApprovalSelection')
  useFileApprovalFixture()
  const shown = await readInvoiceApprovalSelection({ companyId: ids.company, billingMonth: '2026-11', provider: 'file_export', environment: 'test' })
  expect(shown.entries.map(entry => entry.invoiceExportItemId)).toEqual([ids.item])
  // A new calculation version of the same invoice appears after the page was shown.
  tables.customer_invoices[0].calculation_snapshot_sha256 = 'b'.repeat(64)
  const refused = approveAndSendReadyInvoicesForMonth({ ...monthScope, reviewedSelectionSha256: shown.sha256 })
  await expect(refused).rejects.toBeInstanceOf(InvoiceApprovalSelectionChangedError)
  await expect(refused).rejects.toMatchObject({ status: 409, code: 'invoice_approval_selection_changed' })
  expect(port.fetch.mock.calls.filter(([target]) => String(target).endsWith('/rpc/gridex_approve_invoice_export_item_v1'))).toHaveLength(0)
})

it('OPS-1811-08 + OPS-1711-71: approves exactly the shown entry and sends its frozen snapshot with its hash', async () => {
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  const { invoiceApprovalSnapshotSha256 } = await import('@/lib/billing/invoiceApprovalSnapshot')
  useFileApprovalFixture()
  const shown = await readInvoiceApprovalSelection({ companyId: ids.company, billingMonth: '2026-11', provider: 'file_export', environment: 'test' })
  await expect(approveAndSendReadyInvoicesForMonth({ ...monthScope, reviewedSelectionSha256: shown.sha256 }))
    .resolves.toMatchObject({ approved: 1, failed: 0, approveOnly: true })
  const [[, init]] = port.fetch.mock.calls.filter(([target]) => String(target).endsWith('/rpc/gridex_approve_invoice_export_item_v1'))
  const context = JSON.parse(String(init?.body)).p_expected_context
  expect(context.reviewed).toEqual({
    selection_sha256: shown.sha256, invoice_export_item_id: ids.item, customer_invoice_id: ids.invoice,
    calculation_snapshot_sha256: 'a'.repeat(64),
  })
  expect(context.invoice_snapshot).toMatchObject({
    schema: 'gridex_invoice_approval_snapshot_v1',
    customer: { id: ids.customer, name: 'Reviewed customer', personal_number: '19900101-1234', customer_number: 'A-1' },
    contract: { id: ids.contract },
    distribution: { id: ids.item, invoice_recipient: 'Reviewed recipient', invoice_address_snapshot: { street: 'Reviewed street' } },
    payment_terms: { payment_days: 20, basis: 'file_default' },
  })
  expect(context.invoice_snapshot_sha256).toBe(invoiceApprovalSnapshotSha256(context.invoice_snapshot))
  expect(tables.invoice_export_items[0].metadata).toMatchObject({ approval: { invoice_snapshot_sha256: context.invoice_snapshot_sha256 } })
})

it('OPS-1811-10: an unsent draft on another path created after the selection read is not approved', async () => {
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  useFileApprovalFixture()
  const shown = await readInvoiceApprovalSelection({ companyId: ids.company, billingMonth: '2026-11', provider: 'file_export', environment: 'test' })
  expect(shown.entries.map(entry => entry.invoiceExportItemId)).toEqual([ids.item])
  // The competing draft (unknown path) lands between the server's selection read and the approval command.
  let competingReads = 0
  port.fetch.mockImplementation((request, init) => {
    const url = new URL(String(request instanceof Request ? request.url : request))
    if (url.pathname.endsWith('/invoice_export_items') && url.searchParams.has('or') && ++competingReads === 1) {
      return databasePort(request, init).then(response => {
        tables.invoice_export_items.push({ ...tables.invoice_export_items[0], id: 'a1000000-0000-4000-8000-0000000000ff',
          provider: null, environment: 'test', export_file_id: null, metadata: {}, created_at: '2026-11-20T00:00:00Z' })
        return response
      })
    }
    return databasePort(request, init)
  })
  await expect(approveAndSendReadyInvoicesForMonth({ ...monthScope, reviewedSelectionSha256: shown.sha256 }))
    .resolves.toMatchObject({ approved: 0, failed: 0, approvalCompetingDraft: 1, errors: [{ invoiceExportItemId: ids.item }] })
  expect(port.fetch.mock.calls.filter(([target]) => String(target).endsWith('/rpc/gridex_approve_invoice_export_item_v1'))).toHaveLength(0)
})

it.each(['file_export', 'capway_aptic'])('OPS-1811-10: the database competing-draft guard and its source lock stop the approval without dispatch in %s', async provider => {
  tables.companies[0].invoice_export_target_system = provider
  tables.invoice_export_runs[0].provider = provider
  tables.invoice_export_items[0].provider = provider
  for (const table of ['invoice_export_items', 'customer_invoices']) {
    tables[table][0].metadata = { approval: { status: 'pending_review' } }
  }
  const scope = { companyId: ids.company, billingMonth: '2026-11', actorUserId: ids.actor }
  // A draft on another path committed after the app re-check: the database refuses it.
  approvalResponse = { code: '23514', message: 'invoice_approval_competing_draft' }
  expect(await approveShown(scope)).toMatchObject({
    approved: 0, sent: 0, failed: 0, approvalBusy: 0, approvalCompetingDraft: 1, errors: [{ invoiceExportItemId: ids.item }],
  })
  // A competing draft insert is still in flight: it holds the source lock, so the approval is retried later.
  approvalResponse = { code: '55P03', message: 'invoice_group_source_busy' }
  const busy = await approveShown(scope)
  expect(busy).toMatchObject({ approved: 0, sent: 0, failed: 0, approvalBusy: 1 })
  expect(busy).not.toHaveProperty('approvalCompetingDraft')
  expect(enteredPhases.size).toBe(0)
  expect(writes).toEqual([])
})

it.each([
  ['the item is no longer readable in the tenant', (row: Row) => { row.company_id = 'a1000000-0000-4000-8000-0000000000ee' }],
  ['the item has no billing underlay', (row: Row) => { row.billing_underlay_id = null }],
])('OPS-1811-10: the competing-draft re-check fails closed when %s', async (_label, mutate) => {
  const { invoiceExportItemHasCompetingDraft } = await import('@/lib/billing/invoiceApprovalSelection')
  useFileApprovalFixture()
  mutate(tables.invoice_export_items[0])
  await expect(invoiceExportItemHasCompetingDraft({ companyId: ids.company, provider: 'file_export', environment: 'test',
    invoiceExportItemId: ids.item })).resolves.toBe(true)
})

// Owner decision 2026-12-02: the company's own terms, frozen into the invoice at preparation, reach every invoice.
const frozenCalculation = (dueDays: number) => ({
  billing_configuration_snapshot_sha256: 'd'.repeat(64),
  payment_terms: { due_days: dueDays, source: 'company_billing_settings' },
})

it('approval freezes the prepared company terms of the invoice, never the live settings', async () => {
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  useFileApprovalFixture()
  tables.customer_invoices[0].calculation_snapshot = frozenCalculation(30)
  // A later change of the company's settings never reaches an already prepared invoice.
  tables.companies[0].billing_settings = { payment_terms: { due_days: 45 } }
  const shown = await readInvoiceApprovalSelection({ companyId: ids.company, billingMonth: '2026-11', provider: 'file_export', environment: 'test' })
  await expect(approveAndSendReadyInvoicesForMonth({ ...monthScope, reviewedSelectionSha256: shown.sha256 }))
    .resolves.toMatchObject({ approved: 1, failed: 0 })
  const [[, init]] = port.fetch.mock.calls.filter(([target]) => String(target).endsWith('/rpc/gridex_approve_invoice_export_item_v1'))
  expect(JSON.parse(String(init?.body)).p_expected_context.invoice_snapshot.payment_terms)
    .toEqual({ payment_days: 30, basis: 'company_settings' })
})

it('FK-07: a missing mandatory fact stops the invoice before approval with the reason; a complete one is frozen', async () => {
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  const approvals = () => port.fetch.mock.calls.filter(([target]) => String(target).endsWith('/rpc/gridex_approve_invoice_export_item_v1'))
  useFileApprovalFixture()
  const shown = await readInvoiceApprovalSelection({ companyId: ids.company, billingMonth: '2026-11', provider: 'file_export', environment: 'test' })
  legal.atApproval.mockRejectedValueOnce(new Error('Kundtjänstens telefonnummer saknas.'))
  await expect(approveAndSendReadyInvoicesForMonth({ ...monthScope, reviewedSelectionSha256: shown.sha256 }))
    .resolves.toMatchObject({ approved: 0, failed: 1, errors: [{ error: 'Kundtjänstens telefonnummer saknas.' }] })
  expect(approvals()).toHaveLength(0)
  const information = { schema: 'gridex_invoice_legal_information_v1', regulation: 'ellagen_2023_242', page_url: 'https://x.invalid/fakturainformation/a', lines: [{ label: 'A', text: 'B' }] }
  legal.atApproval.mockResolvedValueOnce(information)
  await expect(approveAndSendReadyInvoicesForMonth({ ...monthScope, reviewedSelectionSha256: shown.sha256 })).resolves.toMatchObject({ approved: 1, failed: 0 })
  expect(legal.atApproval).toHaveBeenLastCalledWith(expect.objectContaining({ environment: 'test' }))
  expect(JSON.parse(String(approvals()[0][1]?.body)).p_expected_context.invoice_snapshot.legal_information).toEqual(information)
})

it('refuses an approval when the prepared terms section is malformed', async () => {
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  useFileApprovalFixture()
  tables.customer_invoices[0].calculation_snapshot = { payment_terms: { due_days: '30', source: 'company_billing_settings' } }
  const shown = await readInvoiceApprovalSelection({ companyId: ids.company, billingMonth: '2026-11', provider: 'file_export', environment: 'test' })
  await expect(approveAndSendReadyInvoicesForMonth({ ...monthScope, reviewedSelectionSha256: shown.sha256 }))
    .resolves.toMatchObject({ approved: 0, failed: 1 })
  expect(port.fetch.mock.calls.filter(([target]) => String(target).endsWith('/rpc/gridex_approve_invoice_export_item_v1'))).toHaveLength(0)
})

// Owner decision 2026-12-03: counted from the send date, at least 20 days; consumers no earlier than the 28th.
it.each([[30, 'business'], [0, 'business'], [30, 'private'], [20, 'private']] as const)('an API provider sends the frozen company term of %i days for a %s customer, not its own connection term', async (days, customerType) => {
  const { requiredInvoiceDueDate, paymentPeriodDays } = await import('@/lib/billing/invoicePaymentPeriod')
  const { stockholmDateForInstant } = await import('@/lib/time/stockholm')
  tables.customers[0].customer_type = customerType
  const { buildInvoiceApprovalSnapshot, invoiceApprovalSnapshotSha256 } = await import('@/lib/billing/invoiceApprovalSnapshot')
  tables.invoice_export_runs[0].financing_mode = 'invoice_service'
  const snapshot = buildInvoiceApprovalSnapshot({ customer: tables.customers[0], site: null, meteringPoint: null, contract: null,
    distribution: tables.billing_export_run_items[0], paymentTerms: { payment_days: days, basis: 'company_settings' } })
  const approval = { status: 'approved', approved_by: ids.actor, invoice_snapshot: snapshot, invoice_snapshot_sha256: invoiceApprovalSnapshotSha256(snapshot) }
  tables.invoice_export_items[0].metadata = { approval }
  Object.assign(tables.customer_invoices[0], { customer_id: ids.customer, metadata: { approval: structuredClone(approval) } })
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 1, failed: 0 } })
  expect(port.payloads).toHaveLength(1)
  const [payload] = port.payloads
  const sendDate = stockholmDateForInstant(String(payload.invoiceDate))
  const expected = paymentPeriodDays(sendDate, requiredInvoiceDueDate({ sendDate, paymentDays: days, consumer: customerType === 'private' }))
  expect(payload.paymentConditionDays).toBe(expected)
  expect(expected).toBeGreaterThanOrEqual(Math.max(days, 20))
  if (customerType === 'business') expect(expected).toBe(Math.max(days, 20))
  expect(Date.parse(payload.dueDate) - Date.parse(payload.invoiceDate)).toBe(expected * 86_400_000)
})

// masterplan: FK-04 (C2). A send at 00:30 Swedish time keeps the Swedish send day as invoice date and the
// recorded due day as due date; a consumer due date on the 28th never becomes the 27th.
it.each([
  ['winter', '2026-01-14T23:30:00.000Z', '2026-01-15', '2026-02-28'],
  ['summer', '2026-06-08T22:30:00.000Z', '2026-06-09', '2026-06-29'],
  ['consumer 28th', '2026-01-02T23:30:00.000Z', '2026-01-03', '2026-01-28'],
] as const)('sends Swedish calendar dates to Capway at 00:30 (%s)', async (_label, instant, sendDay, dueDay) => {
  const { buildInvoiceApprovalSnapshot, invoiceApprovalSnapshotSha256 } = await import('@/lib/billing/invoiceApprovalSnapshot')
  tables.customers[0].customer_type = 'private'
  tables.invoice_export_runs[0].financing_mode = 'invoice_service'
  const snapshot = buildInvoiceApprovalSnapshot({ customer: tables.customers[0], site: null, meteringPoint: null, contract: null,
    distribution: tables.billing_export_run_items[0], paymentTerms: { payment_days: 20, basis: 'company_settings' } })
  const approval = { status: 'approved', approved_by: ids.actor, invoice_snapshot: snapshot, invoice_snapshot_sha256: invoiceApprovalSnapshotSha256(snapshot) }
  tables.invoice_export_items[0].metadata = { approval }
  Object.assign(tables.customer_invoices[0], { customer_id: ids.customer, metadata: { approval: structuredClone(approval) } })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(instant))
  try {
    await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 1, failed: 0 } })
  } finally {
    vi.useRealTimers()
  }
  const [payload] = port.payloads
  expect(payload.invoiceDate).toBe(`${sendDay}T12:00:00.000Z`)
  expect(payload.dueDate).toBe(`${dueDay}T12:00:00.000Z`)
  // What the database stores with left(dueDate, 10) is the recorded Swedish due day.
  expect(payload.dueDate.slice(0, 10)).toBe(dueDay)
})

// masterplan: FK-01 (C1, N5). Capway reads the frozen distribution and the delivery method frozen at
// preparation; a channel code is never invented.
function useDirectDeliveryFixture(method: 'email' | 'paper' | 'e_invoice') {
  tables.invoice_export_runs[0].financing_mode = 'invoice_service'
  tables.customers[0] = { ...tables.customers[0], email: 'kontakt@example.invalid', billing_street: 'Levande gatan 9' }
  tables.customer_invoices[0].calculation_snapshot = { invoice_delivery_method: method }
}

it('sends the frozen recipient, invoice e-mail and address with the e-mail channel, not the live contact e-mail', async () => {
  useDirectDeliveryFixture('email')
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 1, failed: 0 } })
  expect(port.payloads[0].delivery).toEqual({ recipient: 'Kund AB', email: 'faktura@example.invalid', reference: null,
    street: 'Kundgatan 1', postalCode: '11122', city: 'Stockholm', country: 'SE', channelCode: 'Email' })
})

it('sends a paper invoice with Capway\'s configured paper code and no e-mail', async () => {
  useDirectDeliveryFixture('paper')
  port.rawSettings.channel_codes = { paper: 'SYNTHETIC-PAPER-CODE' }
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 1, failed: 0 } })
  expect(port.payloads[0].delivery).toMatchObject({ email: null, street: 'Kundgatan 1', channelCode: 'SYNTHETIC-PAPER-CODE' })
})

it.each(['paper', 'e_invoice'] as const)('stops a %s invoice before any partner call when no Capway channel code is configured', async (method) => {
  useDirectDeliveryFixture(method)
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 0, failed: 1 } })
  expect(port.payloads).toHaveLength(0)
  expect(providerCalls).toHaveLength(0)
})

it('stops a paper invoice whose frozen address is incomplete', async () => {
  useDirectDeliveryFixture('paper')
  port.rawSettings.channel_codes = { paper: 'SYNTHETIC-PAPER-CODE' }
  tables.billing_export_run_items[0].invoice_address_snapshot = { recipient: 'Kund AB', street: 'Kundgatan 1', postal_code: null, city: 'Stockholm', country: 'SE' }
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 0, failed: 1 } })
  expect(providerCalls).toHaveLength(0)
})

it('bolagsisolering: an older approval never reads another company\'s distribution row for the item', async () => {
  useDirectDeliveryFixture('email')
  tables.billing_export_run_items[0].company_id = 'a1000000-0000-4000-8000-0000000000ff'
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 0, failed: 1 } })
  expect(port.payloads).toHaveLength(0)
  expect(providerCalls).toHaveLength(0)
})

// masterplan: FK-02 (C3), owner decision B1d. A credit note on an earlier Capway invoice is deducted on the
// next direct invoice; the database lists the notes and v3 allocates them in the reservation (QB6-5).
const deduction = { creditNoteId: 'a1000000-0000-4000-8000-0000000000c1', creditNumber: 'KR-000001',
  originalInvoiceId: 'a1000000-0000-4000-8000-0000000000c2', originalInvoiceNumber: 'F-1001',
  amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00',
  rows: [{ rowReference: 'KR-000001-1', vatRate: '0.25', amountExVat: '-100.00', vatAmount: '-25.00' }] }

it('deducts the listed credit notes on a direct invoice and reserves through the allocating v3 reservation', async () => {
  useDirectDeliveryFixture('email')
  port.creditDeductions = [deduction]
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 1, failed: 0 } })
  expect(port.creditDeductionReads).toEqual([{ p_company: ids.company, p_invoice: ids.invoice }])
  expect(port.payloads[0].creditDeductions).toEqual([{ creditNoteId: deduction.creditNoteId, creditNumber: 'KR-000001',
    originalInvoiceId: deduction.originalInvoiceId, originalInvoiceNumber: 'F-1001', amountIncVat: '-125.00',
    rows: [{ rowReference: 'KR-000001-1', vatRate: 0.25, amountExVat: '-100.00', vatAmount: '-25.00' }] }])
  expect(port.directReservations).toEqual(['gridex_reserve_direct_capway_invoice_v3'])
})

it('keeps the canonical v1 reservation when there is nothing to deduct', async () => {
  useDirectDeliveryFixture('email')
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 1, failed: 0 } })
  expect(port.payloads[0].creditDeductions).toEqual([])
  expect(port.directReservations).toEqual(['gridex_reserve_direct_capway_invoice_v1'])
})

it('does not send when the deductions changed before the reservation', async () => {
  useDirectDeliveryFixture('email')
  port.creditDeductions = [deduction]
  port.directReservationError = 'capway_credit_deduction_changed'
  await send()
  expect(port.directReservations).toEqual(['gridex_reserve_direct_capway_invoice_v3'])
  expect(providerCalls.filter(call => call.method === 'PUT')).toHaveLength(0)
  expect(tables.invoice_export_items[0].status).not.toBe('sent')
})

// masterplan: QB21 (owner decision 2026-12-20). The sale path deducts like the direct path: the credit rows go in
// the create request, the allocating sale reservation checks them, and a rejection fails closed.
it('deducts credit notes on the sale path and reserves the create through the allocating sale reservation', async () => {
  port.creditDeductions = [deduction]
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 1, failed: 0 } })
  expect(port.creditDeductionReads).toEqual([{ p_company: ids.company, p_invoice: ids.invoice }])
  expect(port.payloads[0].creditDeductions).toEqual([expect.objectContaining({ creditNumber: 'KR-000001', amountIncVat: '-125.00' })])
  expect(port.purchaseReservations).toHaveLength(1)
  // The reserved request hash is the exact wire body's, as on the direct path.
  const wire = JSON.stringify([{ externalReferenceCode: 'invoice-dispatch-proof' }])
  const { createHash } = await import('node:crypto')
  expect(port.purchaseReservations[0].p_request_hash).toBe(createHash('sha256').update(wire, 'utf8').digest('hex'))
  expect(purchaseCommands()).toHaveLength(1)
  expect(tables.invoice_export_items[0].status).toBe('sent')
  expect(port.creditReleases).toEqual([])
})

it('keeps the canonical create reservation on the sale path when there is nothing to deduct', async () => {
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 1, failed: 0 } })
  expect(port.purchaseReservations).toEqual([])
  expect(port.payloads[0].creditDeductions).toEqual([])
})

it('fails closed when Capway rejects the sale with credit rows: releases the deduction and never buys', async () => {
  port.creditDeductions = [deduction]
  createRejectStatus = 422
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 0, failed: 1, results: [{
    status: 'needs_review', errorCode: 'capway_purchase_credit_rejected',
    error: expect.stringContaining('Avdraget är frigjort'),
  }] } })
  expect(port.creditReleases).toEqual([{ p_company: ids.company, p_item: ids.item, p_entry: entryIds.create, p_lease: lockToken,
    p_http_status: 422, p_message: expect.stringContaining('inte såld') }])
  expect(purchaseCommands()).toHaveLength(0)
  expect(tables.invoice_export_items[0].status).toBe('needs_review')
  expect(tables.customer_invoices[0].status).toBe('draft')
})

it('releases nothing on an uncertain create outcome or when the database refuses the release', async () => {
  port.creditDeductions = [deduction]
  createRejectStatus = 503
  await expect((await send()).json()).resolves.toMatchObject({ data: { results: [{ errorCode: 'provider_create_acceptance_unconfirmed' }] } })
  expect(port.creditReleases).toEqual([])
  expect(purchaseCommands()).toHaveLength(0)

  tables = seedRows()
  enteredPhases.clear()
  createRejectStatus = 400
  port.releaseRefused = true
  await expect((await send()).json()).resolves.toMatchObject({ data: { results: [{ errorCode: 'provider_create_acceptance_unconfirmed' }] } })
  expect(port.creditReleases).toHaveLength(1)
  expect(purchaseCommands()).toHaveLength(0)
})

it('keeps the deduction on the invoice Capway holds when Capway rejects the purchase itself', async () => {
  port.creditDeductions = [deduction]
  purchaseRejectStatus = 400
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 0, results: [{
    status: 'needs_review', errorCode: 'capway_purchase_rejected_with_credit', error: expect.stringContaining('inte såld'),
  }] } })
  expect(port.creditReleases).toEqual([])
  expect(tables.invoice_export_items[0].status).toBe('needs_review')
})

it('holds a sale with credit notes before any partner call when the connection does not send credit rows', async () => {
  port.creditDeductions = [deduction]
  port.rawSettings.purchase_credit_rows = false
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 0, results: [{
    status: 'configuration_error', errorCode: 'capway_purchase_credit_not_supported',
  }] } })
  expect(providerCalls).toHaveLength(0)
  expect(port.purchaseReservations).toEqual([])
})

it('stops the run before any partner call when the deduction list does not add up', async () => {
  useDirectDeliveryFixture('email')
  port.creditDeductions = [{ ...deduction, amountIncVat: '-124.00' }]
  expect((await send()).status).toBe(500)
  expect(tables.invoice_export_items[0].status).not.toBe('sent')
  expect(port.payloads).toHaveLength(0)
  expect(providerCalls).toHaveLength(0)
})

// masterplan: FK-11 (C5). Missing seller details stop the invoice before Capway is contacted.
it('stops an invoice whose issuer has no VAT number before any partner call', async () => {
  useDirectDeliveryFixture('email')
  tables.companies[0].vat_number = null
  await expect((await send()).json()).resolves.toMatchObject({ data: { sent: 0, failed: 1 } })
  expect(port.payloads).toHaveLength(0)
  expect(providerCalls).toHaveLength(0)
})
