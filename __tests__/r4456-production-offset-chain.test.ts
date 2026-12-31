// r4456: PB.07, PF.01, PF.15, PF.16, PF.17, NY.65
// Hela kedjan med tjänstens egen kod mot riktig SQL och avdraget på, som i driften.
import type { PGlite } from '@electric-sql/pglite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { agreement, db, id, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { balance, invoiceDraft, invoiceId, itemId, ledger, lockToken, openInvoiceGates, ownInvoiceSeries } from './helpers/productionInvoice'

const service = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: new Proxy({}, { get: (_t, key) => (service.client as Record<string | symbol, unknown>)[key] }), renewMonthlyBillingLease: async () => true }))
vi.mock('@/lib/integrations/billing/capway/client', () => ({ CapwayApticClient: class { createInvoices = async () => { throw new Error('partner_reached') } } }))
// Månadskörningens övriga steg har egna prov.
const month = vi.hoisted(() => ({ prepared: [] as string[], blocked: 0 }))
vi.mock('@/lib/production/compensationMonth', async original => ({ ...await original<typeof import('@/lib/production/compensationMonth')>(),
  prepareProductionMonth: async (input: { billingMonth: string }) => { month.prepared.push(input.billingMonth); return { receipts: [], blocked: month.blocked } } }))
vi.mock('@/lib/metering/monthlyAutopilot', () => ({ runMeteringMarketDataAutopilot: async () => ({ review: 0, stopped: 0, requested: 0, decisions: [] }) }))
vi.mock('@/lib/billing/underlayEngine', () => ({ generateBillingUnderlaysForMonth: async () => ({ results: [], priceTimelineReviewContractIds: [] }) }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))

vi.setConfig({ testTimeout: 90_000 })
setupSelfBillingDocuments(['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement'], ['billing_underlay.export'])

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
  await openInvoiceGates()
  // Beredningen tar sina egna lås.
  await db.query('delete from public.automation_locks where lock_token=$1', [lockToken])
  await db.exec('alter role service_role bypassrls; grant usage on schema public, extensions, auth to service_role')
  const database = nested()
  service.client = pgliteServiceClient(() => database)
  month.prepared = []; month.blocked = 0
  await db.exec(`update public.companies set status='active',is_active=true,invoice_export_enabled=true where id in ('${id(1)}','${id(2)}')`)
  await db.exec(`update public.customers set customer_type='private'`)
})

const production = async (n = 1) => { await vat(n); await agreement(n); await statement(n) }
async function draft(d: { n?: number; k?: number; amount: number; month?: string }) {
  const { n = 1, k = 0, amount } = d
  await invoiceDraft({ provider: 'nordfin', ...d })
  await db.exec('set session_replication_role=replica')
  await db.query(`insert into public.pricing_preview_lines(company_id,pricing_run_id,line_type,description,quantity,unit,unit_price_ex_vat,amount_ex_vat,vat_rate,vat_amount,amount_inc_vat,sort_order)
    values ($1,$2,'energy','Elförbrukning',100,'kWh',$3,$4,0.25,$5,$6,1)`, [id(n), id(n * 1000 + k + 301), amount * 0.008, amount * 0.8, amount * 0.2, amount])
  await db.query(`update public.customer_invoices set calculation_snapshot='{"schema":"gridex_invoice_calculation_v1"}' where id=$1`, [invoiceId(n, k)])
  await db.query(`insert into public.billing_export_run_items(id,company_id,billing_export_run_id,customer_id,billing_underlay_id,status,invoice_email,invoice_address_snapshot) values ($1,$2,$1,$3,$4,'ready','kund@example.com',$5)`,
    [itemId(n, k), id(n), id(n + 20), id(n * 1000 + k + 201), JSON.stringify({ recipient: 'Syntetisk kund', email: 'kund@example.com', street: 'Testvägen 2', postal_code: '22222', city: 'Teststad', country: 'SE' })])
  await db.query(`insert into public.company_email_settings(company_id,sender_name,sender_email,sender_mode,verification_status,is_active,verified_at) select $1,'Bolag','faktura@example.com','verified_domain','verified',true,now()
    where not exists (select from public.company_email_settings where company_id=$1)`, [id(n)])
  await db.exec('set session_replication_role=origin')
  await ownInvoiceSeries(n)
}
const prepare = async (billingMonth = '2026-01', n = 1) => (await import('@/lib/billing/invoiceReviewPrepare')).prepareInvoiceDraftsForReview({ companyId: id(n), billingMonth, actorUserId: id(n + 10) })
async function approve(billingMonth = '2026-01', n = 1) {
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  const { approveAndSendReadyInvoicesForMonth } = await import('@/lib/billing/invoiceApprovedDispatch')
  const selection = await readInvoiceApprovalSelection({ companyId: id(n), billingMonth, provider: 'nordfin', environment: 'production' })
  return approveAndSendReadyInvoicesForMonth({ companyId: id(n), billingMonth, actorUserId: id(n + 10), reviewedSelectionSha256: selection.sha256 })
}
const row = async (n = 1, k = 0) => (await db.query<{ status: string; ex: number; vat: number; inc: number; pay: number | null; due: string | null }>(
  'select status,amount_ex_vat::float ex,vat_amount::float vat,amount_inc_vat::float inc,amount_to_pay::float pay,due_date::text due from public.customer_invoices where id=$1', [invoiceId(n, k)])).rows[0]
