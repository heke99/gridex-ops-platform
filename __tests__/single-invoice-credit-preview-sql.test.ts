// N8: the preview of a credit note is exactly what is issued, and leaves nothing behind
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// Same applied migrations as qb8-credit-note-capped-at-amount-to-pay-sql.test.ts, plus the preview.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const migrations = [
  '20261207900000_single_invoice_credit_notes.sql',
  '20261224282000_capway_credit_note_deduction_on_next_invoice.sql',
  '20261224330000_capway_credit_partial_carry_forward.sql',
  '20261224331000_capway_credit_release_on_cancel.sql',
  '20261224332000_invoice_credit_deduction_amount_to_pay.sql',
].map(name => readFileSync(`supabase/migrations/${name}`, 'utf8'))
const preview = readFileSync('supabase/migrations/20261224890400_single_credit_note_preview_and_read.sql', 'utf8')
const cap = readFileSync('supabase/migrations/20261224380000_credit_note_capped_at_amount_to_pay.sql', 'utf8')

function table(qualified: string) {
  const found = schema.match(new RegExp(`CREATE TABLE ${qualified.replace('.', '\\.')} \\([\\s\\S]*?\\n\\);`))?.[0]
  if (!found) throw new Error('Missing captured table: ' + qualified)
  return found
}

const id = (value: number) => `38000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), actor = id(0xc), customer = id(0xd)
// Same layout in both companies: an original (1000 kr) and the next invoice (500 kr: 375 + 125).
const ids = (company: string) => {
  const base = company === companyA ? 0xa00 : 0xb00
  return { original: id(base + 1), next: id(base + 2), originalLine: id(base + 3), energy: id(base + 4), fee: id(base + 5) }
}

let db: PGlite

async function issue(company: string, invoice: string, key: string, lines?: unknown) {
  const result = await db.query<{ receipt: Record<string, unknown> }>(
    'select public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,$5,$6) as receipt',
    [company, invoice, actor, key, 'Kreditering i stället för makulering', lines === undefined ? null : JSON.stringify(lines)])
  return result.rows[0].receipt
}

/** Deducts the original's credit note on the next invoice, as the Capway reservation v3 does. */
async function deduct(company: string, note: Record<string, unknown>, target: string) {
  const { original } = ids(company)
  await db.query(`insert into gridex_invoice_groups.single_credit_allocations(company_id, credit_note_id, original_invoice_id, vat_rate,
      row_reference, target_invoice_id, target_item_id, dispatch_entry_id, amount_ex_vat, vat_amount, amount_inc_vat)
    values ($1,$2,$3,0.25,$4,$5,gen_random_uuid(),gen_random_uuid(),$6,$7,$8)`,
  [company, note.creditNoteId, original, `${note.creditNumber}-1`, target, note.amountExVat, note.vatAmount, note.amountIncVat])
}

async function invoice(invoiceId: string) {
  const result = await db.query<Record<string, string | null>>(`select status, amount_inc_vat::text as amount,
    credit_deducted_inc_vat::text as deducted, amount_to_pay_inc_vat::text as to_pay from public.customer_invoices where id = $1`, [invoiceId])
  return result.rows[0]
}

async function creditedOn(invoiceId: string) {
  const result = await db.query<{ credited: string }>(`select coalesce(-sum(amount_inc_vat), 0)::numeric(14,2)::text as credited
    from gridex_invoice_groups.single_credit_notes where original_invoice_id = $1`, [invoiceId])
  return result.rows[0].credited
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema gridex_invoice_groups; create schema private;
    create function auth.role() returns text language sql stable as $$ select current_setting('fixture.role', true) $$;
    create table public.companies(id uuid primary key, status text not null default 'active',
      is_active boolean not null default true, is_paused boolean not null default false);
    create table public.fixture_permissions(actor uuid, company uuid, permission text);
    create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
      returns boolean language sql stable as $$
        select exists(select from public.fixture_permissions f where (f.actor,f.company,f.permission)=(p_actor_user_id,p_company_id,p_permission)) $$;
    create function public.gridex_reserve_direct_capway_invoice_v1(p_company uuid, p_item uuid, p_invoice uuid, p_run uuid,
      p_actor uuid, p_lease uuid, p_environment text, p_updated_at timestamptz, p_review_hash text, p_external_reference text,
      p_provider_key text, p_request_hash text, p_wire_body text) returns uuid language sql as $$ select gen_random_uuid() $$;
  `)
  await db.exec(table('public.customer_invoices'))
  await db.exec('alter table public.customer_invoices add primary key (id), add unique (company_id, id)')
  await db.exec(table('public.customer_invoice_lines'))
  await db.exec('alter table public.customer_invoice_lines add primary key (id)')
  await db.exec(table('public.invoice_export_items'))
  for (const sql of migrations) await db.exec(sql)
  await db.exec(cap)
  await db.exec(preview)
  await db.exec(`insert into public.companies(id) values ('${companyA}'),('${companyB}')`)
  for (const company of [companyA, companyB]) {
    const x = ids(company)
    const prefix = company === companyA ? 'A' : 'B'
    await db.exec(`
      insert into public.fixture_permissions values ('${actor}','${company}','billing_adjustment.full_credit_decide');
      insert into public.customer_invoices(id,company_id,customer_id,source_system,status,currency,issued_at,invoice_number,invoice_reference,partner_invoice_reference,
        amount_ex_vat,vat_amount,amount_inc_vat)
      values ('${x.original}','${company}','${customer}','canonical_invoice_export','sent','SEK','2026-11-02T08:00:00Z','F-${prefix}1','ref-${prefix}1','P-${prefix}1',
        800.00,200.00,1000.00),
        ('${x.next}','${company}','${customer}','canonical_invoice_export','sent','SEK','2026-12-02T08:00:00Z','F-${prefix}2','ref-${prefix}2','P-${prefix}2',
        400.00,100.00,500.00);
      insert into public.customer_invoice_lines(id,company_id,invoice_id,description,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate,sort_order)
      values ('${x.originalLine}','${company}','${x.original}','El',800.00,200.00,1000.00,0.25,1),
        ('${x.energy}','${company}','${x.next}','El',300.00,75.00,375.00,0.25,1),
        ('${x.fee}','${company}','${x.next}','Fast avgift',100.00,25.00,125.00,0.25,2);
    `)
  }
  await db.exec(`select set_config('fixture.role', 'service_role', false)`)
})

