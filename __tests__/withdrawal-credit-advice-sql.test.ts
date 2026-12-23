// Vad som ska krediteras på en utfärdad faktura när kunden har ångrat avtalet och bara betalar elen före ångern (20261231999720).
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { asRole, createWaveDatabase, insertFixture } from './helpers/waveDatabase'

const id = (n: number) => `99972000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [company, other, customer, staff, contract, supply, approved, point, underlay, run, item, invoice, note] = Array.from({ length: 13 }, (_, i) => id(i + 1))
const at = { created_at: '2027-02-03T08:00:00Z', updated_at: '2027-02-03T08:00:00Z' }
type Advice = { kind: string; deliveredTo: string; creditIncVat: string; keepIncVat: string; lines: Array<{ lineId: string; amountExVat: string }> } | null
let db: PGlite
const advice = async (owner = company) => (await asRole<{ r: Advice }>(db, 'service_role', 'select public.gridex_withdrawal_credit_advice_v1($1,$2) r', [owner, invoice]))[0].r
const change = async (sql: string) => { await db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin`) }

/** Fyra dygn i januari med 10 kWh var, ånger den tredje dagen. Raderna är [typ, netto, metadata]. */
async function invoiced(lines: Array<[string, number, object]>) {
  const total = lines.reduce((sum, [, ex]) => sum + ex * 1.25, 0)
  await insertFixture(db, 'public.customer_invoices', { id: invoice, company_id: company, customer_id: customer, customer_contract_id: contract, billing_underlay_id: underlay, invoice_export_item_id: item, invoice_number: 'F-1', invoice_reference: 'R-1', partner_invoice_reference: 'P-1', status: 'sent', currency: 'SEK',
    amount_ex_vat: total * 0.8, vat_amount: total * 0.2, amount_inc_vat: total, source_system: 'canonical_invoice_export', issued_at: at.created_at, metadata: {}, ...at })
  for (const [n, [line_type, ex, metadata]] of lines.entries()) await insertFixture(db, 'public.customer_invoice_lines', { id: id(100 + n), company_id: company, invoice_id: invoice, customer_id: customer, line_type, description: line_type,
    amount_ex_vat: ex, vat_rate: 0.25, vat_amount: ex * 0.25, amount_inc_vat: ex * 1.25, sort_order: n + 1, metadata, ...at })
}

