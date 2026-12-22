// Ånger av ett levererat avtal: personalens åtgärd, prissättningen utan andra avgifter och kundkortets texter.
// Databasens prövning körs i supply-contract-change-sql.test.ts.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const calls: Array<{ fn: string; args: Row }> = []
const mails: Row[] = []
const decisionMails: Row[] = []
let answer: (fn: string, args: Row) => { data: unknown; error: unknown }
let failing: string | null = null
let actionAccess: () => Promise<{ userId: string }>

function builder(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'order', 'limit']) chain[method] = () => chain
  chain.eq = (column: string, value: unknown) => { filters.push((row) => row[column] === value); return chain }
  chain.in = (column: string, value: unknown[]) => { filters.push((row) => value.includes(row[column])); return chain }
  chain.is = (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return chain }
  chain.lte = () => chain
  const rows = () => (tables[table] ?? []).filter((row) => filters.every((f) => f(row)))
  const error = () => failing === table ? { code: '08006', message: 'read failed' } : null
  chain.maybeSingle = async () => ({ data: rows()[0] ?? null, error: error() })
  chain.single = chain.maybeSingle
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: error() ? null : rows(), error: error() }).then(resolve)
  return chain
}
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: builder, rpc: async (fn: string, args: Row) => { if (fn === 'gridex_manual_invoice_lines_for_pricing_v1') return { data: [], error: null }; calls.push({ fn, args }); return answer(fn, args) } } }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({}), requireCompanyOperationalActionAccess: () => actionAccess() }))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: async () => ({ companyId: 'company-a' }) }))
vi.mock('@/lib/customer-legal/withdrawalReceiptEmail', () => ({ queueWithdrawalReceiptEmail: async (input: Row) => { mails.push(input); return 'queued' } }))
vi.mock('@/lib/customer-legal/withdrawalEmail', async (original) => ({ ...await original<object>(), queueWithdrawalEmail: async (input: Row) => { decisionMails.push(input); return 'queued' } }))
vi.mock('@/lib/email/withdrawalLateNotice', () => ({ queueWithdrawalLateNotice: async () => { throw new Error('staff never triggers the late notice') } }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined }))
vi.mock('@/lib/pricing/priceSourceResolver', () => ({
  resolvePricingConfiguration: async () => ({ vatRate: 0.25, warnings: [], baseComponents: [{ sourceType: 'fixed', weightPercent: 100 }], priceComponents: [
    { componentType: 'fixed_monthly_fee', name: 'Månadsavgift', calculationType: 'fixed_monthly', amount: 49, unit: 'sek_month', vatApplicable: true },
    { componentType: 'markup_ore_per_kwh', name: 'Påslag', calculationType: 'per_kwh', amount: 5, unit: 'ore_per_kwh', vatApplicable: true }] }),
  resolveBasePriceSourceValues: async () => ({ fixedSekPerKwh: 1 }),
}))

import DeliveredWithdrawalForm from '@/components/admin/customers/contracts/DeliveredWithdrawalForm'
import { deliveredWithdrawalAction } from '@/app/admin/customers/[id]/contracts/[contractId]/delivered-withdrawal-actions'
import { canRegisterContractWithdrawal, type WithdrawalSettlement } from '@/lib/customer-contracts/withdrawalSettlement'
import type { ContractWithdrawal } from '@/lib/customer-contracts/withdrawalDecision'
import { listContractWithdrawals } from '@/lib/customer-contracts/withdrawalDecisionStore'
import { listWithdrawalSettlements } from '@/lib/customer-contracts/withdrawalSettlementStore'
import { calculatePricingPreviewForUnderlay } from '@/lib/pricing/engine'

