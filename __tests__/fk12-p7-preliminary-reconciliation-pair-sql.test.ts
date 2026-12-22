// finding: FK-12 P7 (ägarbeslut 2026-12-19 punkt 8)
// Avstämningsparet för en låst preliminär period sparas i en transaktion: kreditbenet binds till den
// utfärdade preliminära fakturans sparade rader (antal och sha256), slutfakturan sparas genom den
// vanliga underlagsskrivaren. Tabellerna och den icke-klara underlagsskrivaren läses ur
// supabase/schema.sql; migrationen körs oförändrad. Den kvalificerande underlagsskrivaren
// (gridex_store_billing_underlay) ersätts av en loggande stubbe, den har egna tester.
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { functionDdl, readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

const id = (value: number) => `34000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const companyA = id(1), companyB = id(2)
const customer = id(10), point = id(11), supply = id(12), contract = id(13), site = id(14), snapshot = id(15)
const original = id(20), invoice = id(30), foreignInvoice = id(31)
const start = '2026-09-30T22:00:00+00:00', end = '2026-10-31T23:00:00+00:00'

let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gridex_billing_source; create schema gridex_invoice_groups;
    create table gridex_invoice_groups.single_credit_notes(id uuid primary key default gen_random_uuid(), company_id uuid not null, original_invoice_id uuid not null);
    create table public.charge_store_calls(company_id uuid, underlay jsonb, items jsonb, actor uuid);
    -- Only the tenant keys that the non-ready writer checks.
    create table public.customers(id uuid primary key, company_id uuid not null);
    create table public.metering_points(id uuid primary key, company_id uuid not null);
  `)
  for (const name of ['public.billing_underlays', 'public.billing_underlay_items', 'public.billing_underlay_events',
    'public.billing_period_locks', 'public.customer_invoices', 'public.customer_invoice_lines']) {
    await db.exec(tableDdl(name))
  }
  await db.exec(`CREATE UNIQUE INDEX billing_underlays_company_segment_uidx ON public.billing_underlays USING btree (company_id, customer_id, metering_point_id, underlay_year, underlay_month, billing_period_start, billing_period_end, energy_direction);`)
  await db.exec(functionDdl('gridex_billing_source.gridex_store_billing_underlay_before_source_v2'))
  await db.exec(`
    create function public.gridex_store_billing_underlay(p_company_id uuid, p_underlay jsonb, p_items jsonb, p_actor_user_id uuid default null)
    returns uuid language plpgsql security definer set search_path to 'public','pg_temp' as $$
    begin
      insert into public.charge_store_calls values (p_company_id, p_underlay, p_items, p_actor_user_id);
      return gridex_billing_source.gridex_store_billing_underlay_before_source_v2(p_company_id, p_underlay, '[]'::jsonb, p_actor_user_id);
    end $$;
  `)
  await db.exec(readMigration('20261224340000_store_preliminary_reconciliation_pair.sql'))
  await db.exec(`
    insert into public.customers(id, company_id) values ('${customer}', '${companyA}');
    insert into public.metering_points(id, company_id) values ('${point}', '${companyA}');
    insert into public.billing_period_locks(company_id, billing_year, billing_month, status) values ('${companyA}', 2026, 10, 'locked');
    insert into public.billing_underlays(id, company_id, customer_id, site_id, customer_site_id, metering_point_id, supply_period_id, contract_id,
      pricing_snapshot_id, contract_price_snapshot_id, price_area, underlay_year, underlay_month, billing_period_start, billing_period_end,
      energy_direction, settlement_type, status, readiness_status, total_kwh, source_system, payload, pricing_snapshot)
    values ('${original}', '${companyA}', '${customer}', '${site}', '${site}', '${point}', '${supply}', '${contract}', '${snapshot}', '${snapshot}',
      'SE3', 2026, 10, '2026-10-01', '2026-11-01', 'consumption', 'invoice', 'exported', 'estimated_preliminary', 120, 'consumption_estimate',
      jsonb_build_object('estimate', jsonb_build_object('preliminary', true), 'billing_period_start_instant', '${start}', 'billing_period_end_instant', '${end}'),
      '{"contract_type":"fixed"}');
    insert into public.customer_invoices(id, company_id, customer_id, billing_underlay_id, invoice_number, invoice_reference, partner_invoice_reference, status, currency,
      amount_ex_vat, vat_amount, amount_inc_vat, source_system, issued_at)
    values ('${invoice}', '${companyA}', '${customer}', '${original}', 'F-100042', 'ref-a', 'P-a', 'sent', 'SEK', 0.01, 0, 0.01, 'canonical_invoice_export', '2026-11-05T10:00:00Z'),
           ('${foreignInvoice}', '${companyB}', '${customer}', '${original}', 'F-900001', 'ref-b', 'P-b', 'sent', 'SEK', 0.01, 0, 0.01, 'canonical_invoice_export', '2026-11-05T10:00:00Z');
    insert into public.customer_invoice_lines(id, company_id, invoice_id, customer_id, line_type, description, quantity, unit, unit_price,
      amount_ex_vat, vat_rate, vat_amount, amount_inc_vat, sort_order)
    values ('${id(40)}', '${companyA}', '${invoice}', '${customer}', 'base_price', 'Elpris', 120, 'kWh', 0.5, 60.00, 0.25, 15.01, 75.01, 1),
           ('${id(41)}', '${companyA}', '${invoice}', '${customer}', 'price_component', 'Månadsavgift', 1, 'month', 49, 49.00, 0.25, 12.25, 61.25, 2),
           ('${id(42)}', '${companyA}', '${invoice}', '${customer}', 'price_component', 'Välkomstrabatt', 1, 'month', -109, -108.99, 0.25, -27.26, -136.25, 3),
           ('${id(43)}', '${companyB}', '${foreignInvoice}', '${customer}', 'base_price', 'Elpris', 1, 'kWh', 0.01, 0.01, 0.25, 0, 0.01, 1);
  `)
})