const mails = () => value<number>('select count(*)::int from public.tenant_email_outbox')
const documents = (n = 1) => value<number>('select count(*)::int from gridex_production_settings.self_billing_documents where company_id=$1', [id(n)])
const issue = (n = 1, k = 0) => db.query(`update public.customer_invoices set status='issued',issued_at=now(),invoice_number='F-9' where id=$1`, [invoiceId(n, k)])

describe('from the prepared month to the approved invoice', () => {
  it('is on by default, and deducts when the month is prepared; nothing is sent or booked before the approval', async () => {
    const { productionOffsetEnabled } = await import('@/lib/production/invoiceOffset')
    expect(productionOffsetEnabled()).toBe(true)
    await production(); await draft({ amount: 1000 })
    expect(await prepare()).toMatchObject({ blocked: 0, failed: 0, production: { planned: 1, failed: 0, waiting: 0, withoutInvoice: 0 } })
    expect(await row()).toMatchObject({ status: 'draft', ex: 800, vat: 200, inc: 1000, pay: 940 })
    expect(await ledger()).toEqual([]); expect(await documents()).toBe(0); expect(await mails()).toBe(0)
    expect(await approve()).toMatchObject({ approved: 1, failed: 0 })
    expect(await ledger()).toEqual([['credited', 6000], ['applied', -6000]]); expect(await documents()).toBe(1)
    expect(await row()).toMatchObject({ ex: 800, vat: 200, inc: 1000, pay: 940 })
  })
  it('0 kr this month, the rest on the next invoice', async () => {
    await production(); await draft({ amount: 40 }); await prepare()
    expect(await approve()).toMatchObject({ approved: 1, sent: 1, failed: 0 })
    expect(await row()).toMatchObject({ status: 'paid', inc: 40, pay: 0, due: null }); expect(await balance()).toBe(2000); expect(await mails()).toBe(1)
    await draft({ k: 1, amount: 500, month: '2026-02' })
    expect(await prepare('2026-02')).toMatchObject({ production: { planned: 1 } })
    expect(await approve('2026-02')).toMatchObject({ approved: 1, failed: 0 })
    expect(await row(1, 1)).toMatchObject({ inc: 500, pay: 480 }); expect(await balance()).toBe(0); expect(await mails()).toBe(1)
  })
  it('a correction after the invoice only moves the difference, and a credited invoice gives the money back', async () => {
    await production(); await draft({ amount: 1000 }); await prepare(); await approve()
    await db.exec('set session_replication_role=replica')
    await db.query('update public.normalized_metering_values set quantity_kwh=quantity_kwh/2,updated_at=clock_timestamp() where company_id=$1', [id(1)])
    await db.exec('set session_replication_role=origin')
    await statement(1); await draft({ k: 1, amount: 500, month: '2026-02' }); await prepare('2026-02')
    const corrected = await row(1, 1)
    expect(corrected.pay).toBeGreaterThan(500); expect(await row()).toMatchObject({ inc: 1000, pay: 940 })
    expect(await approve('2026-02')).toMatchObject({ approved: 1, failed: 0 })
    const moved = (await ledger()).reduce((sum, [, amount]) => sum + Number(amount), 0)
    expect(moved).toBe(0); expect(await documents()).toBe(2)
    await db.exec('alter table gridex_invoice_groups.single_credit_notes enable always trigger production_credited_invoice; set session_replication_role=replica')
    await db.query(`insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
      values ($1,$2,'F-1','KR-000001','full','KR-000001',$3,'Fel','SEK',-800,-200,-1000,$4)`, [id(1), invoiceId(1), 'e'.repeat(64), id(11)])
    await db.exec('set session_replication_role=origin')
    expect(await balance()).toBe(6000)
  })
  it('a double click approves, books and mails once; a repeated preparation changes nothing', async () => {
    await production(); await draft({ amount: 40 })
    await prepare(); await prepare()
    const results = await Promise.allSettled([approve(), approve()])
    expect(results.some(r => r.status === 'fulfilled')).toBe(true)
    await prepare()
    expect((await ledger()).map(([kind]) => kind)).toEqual(['credited', 'applied']); expect(await documents()).toBe(1); expect(await mails()).toBe(1); expect(await balance()).toBe(2000)
  })
  it('two companies: the other company and a customer without production are exactly as before', async () => {
    await production(1); await draft({ amount: 1000 }); await draft({ n: 2, amount: 1000 })
    const before = await value<string>('select to_jsonb(i)::text from public.customer_invoices i where id=$1', [invoiceId(2)])
    expect(await prepare('2026-01', 1)).toMatchObject({ production: { planned: 1 } })
    expect(await prepare('2026-01', 2)).toMatchObject({ blocked: 0, production: { planned: 0, failed: 0, waiting: 0, withoutInvoice: 0 } })
    expect(await value<string>('select to_jsonb(i)::text from public.customer_invoices i where id=$1', [invoiceId(2)])).toBe(before)
    expect(await ledger(2)).toEqual([]); await approve('2026-01', 1); expect((await row(2)).status).toBe('draft')
  })
  it('counts a plan that failed as a stop', async () => {
    await production(); await draft({ amount: 1000 })
    await db.exec(`create or replace function gridex_production_settings.plan_customer_v1(p_company_id uuid,p_customer_id uuid,p_billing_month text,p_actor_user_id uuid) returns jsonb language plpgsql as $f$ begin raise exception 'broken'; end $f$`)
    expect(await prepare()).toMatchObject({ blocked: 1, production: { planned: 0, failed: 1 } })
    expect(await approve()).toMatchObject({ approved: 0, failed: 1 })
  })
})

