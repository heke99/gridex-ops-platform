// r4456: PB.02, PB.05, PB.07, PB.11, PB.12, PB.13, NY.64, NY.65, PF.15, PF.16, PF.18
// Fliken Produktion, kundkortet och Mina sidor. De riktiga sidorna och handlingarna körs mot en låtsad databas.
// Databasens egna spärrar provas i r4456-production-company-money.test.ts.
import React from 'react'
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const A = '31000000-0000-4000-8000-000000000001', B = '31000000-0000-4000-8000-000000000002', CUSTOMER = '32000000-0000-4000-8000-000000000001'
const io = vi.hoisted(() => ({ calls: [] as Array<[string, Record<string, unknown>]>, answers: {} as Record<string, unknown>, company: null as string | null, denied: false, write: true, protectedCustomer: false }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) }, notFound: () => { throw new Error('notFound') }, unstable_rethrow: () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Record<string, unknown>) => {
  io.calls.push([name, args])
  const answer = io.answers[name]
  if (answer instanceof Error) return { data: null, error: { message: answer.message } }
  return { data: typeof answer === 'function' ? answer(args) : answer ?? null, error: null }
} } }))
vi.mock('@/lib/email/communicationLogs', () => ({ findCommunicationLogByIdempotencyKey: async () => null, createCommunicationLog: async () => { throw new Error('inget mejl här') } }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentOperationalAction: async () => io.write }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => { if (io.denied) throw new Error('nekad'); return { userId: 'actor' } } }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requireAnyPermissionServer: async () => ({ userId: 'actor', email: null }), requirePermissionServer: async () => { if (io.denied) throw new Error('nekad'); return { userId: 'actor' } } }))
vi.mock('@/lib/customers/protectedCustomerMask', () => ({ withProtectedCustomerMask: (run: unknown) => run }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: io.company }) }))
vi.mock('@/lib/tenant/governance', () => ({ getCompanyById: async (id: string) => ({ id, name: 'Elbolaget' }), requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: async (_: string, company: string) => { if (company !== io.company) throw new Error('fel bolag'); return company } }))
vi.mock('@/lib/customers/protectedIdentity', () => ({ protectedCustomerAccess: async () => io.protectedCustomer ? 'denied' : 'none', RESTRICTED_CUSTOMER_MESSAGE: 'Skyddad kund' }))
vi.mock('@/app/admin/customers/[id]/profile-actions.part-1', () => {
  class CustomerActionError extends Error { constructor(readonly code: string, message: string) { super(message) } }
  return { CustomerActionError, getActorUserId: async () => 'actor', runCustomerCardAction: async (run: () => Promise<unknown>) => { try { return await run() } catch (error) { return { status: 'error', message: (error as Error).message } } } }
})
// Statisk visning väntar inte på formulär som laddas vid behov.
vi.mock('@/components/admin/customers/lazyCustomerForms', () => import('@/components/admin/customers/ProductionBalanceForms'))
vi.mock('@/lib/auth/logoutAction', () => ({ portalLogoutAction: async () => undefined }))
vi.mock('@/lib/customer-portal/db', () => ({ listPortalCompanyChoices: async () => [], getCustomerPortalContext: async () => ({ userEmail: null, companyId: io.company, customerIds: [CUSTOMER], customers: [], branding: { portalName: 'Mina sidor', companyId: io.company, supportEmail: null } }) }))

import ProductionPage from '@/app/admin/billing/production/page'
import { proposePayoutsAction, saveCompanySelfBillingAction, saveCompanyTermsAction, saveSettlementSettingsAction, sendSpecificationAction } from '@/app/admin/billing/production/actions'
import { GET as exportPayouts } from '@/app/admin/billing/production/utbetalningar/route'
import { GET as printSpecification } from '@/app/admin/billing/production/specifikation/[itemId]/route'
import { GET as exportReport } from '@/app/admin/billing/production/manadsrapport/route'
import { approveProductionPayoutAction, approveProductionWithoutInvoiceAction, bookProductionBalanceAction, completeProductionPayoutAction, proposeProductionPayoutAction } from '@/app/admin/customers/[id]/production-balance-actions'
import PortalLayout from '@/app/portal/layout'
import PortalProductionPage from '@/app/portal/produktion/page'
import ProductionBalanceSection from '@/components/admin/customers/ProductionBalanceSection'
import { customerDrafts } from '@/lib/production/customerTexts'
import { reportCsv, reportProblems, type MonthReport } from '@/lib/production/monthReport'
import { kronorFromOre, oreFromKronor } from '@/lib/production/oreText'
import { priceModelFromForm } from '@/lib/production/priceModel'
import { workedExample } from '@/lib/production/workedExample'

