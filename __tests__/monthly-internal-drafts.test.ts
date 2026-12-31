// Internt utkast med verklig prisberäkning och månadskörning mot lokal SQL.
import { renderToStaticMarkup } from 'react-dom/server'
import type { PGlite } from '@electric-sql/pglite'
import { beforeEach, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { db, id, setupSelfBillingDocuments } from './helpers/selfBillingDocuments'
import { addPlace, addUnderlay, COMPONENTS, MONTH, outside } from './helpers/groupedInvoiceMonth'

const port = vi.hoisted(() => ({ client: null as unknown, ids: [] as string[], failedCustomerId: null as string | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: new Proxy({}, { get: (_t, key) => (port.client as Record<string | symbol, unknown>)[key] }), renewMonthlyBillingLease: async () => true }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
// Månadens underlag och produktionens beräkning har egna prov.
vi.mock('@/lib/metering/monthlyAutopilot', () => ({ runMeteringMarketDataAutopilot: async () => ({ review: 0, stopped: 0, requested: 0, decisions: [] }) }))
vi.mock('@/lib/billing/underlayEngine', () => ({ generateBillingUnderlaysForMonth: async () => ({ results: port.ids.map(underlayId => ({ underlayId, status: 'ready_for_pricing' })), failedCustomerIds: port.failedCustomerId ? [port.failedCustomerId] : [], priceTimelineReviewContractIds: [] }) }))
vi.mock('@/lib/production/compensationMonth', async original => ({ ...await original<object>(), prepareProductionMonth: async () => ({ receipts: [], blocked: 0 }) }))
vi.mock('@/lib/billing/brpDayReview', () => ({ reviewBrpDays: async () => ({ receipts: [], blocked: 0, missingReviewTasks: [] }) }))

vi.setConfig({ testTimeout: 120_000 })
setupSelfBillingDocuments(['20270120655501_consumer_contract_without_invoice_fee', '20270120655801_no_invoice_fee_for_any_customer',
  '20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120658101_production_offset_after_partner_credit',
  '20270120661031_once_fee_on_replacement_invoice', '20270120667001_locked_invoice_fee_stops_issue', '20270120668001_once_fee_locked_on_one_run', '20270120670001_one_charge_per_event', '20270120674001_invoice_group_prices_locked_together', '20270120676301_void_any_unsent_invoice_draft',
  '20270120679400_correction_task_on_finalized_underlay', '20270120680510_estimated_consumption_billing'], ['billing_underlay.export', 'billing_underlay.write'])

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
beforeEach(async () => {
  await db.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',true);
    create or replace function auth.role() returns text language sql stable as $f$ select 'service_role'::text $f$`)
  await db.exec('alter role service_role bypassrls; grant usage on schema public, extensions, auth to service_role')
  await outside("update companies set status='active',is_active=true,operating_environment='test',invoice_export_target_system=null,billing_provider_environment=null,invoice_export_enabled=false,billing_automation_enabled=false where id=$1", [id(1)])
  port.failedCustomerId = null
  port.ids = []
  const database = nested()
  port.client = pgliteServiceClient(() => database)
})

const companyId = id(1)
async function activate() {
  const { readMonthlyDraftSettings, saveMonthlyDraftSettings } = await import('@/lib/billing/monthlyDraftSettings')
  const current = await readMonthlyDraftSettings(companyId, id(14))
  expect(current).toMatchObject({ enabled: false, internal: true })
  expect(await saveMonthlyDraftSettings(companyId, id(14), current!.version, true)).toEqual(true)
}

async function month() {
  const { runMonthlyBillingAutomationForCompany } = await import('@/lib/billing/monthlyAutomation')
  return runMonthlyBillingAutomationForCompany({ companyId, billingMonth: MONTH, actorUserId: id(11) })
}

async function sideEffects() {
  const tables = ['pricing_runs', 'contract_charge_ledger', 'customer_invoices', 'invoice_export_items', 'invoice_export_runs', 'invoice_export_files']
  const totals = await db.query('select ' + tables.map(name => '(select count(*) from public.' + name + ' where company_id=$1) as ' + name).join(','), [companyId])
  return totals.rows[0]
}

it('bevarar läsbart underlag, uträkning och moms utan partner, prislås, debitering eller faktura', async () => {
  const fee = { ...COMPONENTS[0], component_reference: 'invoice_fee', component_code: 'invoice_fee',
    component_type: 'invoice_fee', name: 'Fakturaavgift', amount: 29, metadata: { component_key: 'invoice_fee' } }
  await addPlace(1, 1, { components: [...COMPONENTS, fee] })
  const billingUnderlayId = await addUnderlay(1, 1, 100)
  port.ids = [billingUnderlayId]
  const before = await sideEffects()
  await activate()
  const run = await month()
  expect(run, JSON.stringify(run)).toMatchObject({ status: 'completed', prepared: 1 })
  const [draft] = run.internalDrafts!
  expect(draft).toMatchObject({
    billingUnderlayId, status: 'draft', companyId, billingMonth: MONTH, totalKwh: 100, amountExVat: 250,
    vatAmount: 62.5, amountIncVat: 312.5, invoiceFee: 0, pricingRunId: null, provider: null, sentAt: null,
  })
  expect(draft.lines.length).toBeGreaterThan(1)
  expect((await month()).internalDrafts).toEqual([draft])
  const { readInternalMonthlyDrafts } = await import('@/lib/billing/internalMonthlyDrafts')
  expect(await readInternalMonthlyDrafts(companyId, MONTH, [billingUnderlayId])).toEqual([draft])
  expect(await readInternalMonthlyDrafts(id(2), MONTH, [billingUnderlayId])).toEqual([])
  expect(await readInternalMonthlyDrafts(companyId, MONTH, [])).toEqual([])
  const { default: Panel } = await import('@/app/admin/billing/InternalMonthlyDrafts')
  const { listInvoiceReviewRows } = await import('@/lib/billing/invoiceReviewData')
  const rows = await listInvoiceReviewRows({ companyId, billingMonth: MONTH, activePath: null })
  const html = renderToStaticMarkup(await Panel({ companyId, billingMonth: MONTH, rows }))
  expect(html).toContain('Interna fakturautkast')
  expect(html).toContain('312,50')
  expect(html).toContain('62,50')
  expect(html).toContain(draft.sourceBasisHash)
  expect(html).not.toContain('Fakturaavgift')
  expect(html).not.toContain('<button')
  expect(html).not.toContain('<form')
  await outside('update billing_underlays set missing_values_count=1 where id=$1', [billingUnderlayId])
  await expect(readInternalMonthlyDrafts(companyId, MONTH, [billingUnderlayId])).rejects.toThrow()
  await outside('update billing_underlays set missing_values_count=0 where id=$1', [billingUnderlayId])
  port.failedCustomerId = id(500)
  expect(await month()).toMatchObject({ status: 'completed_with_blockers', blocked: 1, prepared: 1, internalDrafts: [draft] })
  expect(await readInternalMonthlyDrafts(companyId, MONTH, [billingUnderlayId])).toEqual([draft])
  port.failedCustomerId = id(21)
  expect((await month()).internalDrafts).toEqual([])
  expect(await readInternalMonthlyDrafts(companyId, MONTH, [billingUnderlayId])).toEqual([])
  expect(await sideEffects()).toEqual(before)
})

it('stoppar ett rättat underlag både vid visning och vid nästa körning utan att ersätta det sparade utkastet', async () => {
  await addPlace(1, 1)
  const underlayId = await addUnderlay(1, 1, 100)
  port.ids = [underlayId]
  await activate()
  const run = await month()
  const [draft] = run.internalDrafts!
  const before = await sideEffects()
  await outside(`insert into gridex_billing_source.correction_journal
    (company_id,underlay_id,previous_normalized_value_id,new_normalized_value_id,old_source_basis_hash)
    values ($1,$2,gen_random_uuid(),gen_random_uuid(),$3)`, [companyId, underlayId, draft.sourceBasisHash])
  const { readInternalMonthlyDrafts } = await import('@/lib/billing/internalMonthlyDrafts')
  await expect(readInternalMonthlyDrafts(companyId, MONTH, [underlayId])).rejects.toThrow()
  expect((await month()).status).toBe('failed')
  const previous = await db.query<{ drafts: unknown }>("select metadata->'internal_drafts' as drafts from billing_automation_runs where id=$1 and company_id=$2", [run.automationRunId, companyId])
  expect(previous.rows[0].drafts).toEqual([draft])
  expect(await sideEffects()).toEqual(before)
})
