// No Ediel masterplan ID: owner decision 2026-12-03: documented deviation from the consumer 28th main rule; 20 days always
// Proved on embedded PostgreSQL with the applied grouped approval and issue commands (supabase/schema.sql), the forward
// migration 20261203100400 and the forward migration 20261203100600:
// - default: a consumer due date before the 28th moves to the 28th (1 March -> 28 March, also when 20 days passed);
// - an active documented deviation for the customer skips only the move; the 20-day minimum from send always holds;
// - an expired, not yet valid or revoked deviation, and another company's deviation, never apply;
// - business customers are unaffected; required fields, permission and service role are enforced; both commands audit;
// - the consolidated issue and the application sends record the applied rule and a frozen copy of the deviation;
// - the issue body is patched by pre-image/anchor/post-image hash and a repeated run is a no-op; TS twin agrees.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { requiredInvoiceDueDate, verifiedRecordedDueDate } from '@/lib/billing/invoicePaymentPeriod'
// schema.sql (CI capture 836f2d95) already contains this branch's invoice forwards; the helper
// reverse-rebuilds the exact hash-pinned pre-branch bodies so each forward is applied to its predecessor.
import { readInvoicePaymentPredecessorSchema } from './helpers/invoicePaymentPredecessorSchema'
import { followupSection } from './helpers/restrictionDueDateFollowupSections'

