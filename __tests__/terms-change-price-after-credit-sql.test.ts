// Slutgranskning 2026-12-22: what the final database functions do together with every migration of the wave applied in
// order. A lower price after a notice about changed terms can be approved once the invoices for that time are fully
// credited, as the refusal says; and no later migration has brought back the old consumer test.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { databaseRefusalText } from '@/lib/errors/databaseRefusals'
import { asRole, createWaveDatabase, insertFixture } from './helpers/waveDatabase'

type Json = Record<string, unknown>
const id = (n: number) => `99941000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [A, B, customer, staff, contract, meter, supply, version, notice, foreign] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0xa].map(id)
const at = { created_at: '2026-06-01T00:00:00Z', updated_at: '2026-06-01T00:00:00Z' }
const RIGHT = 'Vid avtal utan bindningstid, och efter bindningstidens slut, får Bolag A även justera påslaget på den rörliga prisandelen och månadsavgiften vid dokumenterade förändringar av relevanta kostnader.'

let db: PGlite
const service = async <R = Json>(sql: string, args: unknown[] = []) => (await asRole<{ r: R }>(db, 'service_role', `select ${sql} r`, args))[0].r
const plan = (markup: number) => service('public.gridex_plan_terms_change_price_v1($1,$2,$3,null,null,$4)', [A, staff, notice, markup])
const apply = () => service<Json>('public.gridex_apply_terms_change_price_v1($1,$2,$3)', [A, staff, notice])
const credit = (invoice: string, lines: unknown = null) => service<Json>('public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,$5,$6::jsonb)',
  [A, invoice, staff, `credit-${invoice.slice(-6)}`, 'Fel pris', lines === null ? null : JSON.stringify(lines)])
async function refused(work: () => Promise<unknown>, message: string) {
  await db.exec('savepoint refused')
  await expect(work()).rejects.toThrow(message)
  await db.exec(`rollback to savepoint refused; reset role; select set_config('request.jwt.claims', '', false)`)
}

const underlayOf = (n: number) => id(0x100 + n), invoiceOf = (n: number) => id(0x200 + n), lineOf = (n: number) => id(0x300 + n)
/** A month with its billing underlay, bound to the signed price; sent as an invoice of 1 000 kr unless told otherwise. */
async function month(n: number, invoiced = true) {
  const last = new Date(Date.UTC(2026, n, 0)).toISOString().slice(0, 10), first = `${last.slice(0, 8)}01`
  await insertFixture(db, 'public.billing_underlays', { id: underlayOf(n), company_id: A, customer_id: customer, contract_id: contract, metering_point_id: meter, supply_period_id: supply, underlay_year: 2026, underlay_month: n,
    billing_period_start: first, billing_period_end: last, energy_direction: 'consumption', settlement_type: 'invoice', status: 'validated', readiness_status: 'ready', total_kwh: 700, currency: 'SEK', payload: {}, pricing_snapshot: {},
    contract_price_snapshot_id: version, pricing_snapshot_id: version, ...(invoiced ? { invoice_export_locked_at: `${last}T10:00:00Z`, invoice_readiness_status: 'invoiced' } : {}), ...at })
  await insertFixture(db, 'gridex_billing_source.underlay_bindings', { underlay_id: underlayOf(n), company_id: A, source_basis: {}, source_basis_hash: 'a'.repeat(64), exact_total_kwh: 700 })
  if (!invoiced) return
  await insertFixture(db, 'public.customer_invoices', { id: invoiceOf(n), company_id: A, customer_id: customer, customer_contract_id: contract, contract_id: contract, billing_underlay_id: underlayOf(n), invoice_number: `F-${n}`,
    invoice_reference: `R-${n}`, partner_invoice_reference: `P-${n}`, status: 'sent', issued_at: `${last}T10:00:00Z`, currency: 'SEK', amount_ex_vat: 800, vat_amount: 200, amount_inc_vat: 1000, source_system: 'canonical_invoice_export', period_start: first, period_end: last, metadata: {}, ...at })
  await insertFixture(db, 'public.customer_invoice_lines', { id: lineOf(n), company_id: A, invoice_id: invoiceOf(n), description: 'El', amount_ex_vat: 800, vat_amount: 200, amount_inc_vat: 1000, vat_rate: 0.25, sort_order: 1, ...at })
}

beforeAll(async () => {
  db = await createWaveDatabase()
  for (const [key, slug] of [[A, 'a'], [B, 'b']]) await insertFixture(db, 'public.companies', { id: key, name: `Bolag ${slug}`, slug: `bolag-${slug}`, status: 'active', is_active: true, is_paused: false })
  // The retention classes every change of an invoice is checked against, which the schema export does not carry.
  for (const [file, table] of [['20261001070000_ediel_finance_copy_class_retention', 'finance_class_catalog'], ['20261001071000_ediel_invoice_file_copy_class_retention', 'invoice_file_catalog']])
    await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8').match(new RegExp(String.raw`INSERT INTO gridex_ediel_retention\.${table} VALUES[\s\S]*?;`))![0])
  await insertFixture(db, 'public.customers', { id: customer, company_id: A, customer_type: 'private', status: 'active' })
  await insertFixture(db, 'public.customers', { id: foreign, company_id: B, customer_type: 'private', status: 'active' })
  await insertFixture(db, 'auth.users', { id: staff, email: 'staff@example.test' })
  const site = id(0x9f1)
  await insertFixture(db, 'public.customer_sites', { id: site, company_id: A, customer_id: customer, site_name: 'Hemma', status: 'active', ...at })
  await insertFixture(db, 'public.metering_points', { id: meter, company_id: A, customer_id: customer, site_id: site, metering_point_id: '735999000000000001', ...at })
  await insertFixture(db, 'public.customer_contracts', { id: contract, company_id: A, customer_id: customer, metering_point_id: meter, status: 'active', contract_name: 'Rörligt', contract_type: 'variable_monthly', binding_months: 0,
    starts_at: '2025-05-01', actual_start_date: '2025-05-01', energy_direction: 'consumption', contract_price_snapshot_id: version, spot_markup_ore_per_kwh: 6, monthly_fee_sek: 49, signed_at: '2025-04-01T10:00:00Z', ...at })
  const base = [{ source_type: 'spot', weight_percent: 100, price_area: 'SE3' }]
  const components = [{ name: 'Månadsavgift', component_code: 'monthly_fee', component_type: 'fixed_monthly_fee', calculation_type: 'fixed_monthly', unit: 'sek_month', amount: 49 },
    { name: 'Påslag', component_code: 'spot_markup', component_type: 'spot_markup', calculation_type: 'per_kwh', unit: 'ore_per_kwh', amount: 6 }]
  await insertFixture(db, 'public.contract_price_snapshots', { id: version, company_id: A, contract_id: contract, customer_id: customer, pricing_model: 'spot', source: 'signature_prepare', valid_from: '2025-05-01', snapshot_hash: 'a'.repeat(64),
    base_price_components_snapshot: base, price_components_snapshot: components, snapshot_json: { contract_type: 'variable_monthly', interval_resolution: 'monthly', price_area: 'SE3', base_price_components_snapshot: base, price_components_snapshot: components } })
  await insertFixture(db, 'public.customer_contract_signature_requests', { id: id(0x20), company_id: A, customer_id: customer, customer_contract_id: contract, token_hash: 'c'.repeat(64), recipient_email: 'kund@example.test', expires_at: '2025-05-01T10:00:00Z', used_at: '2025-04-01T10:00:00Z',
    contract_document: { blocks: [{ type: 'paragraph', lines: [[{ text: RIGHT }]] }] }, contract_document_sha256: 'd'.repeat(64), contract_template_body_sha256: 'e'.repeat(64), contract_template_version_id: id(0x21), created_at: '2025-04-01T00:00:00Z' })
  await insertFixture(db, 'public.customer_legal_records', { id: notice, company_id: A, customer_id: customer, contract_id: contract, kind: 'terms_change_notice', legal_basis: '9 kap. 18 b § ellagen', occurred_on: '2026-07-20', due_by: '2026-10-01', details: { noticeReference: 'BREV-1' } })
  await db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable security definer set search_path = pg_catalog as
    $$ select p_company_id = '${A}' and p_actor_user_id = '${staff}' $$;
create schema if not exists private`)
  // Not in the schema export.
  await db.exec(readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8').match(/create or replace function private\.gridex_normalize_fixed_area_snapshot_v1\(p_snapshot jsonb\)[\s\S]*?\$\$;/)![0])
}, 300000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback; reset role') })

