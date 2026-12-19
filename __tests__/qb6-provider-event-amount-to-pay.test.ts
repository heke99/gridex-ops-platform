// finding: QB6-4, owner decision 2026-12-19
// Payment matching: when credit notes were deducted, Capway collects the stored amount to pay, not the
// invoice's own total. The provider event's amount is compared with amount_to_pay_inc_vat, read from
// the customer invoice in the event's own company.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const db = vi.hoisted(() => ({
  item: {} as Row,
  invoices: [] as Row[],
  invoiceFilters: [] as Array<[string, unknown]>,
  events: [] as Row[],
  marks: [] as Row[],
}))

function itemsBuilder() {
  let patch: Row | null = null
  const b: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'is', 'in']) b[method] = () => b
  b.update = (value: Row) => { patch = value; return b }
  b.maybeSingle = async () => {
    if (patch) { db.item = { ...db.item, ...patch }; return { data: { id: db.item.id }, error: null } }
    return { data: { ...db.item }, error: null }
  }
  return b
}

function invoicesBuilder() {
  const filters: Array<[string, unknown]> = []
  const b: Record<string, unknown> = {}
  b.select = () => b
  b.eq = (key: string, value: unknown) => { filters.push([key, value]); db.invoiceFilters.push([key, value]); return b }
  b.maybeSingle = async () => ({
    data: db.invoices.find(row => filters.every(([key, value]) => row[key] === value)) ?? null, error: null,
  })
  return b
}

function eventsBuilder() {
  let patch: Row | null = null
  const b: Record<string, unknown> = {}
  b.update = (value: Row) => { patch = value; return b }
  b.eq = () => b
  b.select = () => b
  b.maybeSingle = async () => { db.marks.push(patch ?? {}); return { data: { id: 'e' }, error: null } }
  return b
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => table === 'invoice_export_items' ? itemsBuilder()
      : table === 'customer_invoices' ? invoicesBuilder() : eventsBuilder(),
    rpc: async (name: string) => name === 'gridex_mirror_invoice_provider_portal_status'
      ? { data: 'applied', error: null }
      : { data: db.events.splice(0), error: null },
  },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/events/domainEvents', () => ({ emitDomainEvent: async () => undefined }))

import { processPendingInvoiceProviderEvents } from '@/lib/billing/providerEventProcessor'

const COMPANY = '34000000-0000-4000-8000-000000000001'
const OTHER = '34000000-0000-4000-8000-000000000002'

function paid(amount: number) {
  return { id: 'evt-' + amount, company_id: COMPANY, matched_invoice_export_item_id: 'item-1', provider: 'capway_aptic',
    environment: 'production', provider_invoice_guid: 'guid-1', event_type: 'invoice.paid',
    payload: { amountIncVat: amount, currency: 'SEK', paid_at: '2026-12-20T10:00:00Z' }, received_at: '2026-12-20T10:00:00Z' }
}

async function process(amount: number) {
  db.events = [paid(amount)]
  db.marks = []
  await processPendingInvoiceProviderEvents({ companyId: COMPANY })
  return db.marks.at(-1)
}

beforeEach(() => {
  db.item = { id: 'item-1', company_id: COMPANY, provider: 'capway_aptic', environment: 'production', provider_invoice_guid: 'guid-1',
    provider_status: 'unpaid', status: 'sent', status_payload: {}, customer_id: 'cust-1', customer_contract_id: 'cc-1',
    amount_inc_vat: 500, currency: 'SEK' }
  db.invoices = [
    { company_id: COMPANY, invoice_export_item_id: 'item-1', amount_inc_vat: 500, amount_to_pay_inc_vat: 355 },
    // Another company with the same item ID must never decide the expected amount.
    { company_id: OTHER, invoice_export_item_id: 'item-1', amount_inc_vat: 500, amount_to_pay_inc_vat: 500 },
  ]
  db.invoiceFilters = []
})

describe('QB6-4 betalningsmatchning mot beloppet att betala', () => {
  it('matchar Capways belopp mot det sparade beloppet att betala när kreditnotor dragits av', async () => {
    expect(await process(355)).toMatchObject({ status: 'processed' })
    expect(db.item.provider_status).toBe('paid')
    expect(db.invoiceFilters).toEqual([['company_id', COMPANY], ['invoice_export_item_id', 'item-1']])
  })

  it('skickar fakturans eget belopp till granskning när ett avdrag finns', async () => {
    expect(await process(500)).toMatchObject({ status: 'needs_review', failure_reason: 'provider_amount_or_currency_mismatch' })
    expect(db.item.provider_status).toBe('unpaid')
  })

  it('matchar 0 kr för en faktura där avdraget tog hela beloppet', async () => {
    db.invoices[0].amount_to_pay_inc_vat = 0
    expect(await process(0)).toMatchObject({ status: 'processed' })
  })

  it('utan avdrag gäller fakturans eget belopp som förut', async () => {
    db.invoices[0].amount_to_pay_inc_vat = null
    expect(await process(500)).toMatchObject({ status: 'processed' })
  })
})
