// finding: BILLNEG01.04 (krediterat/kvarvarande belopp i kundportal och kund-API)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Läsfunktionen public.gridex_invoice_credit_totals_v1 körs oförändrad ovanpå
// BILLNEG01.04-migrationen. Fakturatabellerna läses ur supabase/schema.sql;
// behörighetsfunktionen och auth.role() är ändliga portar för utfärdaren.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const creditNotes = readFileSync('supabase/migrations/20261207900000_single_invoice_credit_notes.sql', 'utf8')
const totals = readFileSync('supabase/migrations/20261208000000_invoice_credit_totals_v1.sql', 'utf8')

function table(qualified: string) {
  const escaped = qualified.replace('.', '\\.')
  const found = schema.match(new RegExp(`CREATE TABLE ${escaped} \\([\\s\\S]*?\\n\\);`))?.[0]
  if (!found) throw new Error('Missing captured table: ' + qualified)
  return found
}

const id = (value: number) => `40000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const companyA = id(1), companyB = id(2), actor = id(5)
const invoiceA = id(10), invoiceA2 = id(12), invoiceB = id(11), customerA = id(30), customerB = id(31)
const lineEnergy = id(20), lineFee = id(21), lineB = id(22), lineA2 = id(23)

let db: PGlite

async function issue(args: { company?: string; invoice?: string; key: string; lines?: unknown }) {
  await db.query('select public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,$5,$6)',
    [args.company ?? companyA, args.invoice ?? invoiceA, actor, args.key, 'Fel pris',
      args.lines === undefined ? null : JSON.stringify(args.lines)])
}

async function creditTotals(company: string, invoices: string[]) {
  const result = await db.query<{ invoice_id: string; credited: string; remaining: string | null }>(
    `select invoice_id, credited_amount_inc_vat::text credited, remaining_amount_inc_vat::text remaining
       from public.gridex_invoice_credit_totals_v1($1, $2::uuid[]) order by invoice_id`, [company, invoices])
  return result.rows
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema gridex_invoice_groups; create schema private;
    create function auth.role() returns text language sql stable as $$ select current_setting('fixture.role',true) $$;
    create table public.companies(id uuid primary key, status text not null default 'active',
      is_active boolean not null default true, is_paused boolean not null default false);
    create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
      returns boolean language sql stable as $$ select true $$;
  `)
  await db.exec(table('public.customer_invoices'))
  await db.exec('create unique index customer_invoices_company_id_id_uidx on public.customer_invoices (company_id, id)')
  await db.exec(table('public.customer_invoice_lines'))
  await db.exec('alter table public.customer_invoice_lines add primary key (id)')
  await db.exec(creditNotes)
  await db.exec(totals)
  await db.exec(`
    insert into public.companies(id) values ('${companyA}'),('${companyB}');
    insert into public.customer_invoices(id,company_id,customer_id,source_system,status,currency,issued_at,invoice_number,invoice_reference,
      amount_ex_vat,vat_amount,amount_inc_vat,due_date,partner_invoice_reference)
    values ('${invoiceA}','${companyA}','${customerA}','manual','sent','SEK','2026-11-02T08:00:00Z','F-100','ref-a',300.00,75.00,375.00,'2026-11-30','ref-a'),
           ('${invoiceA2}','${companyA}','${customerA}','manual','sent','SEK','2026-11-02T08:00:00Z','F-101','ref-a2',80.00,20.00,100.00,'2026-11-30','ref-a2'),
           ('${invoiceB}','${companyB}','${customerB}','manual','issued','SEK','2026-11-02T08:00:00Z','F-200','ref-b',100.00,25.00,125.00,'2026-11-30','ref-b');
    insert into public.customer_invoice_lines(id,company_id,invoice_id,description,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate,sort_order)
    values ('${lineEnergy}','${companyA}','${invoiceA}','El',200.00,50.00,250.00,0.25,1),
           ('${lineFee}','${companyA}','${invoiceA}','Fast avgift',100.00,25.00,125.00,0.25,2),
           ('${lineA2}','${companyA}','${invoiceA2}','El',80.00,20.00,100.00,0.25,1),
           ('${lineB}','${companyB}','${invoiceB}','El',100.00,25.00,125.00,0.25,1);
  `)
  await db.exec(`set fixture.role = 'service_role'`)
})

