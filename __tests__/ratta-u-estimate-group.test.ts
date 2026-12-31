// Uppskattad förbrukning och rättelse på en samlingsfaktura, från underlag genom gruppens prislås till det kunden och partnerna ser.
import type { PGlite } from '@electric-sql/pglite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { db, id, setupSelfBillingDocuments } from './helpers/selfBillingDocuments'
import { lockToken, openInvoiceGates } from './helpers/productionInvoice'
import { addPlace, addUnderlay, invoicingCompany, MONTH, outside, site } from './helpers/groupedInvoiceMonth'

const port = vi.hoisted(() => ({ client: null as unknown, company: '', user: '' }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: new Proxy({}, { get: (_t, key) => (port.client as Record<string | symbol, unknown>)[key] }), renewMonthlyBillingLease: async () => true }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: port.user } } }) } }) }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyOperationalActionAccess: async () => ({ userId: port.user, companyId: port.company, isPlatformAdmin: false }) }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: async () => ({ userId: port.user, companyId: port.company }) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => port.company }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: port.company }) }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
// Månadens underlag och produktionens beräkning har egna prov.
vi.mock('@/lib/metering/monthlyAutopilot', () => ({ runMeteringMarketDataAutopilot: async () => ({ review: 0, stopped: 0, requested: 0 }) }))
vi.mock('@/lib/billing/underlayEngine', () => ({ generateBillingUnderlaysForMonth: async () => ({ results: [], priceTimelineReviewContractIds: [] }) }))
vi.mock('@/lib/production/compensationMonth', async original => ({ ...await original<object>(), prepareProductionMonth: async () => ({ receipts: [], blocked: 0 }) }))
vi.mock('@/lib/billing/brpDayReview', () => ({ reviewBrpDays: async () => ({ receipts: [], blocked: 0, missingReviewTasks: [] }) }))

vi.setConfig({ testTimeout: 120_000 })
setupSelfBillingDocuments(['20270120655501_consumer_contract_without_invoice_fee', '20270120655801_no_invoice_fee_for_any_customer',
  '20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120658101_production_offset_after_partner_credit',
  '20270120661031_once_fee_on_replacement_invoice', '20270120667001_locked_invoice_fee_stops_issue', '20270120668001_once_fee_locked_on_one_run', '20270120670001_one_charge_per_event', '20270120674001_invoice_group_prices_locked_together', '20270120676301_void_any_unsent_invoice_draft', '20270120679400_correction_task_on_finalized_underlay', '20270120680000_estimated_consumption_billing'], ['billing_underlay.export', 'billing_underlay.write'])

function nested(): PGlite {
  let queue: Promise<unknown> = Promise.resolve()
  const transaction = <T>(run: (tx: unknown) => Promise<T>) => {
    const next = queue.then(async () => {
      await db.exec('savepoint service_call')
      try { const result = await run(db); await db.exec('reset role; release savepoint service_call'); return result }
      catch (error) { await db.exec('rollback to savepoint service_call; reset role'); throw error }
    })
    queue = next.catch(() => undefined)
    return next
  }
  return { transaction, query: db.query.bind(db), exec: db.exec.bind(db) } as unknown as PGlite
}
const act = (n: number) => { port.company = id(n); port.user = id(n + 10) }
beforeEach(async () => {
  await openInvoiceGates()
  await db.query('delete from public.automation_locks where lock_token=$1', [lockToken])
  await db.exec('alter role service_role bypassrls; grant usage on schema public, extensions, auth to service_role')
  const database = nested()
  port.client = pgliteServiceClient(() => database)
  for (const n of [1, 2]) await invoicingCompany(n)
  act(1)
})

const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const prepare = async () => (await import('@/lib/billing/invoiceReviewPrepare')).prepareInvoiceDraftsForReview({
  companyId: id(1), billingMonth: MONTH, actorUserId: id(11), provider: 'file_export', environment: 'production' })
