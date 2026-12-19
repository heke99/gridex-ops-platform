// finding: OPS-1811B-01, QB6-7
// Owner decision 2026-12-19 (QB6-7) supersedes OPS-1811B-01: the customer's contact email is never
// the invoice-email fallback. Invoice documents and the legacy billing export resolve the email
// like readiness: contract invoice_email, then customer invoice_email.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  customers: [] as Row[],
  contracts: [] as Row[],
  underlays: [] as Row[],
  graph: null as Row | null,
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
  loadLockedUnderlayPricingWithCore: async () => ({ status: 'success', locked: true, pricingRunId: 'pricing-1', warnings: [], errors: [], lines: [],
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
  io.customers = [
    { id: 'customer-A', company_id: 'company-A', full_name: 'Syntetisk kund', email: 'kontakt@example.test', invoice_email: null },
    // Same customer ID under another company must never be read.
    { id: 'customer-A', company_id: 'company-B', full_name: 'Främmande', email: 'främmande@example.test', invoice_email: 'främmande-faktura@example.test' },
  ]
  io.contracts = [{ id: 'contract-A', company_id: 'company-A', status: 'active', invoice_email: null }]
  io.underlays = [{ id: 'underlay-A', company_id: 'company-A', customer_id: 'customer-A', contract_id: 'contract-A', underlay_year: 2026, underlay_month: 10,
    billing_period_start: '2026-10-01', billing_period_end: '2026-10-31', total_kwh: 100, currency: 'SEK' }]
})

describe('contact email never reaches the invoice document (QB6-7, supersedes OPS-1811B-01)', () => {
  it('resolves the document email like readiness: contract, then customer invoice email, never the contact email', () => {
    expect(resolveInvoiceDeliveryFor('document', { contract: {}, customer: contact }, 'legacy'))
      .toMatchObject({ email: null, emailSource: null })
    expect(resolveInvoiceDeliveryFor('document', { contract: {}, customer: { ...contact, invoice_email: 'faktura@example.test' } }, 'legacy'))
      .toMatchObject({ email: 'faktura@example.test', emailSource: 'customer_billing_profile' })
    expect(resolveInvoiceDeliveryFor('document', { contract: { invoice_email: 'avtal@example.test' }, customer: contact }, 'legacy'))
      .toMatchObject({ email: 'avtal@example.test', emailSource: 'contract_override' })
    for (const consumer of ['readiness', 'document'] as const) {
      expect(resolveInvoiceDeliveryFor(consumer, { contract: {}, customer: contact }, 'legacy').email).toBeNull()
    }
  })

  it('keeps recipient and postal address of the legacy document on the contract only', () => {
    const customer = { ...contact, billing_street: 'Kundgatan 1', billing_postal_code: '11122', billing_city: 'Stockholm' }
    expect(resolveInvoiceDeliveryFor('document', { contract: {}, customer }, 'legacy')).toMatchObject({ recipient: null, postalAddress: null })
  })

  it('freezes no email into the legacy billing export when only the contact email exists', async () => {
    expect(await exportedEmail()).toEqual({ column: null, snapshot: null })
  })

  it('freezes the tenant customer invoice email, never another company\'s', async () => {
    io.customers[0].invoice_email = 'faktura@example.test'
    expect(await exportedEmail()).toEqual({ column: 'faktura@example.test', snapshot: 'faktura@example.test' })
  })

  it('keeps the contract invoice email in the legacy billing export when it is set', async () => {
    io.contracts[0].invoice_email = 'avtal@example.test'
    expect(await exportedEmail()).toEqual({ column: 'avtal@example.test', snapshot: 'avtal@example.test' })
  })

  it('does not use the contact email in shared mode either', () => {
    expect(resolveInvoiceDeliveryFor('document', { contract: {}, customer: contact }, 'shared').email).toBeNull()
  })
})