const idle = { status: 'idle' as const, message: '' }, none = { status: 'idle' } as never
const form = (values: Record<string, string>, company = A) => { const f = new FormData(); for (const [k, v] of Object.entries({ expected_company_id: company, customer_id: CUSTOMER, ...values })) f.set(k, v); return f }
const args = (name: string) => io.calls.filter(call => call[0] === name).map(call => call[1])
const show = async (node: React.ReactNode) => new Response(await renderToReadableStream(node)).text().then(html => html.replaceAll('<!-- -->', ''))
const settlement = { validFrom: null, mode: 'deduct', surplus: 'next_invoice', minimumPayoutOre: null, payoutDay: null, accountVerification: null, invoiceHeading: null }
const payout = { id: '33000000-0000-4000-8000-000000000001', companyId: A, customerId: CUSTOMER, name: '=Kund; Ett', amountOre: '12345', reason: 'final', status: 'approved', dueOn: '2027-01-25', accountLastDigits: '1234', proposedBy: 'P', proposedAt: '2026-12-01T00:00:00Z', approvedBy: 'Handläggare Ett', approvedAt: '2026-12-02T00:00:00Z', completedBy: null, completedAt: null, reference: null }
const money = { companyId: A, customerId: CUSTOMER, customerNumber: '1', name: 'Kund Ett', balanceOre: '12345', availableOre: '12345', leftOn: null, suggestion: null, warnings: [] }
const waiting = { companyId: A, customerId: CUSTOMER, billingMonth: '2026-11', sha256: 'a'.repeat(64), approved: false, balanceOre: '0', parts: [{ periodMonth: '2026-11', productionOre: '10001', feeOre: '2500', form: 'deduction_only' }], notices: [] }
const terms = { terms_text: 'V', price_model: { kind: 'fixed', name: 'Fast', fixedOrePerKwh: '80', adjustmentOrePerKwh: '-5', monthlyFeeSekExVat: '0', negativePrice: 'floor_zero' }, origin_guarantees_included: false, origin_guarantees_terms: null, self_billing_terms: 'Rutin', mandate: { Z04D: { included: true } }, valid_from: '2026-01-01' }

beforeEach(() => {
  vi.stubGlobal('React', React)
  Object.assign(io, { calls: [], company: A, denied: false, write: true, protectedCustomer: false })
  io.answers = {
    ediel_read_production_settlement_settings_v1: settlement, ediel_production_settlement_history_v1: [], ediel_read_compensation_settings_v1: null,
    ediel_read_production_settings_v1: { today: '2026-12-25', open: true, decisions: [], terms: { receipt_terms: terms, production_contract: terms }, offerGaps: [], supplyStartGaps: [], shutdown: { counts: {}, missingFlows: [] } },
    ediel_read_self_billing_v1: { settings: null, agreement: null, series: null },
    ediel_production_payout_overview_v1: { companyId: A, hiddenCustomers: 0, customers: [money], payouts: [payout], finishedPayouts: 0 }, ediel_production_without_invoice_v1: [waiting],
    ediel_production_customer_balance_v1: { ...money, history: [{ id: 'h', kind: 'opening', amountOre: '12345', periodMonth: null, invoiceId: null, invoiceNumber: null, reason: 'Gammalt system', bookedBy: 'P', bookedAt: '2026-12-01T00:00:00Z' }], payouts: [] },
    ediel_save_production_settlement_settings_v1: { id: 'x', replayed: false }, ediel_save_production_terms_v1: 'x', ediel_save_self_billing_terms_v1: { id: 'x', replayed: false, termVersions: 2 },
  }
})

