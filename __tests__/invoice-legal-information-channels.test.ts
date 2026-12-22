// N18 / FK-07 (4)(5): the stop before issuance, and the same frozen texts in Capway, the file, the PDF copy and the portal
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CompanyInvoiceInformation } from '@/lib/billing/invoiceInformationStore'

const io = vi.hoisted(() => ({ information: null as unknown, reads: 0, tables: {} as Record<string, Array<Record<string, unknown>>>, sources: null as unknown, rpc: [] as unknown[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/billing/invoiceInformationStore', () => ({ loadCompanyInvoiceInformation: async () => { io.reads += 1; return io.information } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: unknown) => { io.rpc.push([name, args]); return { data: io.sources, error: null } }, from: (table: string) => {
  let rows = io.tables[table] ?? []
  const query = {
    select: () => query, limit: () => query,
    eq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] === value); return query },
    in: (column: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[column])); return query },
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
  }
  return query
} } }))

import { consolidatedInvoiceLegalInformation, invoiceLegalInformationAtApproval, sameDayPreviousYear, type CompanyInformationReads } from '@/lib/billing/invoiceApprovalLegalInformation'
import { buildInvoiceApprovalSnapshot, invoiceApprovalSnapshotSha256, readApprovedInvoiceSnapshot, stableSnapshotJson } from '@/lib/billing/invoiceApprovalSnapshot'
import { decodeFrozenGroupInvoiceDocument } from '@/lib/billing/frozenGroupInvoiceDocument'
import { buildInvoiceCopyLines, renderInvoiceCopyPdf } from '@/lib/billing/invoiceCopyPdf'
import { renderInvoiceFile, type InvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { renderNordfinInvoiceXml } from '@/lib/billing/nordfinInvoiceXml'
import { portalInvoiceLegalInformation } from '@/lib/billing/portalInvoiceLegalInformation'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'

const complete: CompanyInvoiceInformation = {
  company: { legalName: 'Testel AB', slug: 'testel', phone: '010-1', email: 'kund@example.invalid', serviceHours: null, otherServices: 'Inga.', compensationTerms: 'Återbetalas.',
    averageConsumerKwhPerYear: null, averageBusinessKwhPerYear: null, averageUserBasis: null },
  orgNumber: null, address: null, website: null, complaints: { contact: null, phone: null, email: null, address: null, description: null },
  energyMix: [{ year: 2025, revision: 1, noSales: false, renewablePercent: 50, nuclearPercent: 30, fossilPercent: 20, co2GramsPerKwh: 100, nuclearWasteGramsPerKwh: 0.8, guaranteesOfOriginPercent: 0, basis: 'residual_mix', source: 'Residualmix' }],
  salesYears: [2025], revision: 1,
}
const input = {
  companyId: 'A', environment: 'production', now: new Date('2026-12-22T10:00:00Z'),
  invoice: { id: 'i', customer_id: 'k', price_area_code: 'SE3', period_start: '2026-11-01', period_end: '2026-11-30' },
  underlay: { metering_point_id: 'mp', total_kwh: 1000, source_system: 'metering' },
  customer: { id: 'k', customer_type: 'private' }, site: { id: 's', facility_id: '735999100000000001' },
  meteringPoint: { id: 'mp', customer_id: 'k', grid_area_code: 'STH' }, contract: { id: 'c', contract_name: 'Rörligt', starts_at: '2026-01-01' },
}
beforeEach(() => {
  process.env.NEXT_PUBLIC_APP_URL = 'https://ops.example.invalid'
  io.information = structuredClone(complete); io.reads = 0
  const previous = { company_id: 'A', customer_id: 'k', period_start: '2025-11-01', period_end: '2025-11-30', status: 'sent', billing_underlay_id: 'u1', total_kwh: 500 }
  io.tables = { customer_invoices: [previous, { ...previous, company_id: 'B', total_kwh: 9 }, { ...previous, billing_underlay_id: 'u2', total_kwh: 7 }],
    billing_underlays: [{ id: 'u1', company_id: 'A', metering_point_id: 'mp' }, { id: 'u2', company_id: 'A', metering_point_id: 'annan' }] }
})

describe('at approval', () => {
  it('freezes the information with last year\'s use at the same metering point only', async () => {
    const frozen = await invoiceLegalInformationAtApproval(input)
    expect(frozen?.lines.find(line => line.label === 'Samma period föregående år')?.text).toBe('|||||||||||||||||||| 500 kWh')
    expect(frozen?.page_url).toBe('https://ops.example.invalid/fakturainformation/testel')
    io.tables.customer_invoices.push({ ...io.tables.customer_invoices[0], total_kwh: 1 })
    const ambiguous = await invoiceLegalInformationAtApproval(input)
    expect(ambiguous?.lines.some(line => line.label === 'Samma period föregående år')).toBe(false)
  })
  it('gives the final invoice after a preliminary one the comparison and the preliminary one none, this year and next', async () => {
    const compared = async (underlay: object) => (await invoiceLegalInformationAtApproval({ ...input, underlay: { ...input.underlay, ...underlay } }))
      ?.lines.find(line => line.label === 'Samma period föregående år')?.text
    const settled = (reconciliation_role: string) => ({ source_system: 'consumption_estimate_reconciliation', payload: { reconciliation_role } })
    expect(await compared(settled('charge_final'))).toContain('500 kWh')
    expect(await compared(settled('credit_preliminary'))).toBeUndefined()
    expect(await compared({ source_system: 'consumption_estimate' })).toBeUndefined()
    // Last year's month had a preliminary invoice, its credit and the final one: only the final one is the use.
    const [last] = io.tables.customer_invoices
    io.tables.customer_invoices.push({ ...last, billing_underlay_id: 'p', total_kwh: 800 }, { ...last, billing_underlay_id: 'c', total_kwh: -800 })
    io.tables.billing_underlays.push({ id: 'p', company_id: 'A', metering_point_id: 'mp', source_system: 'consumption_estimate' },
      { id: 'c', company_id: 'A', metering_point_id: 'mp', ...settled('credit_preliminary') })
    expect(await compared({})).toContain('500 kWh')
  })
  it('never shows a former customer the new customer\'s yearly consumption', async () => {
    io.information = { ...complete, company: { ...complete.company, averageConsumerKwhPerYear: 15000, averageUserBasis: 'Kundernas snitt' } }
    const annual = async (customer_id: string) => JSON.stringify(await invoiceLegalInformationAtApproval({ ...input,
      meteringPoint: { ...input.meteringPoint, customer_id, estimated_annual_consumption_kwh: 7777 }, site: { ...input.site, annual_consumption_kwh: 4321 } })).replace(/[\s\u00a0]/g, '')
    expect(await annual('k')).toMatch(/7777/)
    expect(await annual('ny')).not.toMatch(/7777/)
    expect(await annual('ny')).toMatch(/4321/)
  })
  it('stops a production invoice with the reason and the place, but not a test invoice', async () => {
    io.information = { ...complete, energyMix: [], company: { ...complete.company, phone: null } }
    await expect(invoiceLegalInformationAtApproval(input)).rejects.toThrow(/Kundtjänstens telefonnummer \(fylls i under Bolagsinställningar\).*Fakturainformation/)
    await expect(invoiceLegalInformationAtApproval({ ...input, environment: 'test' })).resolves.toBeNull()
  })
  it('reads the company once per command and keeps month ends', async () => {
    const shared: CompanyInformationReads = new Map()
    await Promise.all([invoiceLegalInformationAtApproval({ ...input, shared }), invoiceLegalInformationAtApproval({ ...input, shared })])
    expect(io.reads).toBe(1)
    expect([sameDayPreviousYear('2028-02-29'), sameDayPreviousYear('2029-02-28'), sameDayPreviousYear('2027-03-15')]).toEqual(['2027-02-28', '2028-02-29', '2026-03-15'])
  })
})

describe('in every channel', () => {
  const approved = async (withLegal: boolean) => {
    const snapshot = buildInvoiceApprovalSnapshot({ customer: input.customer, site: input.site, meteringPoint: input.meteringPoint, contract: input.contract, distribution: null,
      paymentTerms: { payment_days: 30, basis: 'company_settings' }, legalInformation: withLegal ? await invoiceLegalInformationAtApproval(input) : null })
    const metadata = { approval: { invoice_snapshot: snapshot, invoice_snapshot_sha256: invoiceApprovalSnapshotSha256(snapshot) } }
    return { snapshot, metadata }
  }
  const copy = (metadata: unknown) => ({
    invoice: { invoice_number: 'F-1', currency: 'SEK', issued_at: '2026-12-22', due_date: '2027-01-28', amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125, metadata },
    lines: [{ description: 'El', quantity: 1, unit: 'kWh', unit_price: 100, amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125, vat_rate: 0.25 }],
    seller: { legalName: 'Testel AB', orgNumber: null, vatNumber: null, addressLines: [], fTaxApproved: null, supportEmail: null },
  })

  it('reads back the frozen section and refuses a changed one', async () => {
    const { snapshot, metadata } = await approved(true)
    const row = { customer_id: 'k', metadata }
    expect(readApprovedInvoiceSnapshot(row, row)?.legal_information).toEqual(snapshot.legal_information)
    const broken = { ...snapshot, legal_information: { schema: 'x' } }
    const changed = { customer_id: 'k', metadata: { approval: { invoice_snapshot: broken, invoice_snapshot_sha256: createHash('sha256').update(stableSnapshotJson(broken)).digest('hex') } } }
    expect(() => readApprovedInvoiceSnapshot(changed, changed)).toThrow()
  })

  it('prints it in the PDF copy and the portal, and leaves older invoices unchanged', async () => {
    const { metadata } = await approved(true)
    const lines = buildInvoiceCopyLines(copy(metadata)).map(line => line.text)
    expect(lines).toContain('INFORMATION OM DITT ELAVTAL')
    expect(lines.join(' ')).toContain('Områdesidentitet STH, anläggningsidentitet 735999100000000001')
    expect(Math.max(...lines.map(line => line.length))).toBeLessThanOrEqual(110)
    expect((await renderInvoiceCopyPdf(copy(metadata))).subarray(0, 5).toString()).toBe('%PDF-')
    expect(portalInvoiceLegalInformation({ metadata })?.lines.length).toBeGreaterThan(5)
    const old = (await approved(false)).metadata
    expect(buildInvoiceCopyLines(copy(old)).map(line => line.text)).not.toContain('INFORMATION OM DITT ELAVTAL')
    expect(portalInvoiceLegalInformation({ metadata: old })).toBeNull()
  })

  it('sends it in Capway\'s documented message field after the company\'s own message', async () => {
    const { snapshot } = await approved(true)
    const payload = (legalInformation: typeof snapshot.legal_information | null | undefined) => buildCapwayInvoicePayload({
      config: { companyId: 'A', environment: 'test', provider: 'capway_aptic', baseUrl: 'https://x.invalid', authMode: 'apikey', defaultService: 's', defaultFinancingMode: 'invoice_service' },
      seller: { legalName: 'Testel AB', orgNumber: '5560000000', creditorReference: '1', vatNumber: 'SE556000000001', street: 'G', postalCode: '1', city: 'O', country: 'SE', fTaxStatement: null },
      customer: input.customer, pricingRun: { id: 'p', total_inc_vat: 125 }, pricingLines: [{ id: 'l', description: 'El', quantity: 1, amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125, vat_rate: 0.25 }],
      underlay: { price_area: 'SE3' }, invoiceDate: '2026-12-22', dueDate: '2027-01-28',
      delivery: { recipient: 'K', email: 'k@example.invalid', reference: null, street: null, postalCode: null, city: null, country: 'SE', channelCode: 'Email' }, legalInformation,
    })
    const before = payload(undefined), after = payload(snapshot.legal_information)
    expect(before.debts[0].message).toBe('Elhandel. Elområde: SE3.')
    expect(after.debts[0].message).toMatch(/^Elhandel\. Elområde: SE3\.\nKundtjänst: Testel AB[\s\S]*fakturainformation\/testel$/)
    expect({ ...after, debts: [{ ...after.debts[0], message: null }] }).toEqual({ ...before, debts: [{ ...before.debts[0], message: null }] })
  })

  it('adds a column to the neutral file only when a row carries it, and never an element to Nordfin XML', async () => {
    const { snapshot } = await approved(true)
    const row = { invoice_export_item_id: 'x', customer_name: 'K', customer_type: 'private', invoice_date: '2026-12-22', due_date: '2027-01-28', kwh: 1, amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125,
      currency: 'SEK', billing_month: '2026-11', lines: [] } as unknown as InvoiceFileRow
    const file = (rows: InvoiceFileRow[]) => ({ id: '11111111-1111-4111-8111-111111111111', billing_month: '2026-11', rows, rows_sha256: 'a', created_at: 'b' })
    expect(String(renderInvoiceFile(file([row]), 'csv').body)).not.toContain('Fakturainformation enligt lag')
    const withText = { ...row, legal_information: snapshot.legal_information!.lines }
    const csv = String(renderInvoiceFile(file([withText]), 'csv').body)
    expect(csv).toContain('Fakturainformation enligt lag')
    expect(csv).toContain('fakturainformation/testel')
    expect(renderNordfinInvoiceXml([withText])).toBe(renderNordfinInvoiceXml([row]))
  })
})

describe('consolidated invoice', () => {
  beforeEach(() => {
    io.rpc = []
    io.sources = { environment: 'production', customerId: 'k', underlayIds: ['n1', 'n2'] }
    const underlay = { company_id: 'A', billing_period_start: '2026-11-01', billing_period_end: '2026-11-30', source_system: 'metering', price_area: 'SE3' }
    io.tables.billing_underlays.push({ ...underlay, id: 'n1', metering_point_id: 'mp', customer_site_id: 's1', customer_contract_id: 'c1', total_kwh: 1000 },
      { ...underlay, id: 'n2', metering_point_id: 'mp2', customer_site_id: 's2', customer_contract_id: 'c2', total_kwh: 20 })
    io.tables.customers = [{ id: 'k', company_id: 'A', customer_type: 'private' }]
    io.tables.customer_sites = [{ id: 's1', company_id: 'A', facility_id: '735-1' }, { id: 's2', company_id: 'A', facility_id: '735-2' }]
    io.tables.metering_points = [{ id: 'mp', company_id: 'A', grid_area_code: 'STH' }, { id: 'mp2', company_id: 'A', grid_area_code: 'GBG' }]
    io.tables.customer_contracts = [{ id: 'c1', company_id: 'A', contract_name: 'Rörligt' }, { id: 'c2', company_id: 'A', contract_name: 'Fast' }]
  })
  const read = () => consolidatedInvoiceLegalInformation({ companyId: 'A', invoiceId: 'g', now: input.now })

  it('has the company texts once and the facility, contract and consumption for each facility', async () => {
    const frozen = await read()
    const labels = frozen!.lines.map(line => line.label)
    expect(labels.filter(label => label === 'Kundtjänst')).toHaveLength(1)
    expect(frozen!.lines).toContainEqual({ label: 'Leveranspunkt, anläggning 735-1', text: 'Områdesidentitet STH, anläggningsidentitet 735-1' })
    expect(frozen!.lines).toContainEqual({ label: 'Leveranspunkt, anläggning 735-2', text: 'Områdesidentitet GBG, anläggningsidentitet 735-2' })
    expect(frozen!.lines.find(line => line.label === 'Ditt elavtal, anläggning 735-2')?.text).toContain('Fast')
    expect(frozen!.lines.find(line => line.label === 'Samma period föregående år, anläggning 735-1')?.text).toContain('500 kWh')
    expect(io.rpc).toEqual([['gridex_read_consolidated_invoice_legal_sources_v1', { p_company_id: 'A', p_invoice_id: 'g' }]])
  })
  it('stops in production and names the facility that lacks a fact; a test invoice is not stopped', async () => {
    io.tables.metering_points[1].grid_area_code = null
    await expect(read()).rejects.toThrow('Nätområdets identitet, anläggning 735-2')
    io.sources = { ...io.sources as object, environment: 'test' }
    await expect(read()).resolves.toBeNull()
    io.sources = null
    await expect(read()).resolves.toBeUndefined()
  })
  it('prints the frozen texts in the PDF copy and rejects an unreadable section', async () => {
    const site = (n: number) => ({ facilityReference: `735-${n}`, sourceReference: `invoice_source_${String(n).repeat(32)}`, periodStart: '2026-11-01', periodEnd: '2026-11-30', priceArea: 'SE3',
      quantityKwh: '10', amountExVat: '50', vatAmount: '12.5', amountIncVat: '62.5', pricing: [{ description: 'Elhandel', quantity: null, unit: null, unitPriceExVat: null, exVat: '50', vat: '12.5', total: '62.5' }] })
    const document = { format: 'gridex_customer_group_invoice_v1', invoiceReference: 'R', invoiceNumber: 'F-1', issuedDate: '2026-12-22', dueDate: '2027-01-28', currency: 'SEK', quantityKwh: '20',
      amountExVat: '100', vatAmount: '25', amountIncVat: '125', sites: [site(1), site(2)] }
    expect(decodeFrozenGroupInvoiceDocument(document)).not.toBeNull()
    expect(decodeFrozenGroupInvoiceDocument({ ...document, legalInformation: { lines: [] } })).toBeNull()
    const withLegal = decodeFrozenGroupInvoiceDocument({ ...document, legalInformation: await read() })
    const lines = (groupDocument: typeof withLegal) => buildInvoiceCopyLines({ lines: [], groupDocument,
      invoice: { invoice_number: 'F-1', currency: 'SEK', issued_at: '2026-12-22', due_date: '2027-01-28', amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125, metadata: {} },
      seller: { legalName: 'Testel AB', orgNumber: null, vatNumber: null, addressLines: [], fTaxApproved: null, supportEmail: null } }).map(line => line.text).join(' ')
    expect(lines(withLegal)).toContain('Områdesidentitet GBG, anläggningsidentitet 735-2')
    expect(lines(decodeFrozenGroupInvoiceDocument(document))).not.toContain('INFORMATION OM DITT ELAVTAL')
  })
})
