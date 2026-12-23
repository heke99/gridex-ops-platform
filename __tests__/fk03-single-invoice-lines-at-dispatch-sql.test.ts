// finding: FK-03 (K2, N7)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// FK-03: när en enskild faktura utfärdas (draft -> sent/issued) kopieras raderna från
// den låsta prisberäkningen till customer_invoice_lines i samma transaktion. Tabellerna
// läses ur supabase/schema.sql och migrationen körs oförändrad. Raderna på en utfärdad
// faktura kan sedan inte ändras i belopp eller ägarskap.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261231280000_issue_single_invoice_lines_at_dispatch.sql', 'utf8')

function table(qualified: string) {
  const escaped = qualified.replace('.', '\\.')
  const found = schema.match(new RegExp(`CREATE TABLE ${escaped} \\([\\s\\S]*?\\n\\);`))?.[0]
  if (!found) throw new Error('Missing captured table: ' + qualified)
  return found
}

const id = (value: number) => `31000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const companyA = id(1), companyB = id(2)
const customerA = id(10), customerB = id(11)
const underlayA = id(20), underlayB = id(21)
const runA = id(30), runB = id(31)
const itemA = id(40), itemB = id(41)
const invoiceA = id(50), invoiceB = id(51)
const exportRun = id(60)

let db: PGlite

async function lines(invoice: string) {
  const result = await db.query<{ company_id: string; customer_id: string; description: string; line_type: string; amount_ex_vat: string;
    vat_amount: string; amount_inc_vat: string; vat_rate: string; quantity: string | null; unit_price: string | null; unit: string | null;
    sort_order: number; preview: string }>(
    `select company_id, customer_id, description, line_type, amount_ex_vat::text, vat_amount::text, amount_inc_vat::text,
       vat_rate::text, quantity::text, unit_price::text, unit, sort_order, metadata->>'pricing_preview_line_id' as preview
       from public.customer_invoice_lines where invoice_id=$1 order by sort_order`, [invoice])
  return result.rows
}

async function issue(invoice: string, status = 'sent') {
  await db.query(`update public.customer_invoices set status=$2, issued_at='2026-12-19T12:00:00Z' where id=$1`, [invoice, status])
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gridex_invoice_groups;
    create table public.companies(id uuid primary key);
  `)
  for (const name of ['public.customer_invoices', 'public.customer_invoice_lines', 'public.invoice_export_items',
    'public.pricing_runs', 'public.pricing_preview_lines']) {
    await db.exec(table(name))
  }
  await db.exec(forward)
  await db.exec(`
    insert into public.companies(id) values ('${companyA}'),('${companyB}');
    insert into public.pricing_runs(id, company_id, billing_underlay_id, customer_id, status, locked_at, total_ex_vat, vat_amount, total_inc_vat)
    values ('${runA}','${companyA}','${underlayA}','${customerA}','locked','2026-12-18T10:00:00Z',412.50,103.13,515.63),
           ('${runB}','${companyB}','${underlayB}','${customerB}','locked','2026-12-18T10:00:00Z',100.00,25.00,125.00);
    -- Momsen fördelas per momssats: 0,25 * 412,50 = 103,125 -> 103,13 för hela gruppen.
    insert into public.pricing_preview_lines(id, company_id, pricing_run_id, billing_underlay_id, line_type, description, quantity, unit,
      unit_price_ex_vat, amount_ex_vat, vat_rate, vat_amount, amount_inc_vat, sort_order, metadata)
    values ('${id(70)}','${companyA}','${runA}','${underlayA}','energy','Spotpris',750,'kWh',0.45,337.50,0.25,84.38,421.88,10,'{"invoice_price_label":"Spotpris"}'),
           ('${id(71)}','${companyA}','${runA}','${underlayA}','monthly_fee','Fast månadsavgift',1,'month',75,75.00,0.25,18.75,93.75,20,'{}'),
           ('${id(72)}','${companyB}','${runB}','${underlayB}','energy','El',200,'kWh',0.5,100.00,0.25,25.00,125.00,10,'{}');
    insert into public.invoice_export_items(id, company_id, export_run_id, customer_id, billing_underlay_id, pricing_run_id, status)
    values ('${itemA}','${companyA}','${exportRun}','${customerA}','${underlayA}','${runA}','pending'),
           ('${itemB}','${companyB}','${exportRun}','${customerB}','${underlayB}','${runB}','pending');
    insert into public.customer_invoices(id, company_id, customer_id, billing_underlay_id, invoice_export_item_id, partner_invoice_reference, invoice_reference,
      status, currency, amount_ex_vat, vat_amount, amount_inc_vat, source_system)
    values ('${invoiceA}','${companyA}','${customerA}','${underlayA}','${itemA}','P-a','ref-a','draft','SEK',412.50,103.13,515.63,'canonical_invoice_export'),
           ('${invoiceB}','${companyB}','${customerB}','${underlayB}','${itemB}','P-b','ref-b','draft','SEK',100.00,25.00,125.00,'canonical_invoice_export');
  `)
})

afterEach(async () => { await db.close() })