describe('belopp', () => {
  it('går mellan kronor och ören utan att ändras', () => {
    for (const [text, ore] of [['0,29', '29'], ['1 234,5', '123450'], ['1.15', '115'], ['-7', '-700'], ['90071992547,41', '9007199254741']]) expect(oreFromKronor(text)).toBe(ore)
    for (const text of ['', '1,234', '1e3', 'tio', '1,2,3']) expect(oreFromKronor(text)).toBeNull()
    for (let ore = -205; ore <= 205; ore++) expect(oreFromKronor(kronorFromOre(ore))).toBe(String(ore))
  })
  const base = { kwh: '100', priceOrePerKwh: '100', adjustmentOrePerKwh: '0', monthlyFeeSekExVat: '0', feeVatPercent: '25', taxable: false, electricitySek: '1000', mode: 'deduct' as const, surplus: 'next_invoice' as const, invoiceHeading: null }
  const pay = (patch: object) => { const e = workedExample({ ...base, ...patch }); return e && [e.summary.toPayText, e.surplusOre] }
  it('visar samma sak som fakturan när valen ändras', () => {
    expect(pay({})).toEqual([expect.stringContaining('900,00'), '0'])
    expect(pay({ taxable: true })).toEqual([expect.stringContaining('875,00'), '0'])
    expect(pay({ adjustmentOrePerKwh: '-10', monthlyFeeSekExVat: '20' })).toEqual([expect.stringContaining('935,00'), '0'])
    expect(pay({ electricitySek: '100' })).toEqual([expect.stringMatching(/\b0,00/), '0'])
    expect(pay({ electricitySek: '60,01' })).toEqual([expect.stringMatching(/\b0,00/), '3999'])
    expect(pay({ mode: 'pay_out', surplus: 'pay_out' })).toEqual([expect.stringContaining('000,00'), '10000'])
    expect(workedExample({ ...base, kwh: 'många' })).toBeNull()
  })
  it('gör ett avdrag negativt och ett påslag positivt', () => {
    const model = (direction: string, adjustment: string) => { const f = form({ price_kind: 'fixed', price_name: 'Fast', price_fixed: '80', price_monthly_fee: '0', price_negative: 'floor_zero', price_adjustment_direction: direction, price_adjustment: adjustment }); return priceModelFromForm(f) }
    expect(model('deduction', '5,5').model?.adjustmentOrePerKwh).toBe('-5.5')
    expect(model('surcharge', '5').model?.adjustmentOrePerKwh).toBe('5')
    expect(model('none', '').model?.adjustmentOrePerKwh).toBe('0')
    expect(model('deduction', '-5').missing).toEqual(['påslag eller avdrag'])
  })
})