describe('a lower price for time that is already invoiced', () => {
  it('applies from the day in the notice when every invoice for that time is fully credited', async () => {
    await month(9); await month(10); await month(11)
    await plan(4)
    await refused(apply, 'terms_change_price_lower_already_invoiced')
    expect(await credit(invoiceOf(10))).toMatchObject({ originalStatus: 'credited' })
    // November is still invoiced with the earlier price.
    await refused(apply, 'terms_change_price_lower_already_invoiced')
    await credit(invoiceOf(11))
    expect((await db.query<Json>('select invoice_export_locked_at is not null as locked, invoice_readiness_status as state from public.billing_underlays where id = $1', [underlayOf(10)])).rows).toEqual([{ locked: true, state: 'credited' }])
    expect(await apply()).toMatchObject({ valid_from: '2026-10-01', unchanged: false })
  })
  it('stays refused while a part of the invoice remains, or another invoice covers the time', async () => {
    await month(10)
    await plan(4)
    await credit(invoiceOf(10), [{ line_id: lineOf(10), amount_ex_vat: '100.00' }])
    await refused(apply, 'terms_change_price_lower_already_invoiced')
    await service<Json>('public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,$5,null)', [A, invoiceOf(10), staff, 'credit-the-rest', 'Resten'])
    await insertFixture(db, 'public.customer_invoices', { id: id(0x250), company_id: A, customer_id: customer, billing_underlay_id: underlayOf(10), invoice_number: 'F-X', invoice_reference: 'R-X', partner_invoice_reference: 'P-X', status: 'sent', currency: 'SEK',
      amount_ex_vat: 8, vat_amount: 2, amount_inc_vat: 10, source_system: 'canonical_invoice_export', period_start: '2026-10-01', period_end: '2026-10-31', metadata: {}, ...at })
    await refused(apply, 'terms_change_price_lower_already_invoiced')
  })
  it('counts a consolidated invoice through its own underlays', async () => {
    await month(10)
    await db.exec('set local session_replication_role = replica')
    await db.query(`update public.customer_invoices set billing_underlay_id = null, contract_id = null, customer_contract_id = null, source_system = 'invoice_group_v1' where id = $1`, [invoiceOf(10)])
    await db.exec('set local session_replication_role = origin')
    await insertFixture(db, 'gridex_invoice_groups.sources', { company_id: A, invoice_id: invoiceOf(10), billing_underlay_id: underlayOf(10), snapshot: {} })
    await plan(4)
    await refused(apply, 'terms_change_price_lower_already_invoiced')
    await db.exec('set local session_replication_role = replica')
    await db.query(`update public.customer_invoices set status = 'credited' where id = $1`, [invoiceOf(10)])
    await db.exec('set local session_replication_role = origin')
    expect(await apply()).toMatchObject({ valid_from: '2026-10-01' })
  })
  it('the refusal says that the whole invoice must be credited and what happens with the credited time', () => {
    const text = databaseRefusalText('terms_change_price_lower_already_invoiced')
    expect(text).toContain('Kreditera hela beloppet')
    expect(text).toContain('faktureras inte om automatiskt')
  })
})

