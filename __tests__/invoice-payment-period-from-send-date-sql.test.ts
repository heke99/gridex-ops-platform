// No Ediel masterplan ID: owner decision 2026-12-03: payment period counted from the actual send date; consumer due date no earlier than the 28th
// Proved on embedded PostgreSQL with the applied grouped approval and issue commands (supabase/schema.sql) and the
// forward migration 20261203100400:
// - the migration patches exactly those bodies (pre-image hash, anchor, post-image hash); a repeated run is a no-op;
// - an unsent draft prepared with a term shorter than 20 days is refused at approval with the required due date;
//   an updated (20+ day) draft approves;
// - at send the due date is recomputed from the send date, so a late send never shortens the period;
// - consumer due dates fall no earlier than the 28th (incl. February and send on the 9th vs 15th); a later agreed
//   date wins; business customers get exactly the agreed term; unknown customer type gets the consumer rule;
// - an already issued invoice is replayed unchanged; another company's customer row never decides the rule;
// - Nordfin and Capway drafts behave the same; the legacy file_default term needs 20 days too.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { paymentPeriodTooShortMessage, requiredInvoiceDueDate } from '@/lib/billing/invoicePaymentPeriod'
// schema.sql (CI capture 836f2d95) already contains this branch's invoice forwards; the helper
// reverse-rebuilds the exact hash-pinned pre-branch bodies so each forward is applied to its predecessor.
import { readInvoicePaymentPredecessorSchema } from './helpers/invoicePaymentPredecessorSchema'

const companyA = '00000000-0000-4000-8000-00000000000a'
const companyB = '00000000-0000-4000-8000-00000000000b'
const customer = '00000000-0000-4000-8000-0000000000c1'
const actor = '00000000-0000-4000-8000-0000000000a1'
const invoice = '00000000-0000-4000-8000-0000000000f1'
const hash = 'a'.repeat(64)
const migration = readFileSync('supabase/migrations/20261203100400_invoice_payment_period_from_send_date.sql', 'utf8')

function appliedFunction(name: string) {
  const schema = readInvoicePaymentPredecessorSchema()
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  const end = schema.indexOf('\n$_$;\n', start)
  expect(start).toBeGreaterThan(0)
  return schema.slice(start, end + '\n$_$;\n'.length)
}

