// finding: OPS-1811B-01
// Owner decision 2026-12-02: the customer's contact email is the invoice-email fallback.
// In legacy mode (default) invoice documents and the legacy billing export now resolve
// the email like readiness: contract invoice_email, customer invoice_email, contact email.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  customers: [] as Row[],
  contracts: [] as Row[],
  underlays: [] as Row[],
  graph: null as Row | null,
  lines: [] as Row[],
}))

// Projection-respecting tenant read: only requested columns of the requested company are returned.
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string, table: string, columns: string) => {
    if (table !== 'customers') throw new Error(`Unexpected tenant table ${table}`)
    const picked = columns.split(',').map(column => column.trim())
    return { in: async (key: string, values: string[]) => ({
      data: io.customers.filter(row => row.company_id === companyId && values.includes(String(row[key])))
        .map(row => Object.fromEntries(picked.map(column => [column, row[column] ?? null]))),
      error: null,
    }) }
  },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
      in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query },
      maybeSingle: async () => ({ data: { is_exportable: true, status: 'ready', blockers: [] }, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({
        data: table === 'customer_contracts' ? io.contracts.filter(row => filters.every(filter => filter(row))) : [], error: null,
      }).then(resolve),
    }
    return query
  },
  rpc: async (name: string, args: { p_run: Row }) => {
    if (name !== 'gridex_create_invoice_export_graph_v1') throw new Error(`Unexpected rpc ${name}`)
    io.graph = args.p_run
    const legacyRun = { ...(args.p_run.legacy_run as Row) }
    return { data: { run_id: legacyRun.id, legacy_run: legacyRun }, error: null }
  },
} }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/cis/db', () => ({ listAllBillingUnderlays: async ({ companyId }: { companyId: string }) => io.underlays.filter(row => row.company_id === companyId),
  listAllMeteringValues: async () => [], listAllPartnerExports: async () => [] }))
vi.mock('@/lib/pricing/underlayPricingAdapter', () => ({
  loadLockedUnderlayPricingWithCore: async () => ({ status: 'success', locked: true, pricingRunId: 'pricing-1', warnings: [], errors: [], lines: io.lines,
    energyDirection: 'consumption', settlementType: 'normal', subtotalSekExVat: 100, vatSek: 25, totalSekIncVat: 125 }),
  calculateUnderlayPricingWithCore: async () => { throw new Error('unexpected unlocked pricing') },
}))
vi.mock('@/lib/billing/exportBlockerTasks', () => ({ createBillingExportBlockerTasks: async () => undefined }))

import { resolveInvoiceDeliveryFor } from '@/lib/billing/effectiveInvoiceDelivery'
import { createBillingExportRun } from '@/lib/billing/exportCenter'

const contact = { full_name: 'Syntetisk kund', email: 'kontakt@example.test', invoice_email: null }

async function exportedEmail() {
  await createBillingExportRun({ companyId: 'company-A', actorUserId: null, periodMonth: '2026-10', targetSystem: 'capway_aptic', exportFormat: 'json' })
  const items = (io.graph?.legacy_items ?? []) as Row[]
  expect(items).toHaveLength(1)
  return { column: items[0].invoice_email, snapshot: (items[0].invoice_address_snapshot as Row).email }
}

beforeEach(() => {
  delete process.env.GRIDEX_INVOICE_DELIVERY_RESOLVER
  io.graph = null
  io.lines = []
  io.customers = [
    { id: 'customer-A', company_id: 'company-A', full_name: 'Syntetisk kund', email: 'kontakt@example.test', invoice_email: null },
    // Same customer ID under another company must never be read.
    { id: 'customer-A', company_id: 'company-B', full_name: 'Främmande', email: 'främmande@example.test', invoice_email: 'främmande-faktura@example.test' },
  ]
  io.contracts = [{ id: 'contract-A', company_id: 'company-A', status: 'active', invoice_email: null }]
  io.underlays = [{ id: 'underlay-A', company_id: 'company-A', customer_id: 'customer-A', contract_id: 'contract-A', underlay_year: 2026, underlay_month: 10,
    billing_period_start: '2026-10-01', billing_period_end: '2026-10-31', total_kwh: 100, currency: 'SEK' }]
})

describe('contact email reaches the invoice document in legacy mode (OPS-1811B-01)', () => {
  it('resolves the document email like readiness: contract, customer invoice email, then contact email', () => {
    expect(resolveInvoiceDeliveryFor('document', { contract: {}, customer: contact }, 'legacy'))
      .toMatchObject({ email: 'kontakt@example.test', emailSource: 'customer_billing_profile' })
    expect(resolveInvoiceDeliveryFor('document', { contract: {}, customer: { ...contact, invoice_email: 'faktura@example.test' } }, 'legacy'))
      .toMatchObject({ email: 'faktura@example.test', emailSource: 'customer_billing_profile' })
    expect(resolveInvoiceDeliveryFor('document', { contract: { invoice_email: 'avtal@example.test' }, customer: contact }, 'legacy'))
      .toMatchObject({ email: 'avtal@example.test', emailSource: 'contract_override' })
    for (const consumer of ['readiness', 'document'] as const) {
      expect(resolveInvoiceDeliveryFor(consumer, { contract: {}, customer: contact }, 'legacy').email).toBe('kontakt@example.test')
    }
  })

  it('keeps recipient and postal address of the legacy document on the contract only', () => {
    const customer = { ...contact, billing_street: 'Kundgatan 1', billing_postal_code: '11122', billing_city: 'Stockholm' }
    expect(resolveInvoiceDeliveryFor('document', { contract: {}, customer }, 'legacy')).toMatchObject({ recipient: null, postalAddress: null })
  })

  it('freezes the tenant contact email into the legacy billing export when the contract has no invoice email', async () => {
    expect(await exportedEmail()).toEqual({ column: 'kontakt@example.test', snapshot: 'kontakt@example.test' })
  })

  it('keeps the contract invoice email in the legacy billing export when it is set', async () => {
    io.contracts[0].invoice_email = 'avtal@example.test'
    expect(await exportedEmail()).toEqual({ column: 'avtal@example.test', snapshot: 'avtal@example.test' })
  })

  it('does not use the fallback in shared mode', () => {
    expect(resolveInvoiceDeliveryFor('document', { contract: {}, customer: contact }, 'shared').email).toBeNull()
  })
})

// r4456: 25.18c
describe('a locked price with an invoice fee', () => {
  it('stops the row with a clear reason and keeps a price without the fee ready', async () => {
    const row = async (line: Row) => { io.lines = [line]; await exportedEmail(); return ((io.graph?.legacy_items ?? []) as Row[])[0] }
    const line = { componentType: 'invoice_fee', componentLabel: 'Fakturaavgift', amountSekExVat: 19, metadata: {} }
    expect(await row(line)).toMatchObject({ status: 'blocked', blocker_reasons: [expect.objectContaining({ code: 'invoice_fee_locked', severity: 'blocked' })], pricing_line_items: [line] })
    expect(await row({ ...line, componentType: 'fixed_monthly_fee', componentLabel: 'Månadsavgift' })).toMatchObject({ status: 'ready', blocker_reasons: [] })
  })
})
