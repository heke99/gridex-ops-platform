// r4456: SK.09, 25.28b, 25.28c. Samlingsfakturan från oräknade underlag till utfärdad faktura, med tjänstens egen kod mot riktig SQL.
import type { PGlite } from '@electric-sql/pglite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { agreement, db, id, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { lockToken, openInvoiceGates, refused } from './helpers/productionInvoice'
import { addPlace, addUnderlay, COMPONENTS, invoicingCompany, MONTH, outside, site } from './helpers/groupedInvoiceMonth'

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
vi.mock('@/lib/metering/monthlyAutopilot', () => ({ runMeteringMarketDataAutopilot: async () => ({ review: 0, stopped: 0, requested: 0, decisions: [] }) }))
vi.mock('@/lib/billing/underlayEngine', () => ({ generateBillingUnderlaysForMonth: async () => ({ results: [], priceTimelineReviewContractIds: [] }) }))
vi.mock('@/lib/production/compensationMonth', async original => ({ ...await original<object>(), prepareProductionMonth: async () => ({ receipts: [], blocked: 0 }) }))
vi.mock('@/lib/billing/brpDayReview', () => ({ reviewBrpDays: async () => ({ receipts: [], blocked: 0, missingReviewTasks: [] }) }))

vi.setConfig({ testTimeout: 120_000 })
setupSelfBillingDocuments(['20270120655501_consumer_contract_without_invoice_fee', '20270120655801_no_invoice_fee_for_any_customer',
  '20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120658101_production_offset_after_partner_credit',
  '20270120661031_once_fee_on_replacement_invoice', '20270120667001_locked_invoice_fee_stops_issue', '20270120668001_once_fee_locked_on_one_run', '20270120670001_one_charge_per_event', '20270120674001_invoice_group_prices_locked_together', '20270120676301_void_any_unsent_invoice_draft', '20270120679400_correction_task_on_finalized_underlay', '20270120680510_estimated_consumption_billing', '20270120680621_void_rejected_invoice'], ['billing_underlay.export', 'billing_underlay.write'])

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
const prepare = async (n = 1) => (await import('@/lib/billing/invoiceReviewPrepare')).prepareInvoiceDraftsForReview({
  companyId: id(n), billingMonth: MONTH, actorUserId: id(n + 10), provider: 'file_export', environment: 'production' })
const monthRun = async (n = 1) => (await import('@/lib/billing/monthlyAutomation')).runMonthlyBillingAutomationForCompany({ companyId: id(n), billingMonth: MONTH, actorUserId: id(n + 10),
  companyConfig: (await rows<{ c: never }>('select to_jsonb(c) c from public.companies c where id=$1', [id(n)]))[0].c })
const admin = () => import('@/lib/billing/consolidatedInvoiceAdmin')
const reviews = async (n = 1) => { act(n); return (await (await admin()).readConsolidatedInvoiceReviewsForAdmin({ companyId: id(n), billingMonth: MONTH, customerId: null }))! }
const runs = (n = 1) => rows<{ underlay: string; status: string; total: number }>('select billing_underlay_id underlay,status,total_ex_vat::float total from public.pricing_runs where company_id=$1 order by billing_underlay_id,created_at,id', [id(n)])
const lockedRuns = async (n = 1) => (await runs(n)).filter(row => row.status === 'locked')
const invoices = (n = 1) => rows<{ id: string; status: string; ex: number; vat: number; inc: number; pay: number | null; number: string | null }>(
  'select id,status,amount_ex_vat::float ex,vat_amount::float vat,amount_inc_vat::float inc,amount_to_pay::float pay,invoice_number number from public.customer_invoices where company_id=$1 order by created_at,id', [id(n)])
const charges = (n = 1) => rows<{ contract: string; key: string; amount: number }>('select customer_contract_id contract,component_key key,amount_ex_vat::float amount from public.contract_charge_ledger where company_id=$1 order by 1,2', [id(n)])
const twoSites = async (n = 1, components?: unknown[], area?: string) => {
  await addPlace(n, 1, { components }); await addPlace(n, 2, { area })
  return [await addUnderlay(n, 1, 100), await addUnderlay(n, 2, 200)]
}
async function approveAndIssue() {
  const { approveConsolidatedInvoiceDraftForAdmin: approve, issueConsolidatedInvoiceForAdmin: issue } = await admin()
  const [review] = await reviews()
  expect(await approve(review)).toEqual({ success: true })
  expect(await issue(review)).toMatchObject({ success: true })
}
const LOCKED_FEE = `insert into public.pricing_preview_lines(company_id,pricing_run_id,billing_underlay_id,line_type,description,amount_ex_vat) select company_id,id,billing_underlay_id,'invoice_fee','Fakturaavgift',29 from public.pricing_runs where company_id=$1 and billing_underlay_id=$2 and status='locked'`

