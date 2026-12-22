// FK-10 N4 / N31: the consolidated invoice's payment reference (20261222892200) equals the ordinary invoice's
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { invoicePaymentReference, ocrFromInvoiceNumber } from '@/lib/billing/invoicePaymentReference'
import { decodeFrozenGroupInvoiceDocument } from '@/lib/billing/frozenGroupInvoiceDocument'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const [company, other, customer] = ['a', 'b', 'c'].map(c => `00000000-0000-4000-8000-00000000000${c}`)
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
type Profile = Record<string, unknown> | null
let db: PGlite
beforeAll(async () => {
  db = new PGlite()
  const start = schema.indexOf('CREATE FUNCTION gridex_invoice_groups.freeze_customer_document()')
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA gridex_invoice_groups;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role'::text $$;
    CREATE FUNCTION public.gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION gridex_invoice_groups.review_hash(uuid,uuid,text,text,text,jsonb,jsonb) RETURNS text LANGUAGE sql AS $$ SELECT repeat('a',64) $$;
    CREATE FUNCTION gridex_invoice_groups.public_source_reference(uuid,uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'invoice_source_'||left(md5($2::text),32) $$;
    CREATE TABLE public.customer_sites(id uuid, company_id uuid, customer_id uuid, facility_reference text);
    CREATE TABLE public.billing_underlays(id uuid, company_id uuid, customer_id uuid, invoice_readiness_status text, invoice_export_locked_at timestamptz, updated_at timestamptz, billing_configuration_snapshot jsonb);
    CREATE TABLE public.customer_invoices(id uuid PRIMARY KEY, company_id uuid, customer_id uuid, source_system text, status text, invoice_number text, invoice_reference text,
      due_date date, currency text, total_kwh numeric, amount_ex_vat numeric, vat_amount numeric, amount_inc_vat numeric, calculation_snapshot jsonb);
    CREATE TABLE gridex_invoice_groups.drafts(company_id uuid, customer_id uuid, billing_month text, provider text, environment text, invoice_id uuid, intent jsonb, PRIMARY KEY(company_id,invoice_id));
    CREATE TABLE gridex_invoice_groups.sources(company_id uuid, invoice_id uuid, billing_underlay_id uuid, snapshot jsonb);
    CREATE TABLE gridex_invoice_groups.issue_outcomes(company_id uuid, invoice_id uuid, review_hash text, outcome text, number text, effective_at timestamptz, PRIMARY KEY(company_id,invoice_id));
    CREATE TABLE gridex_invoice_groups.customer_documents(company_id uuid, invoice_id uuid, customer_id uuid, body bytea, body_sha256 text);
    ${schema.slice(start, schema.indexOf('\n$$;\n', start) + 5)}
    CREATE TRIGGER freeze_document AFTER UPDATE OF status ON public.customer_invoices FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.freeze_customer_document();`)
  await db.exec(migration('20261222890300_consolidated_invoice_legal_information.sql'))
  // The body that applies when the migration runs is the one 20261222890700 leaves behind.
  const credit = migration('20261222890700_group_invoice_credit_notes.sql')
  const cut = (from: string, to: string) => credit.slice(credit.indexOf(from), credit.indexOf(to, credit.indexOf(from)) + to.length)
  await db.exec(`CREATE FUNCTION gridex_invoice_groups.deduct_credits_on_group_invoice_v1(uuid,uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
    ${cut('create function pg_temp.gridex_group_credit_patch_v1(', '$patch$;')}
    ${cut("select pg_temp.gridex_group_credit_patch_v1(\n  'gridex_invoice_groups.freeze_customer_document()'", ');\n\ndrop').slice(0, -4)}`)
  await db.exec('SET check_function_bodies = on')
  await db.exec(migration('20261222892200_consolidated_invoice_payment_reference.sql'))
}, 60_000)
afterAll(() => db?.close())

let next = 0
async function issued(number: string, profiles: Profile[], underlayCompany = company) {
  const invoice = id(next += 1)
  await db.query(`INSERT INTO public.customer_invoices VALUES($1,$2,$3,'invoice_group_v1','draft',NULL,'REF',NULL,'SEK',20,100,25,125,'{}')`, [invoice, company, customer])
  await db.query(`INSERT INTO gridex_invoice_groups.drafts VALUES($1,$2,'2026-11','file_export','test',$3,'[]')`, [company, customer, invoice])
  for (const [index, profile] of profiles.entries()) {
    const site = id(next += 1), underlay = id(next += 1)
    await db.query('INSERT INTO public.customer_sites VALUES($1,$2,$3,$4)', [site, company, customer, `7359991${next}`])
    await db.query('INSERT INTO public.billing_underlays(id,company_id,customer_id,billing_configuration_snapshot) VALUES($1,$2,$3,$4)',
      [underlay, company, customer, profile ? JSON.stringify({ invoice_profile: profile }) : null])
    if (index === 0 && underlayCompany !== company) await db.query('UPDATE public.billing_underlays SET billing_configuration_snapshot=NULL WHERE id=$1', [underlay])
    if (index === 0 && underlayCompany !== company) await db.query('INSERT INTO public.billing_underlays(id,company_id,billing_configuration_snapshot) VALUES($1,$2,$3)', [underlay, underlayCompany, JSON.stringify({ invoice_profile: profile })])
    await db.query('INSERT INTO gridex_invoice_groups.sources VALUES($1,$2,$3,$4)', [company, invoice, underlay, JSON.stringify({ siteId: site, periodStart: '2026-11-01', periodEnd: '2026-12-01',
      calculation: { price_area: 'SE3', total_kwh: 10, subtotal_sek_ex_vat: 50, vat_sek: 12.5, total_sek_inc_vat: 62.5, pricing_lines: [{ componentLabel: 'Elhandel', amountIncVat: 62.5, vatAmount: 12.5, amountSekExVat: 50 }] } })])
  }
  await db.query(`INSERT INTO gridex_invoice_groups.issue_outcomes VALUES($1,$2,$3,'issued',$4,now())`, [company, invoice, 'a'.repeat(64), number])
  await db.query(`UPDATE public.customer_invoices SET status='issued',invoice_number=$2,due_date='2027-01-28' WHERE id=$1`, [invoice, number])
  const { rows } = await db.query<{ t: string }>(`SELECT convert_from(body,'UTF8') t FROM gridex_invoice_groups.customer_documents WHERE invoice_id=$1`, [invoice])
  const document = decodeFrozenGroupInvoiceDocument(JSON.parse(rows[0].t))
  expect(document).not.toBeNull()
  return document!.paymentReference
}
const own = { paymentReferencePolicy: 'ocr', ocrPolicy: 'invoice_number' }, stated = { paymentReferencePolicy: 'invoice_number', ocrPolicy: 'provider' }

describe('the consolidated invoice payment reference', () => {
  it('is frozen in the document exactly as an ordinary invoice would state it', async () => {
    for (const number of ['F-7992739871', 'F-2026-0001', '1000000', 'ABC', '000', '9'.repeat(24), '9'.repeat(25)]) {
      for (const profile of [own, stated, { paymentReferencePolicy: 'ocr', ocrPolicy: 'provider' }, { paymentReferencePolicy: 'ocr' }]) {
        expect(await issued(number, [profile, profile]) ?? null, `${number} ${JSON.stringify(profile)}`)
          .toBe(invoicePaymentReference({ billing_configuration_snapshot: { invoice_profile: profile } }, number))
      }
    }
    expect(ocrFromInvoiceNumber('7992739871')).toBe('79927398713')
  }, 60_000)
  it('is left out when the invoices in it disagree or one has no saved choice', async () => {
    expect(await issued('F-1', [own, stated])).toBeUndefined()
    expect(await issued('F-2', [own, null])).toBeUndefined()
    expect(await issued('F-3', [null, null])).toBeUndefined()
  })
  it('never reads another company\'s choice', async () => {
    expect(await issued('F-4', [own, own], other)).toBeUndefined()
  })
})