it('a raised price starts after a month whose billing underlay is finished but not invoiced', async () => {
  await month(10, false)
  await plan(8)
  expect(await apply()).toMatchObject({ valid_from: '2026-11-01' })
})

describe('no later migration has replaced what an earlier one corrected', () => {
  it('an association is not a consumer in the invoice interval control', async () => {
    await insertFixture(db, 'public.customer_supply_periods', { id: supply, company_id: A, customer_id: customer, metering_point_id: meter, contract_id: contract, status: 'active', start_date: '2026-01-01', ...at })
    const found = async (type: string | null) => {
      await db.query('update public.customers set customer_type = $1 where id = $2', [type, customer])
      return (await service<Json[]>(`public.gridex_invoice_cadence_candidates_v1($1,'2026-06-01')`, [A])).map(row => row.consumer)
    }
    await db.exec('set local session_replication_role = replica')
    expect([await found('private'), await found('association'), await found('business')]).toEqual([[true], [false], [false]])
  })
  it.each([
    ['public.gridex_contract_price_change_notice_guard_v1', 'gridex_customer_type_is_consumer_v1'],
    ['gridex_invoice_groups.customer_is_consumer_v1', 'gridex_customer_type_is_consumer_v1'],
    ['gridex_billing_source.terms_change_price_basis_v1', 'gridex_customer_type_is_consumer_v1'],
    ['gridex_billing_source.renewal_price_applies_v1', 'contract_terms_change_price_v1'],
    ['public.gridex_list_manual_invoice_lines_v1', 'fee_type'],
    ['gridex_invoice_groups.manual_line_fee_basis_v1', 'payment_reminder'],
  ])('%s keeps %s', async (name, marker) => {
    const { rows } = await db.query<{ prosrc: string }>('select prosrc from pg_proc where oid = to_regproc($1)', [name])
    expect(rows).toHaveLength(1)
    expect(rows[0].prosrc).toContain(marker)
  })
})