describe('FK-03 fakturarader sparas vid utskick', () => {
  it('kopierar de låsta prisraderna till fakturan när den skickas, i prisberäkningens ordning', async () => {
    expect(await lines(invoiceA)).toEqual([])
    await issue(invoiceA)
    expect(await lines(invoiceA)).toEqual([
      { company_id: companyA, customer_id: customerA, description: 'Spotpris', line_type: 'energy', amount_ex_vat: '337.50', vat_amount: '84.38',
        amount_inc_vat: '421.88', vat_rate: '0.25', quantity: '750', unit_price: '0.45', unit: 'kWh', sort_order: 1, preview: id(70) },
      { company_id: companyA, customer_id: customerA, description: 'Fast månadsavgift', line_type: 'monthly_fee', amount_ex_vat: '75.00',
        vat_amount: '18.75', amount_inc_vat: '93.75', vat_rate: '0.25', quantity: '1', unit_price: '75', unit: 'month', sort_order: 2, preview: id(71) },
    ])
  })

  it('gäller även filvägens status issued och ger inga dubbletter vid en senare statusändring', async () => {
    await issue(invoiceA, 'issued')
    await db.query(`update public.customer_invoices set status='paid' where id=$1`, [invoiceA])
    expect(await lines(invoiceA)).toHaveLength(2)
  })

  it('bolagsisolering: bolag A:s utskick rör aldrig bolag B:s faktura eller prisrader', async () => {
    await issue(invoiceA)
    expect(await lines(invoiceB)).toEqual([])
    const all = await db.query<{ company_id: string }>('select distinct company_id from public.customer_invoice_lines')
    expect(all.rows).toEqual([{ company_id: companyA }])
    await issue(invoiceB)
    expect((await lines(invoiceB)).map(line => [line.company_id, line.preview])).toEqual([[companyB, id(72)]])
  })

  it('en exportpost från ett annat bolag eller en annan kund ger inga rader och stoppar utskicket', async () => {
    await db.exec(`update public.customer_invoices set invoice_export_item_id='${itemB}' where id='${invoiceA}'`)
    await expect(issue(invoiceA)).rejects.toThrow(/single_invoice_lines_source_missing/)
    expect(await lines(invoiceA)).toEqual([])
    const status = await db.query<{ status: string }>('select status from public.customer_invoices where id=$1', [invoiceA])
    expect(status.rows[0].status).toBe('draft')
  })

  it('stoppar utskicket när prisberäkningen inte är låst', async () => {
    await db.exec(`update public.pricing_runs set status='success' where id='${runA}'`)
    await expect(issue(invoiceA)).rejects.toThrow(/single_invoice_lines_source_missing/)
  })

  it('stoppar utskicket när raderna inte summerar exakt till fakturans belopp', async () => {
    await db.exec(`update public.customer_invoices set amount_inc_vat=515.64 where id='${invoiceA}'`)
    await expect(issue(invoiceA)).rejects.toThrow(/single_invoice_lines_not_reconciled/)
    expect(await lines(invoiceA)).toEqual([])
  })

  it('stoppar utskicket när momsen per momssats inte är räknad en gång på momssatsens nettosumma', async () => {
    // Totalerna stämmer mot fakturan (103,12), men 0,25 * 412,50 avrundat är 103,13 för momssatsen.
    await db.exec(`update public.pricing_preview_lines set vat_amount=84.37, amount_inc_vat=421.87 where id='${id(70)}';
      update public.pricing_preview_lines set vat_amount=18.75, amount_inc_vat=93.75 where id='${id(71)}';
      update public.customer_invoices set vat_amount=103.12, amount_inc_vat=515.62 where id='${invoiceA}'`)
    await expect(issue(invoiceA)).rejects.toThrow(/single_invoice_lines_not_reconciled/)
  })

  it('raderna på en utfärdad faktura kan inte ändras, tas bort eller kompletteras', async () => {
    await issue(invoiceA)
    await expect(db.query(`update public.customer_invoice_lines set amount_ex_vat=1 where invoice_id=$1`, [invoiceA]))
      .rejects.toThrow(/customer_invoice_line_issued_immutable/)
    await expect(db.query(`update public.customer_invoice_lines set invoice_id=$2 where invoice_id=$1`, [invoiceA, invoiceB]))
      .rejects.toThrow(/customer_invoice_line_issued_immutable/)
    await expect(db.query(`delete from public.customer_invoice_lines where invoice_id=$1`, [invoiceA]))
      .rejects.toThrow(/customer_invoice_line_issued_immutable/)
    await expect(db.query(`insert into public.customer_invoice_lines(company_id, invoice_id, description, amount_ex_vat, vat_amount, amount_inc_vat, vat_rate)
      values ($1,$2,'Extra',1,0.25,1.25,0.25)`, [companyA, invoiceA])).rejects.toThrow(/customer_invoice_line_issued_immutable/)
    // Fritext kan gallras och ordningen får ändras utan att verifikationen ändras.
    await db.query(`update public.customer_invoice_lines set description='[gallrad]', metadata='{}', sort_order=sort_order+10 where invoice_id=$1`, [invoiceA])
    expect((await lines(invoiceA)).map(line => line.amount_inc_vat)).toEqual(['421.88', '93.75'])
  })

  it('rader på ett utkast kan fortfarande skrivas', async () => {
    await db.query(`insert into public.customer_invoice_lines(company_id, invoice_id, description, amount_ex_vat, vat_amount, amount_inc_vat, vat_rate)
      values ($1,$2,'Utkast',1,0.25,1.25,0.25)`, [companyB, invoiceB])
    await db.query(`delete from public.customer_invoice_lines where invoice_id=$1`, [invoiceB])
    expect(await lines(invoiceB)).toEqual([])
  })
})