afterEach(async () => { await db.close() })

function charge(override: Record<string, unknown> = {}, payload: Record<string, unknown> = {}) {
  return {
    underlay: {
      customer_id: customer, site_id: site, customer_site_id: site, metering_point_id: point, supply_period_id: supply, contract_id: contract,
      pricing_snapshot_id: snapshot, contract_price_snapshot_id: snapshot, price_area: 'SE3', underlay_year: 2026, underlay_month: 12,
      billing_period_start: start, billing_period_end: end, energy_direction: 'consumption', settlement_type: 'invoice',
      status: 'validated', readiness_status: 'ready', total_kwh: '100', source_system: 'consumption_estimate_reconciliation',
      payload: { reconciliation_of: original, reconciliation_role: 'charge_final', credited_invoice_id: invoice, ...payload },
      ...override,
    },
    items: [{ source_normalized_metering_value_id: id(90), quantity_kwh: '100' }],
  }
}

async function store(company = companyA, command = charge(), invoiceId = invoice) {
  await db.exec('set role service_role')
  try {
    const result = await db.query<{ r: Record<string, unknown> }>(
      'select public.gridex_store_preliminary_reconciliation_v1($1, $2, $3, $4, $5) as r', [company, original, invoiceId, command, id(99)])
    return result.rows[0].r
  } finally {
    await db.exec('reset role')
  }
}

async function legs() {
  return (await db.query<{ role: string; energy_direction: string; settlement_type: string; underlay_month: number; total_kwh: string;
    status: string; readiness_status: string; payload: Record<string, unknown> }>(
    `select payload->>'reconciliation_role' as role, energy_direction, settlement_type, underlay_month, total_kwh::text, status,
       readiness_status, payload from public.billing_underlays where payload ? 'reconciliation_of' order by role`)).rows
}