let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA gridex_invoice_groups; CREATE SCHEMA gridex_billing_source; CREATE SCHEMA gridex_case_confirmation;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT 'service_role' $$;
    CREATE TABLE public.companies(id uuid PRIMARY KEY, is_active boolean, status text);
    CREATE TABLE public.customers(id uuid, company_id uuid, customer_type text, PRIMARY KEY (company_id, id));
    CREATE TABLE public.customer_invoices(id uuid PRIMARY KEY, company_id uuid, status text, invoice_number text,
      issued_at timestamptz, due_date date, updated_by uuid, updated_at timestamptz, calculation_snapshot jsonb);
    CREATE TABLE gridex_billing_source.price_series_invoice_drafts(company_id uuid, invoice_id uuid);
    CREATE TABLE gridex_invoice_groups.drafts(company_id uuid, customer_id uuid, billing_month text, provider text,
      environment text, invoice_id uuid, intent jsonb, PRIMARY KEY (company_id, invoice_id));
    CREATE TABLE gridex_invoice_groups.approvals(company_id uuid, invoice_id uuid, review_hash text, approved_by uuid,
      approved_at timestamptz NOT NULL DEFAULT transaction_timestamp(), PRIMARY KEY (company_id, invoice_id));
    CREATE TABLE gridex_invoice_groups.issue_outcomes(company_id uuid, invoice_id uuid, review_hash text, outcome text,
      number text, series_key text, actor_user_id uuid, effective_at timestamptz, due_date date, reason text, result jsonb,
      PRIMARY KEY (company_id, invoice_id));
    CREATE TABLE gridex_invoice_groups.customer_documents(company_id uuid, invoice_id uuid);
    CREATE TABLE public.billing_period_locks(company_id uuid, billing_year int, billing_month int, status text);
    CREATE TABLE public.price_period_locks(company_id uuid, billing_month text, lock_scope text, status text);
    CREATE TABLE public.company_number_sequences(company_id uuid, sequence_key text, metadata jsonb);
    CREATE FUNCTION gridex_invoice_groups.review_hash(uuid,uuid,text,text,text,jsonb,jsonb) RETURNS text
      LANGUAGE sql AS $$ SELECT repeat('a',64) $$;
    CREATE FUNCTION public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb) RETURNS jsonb
      LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
    CREATE FUNCTION gridex_case_confirmation.require_group_invoice_open_v1(uuid,uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION gridex_billing_source.approve_test_price_series_invoice_v1(uuid,uuid,uuid,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT NULL::jsonb $$;
    CREATE FUNCTION gridex_billing_source.finish_test_price_series_invoice_v1(uuid,uuid,uuid,text,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT NULL::jsonb $$;
    CREATE FUNCTION public.gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION gridex_invoice_groups.lock_period(uuid,text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION gridex_invoice_groups.qualified_internal_series(uuid,text) RETURNS text LANGUAGE sql AS $$ SELECT 'group' $$;
    CREATE FUNCTION public.gridex_next_document_number(uuid,text,text) RETURNS text LANGUAGE sql AS $$ SELECT 'F-1' $$;`)
  await db.exec(appliedFunction('gridex_approve_consolidated_invoice_draft_v1'))
  await db.exec(appliedFunction('gridex_finish_consolidated_invoice_v1'))
  // Rule function from 20261203100100/100200 so the migration replaces an existing body.
  await db.exec(readFileSync('supabase/migrations/20261203100100_invoice_approval_company_payment_terms.sql', 'utf8')
    .replace(/DO \$change\$[\s\S]*END \$change\$;/, ''))
  if (process.env.PAYMENT_PERIOD_BASELINE !== '1') await db.exec(migration)
  // One consumer definition (20261231996000); the rest of that migration changes functions outside this schema.
  await db.exec(readFileSync('supabase/migrations/20261231996000_one_consumer_definition.sql', 'utf8').split('-- The two bodies')[0] + 'commit;')
}, 60_000)
afterAll(async () => { await db?.close() })

async function seed(opts: { days: number; provider?: string; customerType?: string | null; customerCompany?: string }) {
  await db.exec(`TRUNCATE public.companies, public.customers, public.customer_invoices, gridex_invoice_groups.drafts,
    gridex_invoice_groups.approvals, gridex_invoice_groups.issue_outcomes, gridex_invoice_groups.customer_documents,
    public.company_number_sequences`)
  await db.query(`INSERT INTO public.companies VALUES ($1,true,'active'),($2,true,'active')`, [companyA, companyB])
  if (opts.customerType !== null) {
    await db.query('INSERT INTO public.customers VALUES ($1,$2,$3)', [customer, opts.customerCompany ?? companyA, opts.customerType ?? 'private'])
  }
  await db.query(`INSERT INTO public.customer_invoices(id,company_id,status,calculation_snapshot) VALUES ($1,$2,'draft',$3)`,
    [invoice, companyA, JSON.stringify({ schema: 'gridex_consolidated_invoice_calculation_v1', paymentTermsDueDays: opts.days })])
  await db.query(`INSERT INTO gridex_invoice_groups.drafts VALUES ($1,$2,'2026-11',$3,'test',$4,'[]')`,
    [companyA, customer, opts.provider ?? 'nordfin', invoice])
  await db.query(`INSERT INTO public.company_number_sequences VALUES ($1,'group',$2)`,
    [companyA, JSON.stringify({ invoice_issuer: { company_id: companyA, environment: 'test' } })])
  await db.query('INSERT INTO gridex_invoice_groups.customer_documents VALUES ($1,$2)', [companyA, invoice])
}

const approve = (company = companyA) => db.query<{ r: Record<string, unknown> }>(
  'SELECT public.gridex_approve_consolidated_invoice_draft_v1($1,$2,$3,$4) AS r', [company, invoice, actor, hash])
const issue = () => db.query<{ r: Record<string, unknown> }>(
  `SELECT public.gridex_finish_consolidated_invoice_v1($1,$2,$3,$4,'issued') AS r`, [companyA, invoice, actor, hash])
const setDays = (days: number) => db.query(
  `UPDATE public.customer_invoices SET calculation_snapshot=jsonb_set(calculation_snapshot,'{paymentTermsDueDays}',to_jsonb($2::int)) WHERE id=$1`,
  [invoice, days])
async function today() {
  return (await db.query<{ d: string }>(`SELECT ((transaction_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)::text d`)).rows[0].d
}
async function sqlDue(send: string, days: number, consumer: boolean | null) {
  return (await db.query<{ d: string }>('SELECT public.gridex_invoice_required_due_date_v1($1::date,$2,$3)::text d', [send, days, consumer])).rows[0].d
}

describe('migration 20261203100400: payment period counted from the send date', () => {
  beforeEach(async () => { await seed({ days: 30 }) })

  it('patches exactly the applied approval and issue bodies and is a no-op when repeated', async () => {
    const before = await db.query<{ p: string }>(`SELECT prosrc p FROM pg_proc WHERE proname IN
      ('gridex_approve_consolidated_invoice_draft_v1','gridex_finish_consolidated_invoice_v1') ORDER BY proname`)
    expect(before.rows.every(row => row.p.includes('require_payment_period_v1'))).toBe(true)
    await db.exec(migration.replace(/CREATE FUNCTION[\s\S]*?(?=DO \$change\$)/, ''))
    const after = await db.query<{ p: string }>(`SELECT prosrc p FROM pg_proc WHERE proname IN
      ('gridex_approve_consolidated_invoice_draft_v1','gridex_finish_consolidated_invoice_v1') ORDER BY proname`)
    expect(after.rows).toEqual(before.rows)
  })

  for (const provider of ['nordfin', 'capway']) {
    it(`${provider}: an old 10-day draft is refused at approval with the required due date; the updated draft approves`, async () => {
      await seed({ days: 10, provider })
      const refused = await approve().then(() => null, (error: { message: string; code: string; detail?: string }) => error)
      if (!refused) throw new Error('approval unexpectedly succeeded')
      expect(refused).toMatchObject({ message: 'invoice_payment_period_too_short', code: '23514' })
      const detail = JSON.parse((refused as { detail: string }).detail)
      const sendToday = await today()
      expect(detail).toEqual({ requiredDueDate: requiredInvoiceDueDate({ sendDate: sendToday, paymentDays: 20, consumer: true }),
        requiredPaymentDays: 20, draftPaymentDays: 10 })
      expect(paymentPeriodTooShortMessage({ message: refused.message, details: (refused as { detail: string }).detail }))
        .toContain(detail.requiredDueDate)
      expect((await db.query('SELECT 1 FROM gridex_invoice_groups.approvals')).rows).toHaveLength(0)
      await setDays(20)
      const approved = await approve()
      expect(approved.rows[0].r).toMatchObject({ invoiceId: invoice, existing: false })
    })
  }

  it('recomputes the due date from the actual send date when sending is delayed after approval', async () => {
    await seed({ days: 20, customerType: 'business' })
    await approve()
    await db.exec(`UPDATE gridex_invoice_groups.approvals SET approved_at = approved_at - interval '15 days'`)
    const issued = (await issue()).rows[0].r
    const sendToday = await today()
    expect(issued.dueDate).toBe(await sqlDue(sendToday, 20, false))
    const stored = await db.query<{ due: string; sent: string }>(`SELECT due_date::text due,
      ((issued_at AT TIME ZONE 'Europe/Stockholm')::date)::text sent FROM public.customer_invoices WHERE id=$1`, [invoice])
    expect(stored.rows[0]).toEqual({ due: issued.dueDate, sent: sendToday })
  })

  it('refuses at send when an approved draft still carries a term shorter than 20 days', async () => {
    await seed({ days: 20 })
    await approve()
    await setDays(5)
    await expect(issue()).rejects.toMatchObject({ message: 'invoice_payment_period_too_short' })
    expect((await db.query('SELECT 1 FROM gridex_invoice_groups.issue_outcomes')).rows).toHaveLength(0)
  })

  it('consumer: due date no earlier than the 28th, also across month edges; a later agreed date wins', async () => {
    // Send on the 9th of February: 9 + 20 = 1 March -> the 28th of March.
    expect(await sqlDue('2027-02-09', 20, true)).toBe('2027-03-28')
    // Send on the 15th of January: 4 February -> 28 February (non-leap year).
    expect(await sqlDue('2027-01-15', 20, true)).toBe('2027-02-28')
    // Leap year February keeps the 28th as the earliest date.
    expect(await sqlDue('2028-01-15', 20, true)).toBe('2028-02-28')
    // Send on the 9th of January: 29 January is already after the 28th.
    expect(await sqlDue('2027-01-09', 20, true)).toBe('2027-01-29')
    // A later agreed term wins over the 28th.
    expect(await sqlDue('2027-01-09', 45, true)).toBe('2027-02-28')
    // Any due date before the 28th moves to the 28th of its own month, also when it comes from a long term.
    expect(await sqlDue('2027-01-15', 45, true)).toBe('2027-03-28')
    // Unknown customer type: the stricter consumer rule applies.
    expect(await sqlDue('2027-02-09', 20, null)).toBe('2027-03-28')
    for (const [send, days] of [['2027-02-09', 20], ['2027-01-15', 20], ['2028-01-15', 20], ['2027-01-09', 45], ['2027-12-31', 30]] as const) {
      expect(requiredInvoiceDueDate({ sendDate: send, paymentDays: days, consumer: true }), send).toBe(await sqlDue(send, days, true))
      expect(requiredInvoiceDueDate({ sendDate: send, paymentDays: days, consumer: false }), send).toBe(await sqlDue(send, days, false))
    }
  })

  it('business: exactly the agreed term from the send date, never below 20 days', async () => {
    expect(await sqlDue('2027-02-09', 20, false)).toBe('2027-03-01')
    expect(await sqlDue('2027-01-15', 30, false)).toBe('2027-02-14')
    expect(await sqlDue('2027-01-15', 10, false)).toBe('2027-02-04')
  })

  it('issues consumer and business invoices with their own rule and treats a missing customer as consumer', async () => {
    const sendToday = await today()
    for (const [customerType, consumer] of [['private', true], ['association', false], ['business', false], [null, true]] as const) {
      await seed({ days: 20, customerType })
      await approve()
      expect((await issue()).rows[0].r.dueDate, String(customerType)).toBe(await sqlDue(sendToday, 20, consumer))
    }
  })

  it('never lets another company decide: a business customer row in company B does not lift the consumer rule', async () => {
    await seed({ days: 20, customerType: 'business', customerCompany: companyB })
    await expect(approve(companyB)).rejects.toMatchObject({ message: 'invoice_group_review_missing' })
    await approve()
    expect((await issue()).rows[0].r.dueDate).toBe(await sqlDue(await today(), 20, true))
  })

  it('leaves an already issued invoice untouched even if its frozen term is short', async () => {
    await seed({ days: 10 })
    const prior = { invoiceId: invoice, reviewHash: hash, outcome: 'issued', invoiceNumber: 'F-0', dueDate: '2026-11-20' }
    await db.query(`INSERT INTO gridex_invoice_groups.issue_outcomes VALUES ($1,$2,$3,'issued','F-0','group',$4,now(),'2026-11-20',NULL,$5)`,
      [companyA, invoice, hash, actor, JSON.stringify(prior)])
    expect((await issue()).rows[0].r).toEqual({ ...prior, existing: true })
  })

  it('requires 20 days for the legacy file_default approval basis as well', async () => {
    const valid = async (days: number) => (await db.query<{ ok: boolean }>(
      'SELECT public.gridex_invoice_approval_payment_terms_valid_v1($1,$2,$3,NULL,NULL,NULL) ok',
      [companyA, 'nordfin', JSON.stringify({ basis: 'file_default', payment_days: days })])).rows[0].ok
    expect(await valid(19)).toBe(false)
    expect(await valid(20)).toBe(true)
  })
})