describe('fliken Produktion', () => {
  const choice = { mode: 'deduct', surplus: 'pay_out', minimum_payout: '100,50', payout_day: '25', account_verification: 'Legitimation', valid_from: '2027-01-01' }
  it('sparar bolagets val i ören för det valda bolaget', async () => {
    expect((await saveSettlementSettingsAction(idle, form(choice))).status).toBe('saved')
    expect(args('ediel_save_production_settlement_settings_v1')).toEqual([{ p_company_id: A, p_actor_user_id: 'actor', p_settings: { validFrom: '2027-01-01', mode: 'deduct', surplus: 'pay_out', minimumPayoutOre: '10050', payoutDay: 25, accountVerification: 'Legitimation', invoiceHeading: null } }])
    await saveSettlementSettingsAction(idle, form({ ...choice, surplus: 'next_invoice' }))
    expect(args('ediel_save_production_settlement_settings_v1')[1].p_settings).toMatchObject({ minimumPayoutOre: null, payoutDay: null, accountVerification: null })
  })
  it('stoppar ett annat bolag, en person utan behörighet och ofullständiga val innan något sparas', async () => {
    expect((await saveSettlementSettingsAction(idle, form(choice, B))).status).toBe('error')
    expect((await proposePayoutsAction(idle, form({}, B))).status).toBe('error')
    for (const patch of [{ payout_day: '29' }, { minimum_payout: '1,234' }, { account_verification: '' }, { surplus: '' }]) expect((await saveSettlementSettingsAction(idle, form({ ...choice, ...patch }))).status).toBe('error')
    io.denied = true
    expect((await saveSettlementSettingsAction(idle, form(choice))).status).toBe('error')
    expect(io.calls).toEqual([])
  })
  it('behåller ombudets uppdrag när bolaget sparar pris, även om formuläret skickar ett annat', async () => {
    expect((await saveCompanyTermsAction(idle, form({ kind: 'production_contract', agent: 'yes', mandate_payout: 'included', valid_from: '2027-01-01', notice_scope: 'none' }))).status).toBe('saved')
    expect(args('ediel_save_production_terms_v1')[0]).toMatchObject({ p_company_id: A, p_terms: { mandate: terms.mandate, priceModel: terms.price_model, selfBillingTerms: 'Rutin' } })
  })
  it('sparar självfaktureringens text på ett ställe och förklarar saknat besked', async () => {
    const values = { termsText: 'Ny', approvalMethod: 'explicit', approvalInstructions: 'Svara', notice_scope: 'none', valid_from: '2027-01-01' }
    expect((await saveCompanySelfBillingAction(idle, form(values))).status).toBe('saved')
    expect(args('ediel_save_self_billing_terms_v1')[0]).toMatchObject({ p_company_id: A, p_change: { noticeScope: 'none', notifiedOn: null, validFrom: '2027-01-01' } })
    io.answers.ediel_save_self_billing_terms_v1 = new Error('production_notice_scope_required')
    const refused = await saveCompanySelfBillingAction(idle, form(values))
    expect(refused).toMatchObject({ status: 'error' }); expect(refused.message).not.toContain('production_')
  })
  it('visar valen, exemplet, utbetalningar, knappen utan elfaktura och utkast, bara för det valda bolaget', async () => {
    const html = await show(await ProductionPage({ searchParams: Promise.resolve({ manad: '2026-11' }) }))
    for (const text of ['Dra av på elfakturan', 'Avdrag från kunden', 'Så blir kundens faktura', 'Godkänn 75,01 kr', '123,45 kr', 'Pengarna är betalda', 'Inget skickas av sig självt', 'Vänliga hälsningar\nElbolaget']) expect(html).toContain(text)
    expect(html).not.toContain('name="agent"')
    expect(html.split('name="termsText"')).toHaveLength(2); expect(html).not.toContain('name="self_billing_terms"')
    expect(args('ediel_production_without_invoice_v1')[0]).toMatchObject({ p_billing_month: '2026-11' })
    expect(new Set(io.calls.map(call => call[1].p_company_id))).toEqual(new Set([A]))
  })
  it('visar resten när en del nekas, och inga knappar för den som bara får läsa', async () => {
    io.write = false
    io.answers.ediel_production_payout_overview_v1 = new Error('production_balance_forbidden')
    const html = await show(await ProductionPage())
    expect(html).toContain('saknar du behörighet'); expect(html).toContain('Du kan läsa valen men inte ändra dem')
    expect(html).not.toContain('Godkänn 75,01 kr'); expect(html).toContain('<fieldset disabled=""'); expect(html).not.toContain('Spara ny version')
    io.company = null
    expect(await show(await ProductionPage())).toContain('Välj ett bolag först')
  })
  it('visar inget om svaret gäller ett annat bolag', async () => {
    io.answers.ediel_production_payout_overview_v1 = { companyId: A, hiddenCustomers: 0, customers: [{ ...money, companyId: B, name: 'Främmande' }], payouts: [] }
    io.answers.ediel_production_without_invoice_v1 = [{ ...waiting, companyId: B }]
    const html = await show(await ProductionPage())
    expect(html).not.toContain('Främmande'); expect(html).not.toContain('75,01')
  })
  it('lämnar ut en betalningslista med bara godkända rader och inga formler', async () => {
    io.answers.ediel_production_approved_payouts_v1 = { companyId: A, totalCount: 1, totalOre: '12345', totalIds: 'bc8bb960531551567b5e96b9899db248d028ad89fe529b02261a4ec85b2ef3ff', ids: [payout.id], rows: [payout], hiddenCount: 0, hiddenOre: '0', next: null }
    const csv = await (await exportPayouts()).text()
    expect(csv).toContain(`"'=Kund; Ett";123,45;2027-01-25;1234;Slutavräkning`); expect(csv.split('\r\n')).toHaveLength(2)
    // En rad som fattas ger ingen fil.
    io.answers.ediel_production_approved_payouts_v1 = { companyId: A, totalCount: 2, totalOre: '12345', totalIds: 'bc8bb960531551567b5e96b9899db248d028ad89fe529b02261a4ec85b2ef3ff', ids: [payout.id], rows: [payout], hiddenCount: 0, hiddenOre: '0', next: null }; expect((await exportPayouts()).status).toBe(409)
    io.answers.ediel_production_approved_payouts_v1 = { companyId: A, totalCount: 1, totalOre: '12345', totalIds: 'bc8bb960531551567b5e96b9899db248d028ad89fe529b02261a4ec85b2ef3ff', ids: [payout.id], rows: [{ ...payout, status: 'proposed' }], hiddenCount: 0, hiddenOre: '0', next: null }; await expect(exportPayouts()).rejects.toThrow('production_balance_scope_invalid')
    io.denied = true
    await expect(exportPayouts()).rejects.toThrow('nekad')
  })
})

