// finding: OPS-1811-10
// Ägarbeslut: det äkta oskickade fakturautkastet ska alltid synas. Ett utkast
// som skapats via en annan fakturaväg (leverantör/miljö) får aldrig dölja eller
// tyst ersätta det; det andra utkastet lyfts fram för granskning i stället.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]> }))

vi.mock('@/lib/supabase/service', () => {
  // In-memory PostgREST subset: eq/neq/in/gt/is/or(neq,neq)/order(id)/limit.
  function from(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    let limit = Infinity
    const query = {
      select: () => query,
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return query },
      neq: (c: string, v: unknown) => { filters.push(r => r[c] !== v); return query },
      in: (c: string, vs: unknown[]) => { filters.push(r => vs.includes(r[c])); return query },
      gt: (c: string, v: string) => { filters.push(r => String(r[c]) > v); return query },
      is: (c: string, v: unknown) => { filters.push(r => (r[c] ?? null) === v); return query },
      or: (expr: string) => {
        const parts = expr.split(',').map(part => part.split('.'))
        // SQL semantics: NULL is never "not equal"; only is.null matches it.
        filters.push(r => parts.some(([c, op, v]) => (op === 'is' && v === 'null' && (r[c] ?? null) === null)
          || (op === 'neq' && (r[c] ?? null) !== null && r[c] !== v)))
        return query
      },
      order: () => query,
      limit: (n: number) => { limit = n; return query },
      then: (resolve: (v: { data: Row[]; error: null }) => unknown) => {
        const rows = (db.tables[table] ?? []).filter(r => filters.every(f => f(r)))
          .sort((a, b) => String(a.id).localeCompare(String(b.id))).slice(0, limit)
        return Promise.resolve({ data: rows, error: null }).then(resolve)
      },
    }
    return query
  }
  return { supabaseService: { from } }
})

import { listInvoiceReviewRows } from '@/lib/billing/invoiceReviewData'
import { readInvoiceApprovalSelection } from '@/lib/billing/invoiceApprovalSelection'

const company = 'company-A'
const underlay = { id: 'underlay-1', company_id: company, customer_id: 'customer-1', underlay_year: 2026, underlay_month: 11,
  status: 'validated', readiness_status: 'ready', missing_values_count: 0 }
const item = (id: string, provider: string, environment: string, created_at: string, run: string): Row => ({
  id, company_id: company, billing_underlay_id: underlay.id, customer_id: 'customer-1', status: 'pending',
  provider, environment, created_at, export_run_id: run, export_file_id: null, metadata: {}, total_kwh: 100,
})
const invoice = (itemId: string): Row => ({ id: `invoice-${itemId}`, company_id: company, invoice_export_item_id: itemId,
  status: 'draft', calculation_snapshot_sha256: 'a'.repeat(64), amount_inc_vat: 125 })

beforeEach(() => {
  db.tables = {
    billing_underlays: [underlay],
    customers: [{ id: 'customer-1', company_id: company, name: 'Kund Ett' }],
    customer_contracts: [],
    invoice_export_runs: [
      { id: 'run-capway', company_id: company, billing_month: '2026-11', provider: 'capway_aptic', environment: 'test', created_at: '2026-11-01T00:00:00Z' },
      { id: 'run-file', company_id: company, billing_month: '2026-11', provider: 'file_export', environment: 'test', created_at: '2026-11-05T00:00:00Z' },
    ],
    invoice_export_items: [],
    customer_invoices: [],
  }
})

function seed(...items: Row[]) {
  db.tables.invoice_export_items = items
  db.tables.customer_invoices = items.map(row => invoice(String(row.id)))
}

