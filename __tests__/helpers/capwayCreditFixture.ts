import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

// Shared PGlite fixture for the QB6 credit-deduction SQL tests: the captured tables from
// supabase/schema.sql, FK-02 (20261224282000) unchanged, and a recording canonical reservation v1.

const schema = readFileSync('supabase/schema.sql', 'utf8')
const fk02 = readFileSync('supabase/migrations/20261224282000_capway_credit_note_deduction_on_next_invoice.sql', 'utf8')
export const carryForward = readFileSync('supabase/migrations/20261224330000_capway_credit_partial_carry_forward.sql', 'utf8')

function table(qualified: string) {
  const escaped = qualified.replace('.', '\\.')
  const found = schema.match(new RegExp(`CREATE TABLE ${escaped} \\([\\s\\S]*?\\n\\);`))?.[0]
  if (!found) throw new Error('Missing captured table: ' + qualified)
  return found
}

export const id = (value: number) => `33000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
export const companyA = id(1), companyB = id(2), actor = id(3)
export const customerA = id(10), contractA = id(11)
export const sentOriginal = id(20), nextInvoice = id(21), laterInvoice = id(22), thirdInvoice = id(23), foreignOriginal = id(25), foreignNext = id(26)
export const item = (invoice: string) => invoice.replace('-8000-0000000000', '-8000-0000000001')
export const run = id(40)
export const KR1 = id(60), KR2 = id(61), KR_FOREIGN = id(65)

export async function setupCapwayCreditFixture(options: { applyCarryForward?: boolean; extraMigrations?: string[] } = {}) {
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema gridex_invoice_groups;
    create function auth.role() returns text language sql stable as $$ select current_setting('fixture.role', true) $$;
    create table public.companies(id uuid primary key);
  `)
  for (const name of ['public.customer_invoices', 'public.invoice_export_items',
    'gridex_invoice_groups.single_credit_notes', 'gridex_invoice_groups.single_credit_note_lines']) {
    await db.exec(table(name))
  }
  await db.exec(`
    alter table public.customer_invoices add primary key (id), add unique (company_id, id);
    alter table gridex_invoice_groups.single_credit_notes add primary key (id), add unique (company_id, id);
    create table public.fixture_v1_calls(invoice uuid, wire text);
    create function public.gridex_reserve_direct_capway_invoice_v1(p_company uuid, p_item uuid, p_invoice uuid, p_run uuid,
      p_actor uuid, p_lease uuid, p_environment text, p_updated_at timestamptz, p_review_hash text, p_external_reference text,
      p_provider_key text, p_request_hash text, p_wire_body text) returns uuid language plpgsql as $$
    begin
      insert into public.fixture_v1_calls values (p_invoice, p_wire_body);
      return '${id(90)}'::uuid;
    end $$;
  `)
  await db.exec(fk02)
  const invoices: Array<[string, string, string, string, string, string]> = [
    // invoice, company, customer, item status, environment, amount_inc_vat
    [sentOriginal, companyA, customerA, 'sent', 'production', '1000.00'],
    [nextInvoice, companyA, customerA, 'pending', 'production', '500.00'],
    [laterInvoice, companyA, customerA, 'pending', 'production', '500.00'],
    [thirdInvoice, companyA, customerA, 'pending', 'production', '500.00'],
    // Bolag B har samma kund- och avtals-ID: får aldrig blandas in.
    [foreignOriginal, companyB, customerA, 'sent', 'production', '1000.00'],
    [foreignNext, companyB, customerA, 'pending', 'production', '500.00'],
  ]
  await db.exec(`insert into public.companies(id) values ('${companyA}'),('${companyB}');`)
  for (const [invoice, company, customer, status, environment, amount] of invoices) {
    await db.query(`insert into public.invoice_export_items(id, company_id, export_run_id, provider, environment, status)
      values ($1,$2,$3,'capway_aptic',$4,$5)`, [item(invoice), company, run, environment, status])
    await db.query(`insert into public.customer_invoices(id, company_id, customer_id, customer_contract_id, invoice_export_item_id,
      invoice_number, invoice_reference, partner_invoice_reference, status, currency, amount_inc_vat, source_system)
      values ($1,$2,$3,$4,$5,$6,$6,'P-'||$6::text,$7,'SEK',$8,'canonical_invoice_export')`,
    [invoice, company, customer, contractA, item(invoice), 'F-' + invoice.slice(-4), status === 'sent' ? 'sent' : 'draft', amount])
  }
  let sequence = 0
  const note = async (noteId: string, company: string, original: string, issuedAt: string,
    lines: Array<[number, number, number]>) => {
    const ex = lines.reduce((sum, [, net]) => sum + net, 0)
    const vat = lines.reduce((sum, [, , tax]) => sum + tax, 0)
    sequence += 1
    await db.query(`insert into gridex_invoice_groups.single_credit_notes(id, company_id, original_invoice_id, original_invoice_number,
      credit_number, mode, idempotency_key, request_sha256, reason, currency, amount_ex_vat, vat_amount, amount_inc_vat, issued_by, issued_at)
      values ($1,$2,$3,$4,$5,'lines',$6,$7,'Fel pris','SEK',$8,$9,$10,$11,$12)`,
    [noteId, company, original, 'F-' + original.slice(-4), 'KR-' + String(sequence).padStart(6, '0'), 'key-' + noteId,
      'b'.repeat(64), ex.toFixed(2), vat.toFixed(2), (ex + vat).toFixed(2), actor, issuedAt])
    for (const [rate, net, tax] of lines) {
      await db.query(`insert into gridex_invoice_groups.single_credit_note_lines(company_id, credit_note_id, original_invoice_id,
        original_line_id, vat_rate, amount_ex_vat, vat_amount, amount_inc_vat) values ($1,$2,$3,gen_random_uuid(),$4,$5,$6,$7)`,
      [company, noteId, original, rate, net.toFixed(2), tax.toFixed(2), (net + tax).toFixed(2)])
    }
  }
  // KR-000001: -145 kr (0 % och 25 %). KR-000002: -375 kr (25 %). Tillsammans mer än nästa faktura (500 kr).
  await note(KR1, companyA, sentOriginal, '2026-12-01T10:00:00Z', [[0.25, -40, -10], [0.25, -60, -15], [0, -20, 0]])
  await note(KR2, companyA, sentOriginal, '2026-12-02T10:00:00Z', [[0.25, -300, -75]])
  await note(KR_FOREIGN, companyB, foreignOriginal, '2026-12-01T09:00:00Z', [[0.25, -20, -5]])
  await setRole(db, 'service_role')
  if (options.applyCarryForward !== false) await db.exec(carryForward)
  for (const sql of options.extraMigrations ?? []) await db.exec(sql)
  return db
}

export async function setRole(db: PGlite, role: string) { await db.query(`select set_config('fixture.role', $1, false)`, [role]) }