const companyA = '00000000-0000-4000-8000-00000000000a'
const companyB = '00000000-0000-4000-8000-00000000000b'
const customer = '00000000-0000-4000-8000-0000000000c1'
const actor = '00000000-0000-4000-8000-0000000000a1'
const outsider = '00000000-0000-4000-8000-0000000000a2'
const invoice = '00000000-0000-4000-8000-0000000000f1'
const hash = 'a'.repeat(64)
const migration = readFileSync('supabase/migrations/20261203100600_invoice_consumer_due_day_documented_deviation.sql', 'utf8')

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
    CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE SCHEMA gridex_invoice_groups; CREATE SCHEMA gridex_billing_source; CREATE SCHEMA gridex_case_confirmation;
    CREATE TABLE public.test_role(role text); INSERT INTO public.test_role VALUES ('service_role');
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT role FROM public.test_role $$;
    CREATE TABLE public.companies(id uuid PRIMARY KEY, is_active boolean, status text);
    CREATE TABLE public.customers(id uuid, company_id uuid, customer_type text, PRIMARY KEY (company_id, id));
    CREATE TABLE public.customer_invoices(id uuid PRIMARY KEY, company_id uuid, customer_id uuid, status text, invoice_number text,
      issued_at timestamptz, due_date date, updated_by uuid, updated_at timestamptz, calculation_snapshot jsonb);
    CREATE TABLE public.audit_logs(company_id uuid, actor_user_id uuid, actor_type text, system_actor text, entity_type text,
      entity_id text, action text, old_values jsonb, new_values jsonb, metadata jsonb, resource_type text, resource_id text);
    CREATE TABLE public.test_grants(actor uuid, company uuid, permission text);
    CREATE FUNCTION public.gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS
      $$ SELECT EXISTS(SELECT FROM public.test_grants g WHERE g.actor=$1 AND g.company=$2 AND g.permission=$3) $$;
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
    CREATE FUNCTION gridex_invoice_groups.lock_period(uuid,text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION gridex_invoice_groups.qualified_internal_series(uuid,text) RETURNS text LANGUAGE sql AS $$ SELECT 'group' $$;
    CREATE FUNCTION public.gridex_next_document_number(uuid,text,text) RETURNS text LANGUAGE sql AS $$ SELECT 'F-1' $$;`)
  await db.exec(appliedFunction('gridex_approve_consolidated_invoice_draft_v1'))
  await db.exec(appliedFunction('gridex_finish_consolidated_invoice_v1'))
  await db.exec(readFileSync('supabase/migrations/20261203100100_invoice_approval_company_payment_terms.sql', 'utf8')
    .replace(/DO \$change\$[\s\S]*END \$change\$;/, ''))
  await db.exec(readFileSync('supabase/migrations/20261203100400_invoice_payment_period_from_send_date.sql', 'utf8'))
  if (process.env.DUE_DAY_DEVIATION_BASELINE !== '1') await db.exec(migration)
  // Forward 20261203120000 (B2: consumer derived in the database, N3: deviation customer FK); rerun is a no-op.
  if (process.env.DUE_DAY_FOLLOWUP_BASELINE !== '1') {
    await db.exec(followupSection('B2') + followupSection('N3'))
    await db.exec(followupSection('B2'))
  }
}, 60_000)
afterAll(async () => { await db?.close() })

async function reset(customerType = 'private') {
  await db.exec(`UPDATE public.test_role SET role='service_role';
    ALTER TABLE public.invoice_due_day_deviations DISABLE TRIGGER invoice_due_day_deviations_guard;
    TRUNCATE public.companies, public.customers, public.customer_invoices, gridex_invoice_groups.drafts,
    gridex_invoice_groups.approvals, gridex_invoice_groups.issue_outcomes, gridex_invoice_groups.customer_documents,
    public.company_number_sequences, public.audit_logs, public.test_grants, public.invoice_due_date_rule_records,
    public.invoice_due_day_deviations;
    ALTER TABLE public.invoice_due_day_deviations ENABLE TRIGGER invoice_due_day_deviations_guard;`)
  await db.query(`INSERT INTO public.companies VALUES ($1,true,'active'),($2,true,'active')`, [companyA, companyB])
  await db.query('INSERT INTO public.customers VALUES ($1,$2,$3),($1,$4,$3)', [customer, companyA, customerType, companyB])
  await db.query(`INSERT INTO public.test_grants VALUES ($1,$2,'billing.settings.manage'),($1,$3,'billing.settings.manage'),
    ($1,$2,'billing_underlay.export')`,
    [actor, companyA, companyB])
}

async function seedDraft(days: number) {
  await db.query(`INSERT INTO public.customer_invoices(id,company_id,customer_id,status,calculation_snapshot) VALUES ($1,$2,$3,'draft',$4)`,
    [invoice, companyA, customer, JSON.stringify({ schema: 'gridex_consolidated_invoice_calculation_v1', paymentTermsDueDays: days })])
  await db.query(`INSERT INTO gridex_invoice_groups.drafts VALUES ($1,$2,'2026-11','nordfin','test',$3,'[]')`, [companyA, customer, invoice])
  await db.query(`INSERT INTO public.company_number_sequences VALUES ($1,'group',$2)`,
    [companyA, JSON.stringify({ invoice_issuer: { company_id: companyA, environment: 'test' } })])
  await db.query('INSERT INTO gridex_invoice_groups.customer_documents VALUES ($1,$2)', [companyA, invoice])
}

type Doc = { company?: string; actor?: string; customer?: string | null; basis?: string | null; reference?: string | null;
  documentedAt?: string | null; from?: string | null; to?: string | null }
const documentDeviation = async (doc: Doc = {}) => (await db.query<{ r: Record<string, unknown> }>(
  'SELECT public.gridex_document_invoice_due_day_deviation_v1($1,$2,$3,$4,$5,$6,$7,$8) r',
  [doc.company ?? companyA, doc.actor ?? actor, doc.customer === undefined ? customer : doc.customer,
    doc.basis === undefined ? 'Avtal med kunden om förfallodag den 1:a, se bilaga.' : doc.basis,
    doc.reference === undefined ? 'AVTAL-2026-117 bilaga 2' : doc.reference,
    doc.documentedAt === undefined ? '2026-11-30T10:00:00Z' : doc.documentedAt,
    doc.from === undefined ? '2026-01-01' : doc.from, doc.to === undefined ? '2030-12-31' : doc.to])).rows[0].r
const record = async (send: string, days: number, consumer = true, company = companyA) => (await db.query<{
  due: string; rule: string; deviation_id: string | null; deviation: Record<string, unknown> | null }>(
  `SELECT due_date::text due, rule, deviation_id, deviation FROM public.gridex_record_invoice_due_date_v1($1,$2,$3,$4::date,$5,$6)`,
  [company, invoice, customer, send, days, consumer])).rows[0]
const v2 = async (send: string, days: number, consumer: boolean, deviation: boolean) => (await db.query<{ d: string }>(
  'SELECT public.gridex_invoice_required_due_date_v2($1::date,$2,$3,$4)::text d', [send, days, consumer, deviation])).rows[0].d

describe('migration 20261203100600: documented deviation from the consumer 28th main rule', () => {
  beforeEach(async () => { await reset() })

  it('default consumer rule moves to the 28th (1 March -> 28 March) and records it on the invoice', async () => {
    expect(await record('2027-02-09', 20)).toEqual({ due: '2027-03-28', rule: 'consumer_earliest_28th', deviation_id: null, deviation: null })
    expect(requiredInvoiceDueDate({ sendDate: '2027-02-09', paymentDays: 20, consumer: true })).toBe('2027-03-28')
  })

  it('an active documented deviation skips only the 28th move and never the 20-day minimum', async () => {
    const created = await documentDeviation()
    const recorded = await record('2027-02-09', 20)
    expect(recorded).toMatchObject({ due: '2027-03-01', rule: 'consumer_documented_deviation', deviation_id: created.id })
    expect(recorded.deviation).toMatchObject({ id: created.id, companyId: companyA, customerId: customer,
      documentReference: 'AVTAL-2026-117 bilaga 2', documentedBy: actor, validFrom: '2026-01-01', validTo: '2030-12-31' })
    // A shorter agreed term never goes under 20 days, with or without a deviation.
    await db.exec('TRUNCATE public.invoice_due_date_rule_records')
    expect((await record('2027-02-09', 5)).due).toBe('2027-03-01')
    for (const [send, days] of [['2027-02-09', 0], ['2027-02-09', 20], ['2027-01-15', 20], ['2027-01-09', 45], ['2027-12-31', 30]] as const) {
      for (const consumer of [true, false]) for (const deviation of [true, false]) {
        const sql = await v2(send, days, consumer, deviation)
        expect(requiredInvoiceDueDate({ sendDate: send, paymentDays: days, consumer, documentedDeviation: deviation })).toBe(sql)
        expect(Date.parse(sql) - Date.parse(send)).toBeGreaterThanOrEqual(20 * 86_400_000)
      }
    }
  })

  it('an expired, not yet valid or revoked deviation does not apply', async () => {
    await documentDeviation({ from: '2026-01-01', to: '2027-02-08' })
    await documentDeviation({ from: '2027-02-10', to: '2027-12-31' })
    expect((await record('2027-02-09', 20)).rule).toBe('consumer_earliest_28th')
    await db.exec('TRUNCATE public.invoice_due_date_rule_records')
    const active = await documentDeviation({ from: '2027-02-09', to: '2027-02-09' })
    const revoked = (await db.query<{ r: Record<string, unknown> }>(
      'SELECT public.gridex_revoke_invoice_due_day_deviation_v1($1,$2,$3,$4) r', [companyA, actor, active.id, 'Avtalet har sagts upp'])).rows[0].r
    expect(revoked).toMatchObject({ revoked_by: actor, revoke_reason: 'Avtalet har sagts upp', existing: false })
    expect(await record('2027-02-09', 20)).toMatchObject({ due: '2027-03-28', rule: 'consumer_earliest_28th' })
    const audit = await db.query<{ action: string }>('SELECT action FROM public.audit_logs ORDER BY action')
    expect(audit.rows.map(row => row.action)).toEqual(['invoice_due_day_deviation_documented', 'invoice_due_day_deviation_documented',
      'invoice_due_day_deviation_documented', 'invoice_due_day_deviation_revoked'])
    await expect(db.query('UPDATE public.invoice_due_day_deviations SET revoked_at=NULL, revoked_by=NULL, revoke_reason=NULL'))
      .rejects.toMatchObject({ message: 'invoice_due_day_deviation_immutable' })
    await expect(db.query('DELETE FROM public.invoice_due_day_deviations')).rejects.toMatchObject({ message: 'invoice_due_day_deviation_immutable' })
  })

  it("ignores another company's deviation for the same customer id", async () => {
    await documentDeviation({ company: companyB })
    expect((await record('2027-02-09', 20)).rule).toBe('consumer_earliest_28th')
    await expect(db.query('SELECT public.gridex_revoke_invoice_due_day_deviation_v1($1,$2,(SELECT id FROM public.invoice_due_day_deviations),$3)',
      [companyA, actor, 'Fel bolag försöker'])).rejects.toMatchObject({ message: 'invoice_due_day_deviation_missing' })
  })

  it('business customers are unaffected', async () => {
    await documentDeviation()
    expect(await record('2027-02-09', 20, false)).toEqual({ due: '2027-03-01', rule: 'business_term', deviation_id: null, deviation: null })
  })

  it('rejects missing required fields, overlaps and a customer from another company', async () => {
    for (const bad of [{ basis: null }, { basis: 'kort' }, { reference: '' }, { documentedAt: null },
      { documentedAt: '2999-01-01T00:00:00Z' }, { from: null }, { to: null }, { from: '2027-02-01', to: '2027-01-31' }] as Doc[]) {
      await expect(documentDeviation(bad), JSON.stringify(bad)).rejects.toMatchObject({ message: 'invoice_due_day_deviation_invalid', code: '22023' })
    }
    await expect(documentDeviation({ customer: '00000000-0000-4000-8000-0000000000c9' }))
      .rejects.toMatchObject({ message: 'invoice_due_day_deviation_customer_missing' })
    await documentDeviation()
    await expect(documentDeviation({ from: '2028-01-01', to: '2028-02-01' })).rejects.toMatchObject({ message: 'invoice_due_day_deviation_overlap' })
    expect((await db.query('SELECT 1 FROM public.invoice_due_day_deviations')).rows).toHaveLength(1)
  })

  it('requires billing.settings.manage in the company and the service role', async () => {
    await expect(documentDeviation({ actor: outsider })).rejects.toMatchObject({ message: 'invoice_due_day_deviation_permission_denied', code: '42501' })
    const created = await documentDeviation()
    await expect(db.query('SELECT public.gridex_revoke_invoice_due_day_deviation_v1($1,$2,$3,$4)', [companyA, outsider, created.id, 'Ingen behörighet']))
      .rejects.toMatchObject({ message: 'invoice_due_day_deviation_permission_denied' })
    await db.exec(`UPDATE public.test_role SET role='authenticated'`)
    await expect(documentDeviation({ from: '2031-01-01', to: '2031-12-31' })).rejects.toMatchObject({ message: 'invoice_due_day_deviation_service_role_required' })
    await expect(db.query(`SELECT public.gridex_freeze_invoice_due_date_v1($1,$2,'2027-02-09',20,true)`, [companyA, invoice]))
      .rejects.toMatchObject({ message: 'invoice_due_date_service_role_required' })
    const grants = await db.query<{ ok: boolean }>(`SELECT has_table_privilege('authenticated','public.invoice_due_day_deviations','SELECT')
      OR has_table_privilege('service_role','public.invoice_due_day_deviations','INSERT')
      OR has_function_privilege('authenticated','public.gridex_document_invoice_due_day_deviation_v1(uuid,uuid,uuid,text,text,timestamptz,date,date)','EXECUTE') ok`)
    expect(grants.rows[0].ok).toBe(false)
  })

  it('the send freeze derives consumer status from the customer row and refuses a disagreeing caller value', async () => {
    const freeze = async (consumer: boolean | null) => (await db.query<{ r: Record<string, unknown> }>(
      `SELECT public.gridex_freeze_invoice_due_date_v1($1,$2,'2027-02-09',20,$3) r`, [companyA, invoice, consumer])).rows[0].r
    await reset('business')
    await seedDraft(20)
    await expect(freeze(true)).rejects.toMatchObject({ message: 'invoice_due_date_consumer_mismatch', code: '22023' })
    await expect(freeze(null)).rejects.toMatchObject({ message: 'invoice_due_date_consumer_mismatch' })
    expect(await db.query('SELECT 1 FROM public.invoice_due_date_rule_records')).toMatchObject({ rows: [] })
    expect(await freeze(false)).toMatchObject({ dueDate: '2027-03-01', rule: 'business_term' })
    // An unknown customer type is a consumer; the caller's business claim is refused.
    await reset('private')
    await db.query('UPDATE public.customers SET customer_type = NULL')
    await seedDraft(20)
    await expect(freeze(false)).rejects.toMatchObject({ message: 'invoice_due_date_consumer_mismatch' })
    expect(await freeze(true)).toMatchObject({ dueDate: '2027-03-28', rule: 'consumer_earliest_28th' })
  })

  it('a documented deviation references the company\'s own customer (composite FK)', async () => {
    await reset()
    const foreign = '00000000-0000-4000-8000-0000000000c9'
    await db.query('INSERT INTO public.customers VALUES ($1,$2,$3)', [foreign, companyB, 'private'])
    await expect(db.query(`INSERT INTO public.invoice_due_day_deviations(company_id, customer_id, basis, document_reference,
      documented_by, documented_at, valid_from, valid_to) VALUES ($1,$2,'Avtal om förfallodag den 1:a.','AVTAL-1',$3,now(),'2027-01-01','2027-12-31')`,
    [companyA, foreign, actor])).rejects.toMatchObject({ code: '23503' })
    const { rows } = await db.query<{ ok: boolean }>(`SELECT convalidated ok FROM pg_constraint
      WHERE conname = 'invoice_due_day_deviations_customer_fk'`)
    expect(rows).toEqual([{ ok: true }])
  })

  it('application sends freeze the rule on the company invoice; the TS check accepts only that rule', async () => {
    await seedDraft(20)
    const freeze = async (company: string) => (await db.query<{ r: Record<string, unknown> }>(
      `SELECT public.gridex_freeze_invoice_due_date_v1($1,$2,'2027-02-09',20,true) r`, [company, invoice])).rows[0].r
    await expect(freeze(companyB)).rejects.toMatchObject({ message: 'invoice_due_date_invoice_missing' })
    const created = await documentDeviation()
    const frozen = await freeze(companyA)
    expect(frozen).toEqual({ dueDate: '2027-03-01', rule: 'consumer_documented_deviation', deviationId: created.id, sendDate: '2027-02-09' })
    // Revoking later does not rewrite what was recorded for that send.
    await db.query('SELECT public.gridex_revoke_invoice_due_day_deviation_v1($1,$2,$3,$4)', [companyA, actor, created.id, 'Avtalet upphör'])
    expect(await freeze(companyA)).toEqual(frozen)
    await expect(db.query(`SELECT public.gridex_freeze_invoice_due_date_v1($1,$2,'2027-02-09',30,true)`, [companyA, invoice]))
      .rejects.toMatchObject({ message: 'invoice_due_date_record_conflict' })
    const input = { sendDate: '2027-02-09', paymentDays: 20, consumer: true }
    expect(verifiedRecordedDueDate({ ...input, recorded: frozen })).toBe('2027-03-01')
    expect(() => verifiedRecordedDueDate({ ...input, recorded: { ...frozen, rule: 'consumer_earliest_28th' } })).toThrow()
    expect(() => verifiedRecordedDueDate({ ...input, recorded: { ...frozen, dueDate: '2027-02-20' } })).toThrow()
    expect(() => verifiedRecordedDueDate({ ...input, consumer: false, recorded: frozen })).toThrow()
  })

  it('consolidated issue: default moves to the 28th, a deviation does not; the rule is recorded on the invoice', async () => {
    const send = (await db.query<{ d: string }>(`SELECT ((transaction_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)::text d`)).rows[0].d
    // A term that lands on the 1st of a month after at least 20 days, so the 28th move is visible.
    const days = (await db.query<{ n: number }>(`SELECT ((date_trunc('month', $1::date + 20) + interval '1 month')::date - $1::date) n`, [send])).rows[0].n
    const run = async (withDeviation: boolean) => {
      await reset()
      await seedDraft(days)
      if (withDeviation) await documentDeviation({ from: send, to: send })
      await db.query('SELECT public.gridex_approve_consolidated_invoice_draft_v1($1,$2,$3,$4)', [companyA, invoice, actor, hash])
      const issued = (await db.query<{ r: Record<string, unknown> }>(
        `SELECT public.gridex_finish_consolidated_invoice_v1($1,$2,$3,$4,'issued') r`, [companyA, invoice, actor, hash])).rows[0].r
      const stored = (await db.query<{ due: string; rule: string; deviation_id: string | null }>(
        'SELECT due_date::text due, rule, deviation_id FROM public.invoice_due_date_rule_records WHERE company_id=$1 AND invoice_id=$2',
        [companyA, invoice])).rows
      return { issued, stored }
    }
    const plain = await run(false)
    expect(plain.issued.dueDate).toBe(requiredInvoiceDueDate({ sendDate: send, paymentDays: days, consumer: true }))
    expect(String(plain.issued.dueDate).slice(8)).toBe('28')
    expect(plain.stored).toEqual([{ due: plain.issued.dueDate, rule: 'consumer_earliest_28th', deviation_id: null }])
    const deviated = await run(true)
    expect(deviated.issued.dueDate).toBe(requiredInvoiceDueDate({ sendDate: send, paymentDays: days, consumer: true, documentedDeviation: true }))
    expect(String(deviated.issued.dueDate).slice(8)).toBe('01')
    expect(deviated.stored).toMatchObject([{ due: deviated.issued.dueDate, rule: 'consumer_documented_deviation' }])
  })

  it('patches the applied issue body once; a repeated run is a no-op', async () => {
    const body = async () => (await db.query<{ p: string }>(`SELECT prosrc p FROM pg_proc WHERE proname='gridex_finish_consolidated_invoice_v1'`)).rows[0].p
    const before = await body()
    expect(before).toContain('gridex_record_invoice_due_date_v1')
    await db.exec(migration.match(/DO \$change\$[\s\S]*\$change\$;/)![0])
    expect(await body()).toBe(before)
  })
})