describe('what the customer, the company and the partner see', () => {
  const customer = (n = 1) => ({ companyId: id(n), customerId: id(n + 20) }) as never
  it('the customer sees the amount to pay in the API; another company sees nothing', async () => {
    await production(); await draft({ amount: 1000 }); await prepare(); await approve(); await issue()
    const { listPortalInvoices } = await import('@/lib/customer-portal/apiData')
    const { publicPortalInvoice } = await import('@/lib/customer-portal/publicDto')
    const own = await listPortalInvoices(customer())
    expect(publicPortalInvoice(id(1), own[0])).toMatchObject({ amount_inc_vat: 1000, amount_to_pay: 940, remaining_amount: 940, credited_amount: 0 })
    expect(await listPortalInvoices(customer(2))).toEqual([])
    const { listPortalInvoiceHistory } = await import('@/lib/customer-portal/invoiceHistory')
    const page = await listPortalInvoiceHistory({ companyId: id(1), customerIds: [id(21)] } as never)
    expect(page.invoices[0]).toMatchObject({ amount_inc_vat: 1000, amount_to_pay: 940 })
  })
  it('shows production, fee and what is saved in the section on the page', async () => {
    await production(); await draft({ amount: 40 }); await prepare(); await approve()
    const { readProductionOffsets } = await import('@/lib/production/invoiceOffset')
    const { default: Section } = await import('@/components/production/ProductionInvoiceSection')
    const html = renderToStaticMarkup(createElement(Section, { offset: (await readProductionOffsets(id(1), [invoiceId(1)])).get(invoiceId(1))! }))
    for (const part of ['Produktion', '40,00', '-60,00', '20,00', 'P-001-1', 'jälvfakturering', 'Att betala: 0,00 kr']) expect(html.replace(/\u00a0/g, ' ').replace(/−/g, '-')).toContain(part)
    await expect(readProductionOffsets(id(2), [invoiceId(1)])).rejects.toThrow('production_offset_missing')
  })
  it('the whole invoice with nothing to pay can be opened by its own company only', async () => {
    await production(); await draft({ amount: 40 }); await prepare(); await approve()
    const { settledInvoiceIdForItem, settledInvoiceResponse } = await import('@/lib/billing/settledInvoicePage')
    expect(await settledInvoiceIdForItem(id(1), itemId(1))).toBe(invoiceId(1)); expect(await settledInvoiceIdForItem(id(2), itemId(1))).toBeNull()
    const own = await settledInvoiceResponse(id(1), invoiceId(1))
    expect(own.status).toBe(200); expect(own.headers.get('cache-control')).toBe('private, no-store'); expect(await own.text()).toContain('Att betala: 0,00 kr')
    for (const response of [await settledInvoiceResponse(id(2), invoiceId(1)), await settledInvoiceResponse(null, invoiceId(1)), await settledInvoiceResponse(id(1), 'x')]) expect(response.status).toBe(404)
  })
  it('the partner reports the amount to pay, and the amount before the deduction goes to review', async () => {
    await production(); await draft({ amount: 1000 }); await prepare(); await approve(); await issue()
    await db.exec('set session_replication_role=replica')
    await db.query(`update public.invoice_export_items set status='sent',provider_invoice_guid='guid-1',customer_contract_id=$2 where id=$1`, [itemId(1), id(70001)])
    await db.query(`insert into public.customer_contracts(id,company_id,customer_id,contract_type,contract_name) values ($1,$2,$3,'fixed','Elavtal')`, [id(70001), id(1), id(21)])
    await db.query('update public.billing_underlays set customer_contract_id=$2,contract_id=$2 where id=$1', [id(1201), id(70001)])
    await db.query('update public.customer_invoices set customer_contract_id=$2,contract_id=$2 where id=$1', [invoiceId(1), id(70001)])
    for (const [k, amount] of [[1, 1000], [2, 940]]) await db.query(`insert into public.invoice_provider_events(id,company_id,provider,environment,provider_invoice_guid,event_type,payload,matched_invoice_export_item_id,received_at,idempotency_hash)
      values ($1,$2,'nordfin','production','guid-1','invoice.paid',$3,$4,now()+$5*interval '1 second',$1::uuid::text)`, [id(880000 + k), id(1), JSON.stringify({ total_amount: amount, currency: 'SEK' }), itemId(1), k])
    await db.exec('set session_replication_role=origin')
    const { processPendingInvoiceProviderEvents } = await import('@/lib/billing/providerEventProcessor')
    const { results } = await processPendingInvoiceProviderEvents({ companyId: id(1) })
    expect(results.find(r => r.eventId === id(880001))).toMatchObject({ outcome: 'needs_review', reason: 'provider_amount_or_currency_mismatch' })
    expect(results.find(r => r.eventId === id(880002))).toEqual({ eventId: id(880002), outcome: 'processed' }); expect((await row()).status).toBe('paid')
  })
  it('an invoice with an amount to pay is not served as settled', async () => {
    await production(); await draft({ amount: 1000 }); await prepare(); await approve()
    const { settledInvoiceResponse } = await import('@/lib/billing/settledInvoicePage')
    expect((await settledInvoiceResponse(id(1), invoiceId(1))).status).toBe(404)
  })
})

describe('the monthly run', () => {
  const run = async () => (await import('@/lib/billing/monthlyAutomation')).runMonthlyBillingAutomationForCompany({ companyId: id(1), billingMonth: '2026-03', actorUserId: id(11),
    companyConfig: (await db.query<Record<string, unknown>>(`select to_jsonb(c)||'{"billing_automation_enabled":true}' c from public.companies c where id=$1`, [id(1)])).rows[0].c as never })
  it('recalculates older months with changed values, and only them', async () => {
    await db.exec('set session_replication_role=replica')
    await db.query(`update public.companies set billing_automation_enabled=true,invoice_export_target_system='file_export',billing_provider_environment='production' where id=$1`, [id(1)])
    await db.exec('set session_replication_role=origin')
    expect((await run()).status).toMatch(/^completed/); expect(month.prepared).toContain('2026-01')
    expect(month.prepared.filter(m => m > '2026-03')).toEqual([])
  })
})