afterEach(async () => { await db.close() })

describe('gridex_invoice_credit_totals_v1', () => {
  it('utan kredit: krediterat 0 och kvar att betala = fakturans belopp', async () => {
    expect(await creditTotals(companyA, [invoiceA, invoiceA2])).toEqual([
      { invoice_id: invoiceA, credited: '0.00', remaining: '375.00' },
      { invoice_id: invoiceA2, credited: '0.00', remaining: '100.00' },
    ])
  })

  it('delkredit: summerar alla utfärdade kreditnotor mot originalet', async () => {
    await issue({ key: 'partial-0001', lines: [{ line_id: lineFee }] })
    await issue({ key: 'partial-0002', lines: [{ line_id: lineEnergy, amount_ex_vat: '40.00' }] })
    expect(await creditTotals(companyA, [invoiceA])).toEqual([
      { invoice_id: invoiceA, credited: '175.00', remaining: '200.00' },
    ])
  })

  it('helkredit: kvar att betala blir 0', async () => {
    await issue({ key: 'full-0001' })
    expect(await creditTotals(companyA, [invoiceA])).toEqual([
      { invoice_id: invoiceA, credited: '375.00', remaining: '0.00' },
    ])
  })

  it('kredit av en annan faktura i samma bolag räknas inte', async () => {
    await issue({ key: 'other-invoice-0001', invoice: invoiceA2 })
    expect(await creditTotals(companyA, [invoiceA, invoiceA2])).toEqual([
      { invoice_id: invoiceA, credited: '0.00', remaining: '375.00' },
      { invoice_id: invoiceA2, credited: '100.00', remaining: '0.00' },
    ])
  })

  it('annat bolag: fakturor utanför p_company_id returneras inte och deras krediter räknas inte', async () => {
    await issue({ key: 'tenant-b-0001', company: companyB, invoice: invoiceB })
    // Bolag A kan inte läsa bolag B:s faktura, inte ens med dess id.
    expect(await creditTotals(companyA, [invoiceA, invoiceB])).toEqual([
      { invoice_id: invoiceA, credited: '0.00', remaining: '375.00' },
    ])
    expect(await creditTotals(companyB, [invoiceA])).toEqual([])
    expect(await creditTotals(companyB, [invoiceB])).toEqual([
      { invoice_id: invoiceB, credited: '125.00', remaining: '0.00' },
    ])
  })

  it('tomma och ogiltiga anrop läcker inget och har ett tak', async () => {
    expect(await creditTotals(companyA, [])).toEqual([])
    const nullCompany = await db.query('select * from public.gridex_invoice_credit_totals_v1(null, $1::uuid[])', [[invoiceA]])
    expect(nullCompany.rows).toEqual([])
    const tooMany = Array.from({ length: 501 }, (_, index) => id(1000 + index))
    await expect(creditTotals(companyA, tooMany)).rejects.toThrow('invoice_credit_totals_input_invalid')
  })

  it('behörighet: bara service_role får anropa, funktionen är SECURITY DEFINER med låst search_path', async () => {
    const grants = await db.query<{ role: string; allowed: boolean }>(`
      select r.role, has_function_privilege(r.role, 'public.gridex_invoice_credit_totals_v1(uuid, uuid[])', 'EXECUTE') allowed
        from (values ('anon'), ('authenticated'), ('service_role')) r(role) order by r.role`)
    expect(grants.rows).toEqual([
      { role: 'anon', allowed: false },
      { role: 'authenticated', allowed: false },
      { role: 'service_role', allowed: true },
    ])
    const fn = await db.query<{ prosecdef: boolean; provolatile: string; proconfig: string[] }>(`
      select prosecdef, provolatile, proconfig from pg_proc where oid = 'public.gridex_invoice_credit_totals_v1(uuid, uuid[])'::regprocedure`)
    expect(fn.rows).toEqual([{ prosecdef: true, provolatile: 's', proconfig: ['search_path=pg_catalog'] }])
  })
})