describe('månadsrapporten', () => {
  const report: MonthReport = { companyId: A, month: '2026-11', finished: true, openingOre: '1000', compensationOre: '900719925474100', compensationVatOre: '1500', feeOre: '2500', feeVatOre: '500', otherOre: '-1', usedOre: '4000', paidOutOre: '1000', closingOre: '900719925467599', problems: [] }
  const get = (query = '?manad=2026-11') => exportReport(new Request(`https://prov.invalid/x${query}`))
  beforeEach(() => { io.answers.ediel_production_month_report_v1 = report; io.answers.ediel_production_retention_v1 = { companyId: A, deletionActivated: false, fiscalYearEnd: null, rows: [{ source: 'self_billing_documents', fiscalYearEnd: null, keptThrough: null, records: 2 }] } })
  const page = async () => show(await ProductionPage({ searchParams: Promise.resolve({ rapport: '2026-11' }) }))
  it('visar månadens summor, kontrollen och hur länge underlaget sparas', async () => {
    const html = await page()
    for (const text of ['rapporten går ihop', '9007199254741,00 kr', '−40,00 kr', '9007199254675,99 kr', 'manadsrapport?manad=2026-11', 'Allt sparas tills vidare', 'Självfakturor: 2 st']) expect(html).toContain(text)
    expect(args('ediel_production_month_report_v1')).toEqual([{ p_company_id: A, p_actor_user_id: 'actor', p_month: '2026-11' }])
  })
  it('varnar när summan är fel, även om databasen säger att den stämmer', async () => {
    const wrong = { ...report, closingOre: '900719925467600' }
    expect(reportProblems(wrong)).toHaveLength(1); expect(reportProblems({ ...report, problems: ['used', 'okänt'] })).toHaveLength(2)
    io.answers.ediel_production_month_report_v1 = wrong
    expect(await page()).toContain('Rapporten går inte ihop'); expect(await (await get()).text()).toContain('STÄMMER INTE')
  })
  it('lämnar ut exakta belopp som fil, bara för det valda bolaget', async () => {
    const csv = reportCsv(report)
    expect(csv.split('\r\n')).toHaveLength(11); expect(csv).toContain('2026-11;Avdraget på elfakturor;-40,00'); expect(csv).toContain('2026-11;Kontroll;Stämmer')
    expect((await get()).headers.get('content-disposition')).toContain('produktion-2026-11.csv')
    expect((await get('?manad=x')).status).toBe(400)
    io.answers.ediel_production_month_report_v1 = { ...report, companyId: B }
    await expect(get()).rejects.toThrow('production_report_scope_invalid'); expect(await page()).not.toContain('9007199254741')
    io.company = null; expect((await get()).status).toBe(400)
    io.denied = true; await expect(get()).rejects.toThrow('nekad')
  })
})

describe('utkasten till kunden', () => {
  const drafts = (patch: object = {}, contractsOffered = false) => Object.fromEntries(customerDrafts({ companyName: 'Elbolaget', settlement: { ...settlement, ...patch } as never, selfBilling: null, contractsOffered }).map(d => [d.key, `${d.when}\n${d.body}`]))
  it('har uppgifterna som reglerna kräver', () => {
    const all = drafts()
    for (const text of ['[startdatum]', '[pris och eventuell avgift]', 'Villkoren finns här', '"Produktion" med minus']) expect(all.started).toContain(text)
    for (const text of ['undantagen', 'momspliktig', 'utanför momsen', 'annan verksamhet', 'Skatteverket beslutat', 'Från vilken dag']) expect(all.vat).toContain(text)
    for (const text of ['Orsak: [skäl]', 'rätt att säga upp']) expect(all.price).toContain(text)
    expect(all.ended).toContain('fortsätter ni att ta emot elen'); expect(all.self_billing).toContain('självfakturering')
    for (const body of Object.values(all)) { expect(body).toContain('Elbolaget\n[bolagets kontaktuppgifter]'); expect(body.toLowerCase()).not.toContain('skattereduktion') }
  })
  it('nämner produktionsavtal bara när bolaget erbjuder det, och bolagets egen kontroll av kontot', () => {
    expect(drafts().started).not.toContain('eget produktionsavtal'); expect(drafts({}, true).started).toContain('eget produktionsavtal')
    expect(drafts({ accountVerification: 'Med e-legitimation' }).ended).toContain('Med e-legitimation')
  })
})