describe('en ny samlingskund', () => {
  it('får sina priser räknade och låsta, ett utkast, attest och en utfärdad faktura', async () => {
    const [first, second] = await twoSites()
    const prepared = await prepare()
    expect(prepared, JSON.stringify(prepared)).toMatchObject({ created: 1, failed: 0, errors: [] })
    expect(await lockedRuns()).toMatchObject(expect.arrayContaining([expect.objectContaining({ underlay: first, total: 250 }), expect.objectContaining({ underlay: second, total: 350 })]))
    expect(await charges()).toMatchObject([{ key: 'start', amount: 100 }, { key: 'start', amount: 100 }])
    expect(await invoices()).toMatchObject([{ status: 'draft', ex: 600, vat: 150, inc: 750, number: null }])
    const [review] = await reviews()
    expect(review.sources).toHaveLength(2); expect(review.invoiceFeeLocked).toBeUndefined()
    await approveAndIssue()
    expect(await invoices()).toMatchObject([{ status: 'issued', inc: 750, number: 'F1-0001' }])
  })
  it('ger samma utkast och samma priser vid en omkörning och när två körningar startar samtidigt', async () => {
    await twoSites()
    const both = await Promise.allSettled([prepare(), prepare()])
    expect(both.filter(result => result.status === 'fulfilled').length).toBeGreaterThan(0)
    for (const result of both) if (result.status === 'rejected') expect(result.reason).toBeInstanceOf((await import('@/lib/billing/monthIncomplete')).MonthIncompleteError)
    const before = [await invoices(), await runs(), await charges()]
    expect(await prepare()).toMatchObject({ created: 0, alreadyPrepared: 2, failed: 0 })
    expect([await invoices(), await runs(), await charges()]).toEqual(before)
    expect(before[0]).toHaveLength(1); expect(before[1]).toHaveLength(2)
  })
  it('låser inget pris när en anläggning inte kan räknas, och blir klar när den är rättad', async () => {
    const [, second] = await twoSites(1, undefined, 'SE5')
    expect(await prepare()).toMatchObject({ created: 0, failed: 1, groupErrorCodes: ['invoice_group_price_not_locked'] })
    expect([await lockedRuns(), await charges(), await invoices()]).toEqual([[], [], []])
    await outside(`update public.contract_price_snapshots set base_price_components_snapshot=(select base_price_components_snapshot from public.contract_price_snapshots where id=$2) where id=$1`, [site(1, 2).snapshot, site(1, 1).snapshot])
    expect(await prepare()).toMatchObject({ created: 1, failed: 0 })
    expect(await lockedRuns()).toContainEqual(expect.objectContaining({ underlay: second, total: 350 }))
  })
  it('tar engångsavgiften en gång när samma avtal har två underlag i månaden', async () => {
    await addPlace(1, 1); await addPlace(1, 2, { components: [] })
    const half = '2026-01-15T23:00:00Z'
    await addUnderlay(1, 1, 100, undefined, half); await addUnderlay(1, 1, 100, half); await addUnderlay(1, 2, 200)
    const prepared = await prepare()
    expect(prepared, JSON.stringify(prepared)).toMatchObject({ created: 1, failed: 0 })
    expect(await charges()).toEqual([{ contract: site(1, 1).contract, key: 'start', amount: 100 }])
    expect(await value<number>(`select count(*)::int from public.pricing_preview_lines where company_id=$1 and line_type='start_fee'`, [id(1)])).toBe(1)
  })
  it('tar inte ut fakturaavgiften i avtalet, men behåller tilläggen', async () => {
    const fee = { ...COMPONENTS[0], component_reference: 'invoice_fee', component_code: 'invoice_fee', component_type: 'invoice_fee', name: 'Fakturaavgift', amount: 29, metadata: { component_key: 'invoice_fee' } }
    await twoSites(1, [...COMPONENTS, fee])
    expect(await prepare()).toMatchObject({ created: 1, failed: 0 })
    expect(await invoices()).toMatchObject([{ ex: 600 }])
  })
  it('får avdraget för kundens produktion', async () => {
    await twoSites(); await vat(1); await agreement(1); await statement()
    expect(await prepare()).toMatchObject({ created: 1, failed: 0, production: { planned: 1 } })
    expect(await invoices()).toMatchObject([{ inc: 750, pay: 690 }])
  })
})