afterEach(async () => { await db?.close() })

/** Company A: 200 kr credited on the original and deducted on the next invoice, which now asks 300 kr. */
async function deductedNextInvoice() {
  const a = ids(companyA)
  const note = await issue(companyA, a.original, 'original-credit-a1', [{ line_id: a.originalLine, amount_ex_vat: '160' }])
  expect(note).toMatchObject({ amountIncVat: '-200.00', creditNumber: 'KR-000001' })
  await deduct(companyA, note, a.next)
  expect(await invoice(a.next)).toMatchObject({ amount: '500.00', deducted: '200.00', to_pay: '300.00' })
  return a
}

async function previewed(company: string, invoiceId: string, lines: unknown = [], user = actor) {
  const result = await db.query<{ receipt: Record<string, unknown> }>('select public.gridex_preview_single_invoice_credit_v1($1,$2,$3,$4) as receipt',
    [company, invoiceId, user, JSON.stringify(lines)])
  return result.rows[0].receipt
}
async function notes(company: string, invoiceId: string) {
  return (await db.query<{ notes: Array<Record<string, unknown>> }>('select public.gridex_read_single_invoice_credit_notes_v1($1,$2) as notes', [company, invoiceId])).rows[0].notes
}

describe('förhandsvisning av kreditnota', () => {
  it('visar exakt det som sedan utfärdas och lämnar inget efter sig', async () => {
    const a = await deductedNextInvoice()
    for (const lines of [[], [{ line_id: a.fee }], [{ line_id: a.energy, amount_ex_vat: '10.55' }]]) {
      const before = await invoice(a.next)
      const shown = await previewed(companyA, a.next, lines)
      expect(shown.creditNumber).toBeUndefined()
      expect(await invoice(a.next)).toEqual(before)
      expect(await creditedOn(a.next)).toBe('0.00')
      if (lines.length === 1 && 'amount_ex_vat' in lines[0]!) {
        const issued = await issue(companyA, a.next, 'issue-after-preview', lines)
        expect(issued).toMatchObject(shown)
        // The preview used no number: the original's note is 1 and this one 2.
        expect(issued.creditNumber).toBe('KR-000002')
      }
    }
    expect((await db.query('select 1 from gridex_invoice_groups.single_credit_events')).rows).toHaveLength(2)
  })
  it('nekar det som utfärdandet nekar: fel bolag, saknad behörighet och för högt belopp', async () => {
    const a = ids(companyA)
    await expect(previewed(companyB, a.original)).rejects.toThrow('single_invoice_credit_original_missing')
    await expect(previewed(companyA, a.original, [], customer)).rejects.toThrow('single_invoice_credit_forbidden')
    await expect(previewed(companyA, a.original, [{ line_id: a.originalLine, amount_ex_vat: '900' }])).rejects.toThrow('single_invoice_credit_exceeds_remaining')
  })
  it('läser fakturans kreditnotor med skäl och ursprungsfaktura, bara i bolaget', async () => {
    const a = await deductedNextInvoice()
    expect(await notes(companyA, a.original)).toMatchObject([{ creditNumber: 'KR-000001', originalInvoiceNumber: 'F-A1', reason: 'Kreditering i stället för makulering', amountIncVat: '-200.00' }])
    expect(await notes(companyB, a.original)).toEqual([])
    await db.exec(`select set_config('fixture.role', 'authenticated', false)`)
    await expect(notes(companyA, a.original)).rejects.toThrow('single_invoice_credit_forbidden')
    await expect(previewed(companyA, a.original)).rejects.toThrow('single_invoice_credit_forbidden')
  })
})
