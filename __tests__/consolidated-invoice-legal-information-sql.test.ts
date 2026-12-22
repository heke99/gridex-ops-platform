// N18 / FK-07: a consolidated production invoice is not issued without the legally required information, and carries it frozen
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261224890300_consolidated_invoice_legal_information.sql', 'utf8')
const [companyA, companyB, customer, actor] = ['a', 'b', 'c', 'd'].map(c => `00000000-0000-4000-8000-00000000000${c}`)
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const hash = 'a'.repeat(64)
const content = { schema: 'gridex_invoice_legal_information_v1', regulation: 'ellagen_2023', page_url: 'https://ops.example.invalid/fakturainformation/testel', lines: [{ label: 'Kundtjänst', text: 'Testel AB' }] }

function appliedFreeze() {
  const start = schema.indexOf('CREATE FUNCTION gridex_invoice_groups.freeze_customer_document()')
  return schema.slice(start, schema.indexOf('\n$$;\n', start) + 5)
}

let db: PGlite
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA gridex_invoice_groups;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('test.role', true) $$;
    CREATE FUNCTION public.gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT $1='${actor}' AND $2='${companyA}' AND $3='billing_underlay.export' $$;
    CREATE FUNCTION gridex_invoice_groups.review_hash(uuid,uuid,text,text,text,jsonb,jsonb) RETURNS text LANGUAGE sql AS $$ SELECT repeat('a',64) $$;
    CREATE FUNCTION gridex_invoice_groups.public_source_reference(uuid,uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'invoice_source_'||left(md5($2::text),32) $$;
    CREATE TABLE public.customer_sites(id uuid, company_id uuid, customer_id uuid, facility_reference text);
    CREATE TABLE public.billing_underlays(id uuid, company_id uuid, customer_id uuid, invoice_readiness_status text, invoice_export_locked_at timestamptz, updated_at timestamptz);
    CREATE TABLE public.customer_invoices(id uuid PRIMARY KEY, company_id uuid, customer_id uuid, source_system text, status text, invoice_number text, invoice_reference text,
      due_date date, currency text, total_kwh numeric, amount_ex_vat numeric, vat_amount numeric, amount_inc_vat numeric, calculation_snapshot jsonb);
    CREATE TABLE gridex_invoice_groups.drafts(company_id uuid, customer_id uuid, billing_month text, provider text, environment text, invoice_id uuid, intent jsonb, PRIMARY KEY(company_id,invoice_id));
    CREATE TABLE gridex_invoice_groups.sources(company_id uuid, invoice_id uuid, billing_underlay_id uuid, snapshot jsonb);
    CREATE TABLE gridex_invoice_groups.issue_outcomes(company_id uuid, invoice_id uuid, review_hash text, outcome text, number text, effective_at timestamptz, PRIMARY KEY(company_id,invoice_id));
    CREATE TABLE gridex_invoice_groups.customer_documents(company_id uuid, invoice_id uuid, customer_id uuid, body bytea, body_sha256 text);`)
  await db.exec(appliedFreeze())
  await db.exec(`CREATE TRIGGER invoice_group_freeze_customer_document AFTER UPDATE OF status ON public.customer_invoices FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.freeze_customer_document();
    SET test.role='service_role'`)
}, 60_000)
afterAll(() => db?.close())

let next = 0
async function draft(environment: string) {
  const invoice = id(next += 1)
  await db.query(`INSERT INTO public.customer_invoices VALUES($1,$2,$3,'invoice_group_v1','draft',NULL,'REF',NULL,'SEK',20,100,25,125,'{}')`, [invoice, companyA, customer])
  await db.query(`INSERT INTO gridex_invoice_groups.drafts VALUES($1,$2,'2026-11','capway',$3,$4,'[]')`, [companyA, customer, environment, invoice])
  for (const _ of [1, 2]) {
    const site = id(next += 1), underlay = id(next += 1)
    await db.query('INSERT INTO public.customer_sites VALUES($1,$2,$3,$4)', [site, companyA, customer, `73599910000000000${next}`])
    await db.query('INSERT INTO public.billing_underlays(id,company_id,customer_id) VALUES($1,$2,$3)', [underlay, companyA, customer])
    await db.query('INSERT INTO gridex_invoice_groups.sources VALUES($1,$2,$3,$4)', [companyA, invoice, underlay, JSON.stringify({ siteId: site, periodStart: '2026-11-01', periodEnd: '2026-12-01',
      calculation: { price_area: 'SE3', total_kwh: 10, subtotal_sek_ex_vat: 50, vat_sek: 12.5, total_sek_inc_vat: 62.5,
        pricing_lines: [{ componentLabel: 'Elhandel', amountIncVat: 62.5, vatAmount: 12.5, amountSekExVat: 50 }] } })])
  }
  return invoice
}
async function issue(invoice: string) {
  await db.exec('BEGIN')
  try {
    await db.query(`INSERT INTO gridex_invoice_groups.issue_outcomes VALUES($1,$2,$3,'issued',$4,now())`, [companyA, invoice, hash, `F-${invoice.slice(-3)}`])
    await db.query(`UPDATE public.customer_invoices SET status='issued',invoice_number=$2,due_date='2027-01-28' WHERE id=$1`, [invoice, `F-${invoice.slice(-3)}`])
    await db.exec('COMMIT')
  } catch (error) { await db.exec('ROLLBACK'); throw error }
}
const record = (invoice: string, company = companyA, user = actor, review = hash, body: unknown = content) =>
  db.query('SELECT public.gridex_record_consolidated_invoice_legal_information_v1($1,$2,$3,$4,$5)', [company, invoice, user, review, JSON.stringify(body)])
const body = async (invoice: string) => (await db.query<{ t: string }>(`SELECT convert_from(body,'UTF8') t FROM gridex_invoice_groups.customer_documents WHERE invoice_id=$1`, [invoice])).rows[0]?.t

describe('consolidated invoice', () => {
  it('leaves the document of a test invoice byte for byte as before', async () => {
    const before = await draft('test')
    await issue(before)
    await db.exec(migration)
    const after = await draft('test')
    await issue(after)
    const comparable = (text: string) => { const { invoiceNumber: _n, sites, ...rest } = JSON.parse(text); return { ...rest, sites: sites.length } }
    expect(comparable(await body(after))).toEqual(comparable(await body(before)))
    expect(await body(after)).not.toContain('legalInformation')
  })
  it('refuses a production invoice without the information, and freezes it into the document when it exists', async () => {
    const invoice = await draft('production')
    await expect(issue(invoice)).rejects.toThrow('invoice_group_legal_information_required')
    expect(await body(invoice)).toBeUndefined()
    await record(invoice)
    await issue(invoice)
    expect(JSON.parse(await body(invoice)).legalInformation).toEqual(content)
    // A repeated command after issue changes nothing, and the receipt cannot be altered.
    await record(invoice, companyA, actor, hash, { ...content, lines: [{ label: 'x', text: 'y' }] })
    await expect(db.query(`UPDATE gridex_invoice_groups.legal_information SET content='{}' WHERE invoice_id=$1`, [invoice])).rejects.toThrow('invoice_group_legal_information_immutable')
    expect((await db.query<{ c: unknown }>('SELECT content c FROM gridex_invoice_groups.legal_information WHERE invoice_id=$1', [invoice])).rows[0].c).toEqual(content)
  })
  it('binds the information to the company, the permission, the reviewed version and the format', async () => {
    const invoice = await draft('production')
    await expect(record(invoice, companyB)).rejects.toThrow('invoice_group_issue_forbidden')
    await expect(record(invoice, companyA, customer)).rejects.toThrow('invoice_group_issue_forbidden')
    await expect(record(invoice, companyA, actor, 'b'.repeat(64))).rejects.toThrow('invoice_group_review_changed')
    await expect(record(invoice, companyA, actor, hash, { lines: [] })).rejects.toThrow(/check constraint/)
    const sources = (company: string) => db.query<{ r: { environment: string; underlayIds: string[] } | null }>('SELECT public.gridex_read_consolidated_invoice_legal_sources_v1($1,$2) r', [company, invoice])
    expect((await sources(companyA)).rows[0].r).toMatchObject({ environment: 'production', customerId: customer })
    expect((await sources(companyA)).rows[0].r?.underlayIds).toHaveLength(2)
    expect((await sources(companyB)).rows[0].r).toBeNull()
    await db.exec(`SET test.role='authenticated'`)
    await expect(record(invoice)).rejects.toThrow('invoice_group_issue_forbidden')
    await expect(sources(companyA)).rejects.toThrow('invoice_group_service_role_required')
    await db.exec(`SET test.role='service_role'`)
    const grants = await db.query<{ ok: boolean }>(`SELECT has_table_privilege(r,'gridex_invoice_groups.legal_information','select') OR
      (r<>'service_role' AND has_function_privilege(r,'public.gridex_record_consolidated_invoice_legal_information_v1(uuid,uuid,uuid,text,jsonb)','execute')) ok FROM unnest(ARRAY['anon','authenticated','service_role']) r`)
    expect(grants.rows.map(row => row.ok)).toEqual([false, false, false])
  })
})