describe('prislåset för gruppen', () => {
  const calculate = async (n = 1) => {
    const { calculatePricingPreviewForBillingMonth } = await import('@/lib/pricing/engine')
    const month = await calculatePricingPreviewForBillingMonth({ companyId: id(n), billingMonth: MONTH, persist: true })
    expect(month, JSON.stringify(month)).toMatchObject({ priced: 2, failed: 0 })
    return month.results.map(row => row.pricingRunId!)
  }
  const lock = (ids: string[], o: { company?: number; customer?: number; actor?: number; month?: string } = {}) =>
    value('select public.gridex_lock_invoice_group_pricing_v1($1,$2,$3,$4,$5)', [id(o.company ?? 1), id(o.customer ?? 21), o.month ?? MONTH, id(o.actor ?? 11), ids])
  it('låser allt eller inget, och bara kundens egna underlag i det egna bolaget', async () => {
    await twoSites(1); await twoSites(2)
    const own = await calculate(1), other = await calculate(2)
    expect(await refused(() => lock([own[0], other[0]]))).toBe('invoice_group_selection_changed')
    expect(await refused(() => lock(other))).toBe('invoice_group_selection_changed')
    expect(await refused(() => lock(own, { actor: 12 }))).toBe('invoice_group_price_lock_forbidden')
    expect(await refused(() => lock(own, { customer: 22 }))).toBe('invoice_group_selection_changed')
    expect(await refused(() => lock(own, { month: '2026-02' }))).toBe('invoice_group_selection_changed')
    expect(await refused(() => lock([own[0], own[0]]))).toBe('invoice_group_input_invalid')
    await db.exec('savepoint s')
    await outside(`insert into public.contract_charge_ledger(company_id,customer_contract_id,component_key,event_key,amount_ex_vat) values ($1,$2,'start','contract',100)`, [id(1), site(1, 2).contract])
    expect(await refused(() => lock(own))).toBe('once_fee_already_charged')
    expect(await lockedRuns()).toEqual([])
    await db.exec('rollback to savepoint s')
    expect(await lock(own)).toEqual({ lockedPricingRuns: 2 }); expect(await lock(own)).toEqual({ lockedPricingRuns: 2 })
    expect(await lockedRuns()).toHaveLength(2); expect(await lockedRuns(2)).toEqual([]); expect(await charges(2)).toEqual([])
  })
  it('är stängt för alla utom tjänsten', async () => {
    for (const role of ['anon', 'authenticated', 'service_role'])
      expect(await value<boolean>(`select has_function_privilege($1,'public.gridex_lock_invoice_group_pricing_v1(uuid,uuid,text,uuid,uuid[])','execute')`, [role])).toBe(role === 'service_role')
  })
})

describe('ett utkast med låst fakturaavgift', () => {
  const recalculate = async () => (await import('@/lib/pricing/engine')).calculatePricingPreviewForBillingMonth({ companyId: id(1), billingMonth: MONTH, persist: true })
  const voidDraft = async (review: { invoiceId: string; reviewHash: string }) => (await admin()).voidInvoiceFeeGroupDraftForAdmin({ ...review, reason: 'Avgiften får inte tas ut' })
  it.each([false, true])('makuleras, räknas om med engångsavgift och tillägg och blir en ny faktura (avbrutet först: %s)', async cancelled => {
    const [first, second] = await twoSites()
    await vat(1); await agreement(1); await statement(); await prepare()
    await outside(LOCKED_FEE, [id(1), first])
    let [review] = await reviews()
    expect(review).toMatchObject({ status: 'pending_review', invoiceFeeLocked: true })
    expect(await (await admin()).approveConsolidatedInvoiceDraftForAdmin(review)).toEqual({ success: false, groupError: 'invoice_fee_locked' })
    if (cancelled) {
      await value(`select public.gridex_finish_consolidated_invoice_v1($1,$2,$3,$4,'cancelled','Fel avgift')`, [id(1), review.invoiceId, id(11), review.reviewHash])
      // Avdraget för produktion släpptes, så listan har en ny kontrollsumma.
      review = (await reviews())[0]
      expect(review).toMatchObject({ status: 'cancelled', invoiceFeeLocked: true })
    }
    const text = 'Priset är redan låst och räknas inte om.'
    expect(await recalculate()).toMatchObject({ priced: 2, failed: 0, errors: [], results: [{ warnings: [text] }, { warnings: [text] }] })

    await voidDraft(review); await voidDraft(review)
    const [saved] = await rows<{ cancellation: { reason: string } | null }>('select cancellation from gridex_invoice_groups.voided_drafts where company_id=$1', [id(1)])
    expect(saved.cancellation?.reason ?? null).toBe(cancelled ? 'Fel avgift' : null)

    const month = await recalculate()
    expect(month).toMatchObject({ priced: 2, failed: 0 })
    expect(month.results.find(row => row.billingUnderlayId === first)).toMatchObject({ totalExVat: 250, warnings: expect.not.arrayContaining([text]) })
    expect(month.results.find(row => row.billingUnderlayId === second)).toMatchObject({ totalExVat: 350, warnings: [text] })
    expect(await prepare()).toMatchObject({ created: 1, failed: 0, production: { planned: 1 } })
    await approveAndIssue()
    expect(await invoices()).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'void', number: null }), expect.objectContaining({ status: 'issued', inc: 750, pay: 690, number: 'F1-0001' })]))
    // Kvittensen för engångsavgiften följer med till den nya beräkningen.
    expect(await charges()).toHaveLength(2)
    expect(await value<number>(`select count(*)::int from public.contract_charge_ledger l join public.pricing_runs r on r.id=l.pricing_run_id and r.status='locked' where l.company_id=$1`, [id(1)])).toBe(2)
  })
  it('kan inte makuleras av ett annat bolag eller när fakturan är utfärdad', async () => {
    const [first] = await twoSites()
    await prepare(); await approveAndIssue()
    const [review] = await reviews()
    await outside(LOCKED_FEE, [id(1), first])
    await expect(voidDraft(review)).rejects.toThrow('redan utfärdad')
    act(2)
    await expect(voidDraft(review)).rejects.toThrow('finns inte i valt bolag')
    expect((await charges())).toHaveLength(2)
  })
})