const uuid = (n: number) => `98200000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const CUSTOMER = uuid(10), CONTRACT = uuid(11), ACTOR = uuid(1), PERIOD = uuid(5)
const form = (values: Row) => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ customer_id: CUSTOMER, customer_contract_id: CONTRACT, ...values })) data.set(key, String(value))
  return data
}
const run = (values: Row) => deliveredWithdrawalAction({ status: 'idle' }, form(values))
const message = async (values: Row) => (await run(values) as { message: string }).message

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-14T09:00:00Z'), toFake: ['Date'] })
  calls.length = 0; mails.length = 0; decisionMails.length = 0; failing = null
  for (const key of Object.keys(tables)) delete tables[key]
  tables.customers = [{ id: CUSTOMER, company_id: 'company-a', customer_type: 'private', full_name: 'Test Kund', email: 'kund@example.test' }]
  tables.customer_contracts = [{ id: CONTRACT, company_id: 'company-a', customer_id: CUSTOMER, metering_point_id: uuid(4), status: 'active', contract_name: 'Elavtal', signed_at: '2026-12-01T08:00:00Z', actual_start_date: '2026-12-03',
    fixed_price_ore_per_kwh: 100, contract_price_snapshot_id: uuid(7), price_area_used: 'SE3', metadata: {} }]
  tables.contract_price_snapshots = [{ id: uuid(7), company_id: 'company-a', contract_id: CONTRACT, snapshot_json: { contract_type: 'fixed' } }]
  answer = (fn, args) => fn === 'gridex_register_staff_withdrawal_v1'
    ? { data: { existing: false, occurredOn: '2026-12-10', details: { ...(args.p_details as Row), withinDeadline: true, customerCaseId: uuid(20) } }, error: null }
    : fn === 'gridex_withdrawal_information_proof_v1' ? { data: {}, error: null } : { data: null, error: { message: `unexpected ${fn}` } }
  actionAccess = async () => ({ userId: ACTOR })
})

describe('personalens registrering av ånger på ett levererat avtal', () => {
  const values = { received_on: '2026-12-10', received_channel: 'phone', note: 'Ringde kundtjänst' }

  it('registrerar dagen då kunden lämnade meddelandet, i kundens bolag, och skickar kvittot', async () => {
    const state = await run(values)
    expect(state).toMatchObject({ status: 'done', message: expect.stringMatching(/2026-12-10 och kvittonummer ANGER-[0-9A-F]{8}\. Kvittot skickas/) })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ fn: 'gridex_register_staff_withdrawal_v1', args: { p_company_id: 'company-a', p_customer_id: CUSTOMER, p_contract_id: CONTRACT, p_actor_user_id: ACTOR,
      p_received_at: '2026-12-10T11:00:00.000Z', p_received_channel: 'phone', p_note: 'Ringde kundtjänst', p_details: { channel: 'staff', receivedOn: '2026-12-10', lastWithdrawalDay: '2026-12-15', actualSupplyStarted: true } } })
    // Klockslaget är okänt och står inte i kvittot.
    expect(calls[0].args.p_details).not.toHaveProperty('receivedAt')
    expect(mails).toEqual([expect.objectContaining({ channel: 'staff', to: 'kund@example.test', receipt: expect.objectContaining({ receivedAt: null, receivedOn: '2026-12-10' }) })])
  })

  it('en registrering i dag efter fristen räknas från dagen kunden skickade brevet', async () => {
    vi.setSystemTime(new Date('2026-12-20T09:00:00Z'))
    expect(await run({ ...values, received_channel: 'letter' })).toMatchObject({ status: 'done' })
  })

  it('nekar en för sen ånger bara när informationen är visad, och mejlar då inte kunden', async () => {
    vi.setSystemTime(new Date('2026-12-28T09:00:00Z'))
    answer = (fn) => fn === 'gridex_withdrawal_information_proof_v1' ? { data: { [CONTRACT]: 'v3' }, error: null } : { data: null, error: { message: 'unexpected' } }
    expect(await message({ ...values, received_on: '2026-12-20' })).toMatch(/gällde till och med 2026-12-15 och kunden fick fullständig information/)
    expect(calls.map((call) => call.fn)).toEqual(['gridex_withdrawal_information_proof_v1'])
    expect(mails).toEqual([])
  })

  it('nekar ogiltiga uppgifter, annan kunds avtal och saknad behörighet utan att skriva något', async () => {
    expect(await message({ ...values, received_on: '2026-12-15' })).toMatch(/framåt i tiden/)
    expect(await message({ ...values, received_on: '2026-02-30' })).toMatch(/Ange dagen/)
    expect(await message({ ...values, received_channel: 'fax' })).toMatch(/Välj hur/)
    expect(await message({ ...values, customer_contract_id: 'x' })).toMatch(/kontrolleras/)
    tables.customer_contracts[0].company_id = 'company-b'
    expect(await message(values)).toMatch(/hittades inte/)
    actionAccess = async () => { throw new Error('forbidden') }
    expect(await message(values)).toMatch(/saknar behörighet/)
    expect(calls).toEqual([])
  })
})

describe('beslut om ersättning', () => {
  it('sparar beslutet i kundens bolag och visar databasens svar', async () => {
    answer = () => ({ data: { status: 'refused', message: 'Kunden ska inte betala för den levererade elen. Godkänn 0 kr.' }, error: null })
    expect(await run({ intent: 'settle', decision: 'charge', reason: 'Prövat' })).toEqual({ status: 'refused', message: 'Kunden ska inte betala för den levererade elen. Godkänn 0 kr.' })
    expect(calls).toEqual([{ fn: 'gridex_decide_withdrawal_settlement_v1', args: { p_company_id: 'company-a', p_customer_id: CUSTOMER, p_contract_id: CONTRACT, p_decision: 'charge', p_reason: 'Prövat', p_actor_user_id: ACTOR } }])
    calls.length = 0
    expect(await message({ intent: 'settle', decision: 'gratis', reason: 'Prövat' })).toMatch(/Välj vad/)
    expect(await message({ intent: 'settle', decision: 'none', reason: '' })).toMatch(/Ange skälet/)
    expect(calls).toEqual([])
  })

  const settlement = (over: Partial<WithdrawalSettlement> = {}, assessment: Row = {}): WithdrawalSettlement => ({ contractId: CONTRACT, status: 'open', receivedOn: '2026-12-10', reason: null, choiceRequired: false, releasable: true,
    assessment: { entitled: true, reasons: [], earlyStartRequestedAt: '2026-12-01T07:59:00Z', informationVersion: 'v3', deliveredFrom: '2026-12-03', deliveredTo: '2026-12-09', deliveredKwh: '100', months: [{ month: '2026-12', kwh: '100' }],
      issuedInvoices: [], ...assessment } as WithdrawalSettlement['assessment'], ...over })
  const card = (view: Parameters<typeof DeliveredWithdrawalForm>[0]['view'], canRegister = false, withdrawal: ContractWithdrawal | null = null) =>
    renderToStaticMarkup(createElement(DeliveredWithdrawalForm, { customerId: CUSTOMER, contractId: CONTRACT, withdrawal, view, unavailable: false, canRegister, canDecide: true, today: '2026-12-14' }))

  it('räknar beloppet på avtalets elpris och påslag för levererad mängd, utan månadsavgift', async () => {
    answer = () => ({ data: [settlement()], error: null })
    const view = (await listWithdrawalSettlements('company-a', CUSTOMER)).get(CONTRACT)!
    // 100 kWh × (1,00 + 0,05) kr + 25 % moms.
    expect(view.amount).toEqual({ incVat: 131.25, approximate: false })
    const html = card(view).replace(/\u00a0/g, ' ')
    for (const part of ['100 kWh från och med 3 december 2026 till och med 9 december 2026', '131,25 kr med moms', 'utan andra avgifter', 'begärde uttryckligen', 'value="charge"', 'value="none"', 'value="released"']) expect(html).toContain(part)
  })

  it('visar skälet till 0 kr och erbjuder då aldrig att ta betalt', async () => {
    answer = () => ({ data: [settlement({ releasable: false }, { entitled: false, reasons: ['information_not_proven'] })], error: null })
    const view = (await listWithdrawalSettlements('company-a', CUSTOMER)).get(CONTRACT)!
    expect(view.amount).toBeNull()
    const html = card(view)
    expect(html).toContain('Kunden ska betala 0 kr')
    expect(html).toContain('inget bevis för att kunden fick fullständig information')
    expect(html).not.toContain('value="charge"')
    expect(html).not.toContain('value="released"')
    expect(html).not.toMatch(/information_not_proven|early_start/)
  })

  it('efter ett avtalsbyte väljs leveransens avtal först, och registreringen visas från signeringen, även före leveransstarten', () => {
    expect(card({ settlement: settlement({ choiceRequired: true }), amount: null })).not.toContain('Godkänn beslutet')
    expect(card(null, true)).toContain('name="received_on"')
    expect(card(null)).toBe('')
    const contract = { status: 'active', signed_at: '2026-12-01T08:00:00Z', actual_start_date: '2026-12-03' }
    expect(canRegisterContractWithdrawal(contract, '2026-12-14')).toBe(true)
    expect(canRegisterContractWithdrawal({ ...contract, status: 'signed' }, '2026-12-14')).toBe(true)
    for (const status of ['draft', 'pending_signature', 'cancelled']) expect(canRegisterContractWithdrawal({ ...contract, status }, '2026-12-14')).toBe(false)
    expect(canRegisterContractWithdrawal({ ...contract, signed_at: '2025-01-01T08:00:00Z' }, '2026-12-14')).toBe(false)
  })
})

describe('ånger före leveransstart och prövning av en sen ånger', () => {
  const DECISION = { id: uuid(50), decision: 'valid', reason: 'Informationen saknades', decidedAt: '2026-12-14T09:00:00Z', decidedBy: ACTOR }
  /** Databasens beslut: ärendet är stängt med beslutet och avtalet är avslutat. */
  const decides = (metadata: Row = DECISION, contractStatus = 'cancelled') => {
    const register = answer
    answer = (fn, args) => {
      if (fn !== 'gridex_decide_customer_withdrawal_v1' && fn !== 'gridex_decide_withdrawal_settlement_v1') return register(fn, args)
      tables.customer_cases = [{ id: uuid(20), company_id: 'company-a', customer_id: CUSTOMER, case_type: 'withdrawal', customer_contract_id: CONTRACT, status: 'resolved', withdrawal_requested_at: '2026-12-10T11:00:00Z',
        metadata: { withdrawalDecision: metadata } }]
      tables.customer_contracts[0].status = contractStatus
      return { data: { status: 'decided', message: 'Beslutet är sparat.' }, error: null }
    }
  }
  beforeEach(() => { Object.assign(tables.customer_contracts[0], { status: 'signed', actual_start_date: null, metering_point_id: null }) })

  it('en ånger inom fristen före leveransstart avslutar avtalet direkt och kunden får kvitto och besked', async () => {
    decides()
    const state = await run({ received_on: '2026-12-10', received_channel: 'phone' })
    expect(state).toMatchObject({ status: 'done', message: expect.stringMatching(/Kvittot|Beslutet är sparat/) })
    expect(calls.map((call) => call.fn)).toEqual(['gridex_register_staff_withdrawal_v1', 'gridex_decide_customer_withdrawal_v1'])
    expect(calls[1].args).toMatchObject({ p_company_id: 'company-a', p_customer_id: CUSTOMER, p_contract_id: CONTRACT, p_decision: 'valid', p_actor_user_id: ACTOR })
    expect(mails).toHaveLength(1)
    expect(decisionMails).toEqual([expect.objectContaining({ to: 'kund@example.test', idempotencyKey: `withdrawal-decision:${uuid(50)}`, emailType: 'withdrawal.decision' })])
  })

  it('misslyckas avslutet är ångern ändå registrerad och personalen får veta vad som återstår', async () => {
    const register = answer
    answer = (fn, args) => fn === 'gridex_decide_customer_withdrawal_v1' ? { data: null, error: { message: 'deadlock detected' } } : register(fn, args)
    expect(await message({ received_on: '2026-12-10', received_channel: 'phone' })).toMatch(/Ångern är registrerad.*Välj Ångern gäller/)
  })

  it('en sen ånger registreras för prövning utan att avtalet avslutas', async () => {
    const register = answer
    answer = (fn, args) => {
      const result = register(fn, args)
      if (fn === 'gridex_register_staff_withdrawal_v1') ((result.data as Row).details as Row).withinDeadline = false
      return result
    }
    vi.setSystemTime(new Date('2026-12-28T09:00:00Z'))
    expect(await message({ received_on: '2026-12-20', received_channel: 'phone' })).toMatch(/Pröva vilken ångerinformation/)
    expect(calls.map((call) => call.fn)).not.toContain('gridex_decide_customer_withdrawal_v1')
  })

  it('beslutet kräver ett val och ett skäl, och kunden får skälet', async () => {
    expect(await message({ intent: 'decide', decision: 'kanske', reason: 'Prövat' })).toMatch(/Välj om ångern gäller/)
    expect(await message({ intent: 'decide', decision: 'invalid', reason: ' ' })).toMatch(/Ange skälet/)
    expect(calls).toEqual([])
    decides({ ...DECISION, decision: 'invalid', reason: 'Du fick informationen den 1 december' }, 'signed')
    expect(await message({ intent: 'decide', decision: 'invalid', reason: 'Du fick informationen den 1 december' })).toMatch(/Beslutet är sparat\. Beskedet skickas/)
    const { text } = await (decisionMails[0].content as () => Promise<{ text: string }>)()
    expect(text).toMatch(/Ångern gäller inte\. Avtalet fortsätter att gälla\./)
    expect(text).toContain('Skäl: Du fick informationen den 1 december')
  })

  it('beskedet säger att fullmakten är återkallad och när pengarna betalas tillbaka', async () => {
    decides()
    tables.customer_refunds = [{ company_id: 'company-a', customer_id: CUSTOMER, source_type: 'withdrawal', contract_id: CONTRACT, amount_inc_vat: 500, due_on: '2026-12-24', status: 'open' }]
    await run({ intent: 'decide', decision: 'valid', reason: 'Informationen saknades' })
    const { text } = await (decisionMails[0].content as () => Promise<{ text: string }>)()
    for (const part of ['ångern gäller. Avtalet är avslutat.', 'Vi fortsätter inte med bytet', 'Fullmakten som du lämnade med avtalet är återkallad.', 'tillbaka senast 2026-12-24']) expect(text).toContain(part)
  })

  const html = (withdrawal: ContractWithdrawal, view: Parameters<typeof DeliveredWithdrawalForm>[0]['view'] = null, canDecide = true) =>
    renderToStaticMarkup(createElement(DeliveredWithdrawalForm, { customerId: CUSTOMER, contractId: CONTRACT, withdrawal, view, unavailable: false, canRegister: false, canDecide, today: '2026-12-14' })).replace(/\u00a0/g, ' ')
  const open: ContractWithdrawal = { caseId: uuid(20), receivedOn: '2026-12-20', open: true, withinDeadline: false, decision: null, refunds: [], paymentChecks: [] }

  it('kortet visar valet, beslutet och återbetalningen med belopp och sista dag', async () => {
    expect(html(open)).toMatch(/value="valid"[\s\S]*value="invalid"/)
    expect(html({ ...open, withinDeadline: true })).not.toContain('value="invalid"')
    expect(html(open, null, false)).not.toContain('name="decision"')
    const decided = html({ ...open, open: false, decision: { id: uuid(50), decision: 'valid', reason: 'Informationen saknades', decidedOn: '2026-12-21' }, refunds: [{ amountIncVat: '500.00', dueOn: '2027-01-03', status: 'open' }] })
    expect(decided).toContain('Beslut 2026-12-21: ångern gäller.')
    expect(decided).toContain('Betala tillbaka 500,00 kr till kunden senast 2027-01-03')
    expect(decided).not.toContain('name="decision"')
  })

  it('kortet läser det ärende som gäller, i kundens bolag', async () => {
    const row = { company_id: 'company-a', customer_id: CUSTOMER, case_type: 'withdrawal', customer_contract_id: CONTRACT, withdrawal_requested_at: '2026-12-10T11:00:00Z' }
    tables.customer_cases = [{ ...row, id: uuid(21), status: 'resolved', metadata: { withdrawalDecision: { ...DECISION, decision: 'invalid' } } },
      { ...row, id: uuid(22), status: 'action_required', metadata: { informationReviewRequired: true } }, { ...row, id: uuid(23), company_id: 'company-b', status: 'action_required', metadata: {} }]
    expect((await listContractWithdrawals('company-a', CUSTOMER)).get(CONTRACT)).toMatchObject({ caseId: uuid(22), open: true, withinDeadline: false, receivedOn: '2026-12-10' })
  })
})

describe('fakturans pris för elen före ångern', () => {
  const price = () => calculatePricingPreviewForUnderlay({ companyId: 'company-a', billingUnderlayId: uuid(30), persist: false })
  beforeEach(() => {
    tables.billing_underlays = [{ id: uuid(30), company_id: 'company-a', customer_id: CUSTOMER, metering_point_id: uuid(4), contract_id: CONTRACT, supply_period_id: PERIOD, contract_price_snapshot_id: uuid(7), underlay_year: 2026,
      underlay_month: 12, total_kwh: 100, price_area: 'SE3', pricing_snapshot: { contract_type: 'fixed', vat_rate: 0.25 } }]
  })
  const decided = (over: Row = {}) => { tables.customer_withdrawal_settlements = [{ id: uuid(40), company_id: 'company-a', charge_period_id: PERIOD, status: 'charge', ...over }] }

  it('tar bara ut elpriset för den godkända delen, och samma belopp som personalen godkände', async () => {
    expect((await price()).totalIncVat).toBe(192.5)
    decided()
    expect(await price()).toMatchObject({ errors: [], totalIncVat: 131.25 })
    decided({ company_id: 'company-b' })
    expect((await price()).totalIncVat).toBe(192.5)
  })

  it('stoppar prissättningen när beslutet inte kan läsas', async () => {
    failing = 'customer_withdrawal_settlements'
    await expect(price()).rejects.toMatchObject({ message: 'read failed' })
  })
})