describe('FK-12 P7: preliminary reconciliation pair', () => {
  it('stores the credit bound to the issued invoice lines and the final charge through the underlay writer', async () => {
    const result = await store()
    expect(result).toMatchObject({ invoiceId: invoice, creditedLineCount: 3 })
    expect(String(result.creditedLinesSha256)).toMatch(/^[a-f0-9]{64}$/)
    const [credit, final] = (await legs()).sort((a, b) => a.role.localeCompare(b.role)).reverse()
    expect(credit).toMatchObject({ role: 'credit_preliminary', energy_direction: 'consumption_correction', settlement_type: 'credit_invoice',
      underlay_month: 12, total_kwh: '120', status: 'validated', readiness_status: 'ready' })
    expect(credit.payload).toMatchObject({ reconciliation_of: original, credited_invoice_id: invoice, credited_invoice_number: 'F-100042',
      credited_line_count: 3, credited_lines_sha256: result.creditedLinesSha256, reconciled_month: '2026-10',
      billing_period_start_instant: '2026-09-30T22:00:00+00:00', billing_period_end_instant: '2026-10-31T23:00:00+00:00' })
    expect(final).toMatchObject({ role: 'charge_final', energy_direction: 'consumption', settlement_type: 'invoice', underlay_month: 12 })
    const calls = (await db.query<{ items: unknown[] }>('select items from public.charge_store_calls')).rows
    expect(calls).toHaveLength(1)
    expect(calls[0].items).toEqual(charge().items)
  })

  it('replays the same pair and refuses a different credit basis', async () => {
    const first = await store()
    const again = await store()
    expect(again.creditUnderlayId).toBe(first.creditUnderlayId)
    expect(await legs()).toHaveLength(2)
    await db.exec(`update public.customer_invoice_lines set description='Elpris (ny text)' where id='${id(40)}'`)
    expect((await store()).creditUnderlayId).toBe(first.creditUnderlayId)
    await db.exec(`update public.customer_invoice_lines set quantity=121 where id='${id(40)}'`)
    await expect(store()).rejects.toThrow('preliminary_reconciliation_conflict')
  })

  it.each([
    { name: 'the invoice is a draft', sql: `update public.customer_invoices set status='draft' where id='${invoice}'`, error: 'preliminary_reconciliation_invoice_invalid' },
    { name: 'the invoice is consolidated', sql: `update public.customer_invoices set source_system='invoice_group_v1' where id='${invoice}'`, error: 'preliminary_reconciliation_invoice_invalid' },
    { name: 'the invoice already has a credit note', sql: `insert into gridex_invoice_groups.single_credit_notes(company_id, original_invoice_id) values ('${companyA}', '${invoice}')`, error: 'preliminary_reconciliation_invoice_already_credited' },
    { name: 'the stored lines do not add up to the invoice', sql: `update public.customer_invoices set amount_inc_vat=0.02, amount_ex_vat=0.02 where id='${invoice}'`, error: 'preliminary_reconciliation_invoice_lines_required' },
    { name: 'the invoice has no stored lines', sql: `delete from public.customer_invoice_lines where invoice_id='${invoice}'`, error: 'preliminary_reconciliation_invoice_lines_required' },
    { name: 'the original month is still open', sql: `update public.billing_period_locks set status='open'`, error: 'preliminary_reconciliation_month_open' },
  ])('refuses the pair when $name and writes nothing', async ({ sql, error }) => {
    await db.exec(sql)
    await expect(store()).rejects.toThrow(error)
    expect(await legs()).toEqual([])
  })

  it.each([
    { name: 'another original', command: charge({}, { reconciliation_of: id(77) }) },
    { name: 'another credited invoice', command: charge({}, { credited_invoice_id: id(78) }) },
    { name: 'another period', command: charge({ billing_period_end: '2026-10-30T23:00:00+00:00' }) },
    { name: 'the same month as the original', command: charge({ underlay_month: 10 }) },
    { name: 'another customer', command: charge({ customer_id: id(79) }) },
  ])('refuses a final charge for $name', async ({ command }) => {
    await expect(store(companyA, command)).rejects.toThrow('preliminary_reconciliation_charge_invalid')
    expect(await legs()).toEqual([])
  })

  it("never credits another company's invoice or original", async () => {
    await expect(store(companyA, charge({}, { credited_invoice_id: foreignInvoice }), foreignInvoice))
      .rejects.toThrow('preliminary_reconciliation_invoice_invalid')
    await expect(store(companyB)).rejects.toThrow('preliminary_reconciliation_original_invalid')
    expect(await legs()).toEqual([])
  })

  it('is callable only as service_role', async () => {
    await db.exec('set role authenticated')
    await expect(db.query('select public.gridex_store_preliminary_reconciliation_v1($1, $2, $3, $4, $5)',
      [companyA, original, invoice, charge(), id(99)])).rejects.toThrow(/permission denied|service_role_required/)
    await db.exec('reset role')
  })
})
