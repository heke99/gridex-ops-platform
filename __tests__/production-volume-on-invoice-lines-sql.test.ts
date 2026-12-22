// finding: ägarbeslut 2026-12-19 punkt 9 — producerad volym på fakturan
// Informationsraden om kundens produktion (0 kr) följer med när en enskild faktura utfärdas (FK-03-triggern
// kopierar den låsta prisberäkningens rader) utan att fakturans belopp eller momsavstämning ändras. Tabellerna
// läses ur supabase/schema.sql och FK-03-migrationen körs oförändrad.
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

const id = (value: number) => `39000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const company = id(1), customer = id(10), underlay = id(20), run = id(30), item = id(40), invoice = id(50)
let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema gridex_invoice_groups; create table public.companies(id uuid primary key);`)
  for (const name of ['public.customer_invoices', 'public.customer_invoice_lines', 'public.invoice_export_items',
    'public.pricing_runs', 'public.pricing_preview_lines']) await db.exec(tableDdl(name))
  await db.exec(readMigration('20261224280000_issue_single_invoice_lines_at_dispatch.sql'))
  await db.exec(`
    insert into public.companies(id) values ('${company}');
    insert into public.pricing_runs(id, company_id, billing_underlay_id, customer_id, status, locked_at, total_ex_vat, vat_amount, total_inc_vat)
    values ('${run}','${company}','${underlay}','${customer}','locked','2026-12-18T10:00:00Z',100.00,25.00,125.00);
    insert into public.pricing_preview_lines(id, company_id, pricing_run_id, billing_underlay_id, line_type, description, quantity, unit,
      unit_price_ex_vat, amount_ex_vat, vat_rate, vat_amount, amount_inc_vat, sort_order, metadata)
    values ('${id(70)}','${company}','${run}','${underlay}','base_price','Elpris',200,'kWh',0.5,100.00,0.25,25.00,125.00,10,'{}'),
           ('${id(71)}','${company}','${run}','${underlay}','production_information',
            'Din elproduktion under perioden: 123,25 kWh (information, ingår inte i fakturans belopp)',123.25,'kWh',null,0,0.25,0,0,10000,
            '{"informational":true,"production_series":"production","produced_kwh":"123.25"}');
    insert into public.invoice_export_items(id, company_id, export_run_id, customer_id, billing_underlay_id, pricing_run_id, status)
    values ('${item}','${company}','${id(60)}','${customer}','${underlay}','${run}','pending');
    insert into public.customer_invoices(id, company_id, customer_id, billing_underlay_id, invoice_export_item_id, partner_invoice_reference, invoice_reference,
      status, currency, amount_ex_vat, vat_amount, amount_inc_vat, source_system)
    values ('${invoice}','${company}','${customer}','${underlay}','${item}','P-1','ref','draft','SEK',100.00,25.00,125.00,'canonical_invoice_export');
  `)
})

afterEach(async () => { await db.close() })

it('issues the invoice with the produced volume as a 0 kr information line', async () => {
  await db.query(`update public.customer_invoices set status='sent', issued_at='2026-12-19T12:00:00Z' where id=$1`, [invoice])
  const lines = (await db.query<{ line_type: string; quantity: string; unit: string; amount_ex_vat: string; vat_amount: string;
    amount_inc_vat: string; produced: string }>(
    `select line_type, quantity::text, unit, amount_ex_vat::text, vat_amount::text, amount_inc_vat::text, metadata->>'produced_kwh' as produced
       from public.customer_invoice_lines where invoice_id=$1 order by sort_order`, [invoice])).rows
  expect(lines).toEqual([
    { line_type: 'base_price', quantity: '200', unit: 'kWh', amount_ex_vat: '100.00', vat_amount: '25.00', amount_inc_vat: '125.00', produced: null },
    { line_type: 'production_information', quantity: '123.25', unit: 'kWh', amount_ex_vat: '0', vat_amount: '0', amount_inc_vat: '0', produced: '123.25' },
  ])
  const status = (await db.query<{ status: string }>(`select status from public.customer_invoices where id=$1`, [invoice])).rows[0]
  expect(status.status).toBe('sent')
})