const recalculateMonth = async () => (await import('@/lib/pricing/engine')).calculatePricingPreviewForBillingMonth({ companyId: id(1), billingMonth: MONTH, persist: true })
const LOCKED_TEXT = 'Priset är redan låst och räknas inte om.'

describe('ett utkast utan låst avgift', () => {
  it('behåller fakturan och dess priser när utfärdandet hann före makuleringen', async () => {
    await twoSites(); await prepare()
    const [review] = await reviews()
    await approveAndIssue()
    const before = [await invoices(), await lockedRuns(), await charges()]
    await expect((await admin()).voidInvoiceFeeGroupDraftForAdmin({ ...review, reason: 'Inaktuellt utkast' })).rejects.toThrow('redan utfärdad')
    expect([await invoices(), await lockedRuns(), await charges()]).toEqual(before)
    expect(await invoices()).toMatchObject([{ id: review.invoiceId, status: 'issued', number: 'F1-0001' }])
  })
  it.each([false, true])('samlingsfakturan makuleras, räknas om och blir en enda ny faktura (avbrutet först: %s)', async cancelled => {
    await twoSites(); await vat(1); await agreement(1); await statement(); await prepare()
    let [review] = await reviews()
    if (cancelled) {
      await value(`select public.gridex_finish_consolidated_invoice_v1($1,$2,$3,$4,'cancelled','Fel uppgift')`, [id(1), review.invoiceId, id(11), review.reviewHash])
      review = (await reviews())[0]
      // Utan makulering kommer inget nytt utkast för månaden.
      expect((await prepare()).created).toBe(0)
      expect((await invoices()).filter(row => row.status !== 'void')).toHaveLength(1)
    }
    const drop = async () => (await admin()).voidInvoiceFeeGroupDraftForAdmin({ ...review, reason: 'Fel uppgift på fakturan' })
    act(2); await expect(drop()).rejects.toThrow('finns inte i valt bolag'); act(1)
    await drop(); await drop()
    expect(await lockedRuns()).toEqual([])
    const month = await recalculateMonth()
    expect(month).toMatchObject({ priced: 2, failed: 0 })
    for (const row of month.results) expect(row.warnings).not.toContain(LOCKED_TEXT)
    expect(await prepare()).toMatchObject({ created: 1, failed: 0, production: { planned: 1 } })
    expect(await prepare()).toMatchObject({ created: 0, failed: 0 })
    await approveAndIssue()
    const all = await invoices()
    expect(all).toHaveLength(2)
    expect(all).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'void', number: null }), expect.objectContaining({ status: 'issued', inc: 750, pay: 690, number: 'F1-0001' })]))
    expect(await charges()).toHaveLength(2)
    expect(await value<number>(`select count(*)::int from public.audit_logs where company_id=$1 and action='invoice_group.draft_voided'`, [id(1)])).toBe(1)
    await expect(drop()).resolves.toBeUndefined()
    expect(await invoices()).toEqual(all)
  })
})