const lines = () => rows<{ underlay: string; type: string; description: string; amount: number }>(`select l.billing_underlay_id underlay, l.line_type type, l.description, l.amount_ex_vat::float8 amount from public.pricing_preview_lines l
  join public.pricing_runs r on r.id = l.pricing_run_id and r.status = 'locked' where l.company_id = $1 order by l.billing_underlay_id, l.sort_order`, [id(1)])
const asService = async <T>(sql: string, params: unknown[]) => {
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', true); set local role service_role`)
  const { r } = (await db.query<{ r: T }>(sql, params)).rows[0]
  await db.exec('reset role')
  return r
}
async function issue() {
  const admin = await import('@/lib/billing/consolidatedInvoiceAdmin')
  const [review] = (await admin.readConsolidatedInvoiceReviewsForAdmin({ companyId: id(1), billingMonth: MONTH, customerId: null }))!
  expect(await admin.approveConsolidatedInvoiceDraftForAdmin(review)).toEqual({ success: true })
  expect(await admin.issueConsolidatedInvoiceForAdmin(review)).toMatchObject({ success: true })
}
/** December fakturerades på 300 kWh uppskattat och riktiga värden visade 240. */
async function correctedDecember(k: number) {
  const s = site(1, k), original = id(7001), run = id(7002), correction = id(7003)
  await outside(`insert into public.billing_underlays(id, company_id, customer_id, metering_point_id, supply_period_id, contract_id, underlay_year, underlay_month, billing_period_start, billing_period_end, status, total_kwh, source_system, energy_direction, settlement_type)
    values ($1, $2, $3, $4, $5, $6, 2025, 12, '2025-12-01', '2026-01-01', 'validated', 300, 'consumption_estimate', 'consumption', 'invoice')`, [original, id(1), id(21), s.point, s.supply, s.contract])
  await outside(`insert into gridex_billing_source.underlay_bindings(company_id, underlay_id, source_basis, source_basis_hash, exact_total_kwh) values ($1, $2, '{"estimate":{}}', repeat('e', 64), 300)`, [id(1), original])
  await outside(`insert into public.pricing_runs(id, company_id, billing_underlay_id, customer_id, status) values ($1, $2, $3, $4, 'locked')`, [run, id(1), original, id(21)])
  await outside(`insert into gridex_billing_source.estimate_corrections(id, company_id, customer_id, original_underlay_id, revision, value_key, billed_kwh, actual_kwh, amounts, basis)
    values ($1, $2, $3, $4, 1, repeat('a', 64), 300, 240, '[{"vatRate":0.25,"amountExVat":-60}]', '{}')`, [correction, id(1), id(21), original])
  return original
}
/** Anläggningens januari saknar mätvärden och uppskattas till 150 kWh. */
async function estimatedJanuary(k: number) {
  const s = site(1, k), from = '2025-12-31T23:00:00Z', until = '2026-01-31T23:00:00Z', flow = { energy_direction: 'consumption', settlement_type: 'invoice' }
  await outside(`insert into gridex_billing_source.estimate_settings(company_id, revision, settings, changed_by) values ($1, 1, '{}', $2)`, [id(1), id(11)])
  await outside(`insert into public.customer_operation_tasks(company_id, customer_id, metering_point_id, task_type, status, title, metadata) values ($1, $2, $3, 'metering_reminder_required', 'done', 'x', '{"estimateKey":"2026-01"}')`, [id(1), id(21), s.point])
  const [{ type }] = await rows<{ type: string | null }>('select customer_type type from public.customers where id = $1', [id(21)])
  await outside(`update public.customers set customer_type = 'private' where id = $1`, [id(21)])
  const intervals = [{ period_start: from, period_end: until, quantity_kwh: 150 }]
  const estimate = await asService<string>('select public.gridex_save_consumption_estimate_v1($1, $2, $3) r', [id(1), JSON.stringify({ customerId: id(21), meteringPointId: s.point, supplyPeriodId: s.supply, contractId: s.contract,
    periodStart: from, periodEnd: until, method: 'annual_consumption_profile', source: 'template', settingsRevision: 1, basis: { annualKwh: 5000 }, intervals }), id(11)])
  const stored = await asService<string>('select public.gridex_store_billing_underlay($1, $2, $3, $4) r', [id(1), JSON.stringify({ customer_id: id(21), site_id: s.site, customer_site_id: s.site, metering_point_id: s.point, supply_period_id: s.supply,
    contract_id: s.contract, customer_contract_id: s.contract, pricing_snapshot_id: s.snapshot, contract_price_snapshot_id: s.snapshot, price_plan_version_id: id(1500), pricing_snapshot: { price_area: 'SE3', vat_rate: 25, contract_type: 'fixed' },
    price_area: 'SE3', ...flow, currency: 'SEK', underlay_year: 2026, underlay_month: 1, billing_period_start: from, billing_period_end: until, status: 'validated', readiness_status: 'ready', missing_values_count: 0, total_kwh: 150,
    source_system: 'consumption_estimate', payload: { ...flow, estimate: { id: estimate, source: 'template' }, billing_period_start_instant: from, billing_period_end_instant: until } }),
  JSON.stringify([{ source_normalized_metering_value_id: null, source_table: 'consumption_estimate', customer_id: id(21), metering_point_id: s.point, period_start: from, period_end: until, quantity: 150, quantity_kwh: 150, unit: 'kWh', ...flow, status: 'ready_for_pricing', warnings: [], metadata: {} }]), id(11)])
  await outside('update public.customers set customer_type = $2 where id = $1', [id(21), type])
  return stored
}