describe('kundkortet', () => {
  const request = '34000000-0000-4000-8000-000000000001'
  it('bokar exakt belopp med formulärets begärans-id, så att en andra klickning är samma bokning', async () => {
    io.answers.ediel_book_production_balance_v1 = { id: 'x', replayed: false, balanceOre: '-1015' }
    const values = form({ request_id: request, kind: 'correction', direction: 'remove', amount: '10,15', reason: 'Rättat' })
    expect(await bookProductionBalanceAction(none, values)).toMatchObject({ status: 'success', message: expect.stringContaining('-10,15 kr') })
    await bookProductionBalanceAction(none, values)
    const [first, second] = args('ediel_book_production_balance_v1')
    expect(first).toEqual({ p_company_id: A, p_actor_user_id: 'actor', p_customer_id: CUSTOMER, p_request_id: request, p_kind: 'correction', p_amount_ore: '-1015', p_reason: 'Rättat' }); expect(second).toEqual(first)
  })
  it('stoppar annat bolag, skyddad kund, oklart belopp, okontrollerat konto och kontonummer i fritext', async () => {
    const booking = { request_id: request, kind: 'correction', direction: 'add', amount: '1', reason: 'Rättat' }
    const tries = [() => bookProductionBalanceAction(none, form(booking, B)), () => bookProductionBalanceAction(none, form({ ...booking, amount: '-1' })), () => bookProductionBalanceAction(none, form({ ...booking, direction: '' })),
      () => proposeProductionPayoutAction(none, form({ request_id: request, reason: 'manual', amount: 'allt' })), () => approveProductionPayoutAction(none, form({ payout_id: payout.id, account_last_digits: '1234' })),
      () => completeProductionPayoutAction(none, form({ payout_id: payout.id, outcome: 'confirmed', reference: '0000-00 000 00' })), () => approveProductionWithoutInvoiceAction(none, form({ billing_month: '2026-11', sha256: 'x' }))]
    for (const attempt of tries) expect((await attempt()).status).toBe('error')
    io.protectedCustomer = true
    expect((await bookProductionBalanceAction(none, form(booking))).status).toBe('error')
    expect(io.calls).toEqual([])
  })
  it('godkänner produktion utan elfaktura för visad kund och visad summa', async () => {
    const values = form({ billing_month: '2026-11', sha256: waiting.sha256 })
    io.answers.ediel_production_without_invoice_v1 = [{ ...waiting, approved: true, balanceOre: '7501' }]
    expect(await approveProductionWithoutInvoiceAction(none, values)).toMatchObject({ status: 'success', message: expect.stringContaining('75,01 kr') })
    expect(args('ediel_production_without_invoice_v1')[0]).toEqual({ p_company_id: A, p_actor_user_id: 'actor', p_customer_id: CUSTOMER, p_billing_month: '2026-11', p_approve_sha256: waiting.sha256 })
    io.answers.ediel_production_without_invoice_v1 = new Error('production_offset_changed')
    expect(await approveProductionWithoutInvoiceAction(none, values)).toMatchObject({ status: 'error', message: expect.stringContaining('Ingenting är bokat') })
  })
  it('visar aldrig databasens egen feltext', async () => {
    io.answers.ediel_approve_production_payout_v1 = new Error('relation hemlig saknas')
    const state = await approveProductionPayoutAction(none, form({ payout_id: payout.id, account_last_digits: '1234', account_checked: 'yes' }))
    expect(state.status).toBe('error'); expect(state.message).not.toContain('hemlig')
  })
  const section = (canWrite: boolean) => ProductionBalanceSection({ companyId: A, customerId: CUSTOMER, actorUserId: 'actor', canWrite }).then(show)
  it('visar saldo, historik och slutavräkning för en kund som har slutat', async () => {
    io.answers.ediel_production_customer_balance_v1 = { ...(io.answers.ediel_production_customer_balance_v1 as object), leftOn: '2026-11-30', suggestion: 'final', warnings: ['final_invoice_pending'] }
    const html = await section(true)
    for (const text of ['123,45 kr', 'Kunden slutade 2026-11-30', 'Slutfakturan är inte klar', 'Allt som är kvar', 'Gammalt system', 'Godkänn 75,01 kr']) expect(html).toContain(text)
    expect(await section(false)).not.toContain('<form')
  })
  it('säger till när saldot inte kan läsas och visar inget från en annan kund', async () => {
    io.answers.ediel_production_customer_balance_v1 = { ...money, customerId: 'annan', history: [], payouts: [] }
    expect(await section(true)).toContain('kunde inte läsas')
  })
})