describe('OPS-1811-10: äkta utkast döljs aldrig av utkast från annan väg', () => {
  it('ett nyare utkast via annan väg ersätter inte det äkta i granskningslistan', async () => {
    seed(item('item-genuine', 'capway_aptic', 'test', '2026-11-01T00:00:00Z', 'run-capway'),
      item('item-other', 'file_export', 'test', '2026-11-05T00:00:00Z', 'run-file'))
    const rows = await listInvoiceReviewRows({ companyId: company, billingMonth: '2026-11',
      activePath: { provider: 'capway_aptic', environment: 'test' } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      invoiceExportItemId: 'item-genuine', customerInvoiceId: 'invoice-item-genuine',
      status: 'blocked', reservationReview: true,
      competingDrafts: [{ invoiceExportItemId: 'item-other', provider: 'file_export', environment: 'test' }],
    })
    expect(rows[0].blocker).toMatch(/annan fakturaväg/)
  })

  it('det äkta (äldsta) utkastet förblir synligt även när den nya aktiva vägen skapade ett senare', async () => {
    seed(item('item-genuine', 'file_export', 'test', '2026-11-01T00:00:00Z', 'run-file'),
      item('item-other', 'capway_aptic', 'test', '2026-11-05T00:00:00Z', 'run-capway'))
    const [row] = await listInvoiceReviewRows({ companyId: company, billingMonth: '2026-11',
      activePath: { provider: 'capway_aptic', environment: 'test' } })
    expect(row.invoiceExportItemId).toBe('item-genuine')
    expect(row.competingDrafts?.map(draft => draft.invoiceExportItemId)).toEqual(['item-other'])
    expect(row.status).toBe('blocked')
  })

  it('månadsgodkännandet omfattar inte ett utkast som konkurrerar med ett oskickat utkast på annan väg', async () => {
    seed(item('item-genuine', 'file_export', 'test', '2026-11-01T00:00:00Z', 'run-file'),
      item('item-other', 'capway_aptic', 'test', '2026-11-05T00:00:00Z', 'run-capway'))
    const selection = await readInvoiceApprovalSelection({ companyId: company, billingMonth: '2026-11',
      provider: 'capway_aptic', environment: 'test' })
    expect(selection.entries).toEqual([])
  })

  it('ett oskickat utkast med okänd väg (NULL leverantör eller miljö) konkurrerar och utesluts', async () => {
    for (const [provider, environment] of [[null, 'test'], ['capway_aptic', null]] as const) {
      seed(item('item-active', 'capway_aptic', 'test', '2026-11-01T00:00:00Z', 'run-capway'),
        { ...item('item-unknown', 'x', 'x', '2026-11-05T00:00:00Z', 'run-file'), provider, environment })
      const selection = await readInvoiceApprovalSelection({ companyId: company, billingMonth: '2026-11',
        provider: 'capway_aptic', environment: 'test' })
      expect(selection.entries).toEqual([])
    }
  })

  it.each([
    ['leverantör', { provider: null, environment: 'test' }],
    ['miljö', { provider: 'capway_aptic', environment: null }],
  ])('ett ensamt utkast med okänd %s (NULL) granskas som reservation och godkänns inte, som vid godkännandet', async (_label, path) => {
    seed({ ...item('item-unknown', 'x', 'x', '2026-11-01T00:00:00Z', 'run-capway'), ...path })
    const [row] = await listInvoiceReviewRows({ companyId: company, billingMonth: '2026-11',
      activePath: { provider: 'capway_aptic', environment: 'test' } })
    expect(row).toMatchObject({ invoiceExportItemId: 'item-unknown', status: 'blocked', reservationReview: true })
    const selection = await readInvoiceApprovalSelection({ companyId: company, billingMonth: '2026-11',
      provider: 'capway_aptic', environment: 'test' })
    expect(selection.entries).toEqual([])
  })

  it('ett utkast på aktiv väg i en körning med okänd väg (NULL) granskas som reservation, som vid godkännandet', async () => {
    db.tables.invoice_export_runs.push({ id: 'run-unknown', company_id: company, billing_month: '2026-11', provider: null,
      environment: 'test', created_at: '2026-11-02T00:00:00Z' })
    seed(item('item-active', 'capway_aptic', 'test', '2026-11-01T00:00:00Z', 'run-unknown'))
    const [row] = await listInvoiceReviewRows({ companyId: company, billingMonth: '2026-11',
      activePath: { provider: 'capway_aptic', environment: 'test' } })
    expect(row).toMatchObject({ invoiceExportItemId: 'item-active', status: 'blocked', reservationReview: true })
    const selection = await readInvoiceApprovalSelection({ companyId: company, billingMonth: '2026-11',
      provider: 'capway_aptic', environment: 'test' })
    expect(selection.entries).toEqual([])
  })

  it('två oskickade utkast med samma okända väg (NULL) visas som konkurrerande', async () => {
    seed({ ...item('item-unknown-1', 'x', 'x', '2026-11-01T00:00:00Z', 'run-capway'), provider: null },
      { ...item('item-unknown-2', 'x', 'x', '2026-11-05T00:00:00Z', 'run-capway'), provider: null })
    const [row] = await listInvoiceReviewRows({ companyId: company, billingMonth: '2026-11',
      activePath: { provider: 'capway_aptic', environment: 'test' } })
    expect(row).toMatchObject({ invoiceExportItemId: 'item-unknown-1', status: 'blocked', reservationReview: true,
      competingDrafts: [{ invoiceExportItemId: 'item-unknown-2', provider: null, environment: 'x' }] })
  })

  it('negativ kontroll: ett ensamt utkast på aktiv väg är klart för granskning och godkänns', async () => {
    seed(item('item-only', 'capway_aptic', 'test', '2026-11-01T00:00:00Z', 'run-capway'))
    const [row] = await listInvoiceReviewRows({ companyId: company, billingMonth: '2026-11',
      activePath: { provider: 'capway_aptic', environment: 'test' } })
    expect(row).toMatchObject({ invoiceExportItemId: 'item-only', status: 'ready_for_review' })
    expect(row.competingDrafts).toBeUndefined()
    const selection = await readInvoiceApprovalSelection({ companyId: company, billingMonth: '2026-11',
      provider: 'capway_aptic', environment: 'test' })
    expect(selection.entries.map(entry => entry.invoiceExportItemId)).toEqual(['item-only'])
  })

  it('negativ kontroll: ett utkast som redan finns i en fil konkurrerar inte', async () => {
    seed({ ...item('item-filed', 'file_export', 'test', '2026-11-01T00:00:00Z', 'run-file'), export_file_id: 'file-1' },
      item('item-active', 'capway_aptic', 'test', '2026-11-05T00:00:00Z', 'run-capway'))
    const selection = await readInvoiceApprovalSelection({ companyId: company, billingMonth: '2026-11',
      provider: 'capway_aptic', environment: 'test' })
    expect(selection.entries.map(entry => entry.invoiceExportItemId)).toEqual(['item-active'])
  })
})