describe('en enskild faktura', () => {
  const one = async (n = 1) => {
    await addPlace(n, 1); await outside('update public.customer_contracts set consolidated_invoice=false where company_id=$1', [id(n)])
    const underlay = await addUnderlay(n, 1, 100)
    const prepared = await prepare(n)
    expect(prepared, JSON.stringify(prepared)).toMatchObject({ created: 1, failed: 0 })
    return { underlay, invoice: (await invoices(n))[0].id }
  }
  const drop = async (invoiceId: string, reason = 'Fel uppgift på fakturan') => (await import('@/lib/billing/invoiceDraftVoid')).voidInvoiceDraftForAdmin({ invoiceId, reason })
  // Ett avslutat, avvisat försök före införandet av Capways reservationer.
  // Endast fixturen sätts upp utanför vanliga kontroller. Beslut och nästa faktura går hela vägen.
  const rejected = async (n = 1) => {
    const { invoice, underlay } = await one(n)
    const item = await value<string>('select invoice_export_item_id from public.customer_invoices where id=$1', [invoice])
    await outside(`update public.invoice_export_runs set provider='capway_aptic', status='failed'
      where id=(select export_run_id from public.invoice_export_items where id=$1)`, [item])
    await outside(`update public.invoice_export_items set status='rejected',provider='capway_aptic',attempt_count=1,
      last_attempt_at=now(),error_code='provider_rejected_payload',error_payload='{"http_status":422,"attempt_no":1}' where id=$1`, [item])
    await outside(`update public.customer_invoices set status='failed',raw_payload='{"http_status":422,"error_code":"provider_rejected_payload"}' where id=$1`, [invoice])
    await outside(`update public.billing_export_run_items set status='ready_for_retry',export_status='failed' where id=$1`, [item])
    await outside(`insert into public.invoice_export_attempts(company_id,invoice_export_item_id,export_run_id,attempt_no,idempotency_key,
        request_hash,http_status,outcome,error_code,started_at,finished_at)
      select company_id,id,export_run_id,1,idempotency_key,repeat('a',64),422,status,error_code,last_attempt_at,now()
      from public.invoice_export_items where id=$1`, [item])
    return { invoice, underlay, item }
  }
  const resolve = async (invoiceId: string, itemId: string) => (await import('@/lib/billing/invoiceDraftVoid')).voidInvoiceDraftForAdmin({
    invoiceId, reason: 'Partnern bekräftade avvisningen', rejection: { itemId, partnerChecked: true },
  })
  it('nekar fel bolag, fel post, obekräftat beslut, dubbla försök och varje tecken på möjlig leverans', async () => {
    const { invoice, item } = await rejected()
    const other = await rejected(2)
    const snapshot = async () => [await invoices(), await invoices(2), await runs(), await runs(2),
      await rows('select id,status from public.invoice_export_items order by id')]
    const before = await snapshot()
    act(2)
    expect(await resolve(invoice, item)).toBe('invoice_draft_void_not_found')
    act(1)
    expect(await resolve(invoice, other.item)).toBe('invoice_draft_void_not_found')
    const client = port.client as ReturnType<typeof pgliteServiceClient>
    const args = { p_company_id: id(1), p_actor_user_id: id(11), p_invoice_id: invoice, p_item_id: item,
      p_partner_checked: true, p_reason: 'Bekräftat av partnern' }
    for (const [change, message] of [
      [{ p_partner_checked: false }, 'invoice_rejection_confirmation_required'],
      [{ p_partner_checked: null }, 'invoice_rejection_confirmation_required'],
      [{ p_actor_user_id: id(12) }, 'invoice_draft_void_forbidden'],
      [{ p_reason: '   ' }, 'invoice_draft_void_input_invalid'],
    ] as const) {
      expect(await client.rpc('gridex_void_rejected_invoice_v1', { ...args, ...change })).toMatchObject({ error: { message } })
    }
    const blocked = async (sql: string) => {
      await db.exec('savepoint uncertain')
      await outside(sql, [item])
      expect(await resolve(invoice, item), sql).toBe('invoice_rejection_unconfirmed')
      await db.exec('rollback to savepoint uncertain')
    }
    for (const change of ['provider_delivery_uncertain=true', 'provider_confirmed_at=now()', "provider_invoice_guid='PROV'",
      "response_payload='{\"purchase\":true}'", "status='needs_review'", "status='sent'", 'attempt_count=2']) {
      await blocked(`update public.invoice_export_items set ${change} where id=$1`)
    }
    await blocked(`insert into public.domain_events(company_id,event_type,aggregate_type,aggregate_id,source,idempotency_key,payload)
      select company_id,'invoice.sent','invoice_export_item',id::text,'prov',id::text,'{}' from public.invoice_export_items where id=$1`)
    await blocked('delete from public.invoice_export_attempts where invoice_export_item_id=$1')
    await blocked('update public.invoice_export_attempts set http_status=409 where invoice_export_item_id=$1')
    await blocked(`insert into public.invoice_export_attempts(company_id,invoice_export_item_id,attempt_no,outcome)
      select company_id,id,2,'failed_retryable' from public.invoice_export_items where id=$1`)
    await blocked("update public.billing_export_run_items set partner_result_type='accepted' where id=$1")
    await blocked(`insert into gridex_capway_dispatch.entries(company_id,item_id,phase,lease_token,actor_id,request_hash,provider_key)
      select company_id,id,'create',gen_random_uuid(),gen_random_uuid(),repeat('a',64),idempotency_key from public.invoice_export_items where id=$1`)
    expect(await snapshot()).toEqual(before)
    expect(await rows("select id from public.audit_logs where action='customer_invoice.rejection_voided'")).toEqual([])
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const privilege = (signature: string) => value<boolean>("select has_function_privilege($1,$2,'execute')", [role, signature])
      expect(await privilege('public.gridex_void_rejected_invoice_v1(uuid,uuid,uuid,text,uuid,boolean)')).toBe(role === 'service_role')
      expect(await privilege('gridex_billing_source.void_rejected_invoice_v1(uuid,uuid,uuid,text,uuid)')).toBe(false)
      expect(await privilege('gridex_billing_source.void_rejected_draft_v1(public.customer_invoices,public.billing_underlays,uuid,text,text,uuid,timestamptz)')).toBe(false)
    }
  })
  it('frigör ett bekräftat avslag en gång och behåller avslaget när ett enda nytt utkast skapas', async () => {
    const client = port.client as ReturnType<typeof pgliteServiceClient>
    const calls = vi.spyOn(client, 'rpc')
    const { invoice, item } = await rejected()
    const call = calls.mock.calls.find(([name]) => name === 'gridex_create_invoice_review_draft_v1')
    calls.mockRestore()
    if (!call?.[1]) throw new Error('Provets fakturautkast saknas')
    // En ny körningsnyckel via den andra fakturavägen får inte gå runt beslutet.
    const request = call[1]
    const second = { ...request, p_run: { ...request.p_run as object, id: id(9843), idempotency_key: 'annat-försök' } }
    expect(await client.rpc(call[0], second)).toMatchObject({ error: { code: '23514', message: 'invoice_export_underlay_already_used' } })
    expect(await prepare()).toMatchObject({ created: 0 })
    expect(await drop(invoice)).toBe('invoice_draft_void_not_draft')
    expect(await resolve(invoice, item)).toBe('voided')
    expect(await resolve(invoice, item)).toBe('voided')
    expect(await lockedRuns()).toEqual([])
    expect(await rows(`select i.status,a.outcome,a.http_status,r.export_status from public.invoice_export_items i
      join public.invoice_export_attempts a on a.invoice_export_item_id=i.id
      join public.billing_export_run_items r on r.id=i.id where i.id=$1`, [item]))
      .toEqual([{ status: 'cancelled', outcome: 'rejected', http_status: 422, export_status: 'blocked' }])
    expect(await rows(`select actor_user_id,metadata->>'invoiceExportItemId' item from public.audit_logs
      where company_id=$1 and action='customer_invoice.rejection_voided'`, [id(1)])).toEqual([{ actor_user_id: id(11), item }])
    expect(await recalculateMonth()).toMatchObject({ priced: 1, failed: 0 })
    expect(await prepare()).toMatchObject({ created: 1, failed: 0 })
    expect(await prepare()).toMatchObject({ created: 0, alreadyPrepared: 1 })
    expect((await invoices()).filter(row => row.status !== 'void')).toMatchObject([{ status: 'draft' }])
    expect(await charges()).toHaveLength(1)
    expect(await refused(() => db.query(`update public.customer_invoices set status='draft' where id=$1`, [invoice]))).toBe('void_invoice_is_final')
  })
  it.each([false, true])('makuleras, räknas om och blir ett enda nytt utkast (låst avgift: %s)', async fee => {
    const { underlay, invoice } = await one()
    if (fee) await outside(LOCKED_FEE, [id(1), underlay])
    expect(await prepare()).toMatchObject({ created: 0, alreadyPrepared: 1 })
    expect(await drop(invoice)).toBe('voided'); expect(await drop(invoice)).toBe('voided')
    expect(await lockedRuns()).toEqual([])
    const month = await recalculateMonth()
    expect(month).toMatchObject({ priced: 1, failed: 0, results: [{ totalExVat: 250, warnings: expect.not.arrayContaining([LOCKED_TEXT]) }] })
    expect(await prepare()).toMatchObject({ created: 1, failed: 0 })
    expect(await prepare()).toMatchObject({ created: 0, alreadyPrepared: 1 })
    const all = await invoices()
    expect(all).toHaveLength(2)
    expect(all).toEqual(expect.arrayContaining([expect.objectContaining({ id: invoice, status: 'void' }), expect.objectContaining({ status: 'draft', ex: 250, vat: 62.5, inc: 312.5 })]))
    expect(await charges()).toHaveLength(1)
    expect(await rows(`select status from public.invoice_export_items where company_id=$1 and status<>'cancelled'`, [id(1)])).toEqual([{ status: 'pending' }])
    expect(await value<number>(`select count(*)::int from public.audit_logs where company_id=$1 and action='customer_invoice.draft_voided' and actor_user_id=$2`, [id(1), id(11)])).toBe(1)
    // Det makulerade utkastet kan aldrig bli en faktura igen.
    expect(await refused(() => db.query(`update public.customer_invoices set status='draft' where id=$1`, [invoice]))).toBe('void_invoice_is_final')
  })
  it('låser exportkön och lämnar inget att köa efter makuleringen', async () => {
    const { invoice, underlay } = await one()
    const run = await value<string>('select billing_export_run_id from public.billing_export_run_items where company_id=$1 and billing_underlay_id=$2', [id(1), underlay])
    const holdsQueue = () => value<boolean>(`select exists(select from pg_locks l
      where l.granted and l.locktype='advisory' and l.objsubid=1
      and (l.classid::bigint << 32 | l.objid::bigint) = hashtextextended($1,0))`, [id(1) + ':' + run + ':queue'])
    expect(await holdsQueue()).toBe(false)
    expect(await drop(invoice)).toBe('voided')
    expect(await holdsQueue()).toBe(true)
    expect(await value('select public.gridex_queue_billing_export_run($1,$2,$3)', [id(1), run, id(11)])).toMatchObject({ queued: 0, blocked: 1 })
    expect(await rows('select id from public.partner_exports where billing_underlay_id=$1', [underlay])).toEqual([])
  })
  it('visar även vid upprepad makulering att en annan export håller kvar priset', async () => {
    const { invoice, underlay } = await one()
    const otherRun = id(6789)
    await outside(`insert into public.billing_export_runs(id, company_id, period_month, rows_total)
      values ($1,$2,$3,1)`, [otherRun, id(1), MONTH])
    await outside(`insert into public.billing_export_run_items(company_id, billing_export_run_id, billing_underlay_id, contract_id, customer_id, status, readiness_status)
      values ($1,$2,$3,$4,$5,'ready','ready')`, [id(1), otherRun, underlay, site(1, 1).contract, id(21)])
    const before = await lockedRuns()
    expect(before).toHaveLength(1)
    expect(await drop(invoice)).toBe('voided_still_held')
    expect(await drop(invoice)).toBe('voided_still_held')
    expect(await lockedRuns()).toEqual(before)
    expect(await rows('select status from public.billing_export_run_items where company_id=$1 and billing_underlay_id=$2 order by status', [id(1), underlay]))
      .toEqual([{ status: 'blocked' }, { status: 'ready' }])
    expect(await value(`select count(*)::int from public.audit_logs where company_id=$1 and action='customer_invoice.draft_voided'`, [id(1)])).toBe(1)
  })
  it('backar hela makuleringen när priset är upptaget och klarar ett nytt försök', async () => {
    await vat(1); await agreement(1); await statement()
    const { invoice } = await one()
    const before = [await invoices(), await lockedRuns(), await charges()]
    // PGlite har en session. Simulera samma låsfel som PostgreSQL ger när en annan skrivare håller priset.
    await db.exec(`create function pg_temp.price_busy() returns trigger language plpgsql as $$
      begin raise lock_not_available; end $$;
      create trigger price_busy before update of status on public.pricing_runs
      for each row when (old.status='locked' and new.status='superseded') execute function pg_temp.price_busy()`)
    expect(await drop(invoice)).toBe('invoice_correction_source_busy')
    expect([await invoices(), await lockedRuns(), await charges()]).toEqual(before)
    expect(await rows('select status from public.invoice_export_items where company_id=$1', [id(1)])).toEqual([{ status: 'pending' }])
    expect(await rows(`select id from public.audit_logs where company_id=$1 and action='customer_invoice.draft_voided'`, [id(1)])).toEqual([])
    await db.exec('drop trigger price_busy on public.pricing_runs')
    expect(await drop(invoice)).toBe('voided')
    expect(await lockedRuns()).toEqual([])
  })
  it('nekar den tidigare prisberäkningen även när samma anrop görs om efter makuleringen', async () => {
    const client = port.client as ReturnType<typeof pgliteServiceClient>
    const calls = vi.spyOn(client, 'rpc')
    const { invoice } = await one()
    const [call] = calls.mock.calls.filter(([name]) => name === 'gridex_create_invoice_review_draft_v1')
    calls.mockRestore()
    expect(call?.[1]).toBeDefined()
    expect(await drop(invoice)).toBe('voided')
    expect(await client.rpc(...call)).toMatchObject({ error: { code: '55000', message: 'proof_locked_run_not_current' } })
    expect(await invoices()).toMatchObject([{ id: invoice, status: 'void' }])
    expect(await lockedRuns()).toEqual([])
  })
  it('för över överskott från produktion bara en gång när ett nollutkast räknas om', async () => {
    await vat(1); await agreement(1); await statement()
    await addPlace(1, 1, { components: [] })
    await outside('update public.customer_contracts set consolidated_invoice=false where company_id=$1', [id(1)])
    await addUnderlay(1, 1, 8)
    const offsets = () => rows(`select invoice_id, applied_ore::int, carry_out_ore::int from gridex_production_settings.invoice_offsets where company_id=$1`, [id(1)])
    expect(await prepare()).toMatchObject({ created: 1, failed: 0 })
    const [first] = await invoices()
    expect(first).toMatchObject({ status: 'draft', inc: 10, pay: 0 })
    expect(await offsets()).toEqual([{ invoice_id: first.id, applied_ore: 1000, carry_out_ore: 5000 }])
    expect(await drop(first.id)).toBe('voided')
    expect(await drop(first.id)).toBe('voided')
    expect(await offsets()).toEqual([])
    expect(await recalculateMonth()).toMatchObject({ priced: 1, failed: 0 })
    expect(await prepare()).toMatchObject({ created: 1, failed: 0 })
    const active = (await invoices()).filter(row => row.status !== 'void')
    expect(active).toMatchObject([{ status: 'draft', inc: 10, pay: 0 }])
    expect(await offsets()).toEqual([{ invoice_id: active[0].id, applied_ore: 1000, carry_out_ore: 5000 }])
  })
  it('släpper avdraget för produktion en gång, och det räknas in i nästa utkast', async () => {
    await vat(1); await agreement(1); await statement()
    const { invoice } = await one()
    expect((await invoices()).map(row => [row.inc, row.pay])).toEqual([[312.5, 252.5]])
    expect(await drop(invoice)).toBe('voided'); expect(await drop(invoice)).toBe('voided')
    expect(await recalculateMonth()).toMatchObject({ priced: 1, failed: 0 })
    expect(await prepare()).toMatchObject({ created: 1, failed: 0, production: { planned: 1 } })
    expect((await invoices()).filter(row => row.status !== 'void').map(row => [row.inc, row.pay])).toEqual([[312.5, 252.5]])
  })
  it('makuleras inte av ett annat bolag, utan skäl, i en låst period eller när den kan ha skickats', async () => {
    const { invoice } = await one(1); await one(2)
    const before = [await invoices(), await runs(), await invoices(2), await runs(2)]
    act(2); expect(await drop(invoice)).toBe('invoice_draft_void_not_found'); act(1)
    expect(await drop(invoice, 'nej')).toBe('invoice_draft_void_input_invalid')
    const attempt = async (sql: string, code: string) => {
      await db.exec('savepoint refusal'); await outside(sql, [invoice])
      expect(await drop(invoice)).toBe(code)
      await db.exec('rollback to savepoint refusal')
    }
    await attempt(`update public.invoice_export_items set attempt_count=1 where id=(select invoice_export_item_id from public.customer_invoices where id=$1)`, 'corrected_draft_already_sent')
    await attempt(`update public.invoice_export_items set provider_delivery_uncertain=true where id=(select invoice_export_item_id from public.customer_invoices where id=$1)`, 'corrected_draft_already_sent')
    await attempt(`update public.customer_invoices set status='issued',issued_at=now(),invoice_number='X1' where id=$1`, 'invoice_draft_void_not_draft')
    await attempt(`insert into public.billing_period_locks(company_id,billing_year,billing_month,status) select company_id,2026,1,'locked' from public.customer_invoices where id=$1`, 'invoice_group_issue_period_locked')
    expect([await invoices(), await runs(), await invoices(2), await runs(2)]).toEqual(before)
  })
  it('är stängd för alla utom tjänsten', async () => {
    for (const role of ['anon', 'authenticated', 'service_role'])
      expect(await value<boolean>(`select has_function_privilege($1,'public.gridex_void_invoice_draft_v1(uuid,uuid,uuid,text)','execute')`, [role])).toBe(role === 'service_role')
  })
})

describe('månadskörningen', () => {
  it('skapar samlingsfakturan i det egna bolaget och rör inte det andra', async () => {
    await twoSites(1); await twoSites(2)
    const before = [await runs(2), await invoices(2), await charges(2)]
    const result = await monthRun(1)
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'completed', prepared: 1, failed: 0 })
    expect([await runs(2), await invoices(2), await charges(2)]).toEqual(before)
    expect(await monthRun(2)).toMatchObject({ status: 'completed', prepared: 1, failed: 0 })
    expect(await invoices(1)).toMatchObject([{ status: 'draft', inc: 750 }]); expect(await invoices(2)).toMatchObject([{ status: 'draft', inc: 750 }])
    expect(await monthRun(1)).toMatchObject({ prepared: 0, failed: 0 })
    expect(await invoices(1)).toHaveLength(1)
  })
})
