// finding: QB8-3, owner decision 2026-12-19 (crediting instead of cancelling)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// 20261231998100 replaces this cap by the invoice's whole amount (credit-deduction-mixed-vat-signs-sql.test.ts);
// this file covers 20261231380000 as it was.
// A credit note on an invoice that itself had credit notes deducted is capped at that invoice's
// amount_to_pay_inc_vat: the customer can never get back more than it was charged. Crediting the
// invoice's full total would otherwise hand back the earlier deduction a second time.
// The real migrations run unchanged over the captured invoice tables; only the permission check,
// auth.role() and the canonical Capway reservation v1 (unused here) are fixture ports.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const migrations = [
  '20261207900000_single_invoice_credit_notes.sql',
  '20261231282000_capway_credit_note_deduction_on_next_invoice.sql',
  '20261231330000_capway_credit_partial_carry_forward.sql',
  '20261231331000_capway_credit_release_on_cancel.sql',
  '20261231332000_invoice_credit_deduction_amount_to_pay.sql',
].map(name => readFileSync(`supabase/migrations/${name}`, 'utf8'))
const cap = readFileSync('supabase/migrations/20261231380000_credit_note_capped_at_amount_to_pay.sql', 'utf8')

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

describe('QB8-3 kredit av en faktura med avdragna kreditnotor', () => {
  it('en helkredit tar bara det kunden debiterades, inte avdraget en gång till', async () => {
    const a = await deductedNextInvoice()
    const receipt = await issue(companyA, a.next, 'next-full-credit-a1')
    // Utan taket hade krediten blivit 500 kr och kunden fått tillbaka avdraget på 200 kr två gånger.
    expect(receipt).toMatchObject({ mode: 'full', amountIncVat: '-300.00', amountExVat: '-240.00', vatAmount: '-60.00',
      originalStatus: 'credited', creditedAmountIncVat: '300.00', remainingAmountIncVat: '0.00' })
    expect(receipt.lines).toEqual([
      { originalLineId: a.energy, vatRate: '0.25', amountExVat: '-240.00', vatAmount: '-60.00', amountIncVat: '-300.00' },
    ])
    // Kundens samlade kredit för de två fakturorna är 200 + 300 = 500 kr, exakt vad nästa faktura var på.
    expect(await creditedOn(a.original)).toBe('200.00')
    expect(await creditedOn(a.next)).toBe('300.00')
    // Fakturans egna belopp och avdraget är orörda; den är krediterad och kan inte krediteras igen.
    expect(await invoice(a.next)).toEqual({ status: 'credited', amount: '500.00', deducted: '200.00', to_pay: '300.00' })
    await expect(issue(companyA, a.next, 'next-full-credit-a2')).rejects.toThrow('single_invoice_credit_original_not_creditable')
    // Upprepning med samma nyckel ger samma verifikation.
    expect(await issue(companyA, a.next, 'next-full-credit-a1')).toMatchObject({ creditNoteId: receipt.creditNoteId, existing: true })
  })

  it('en delkredit som skulle överstiga beloppet att betala nekas, resten kan krediteras', async () => {
    const a = await deductedNextInvoice()
    // 250 kr exkl. moms = 312,50 kr: inom radens belopp men över de 300 kr kunden debiterades.
    await expect(issue(companyA, a.next, 'next-amount-a1', [{ line_id: a.energy, amount_ex_vat: '250' }]))
      .rejects.toMatchObject({ message: 'single_invoice_credit_exceeds_amount_to_pay', code: '23514', detail: '300.00' })
    expect(await creditedOn(a.next)).toBe('0.00')
    const fee = await issue(companyA, a.next, 'next-lines-a1', [{ line_id: a.fee }])
    expect(fee).toMatchObject({ amountIncVat: '-125.00', originalStatus: 'sent', creditedAmountIncVat: '125.00',
      remainingAmountIncVat: '175.00' })
    const rest = await issue(companyA, a.next, 'next-full-credit-a3')
    expect(rest).toMatchObject({ amountIncVat: '-175.00', originalStatus: 'credited', creditedAmountIncVat: '300.00',
      remainingAmountIncVat: '0.00' })
  })

  it('en faktura där avdraget tog hela beloppet har inget att kreditera', async () => {
    const a = ids(companyA)
    const note = await issue(companyA, a.original, 'original-credit-a2', [{ line_id: a.originalLine, amount_ex_vat: '400' }])
    await deduct(companyA, note, a.next)
    expect(await invoice(a.next)).toMatchObject({ deducted: '500.00', to_pay: '0.00' })
    await expect(issue(companyA, a.next, 'next-full-credit-a4')).rejects.toMatchObject({
      message: 'single_invoice_credit_exceeds_amount_to_pay', detail: '0.00' })
    await expect(issue(companyA, a.next, 'next-lines-a2', [{ line_id: a.fee }])).rejects.toThrow('single_invoice_credit_exceeds_amount_to_pay')
  })

  it('databasen nekar en kreditnota över beloppet att betala även förbi utfärdaren', async () => {
    const a = await deductedNextInvoice()
    // Två rader inom sina radunderlag (300 + 100 kr) men tillsammans över de 300 kr kunden debiterades.
    await expect(db.exec(`
      begin;
      insert into gridex_invoice_groups.single_credit_notes(id, company_id, original_invoice_id, original_invoice_number, credit_number,
        mode, idempotency_key, request_sha256, reason, currency, amount_ex_vat, vat_amount, amount_inc_vat, issued_by)
      values ('${id(0xf1)}','${companyA}','${a.next}','F-A2','KR-900001','lines','direct-insert-a1','${'c'.repeat(64)}','Förbi',
        'SEK',-320.00,-80.00,-400.00,'${actor}');
      insert into gridex_invoice_groups.single_credit_note_lines(company_id, credit_note_id, original_invoice_id, original_line_id,
        vat_rate, amount_ex_vat, vat_amount, amount_inc_vat)
      values ('${companyA}','${id(0xf1)}','${a.next}','${a.energy}',0.25,-240.00,-60.00,-300.00),
        ('${companyA}','${id(0xf1)}','${a.next}','${a.fee}',0.25,-80.00,-20.00,-100.00);
      commit;`)).rejects.toThrow('single_invoice_credit_exceeds_amount_to_pay')
    await db.exec('rollback').catch(() => undefined)
    expect(await creditedOn(a.next)).toBe('0.00')
  })

  it('ett avdrag på en redan krediterad faktura får inte göra krediten större än beloppet att betala', async () => {
    const b = ids(companyB)
    const credit = await issue(companyB, b.next, 'next-lines-b1', [{ line_id: b.energy }])
    expect(credit).toMatchObject({ amountIncVat: '-375.00' })
    const note = await issue(companyB, b.original, 'original-credit-b1', [{ line_id: b.originalLine, amount_ex_vat: '160' }])
    // Avdraget skulle ge 300 kr att betala på en faktura där 375 kr redan krediterats.
    await expect(deduct(companyB, note, b.next)).rejects.toThrow('single_invoice_credit_exceeds_amount_to_pay')
    expect(await invoice(b.next)).toMatchObject({ deducted: null, to_pay: null })
  })

  it('två bolag: bolag A:s avdrag tar aldrig bort något ur bolag B:s kredit, och utan avdrag gäller fakturans hela belopp', async () => {
    const a = await deductedNextInvoice()
    const b = ids(companyB)
    expect(await invoice(b.next)).toMatchObject({ deducted: null, to_pay: null })
    const full = await issue(companyB, b.next, 'next-full-credit-b1')
    expect(full).toMatchObject({ amountIncVat: '-500.00', originalStatus: 'credited', creditedAmountIncVat: '500.00',
      remainingAmountIncVat: '0.00' })
    expect(full.lines).toHaveLength(2)
    // Bolag B kan inte kreditera bolag A:s faktura, och A:s faktura är orörd.
    await expect(issue(companyB, a.next, 'next-cross-b1')).rejects.toThrow('single_invoice_credit_original_missing')
    expect(await invoice(a.next)).toEqual({ status: 'sent', amount: '500.00', deducted: '200.00', to_pay: '300.00' })
    expect(await issue(companyA, a.next, 'next-full-credit-a5')).toMatchObject({ amountIncVat: '-300.00' })
  })
})