describe('Mina sidor', () => {
  const STATEMENT = '35000000-0000-4000-8000-000000000001'
  const own = { companyId: A, customerId: CUSTOMER, hasProduction: true, balanceOre: '3999', vat: { status: 'taxable', validFrom: '2026-01-01', vatNumber: 'SE000000000001' }, months: [{ statementId: STATEMENT, periodMonth: '2026-11', firstDay: '2026-11-01', lastDay: '2026-11-30', facilityId: 'P1', lines: [{ kwh: '100', averageOrePerKwh: '80.5', firstDay: '2026-11-01' }], fees: [], compensationOre: '10000', feeOre: '2500', hold: null, contract: true, settled: true }],
    bookings: [{ kind: 'applied', amountOre: '-3501', periodMonth: null, invoiceId: 'i', invoiceNumber: '77', bookedAt: '2026-12-01T00:00:00Z' }], payouts: [], documents: [] }
  it('visar produktion, ersättning, avgift, avdrag och sparat för den inloggade kunden', async () => {
    io.answers.gridex_read_portal_production_v1 = own
    const html = await show(await PortalProductionPage())
    for (const text of ['november 2026', '100,00 kr', '-25,00 kr', '39,99 kr', '-35,01 kr', 'faktura 77', '80,5 öre/kWh', 'Produktionsavtal', 'Momspliktig sedan', 'SE000000000001']) expect(html).toContain(text)
    expect(args('gridex_read_portal_production_v1')).toEqual([{ p_company_id: A, p_customer_id: CUSTOMER }])
  })
  it('visar en dag kvart för kvart, bara ur kundens egna månader', async () => {
    io.answers.gridex_read_portal_production_v1 = own
    const answer = { companyId: A, customerId: CUSTOMER, statementId: STATEMENT, day: '2026-11-02', quarters: [{ start: '2026-11-01T23:00:00Z', end: '2026-11-01T23:15:00Z', kwh: '1.25' }] }
    io.answers.gridex_read_portal_production_day_v1 = answer
    const page = async (underlag: string, dag: string) => show(await PortalProductionPage({ searchParams: Promise.resolve({ underlag, dag }) }))
    const html = await page(STATEMENT, '2026-11-02'); expect(html).toContain('00:00–00:15'); expect(html).toContain('1,25 kWh')
    expect(args('gridex_read_portal_production_day_v1')).toEqual([{ p_company_id: A, p_customer_id: CUSTOMER, p_statement_id: STATEMENT, p_day: '2026-11-02' }])
    for (const [statementId, day] of [['35000000-0000-4000-8000-000000000002', '2026-11-02'], [STATEMENT, '2026-12-01'], [STATEMENT, 'x']]) await page(statementId, day)
    expect(args('gridex_read_portal_production_day_v1')).toHaveLength(1)
    io.answers.gridex_read_portal_production_day_v1 = { ...answer, customerId: 'annan' }; expect(await page(STATEMENT, '2026-11-02')).not.toContain('1,25 kWh')
  })
  it('visar aldrig ett svar som gäller en annan kund eller ett annat bolag', async () => {
    for (const patch of [{ customerId: 'annan' }, { companyId: B }]) {
      io.answers.gridex_read_portal_production_v1 = { ...own, ...patch }
      expect(await show(await PortalProductionPage())).not.toContain('39,99')
    }
  })
  it('har menyvalet bara för den som har produktion, och ett fel stoppar inte portalen', async () => {
    const menu = async () => renderToStaticMarkup(await PortalLayout({ children: null })).includes('/portal/produktion')
    io.answers.gridex_read_portal_production_v1 = own; expect(await menu()).toBe(true)
    io.answers.gridex_read_portal_production_v1 = { ...own, hasProduction: false, balanceOre: '0', months: [] }; expect(await menu()).toBe(false)
    io.answers.gridex_read_portal_production_v1 = new Error('x'); expect(await menu()).toBe(false)
  })
})