beforeAll(async () => {
  db = await createWaveDatabase()
  for (const key of [company, other]) await insertFixture(db, 'public.companies', { id: key, name: 'Bolag', slug: key.slice(-4), status: 'active', is_active: true, is_paused: false })
  await insertFixture(db, 'public.customers', { id: customer, company_id: company, customer_type: 'private', status: 'active' })
  await insertFixture(db, 'public.customer_contracts', { id: contract, company_id: company, customer_id: customer, status: 'active', contract_name: 'Elavtal', energy_direction: 'consumption', ...at })
  await insertFixture(db, 'public.billing_underlays', { id: underlay, company_id: company, customer_id: customer, customer_contract_id: contract, contract_id: contract, metering_point_id: point, supply_period_id: supply, underlay_year: 2027, underlay_month: 1, status: 'validated', currency: 'SEK',
    source_system: 'normalized_metering_values', billing_period_start: '2027-01-23', billing_period_end: '2027-01-27', payload: { billing_period_start_instant: '2027-01-22T23:00:00Z', billing_period_end_instant: '2027-01-26T23:00:00Z' },
    readiness_issues: [], pricing_snapshot: {}, invoice_readiness_issues: [], energy_direction: 'consumption', settlement_type: 'invoice', readiness_status: 'ready', ...at })
  for (let day = 0; day < 4; day += 1) {
    const [period_start, period_end] = [day, day + 1].map((n) => new Date(Date.parse('2027-01-22T23:00:00Z') + n * 86_400_000).toISOString())
    await insertFixture(db, 'public.billing_underlay_items', { id: id(50 + day), company_id: company, billing_underlay_id: underlay, period_start, period_end, quantity: 10, quantity_kwh: 10, unit: 'kWh', status: 'ready_for_pricing', warnings: [], metadata: {}, energy_direction: 'consumption', settlement_type: 'invoice', ...at })
    // Spotpriset var dyrast före ångern: 3 + 3 av 10 kr.
    await insertFixture(db, 'public.pricing_interval_evidence', { id: id(60 + day), company_id: company, pricing_run_id: run, billing_underlay_id: underlay, customer_contract_id: contract, metering_interval_start: period_start, metering_interval_end: period_end, resolution: 'hour', consumption_kwh: 10,
      price_sek_per_kwh: day < 2 ? 0.3 : 0.2, amount_ex_vat: day < 2 ? 3 : 2, price_area: 'SE3', evidence_sha256: 'a'.repeat(64), created_at: at.created_at, energy_direction: 'consumption' })
  }
  await insertFixture(db, 'public.invoice_export_items', { id: item, company_id: company, customer_id: customer, export_run_id: id(90), pricing_run_id: run, billing_underlay_id: underlay, provider: 'file_export', environment: 'production', status: 'sent', attempt_count: 0, ...at })
  await insertFixture(db, 'public.customer_withdrawal_settlements', { id: id(91), company_id: company, customer_id: customer, contract_id: contract, received_on: '2027-01-25', status: 'charge', charge_period_id: approved, basis: {}, reason: 'Tidig start', decided_by: staff, decided_at: '2027-02-04T08:00:00Z', created_at: at.created_at })
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback; reset role; set session_replication_role = origin') })

const markup: [string, number, object] = ['spot_markup', 4, { calculation_type: 'per_kwh', input_unit: 'ore_per_kwh' }]
const fee: [string, number, object] = ['monthly_fee', 40, { calculation_type: 'per_month', input_unit: 'sek_month' }]

it('delar elen efter mätvärdena och spotpriset efter timpriserna, och krediterar avgifterna helt', async () => {
  await invoiced([['base_price', 10, { source_type: 'spot', price_basis: 'interval_weighted' }], ['spot_fee', 1, { calculation_type: 'percent_of_spot', input_unit: 'percent' }], markup, fee, ['energy_discount', -2, { calculation_type: 'per_kwh', input_unit: 'ore_per_kwh' }], ['manual_compensation', -4, {}]])
  // Kvar av elen: spot 6,00 + 0,60, påslag 2,00, rabatt -1,00. Ersättningen till kunden ligger kvar.
  expect(await advice()).toEqual({ kind: 'partial', deliveredTo: '2027-01-24', creditIncVat: '56.75', keepIncVat: '4.50',
    lines: [['4.00', 0], ['0.40', 1], ['2.00', 2], ['40.00', 3], ['1.00', 4]].map(([amountExVat, n]) => ({ lineId: id(100 + Number(n)), amountExVat })) })
})

it('ett medelpris för månaden delas efter kWh, och en tidigare kreditnota räknas av', async () => {
  await invoiced([['base_price', 10, { source_type: 'spot' }], markup, fee])
  expect(await advice()).toMatchObject({ kind: 'partial', creditIncVat: '58.75', keepIncVat: '8.75' })
  await insertFixture(db, 'gridex_invoice_groups.single_credit_notes', { id: note, company_id: company, original_invoice_id: invoice, original_invoice_number: 'F-1', credit_number: 'KR-000001', mode: 'lines', idempotency_key: 'key-000001', request_sha256: 'b'.repeat(64), reason: 'Fel', currency: 'SEK',
    amount_ex_vat: -40, vat_amount: -10, amount_inc_vat: -50, issued_by: staff, issued_at: at.created_at })
  await insertFixture(db, 'gridex_invoice_groups.single_credit_note_lines', { company_id: company, credit_note_id: note, original_invoice_id: invoice, original_line_id: id(102), vat_rate: 0.25, amount_ex_vat: -40, vat_amount: -10, amount_inc_vat: -50 })
  expect(await advice()).toMatchObject({ kind: 'partial', creditIncVat: '8.75', keepIncVat: '8.75' })
})

it('en faktura med bara ångrade dagar krediteras hel, och en med bara dagar före ångern får avgifterna krediterade', async () => {
  await invoiced([['base_price', 10, {}], fee])
  await change(`update public.customer_withdrawal_settlements set received_on = '2027-01-23'`)
  expect(await advice()).toMatchObject({ kind: 'full', creditIncVat: '62.50', keepIncVat: '0.00' })
  await change(`update public.customer_withdrawal_settlements set received_on = '2027-01-27'`)
  expect(await advice()).toMatchObject({ kind: 'partial', creditIncVat: '50.00', keepIncVat: '12.50' })
})

it('gäller bara en utfärdad faktura från före beslutet, när kunden ska betala, i det egna bolaget och för tjänsten', async () => {
  await invoiced([['base_price', 10, {}]])
  expect(await advice(other)).toBeNull()
  for (const [sql, back] of [[`update public.customer_withdrawal_settlements set status = 'none'`, `update public.customer_withdrawal_settlements set status = 'charge'`],
    [`update public.customer_invoices set status = 'credited'`, `update public.customer_invoices set status = 'sent'`],
    [`update public.customer_invoices set created_at = '2027-02-05'`, `update public.customer_invoices set created_at = '2027-02-03'`]]) {
    await change(sql)
    expect(await advice()).toBeNull()
    await change(back)
  }
  expect(await advice()).toMatchObject({ kind: 'partial' })
  for (const role of ['anon', 'authenticated']) for (const fn of ['gridex_withdrawal_credit_advice_v1(uuid,uuid)', 'gridex_prepare_withdrawn_rebill_v1(uuid,uuid,uuid)']) {
    expect((await db.query(`select has_function_privilege($1,$2,'execute') f`, [role, `public.${fn}`])).rows).toEqual([{ f: false }])
  }
  await expect(asRole(db, 'service_role', 'select public.gridex_prepare_withdrawn_rebill_v1($1,$2,$3)', [company, staff, underlay])).rejects.toThrow('invoice_rebill_forbidden')
})