describe('samlingsfaktura med uppskattning och rättelse', () => {
  it('rättelsen tas ut en gång när anläggningen har två underlag i månaden, och gruppens priser låses', async () => {
    await addPlace(1, 1, { components: [] }); await addPlace(1, 2, { components: [] })
    const original = await correctedDecember(1), half = '2026-01-15T23:00:00Z'
    const first = [await addUnderlay(1, 1, 100, undefined, half), await addUnderlay(1, 1, 100, half)].sort()[0]
    await addUnderlay(1, 2, 200)
    const prepared = await prepare()
    expect(prepared, JSON.stringify(prepared)).toMatchObject({ created: 1, failed: 0, errors: [] })
    const corrections = (await lines()).filter((line) => line.type === 'estimate_correction')
    expect(corrections).toEqual([{ underlay: first, type: 'estimate_correction', amount: -60, description: expect.stringMatching(/^Rättelse för december 2025: uppskattad 300 kWh, verklig 240 kWh/) }])
    expect(await rows('select original_underlay_id original, amount_ex_vat::float8 amount from gridex_billing_source.estimate_correction_applications where company_id = $1', [id(1)])).toEqual([{ original, amount: -60 }])
    // 400 kWh à 1 kr minus 60 kr.
    expect(await rows('select amount_ex_vat::float8 ex, vat_amount::float8 vat from public.customer_invoices where company_id = $1', [id(1)])).toEqual([{ ex: 340, vat: 85 }])
    await issue()
    expect(await prepare()).toMatchObject({ created: 0, failed: 0 })
  })

  it('märkningen finns från underlaget till fakturan, filerna till partnerna och Mina sidor', async () => {
    await addPlace(1, 1, { components: [] }); await addPlace(1, 2, { components: [] })
    await correctedDecember(1)
    await addUnderlay(1, 1, 200)
    const estimated = await estimatedJanuary(2)
    const prepared = await prepare()
    expect(prepared, JSON.stringify(prepared)).toMatchObject({ created: 1, failed: 0, errors: [] })
    const own = (await lines()).filter((line) => line.underlay === estimated)
    expect(own.map((line) => line.type)).toContain('estimate_notice')
    expect(own.find((line) => line.amount === 150)?.description).toMatch(/^Uppskattad förbrukning/)
    await issue()
    const [invoice] = await rows<{ id: string }>('select id from public.customer_invoices where company_id = $1', [id(1)])
    const { readConsolidatedInvoiceDocument } = await import('@/lib/customer-portal/consolidatedInvoiceDocument')
    const portal = await readConsolidatedInvoiceDocument({ userEmail: null, companyId: id(1), customerIds: [id(21)], customers: [], branding: {} } as never, invoice.id)
    const seen = JSON.stringify(portal)
    expect(portal).toMatchObject({ kind: 'ready' })
    expect(seen).toContain('Uppskattad förbrukning')
    expect(seen).toContain('rättas skillnaden på en senare faktura')
    expect(seen).toContain('Rättelse för december 2025: uppskattad 300 kWh, verklig 240 kWh')

    // Samma låsta rader i filen och till partnerna.
    const stored = await rows<Record<string, unknown>>(`select l.id, l.description, l.quantity::float8 quantity, l.unit, l.unit_price_ex_vat::float8 unit_price_ex_vat, l.amount_ex_vat::float8 amount_ex_vat, l.vat_rate::float8 vat_rate, l.vat_amount::float8 vat_amount, l.amount_inc_vat::float8 amount_inc_vat, l.line_type, l.metadata
      from public.pricing_preview_lines l join public.pricing_runs r on r.id = l.pricing_run_id and r.status = 'locked' where l.company_id = $1 order by l.billing_underlay_id, l.sort_order`, [id(1)])
    const total = (key: string) => stored.reduce((sum, line) => sum + Number(line[key]), 0)
    const { buildInvoiceFileRow, renderInvoiceFile, rowsSha256 } = await import('@/lib/billing/invoiceFileExport')
    const [underlay] = await rows<Record<string, unknown>>('select to_jsonb(u) u from public.billing_underlays u where id = $1', [estimated])
    const row = buildInvoiceFileRow({ item: { id: id(7100), amount_ex_vat: total('amount_ex_vat'), vat_amount: total('vat_amount'), amount_inc_vat: total('amount_inc_vat'), period_start: '2026-01-01', period_end: '2026-02-01', currency: 'SEK' },
      invoice: { id: invoice.id, invoice_number: '100001', invoice_reference: 'R-1' }, customer: { id: id(21), customer_number: 'K-1', full_name: 'Prov Kund', customer_type: 'private' }, underlay: underlay.u as Record<string, unknown>, lines: stored,
      legacyItem: { invoice_address_snapshot: { recipient: 'Prov Kund', street: 'Testvägen 1', postal_code: '11111', city: 'Teststad', country: 'SE', email: 'kund@example.com' } }, billingMonth: MONTH, now: new Date('2026-02-02T09:00:00Z'), nordfinClientId: '48', provider: 'nordfin' })
    const { renderNordfinInvoiceXml } = await import('@/lib/billing/nordfinInvoiceXml')
    const csv = String(renderInvoiceFile({ id: id(7101), billing_month: MONTH, rows: [row], rows_sha256: rowsSha256([row]), created_at: '2026-02-02T09:00:00Z' }, 'json').body)
    const { buildCapwayInvoicePayload } = await import('@/lib/integrations/billing/capway/payloadBuilder')
    const capway = JSON.stringify(buildCapwayInvoicePayload({ config: { companyId: id(1), environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1', authMode: 'apikey', defaultService: 'x', defaultFinancingMode: 'invoice_service' },
      company: { name: 'Exempel Elhandel AB', org_number: '000000-0000' }, customer: { id: 'k', customer_number: 'K-1', name: 'Prov Kund', email: 'kund@example.com' }, underlay: { price_area: 'SE3' }, pricingRun: { id: 'p', total_inc_vat: total('amount_inc_vat'), billing_period_start: '2026-01-01' },
      pricingLines: stored, invoiceDate: '2026-02-02T00:00:00.000Z', dueDate: '2026-02-28T00:00:00.000Z', paymentConditionDays: 26 }).debts[0].debtRows)
    for (const file of [renderNordfinInvoiceXml([row]), csv, capway]) {
      expect(file).toContain('Uppskattad förbrukning')
      expect(file).toContain('nätägarens mätvärden saknades')
      expect(file).toContain('Rättelse för december 2025')
    }
    expect(renderNordfinInvoiceXml([row])).toContain('ESTIMATED')
  })
})