describe('specifikationer att skicka', () => {
  const invoice = '34000000-0000-4000-8000-000000000001'
  const row = { companyId: A, itemId: invoice, invoiceId: invoice, exportItemId: null, paperOnly: false, settled: false, documents: [], payouts: [], customerId: CUSTOMER, customerNumber: '1', name: 'Kund Ett', invoiceNumber: 'F1', billingMonth: '2026-11', done: false, closedBy: null, emailLogId: null, emailState: null, tries: 0,
    method: null, email: 'kund@example.test', recipient: 'Kund <Ett>', street: 'Provgatan 1', postalCode: '111 11', city: 'Provstad' }
  const list = (patch: object = {}, company = A) => ({ companyId: company, hiddenCustomers: 1, total: 1, rows: [{ ...row, companyId: company, ...patch }] })
  const page = async (patch: object = {}) => { io.answers.ediel_production_specifications_v1 = list(patch); const html = await show(await ProductionPage()); return html.slice(html.indexOf('id="specifikationer"'), html.indexOf('id="texter"')) }
  it('visar mejlknappen bara när kunden har en giltig adress', async () => {
    const ready = await page(); expect(ready).toContain('Skicka med e-post'); expect(ready).toContain('Skickas till kund@example.test.'); expect(ready).toContain('Jag har skickat den med post'); expect(ready).toContain(`/admin/billing/production/specifikation/${invoice}`); expect(ready).toContain('1 skyddade kunder visas inte för dig på den här sidan.')
    for (const patch of [{ email: null }, { email: 'fel' }, { method: 'paper' }, { paperOnly: true }]) { const html = await page(patch); expect(html).not.toContain('Skicka med e-post'); expect(html).toContain('skicka den med post') }
    const queued = await page({ emailLogId: 'x', emailState: 'queued' }); expect(queued).toContain('Mejlet är på väg.'); expect(queued).not.toContain('<button')
    io.write = false; expect(await page()).not.toContain('<button')
    // Ett svar från ett annat bolag visas aldrig.
    io.answers.ediel_production_specifications_v1 = list({}, B); expect(await show(await ProductionPage())).toContain('Listan kunde inte läsas')
  })
  it('har sidor när listorna är långa, och öppnar rätt sida', async () => {
    io.answers.ediel_production_specifications_v1 = { ...list(), total: 205 }
    io.answers.ediel_production_payout_overview_v1 = { companyId: A, hiddenCustomers: 0, customers: [], finishedPayouts: 0, payouts: Array.from({ length: 101 }, (_, i) => ({ ...payout, id: `p${i}`, name: `Mottagare ${i}.` })) }
    const first = await show(await ProductionPage()); expect(first).toContain('205 totalt. Sida 1 av 3.'); expect(first).toContain('?specifikationer=2#specifikationer'); expect(first).toContain('101 totalt. Sida 1 av 2.'); expect(first).toContain('Mottagare 99.'); expect(first).not.toContain('Mottagare 100.')
    const second = await show(await ProductionPage({ searchParams: Promise.resolve({ specifikationer: '2', utbetalningar: '2' }) })); expect(second).toContain('Sida 2 av 3.'); expect(second).toContain('Mottagare 100.'); expect(second).not.toContain('Mottagare 99.')
    expect(args('ediel_production_specifications_v1').map(call => call.p_page)).toEqual([1, 2])
  })
  it('skickar bara för det valda bolaget och med behörighet', async () => {
    io.answers.ediel_production_specifications_v1 = list(); io.answers.gridex_acquire_automation_lock = true
    io.answers.ediel_mark_production_specification_v1 = { companyId: A, itemId: invoice, existing: false }
    const paper = { item_id: invoice, method: 'paper' }
    expect(await sendSpecificationAction(idle, form(paper))).toMatchObject({ status: 'saved' }); expect(args('ediel_mark_production_specification_v1')).toEqual([{ p_company_id: A, p_actor_user_id: 'actor', p_item_id: invoice, p_method: 'paper', p_email_log_id: null }])
    expect(await sendSpecificationAction(idle, form(paper, B))).toMatchObject({ status: 'error' }); expect(await sendSpecificationAction(idle, form({ ...paper, method: 'sms' }))).toMatchObject({ status: 'error' })
    io.denied = true; expect(await sendSpecificationAction(idle, form(paper))).toMatchObject({ status: 'error' }); expect(args('ediel_mark_production_specification_v1')).toHaveLength(1)
  })
  it('skriver ut specifikationen utan att lägga in kundens text som kod', async () => {
    io.answers.ediel_production_specifications_v1 = list()
    io.answers.gridex_read_invoice_production_offsets_v1 = [{ companyId: A, invoiceId: invoice, customerId: CUSTOMER, billingMonth: '2026-11', mode: 'deduct', electricityOre: '10000', productionOre: '0', feeOre: '0', carryInOre: '0', appliedOre: '0', carryOutOre: '0', amountToPayOre: '10000', statementIds: [],
      section: { heading: 'Produktion', parts: [] }, notices: [{ code: 'hold_agreement', periodMonth: '2026-11', kwh: '12.5' }], sha256: 'a'.repeat(64), frozenAt: '2026-12-01T00:00:00Z', reversedAt: null }]
    const open = (itemId = invoice) => printSpecification(new Request('https://x.test'), { params: Promise.resolve({ itemId }) })
    const response = await open(), html = await response.text(); expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(html).toContain('Kund &lt;Ett&gt;'); expect(html).toContain('Inmatad el att ersätta 12,5 kWh')
    expect((await open('fel')).status).toBe(404); io.protectedCustomer = true; expect((await open()).status).toBe(404)
    io.denied = true; await expect(open()).rejects.toThrow('nekad')
  })
})
