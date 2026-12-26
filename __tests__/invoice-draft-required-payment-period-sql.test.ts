// No Ediel masterplan ID: owner decision 2026-12-03, option A: update an unsent short-term grouped draft in place
// Proved on embedded PostgreSQL with the applied approval, issue and draft-guard bodies (supabase/schema.sql), the
// forward migrations 20261203100300/100400 and 20261203100500:
// - a short draft is refused at approval with requiredDueDate; the update sets the required period, recomputes the
//   snapshot sha like preparation, writes before/after receipts, and the draft then approves and issues with the
//   consumer 28th rule or the business rule;
// - refused: sent or cancelled draft, another company, actor without billing_underlay.export, changed review hash,
//   a term that is not short, a busy source (55P03, nothing written); an exact repeat returns the stored result;
// - the frozen billing underlay is never written; a stale approval tied to the old hash is removed;
// - the draft guard still refuses any other write to a grouped draft;
// - the migration installs exactly the expected draft-guard and preparation bodies and is a no-op when repeated.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { requiredInvoiceDueDate } from '@/lib/billing/invoicePaymentPeriod'
// schema.sql (CI capture 836f2d95) already contains this branch's invoice forwards; the helper
// reverse-rebuilds the exact hash-pinned pre-branch bodies so each forward is applied to its predecessor.
import { readInvoicePaymentPredecessorSchema } from './helpers/invoicePaymentPredecessorSchema'

const companyA = '00000000-0000-4000-8000-00000000000a'
const companyB = '00000000-0000-4000-8000-00000000000b'
const customer = '00000000-0000-4000-8000-0000000000c1'
const actor = '00000000-0000-4000-8000-0000000000a1'
const outsider = '00000000-0000-4000-8000-0000000000a2'
const invoice = '00000000-0000-4000-8000-0000000000f1'
const underlays = ['00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d2']
const migration = readFileSync('supabase/migrations/20261203100500_invoice_draft_required_payment_period.sql', 'utf8')

function appliedFunction(name: string) {
  const schema = readInvoicePaymentPredecessorSchema()
  const start = schema.indexOf(`CREATE FUNCTION ${name}(`)
  expect(start).toBeGreaterThan(0)
  const tag = /AS (\$[a-z_]*\$)/.exec(schema.slice(start))![1]
  const end = schema.indexOf(`\n${tag};\n`, schema.indexOf(`AS ${tag}`, start))
  return schema.slice(start, end + tag.length + 3)
}
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`SET check_function_bodies = off;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE SCHEMA gridex_invoice_groups; CREATE SCHEMA gridex_billing_source;
    CREATE SCHEMA gridex_case_confirmation;
    CREATE FUNCTION extensions.digest(text,text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$ SELECT sha256(convert_to($1,'UTF8')) $$;
    CREATE TABLE public.session_role(name text); INSERT INTO public.session_role VALUES ('service_role');
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT name FROM public.session_role $$;
    CREATE TABLE public.companies(id uuid PRIMARY KEY, is_active boolean, status text);
    CREATE TABLE public.customers(id uuid, company_id uuid, customer_type text, PRIMARY KEY (company_id, id));
    CREATE TABLE public.customer_invoices(id uuid PRIMARY KEY, company_id uuid, customer_id uuid, status text,
      invoice_number text, issued_at timestamptz, due_date date, updated_by uuid, updated_at timestamptz,
      amount_inc_vat numeric, calculation_snapshot jsonb, calculation_snapshot_sha256 text);
    CREATE TABLE public.billing_underlays(id uuid PRIMARY KEY, company_id uuid, billing_configuration_snapshot jsonb);
    CREATE TABLE public.audit_logs(company_id uuid, actor_user_id uuid, actor_type text, system_actor text,
      entity_type text, entity_id text, action text, old_values jsonb, new_values jsonb, metadata jsonb,
      resource_type text, resource_id text);
    CREATE TABLE public.permissions(actor uuid, company uuid);
    CREATE TABLE gridex_billing_source.price_series_invoice_drafts(company_id uuid, invoice_id uuid);
    CREATE TABLE gridex_invoice_groups.drafts(company_id uuid, customer_id uuid, billing_month text, provider text,
      environment text, invoice_id uuid, intent jsonb, PRIMARY KEY (company_id, customer_id, billing_month),
      UNIQUE (company_id, invoice_id));
    CREATE TABLE gridex_invoice_groups.approvals(company_id uuid, invoice_id uuid, review_hash text, approved_by uuid,
      approved_at timestamptz NOT NULL DEFAULT transaction_timestamp(), PRIMARY KEY (company_id, invoice_id));
    CREATE TABLE gridex_invoice_groups.issue_outcomes(company_id uuid, invoice_id uuid, review_hash text, outcome text,
      number text, series_key text, actor_user_id uuid, effective_at timestamptz, due_date date, reason text, result jsonb,
      PRIMARY KEY (company_id, invoice_id));
    CREATE TABLE gridex_invoice_groups.customer_documents(company_id uuid, invoice_id uuid);
    CREATE TABLE gridex_invoice_groups.busy_sources(company_id uuid, underlay_id uuid);
    CREATE TABLE public.billing_period_locks(company_id uuid, billing_year int, billing_month int, status text);
    CREATE TABLE public.price_period_locks(company_id uuid, billing_month text, lock_scope text, status text);
    CREATE TABLE public.company_number_sequences(company_id uuid, sequence_key text, metadata jsonb);
    -- Granskningens hash läser kvittningen mot produktion (r4456). Fakturorna här har ingen, så hashen är oförändrad.
    CREATE SCHEMA gridex_production_settings;
    CREATE TABLE gridex_production_settings.invoice_offsets(company_id uuid, invoice_id uuid, sha256 text);
    CREATE FUNCTION gridex_case_confirmation.require_group_invoice_open_v1(uuid,uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION gridex_billing_source.approve_test_price_series_invoice_v1(uuid,uuid,uuid,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT NULL::jsonb $$;
    CREATE FUNCTION gridex_billing_source.finish_test_price_series_invoice_v1(uuid,uuid,uuid,text,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT NULL::jsonb $$;
    CREATE FUNCTION public.gridex_actor_has_company_permission(uuid,uuid,text) RETURNS boolean LANGUAGE sql
      AS $$ SELECT $3='billing_underlay.export' AND EXISTS(SELECT FROM public.permissions p WHERE p.actor=$1 AND p.company=$2) $$;
    CREATE FUNCTION gridex_invoice_groups.lock_period(uuid,text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION gridex_invoice_groups.qualified_internal_series(uuid,text) RETURNS text LANGUAGE sql AS $$ SELECT 'group' $$;
    CREATE FUNCTION public.gridex_next_document_number(uuid,text,text) RETURNS text LANGUAGE sql AS $$ SELECT 'F-1' $$;`)
  for (const name of ['gridex_invoice_groups.review_hash', 'gridex_invoice_groups.protect_draft', 'gridex_invoice_groups.lock_source',
    'public.gridex_prepare_consolidated_invoice_v1', 'public.gridex_approve_consolidated_invoice_draft_v1',
    'public.gridex_finish_consolidated_invoice_v1']) await db.exec(appliedFunction(name))
  await db.exec(`CREATE TRIGGER invoice_group_draft_write_guard BEFORE DELETE OR UPDATE ON public.customer_invoices
    FOR EACH ROW EXECUTE FUNCTION gridex_invoice_groups.protect_draft();`)
  await db.exec(readFileSync('supabase/migrations/20261203100100_invoice_approval_company_payment_terms.sql', 'utf8')
    .replace(/DO \$change\$[\s\S]*END \$change\$;/, ''))
  for (const file of ['20261203100300_consolidated_invoice_payment_terms_minimum', '20261203100400_invoice_payment_period_from_send_date']) {
    await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
  }
  await db.exec(migration)
  // The applied preparation needs the full billing schema. After the migration has installed its exact body (proved
  // below), approval uses a stand-in with the same terms decision: the shared 20-day rule on the frozen underlay, or
  // the recorded correction of this existing draft.
  await db.exec(`CREATE FUNCTION gridex_invoice_groups.prepare_terms_stand_in(p_company uuid, p_invoice uuid) RETURNS jsonb
    LANGUAGE plpgsql AS $$
    DECLARE u public.billing_underlays%ROWTYPE; saved jsonb;
    BEGIN
      SELECT calculation_snapshot INTO saved FROM public.customer_invoices WHERE company_id=p_company AND id=p_invoice;
      FOR u IN SELECT * FROM public.billing_underlays WHERE company_id=p_company LOOP
        IF (public.gridex_invoice_approval_payment_terms_valid_v1(p_company,'nordfin',
              jsonb_build_object('basis','company_settings','payment_days',u.billing_configuration_snapshot #> '{payment_terms,dueDays}'),
              jsonb_build_object('billing_configuration_snapshot_sha256',repeat('b',64),'payment_terms',
                jsonb_build_object('source','company_billing_settings','due_days',u.billing_configuration_snapshot #> '{payment_terms,dueDays}')),
              u.billing_configuration_snapshot,repeat('b',64)) IS NOT TRUE AND
            gridex_invoice_groups.corrected_payment_period_v1(p_company,p_invoice,saved,
              (u.billing_configuration_snapshot #>> '{payment_terms,dueDays}')::numeric) IS NOT TRUE) THEN
          RAISE EXCEPTION 'invoice_group_issuer_terms_missing' USING ERRCODE='23514';
        END IF;
      END LOOP;
      RETURN jsonb_build_object('invoice_id',p_invoice,'existing',true);
    END $$;`)
}, 60_000)
afterAll(async () => { await db?.close() })

async function bodyHashes() {
  return (await db.query<{ n: string; h: string }>(`SELECT proname n, encode(sha256(convert_to(prosrc,'UTF8')),'hex') h
    FROM pg_proc WHERE proname IN ('protect_draft','gridex_prepare_consolidated_invoice_v1') ORDER BY proname`)).rows
}

let installedHashes: Array<{ n: string; h: string }>

async function useStandInPreparation() {
  installedHashes ??= await bodyHashes()
  await db.exec(`CREATE OR REPLACE FUNCTION public.gridex_prepare_consolidated_invoice_v1(p_company_id uuid, p_customer_id uuid,
    p_billing_month text, p_provider text, p_environment text, p_actor_user_id uuid, p_sources jsonb) RETURNS jsonb
    LANGUAGE sql AS $$ SELECT gridex_invoice_groups.prepare_terms_stand_in(p_company_id,
      (SELECT invoice_id FROM gridex_invoice_groups.drafts WHERE company_id=p_company_id AND customer_id=p_customer_id
        AND billing_month=p_billing_month)) $$`)
}

const snapshotText = (days: number) => JSON.stringify({ schema: 'gridex_consolidated_invoice_calculation_v1', paymentTermsDueDays: days })

async function seed(opts: { days: number; customerType?: string }) {
  await db.exec(`ALTER TABLE public.customer_invoices DISABLE TRIGGER invoice_group_draft_write_guard;
    TRUNCATE public.companies, public.customers, public.customer_invoices, public.billing_underlays, public.audit_logs,
      public.permissions, gridex_invoice_groups.approvals, gridex_invoice_groups.issue_outcomes,
      gridex_invoice_groups.customer_documents, gridex_invoice_groups.busy_sources, public.company_number_sequences,
      gridex_invoice_groups.payment_period_corrections, gridex_invoice_groups.drafts;
    ALTER TABLE public.customer_invoices ENABLE TRIGGER invoice_group_draft_write_guard;
    UPDATE public.session_role SET name='service_role';`)
  await db.query(`INSERT INTO public.companies VALUES ($1,true,'active'),($2,true,'active')`, [companyA, companyB])
  await db.query(`INSERT INTO public.permissions VALUES ($1,$2),($3,$4)`, [actor, companyA, outsider, companyB])
  await db.query('INSERT INTO public.customers VALUES ($1,$2,$3)', [customer, companyA, opts.customerType ?? 'private'])
  const snapshot = (await db.query<{ s: string; h: string }>(`SELECT $1::jsonb::text s, encode(extensions.digest($1::jsonb::text,'sha256'),'hex') h`,
    [snapshotText(opts.days)])).rows[0]
  await db.query(`INSERT INTO public.customer_invoices(id,company_id,customer_id,status,amount_inc_vat,calculation_snapshot,
    calculation_snapshot_sha256) VALUES ($1,$2,$3,'draft',100,$4,$5)`, [invoice, companyA, customer, snapshot.s, snapshot.h])
  for (const id of underlays) {
    await db.query('INSERT INTO public.billing_underlays VALUES ($1,$2,$3)', [id, companyA, JSON.stringify({
      schema: 'billing_configuration_v1', company_id: companyA, payment_terms: { dueDays: opts.days, defaulted: false } })])
  }
  await db.query(`INSERT INTO gridex_invoice_groups.drafts VALUES ($1,$2,'2026-11','nordfin','test',$3,$4)`,
    [companyA, customer, invoice, JSON.stringify(underlays.map(underlayId => ({ underlayId })))])
  await db.query(`INSERT INTO public.company_number_sequences VALUES ($1,'group',$2)`,
    [companyA, JSON.stringify({ invoice_issuer: { company_id: companyA, environment: 'test' } })])
  await db.query('INSERT INTO gridex_invoice_groups.customer_documents VALUES ($1,$2)', [companyA, invoice])
}

type Row = Record<string, unknown>
const reviewHash = async () => (await db.query<{ h: string }>(`SELECT gridex_invoice_groups.review_hash(d.company_id,d.invoice_id,
  d.billing_month,d.provider,d.environment,i.calculation_snapshot,d.intent) h FROM gridex_invoice_groups.drafts d
  JOIN public.customer_invoices i ON i.company_id=d.company_id AND i.id=d.invoice_id`)).rows[0].h
const apply = (hash: string, company = companyA, who = actor) => db.query<{ r: Row }>(
  'SELECT public.gridex_apply_required_payment_period_v1($1,$2,$3,$4) AS r', [company, invoice, who, hash])
const approve = (hash: string) => db.query<{ r: Row }>(
  'SELECT public.gridex_approve_consolidated_invoice_draft_v1($1,$2,$3,$4) AS r', [companyA, invoice, actor, hash])
const issue = (hash: string) => db.query<{ r: Row }>(
  `SELECT public.gridex_finish_consolidated_invoice_v1($1,$2,$3,$4,'issued') AS r`, [companyA, invoice, actor, hash])
const today = async () => (await db.query<{ d: string }>(`SELECT ((transaction_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)::text d`)).rows[0].d
const draftState = async () => (await db.query<Row>(`SELECT i.calculation_snapshot, i.calculation_snapshot_sha256,
  (SELECT count(*)::int FROM gridex_invoice_groups.approvals) approvals,
  (SELECT count(*)::int FROM gridex_invoice_groups.payment_period_corrections) corrections,
  (SELECT count(*)::int FROM public.audit_logs) audits,
  (SELECT jsonb_agg(u.billing_configuration_snapshot ORDER BY u.id) FROM public.billing_underlays u) underlays
  FROM public.customer_invoices i WHERE i.id=$1`, [invoice])).rows[0]
const failure = (promise: Promise<unknown>) => promise.then(() => null, (error: { message: string; code: string; detail?: string }) => error)

describe('migration 20261203100500: unsent short-term draft updated to the required payment period', () => {
  beforeAll(async () => {
    installedHashes = await bodyHashes()
    await useStandInPreparation()
  })
  beforeEach(async () => { await seed({ days: 10 }) })

  it('installs exactly the expected draft-guard and preparation bodies', () => {
    expect(installedHashes).toEqual([
      { n: 'gridex_prepare_consolidated_invoice_v1', h: '00625012b6169283bb1e90c0d54f16fd067e67dbb0632aa79fcac3e39bda4777' },
      { n: 'protect_draft', h: '232db4add907dd49a689bceea0897361ab0ea82c4f2fc8f0133df365964de618' },
    ])
  })

  for (const [customerType, consumer] of [['private', true], ['business', false]] as const) {
    it(`${customerType}: short draft is refused, updated in place, approved again and issued with the required due date`, async () => {
      await seed({ days: 10, customerType })
      const before = await draftState()
      const oldHash = await reviewHash()
      const refused = await failure(approve(oldHash))
      expect(refused).toMatchObject({ message: 'invoice_payment_period_too_short', code: '23514' })
      const sendToday = await today()
      expect(JSON.parse(refused!.detail!).requiredDueDate).toBe(requiredInvoiceDueDate({ sendDate: sendToday, paymentDays: 20, consumer }))

      const applied = (await apply(oldHash)).rows[0].r
      const after = await draftState()
      const newHash = await reviewHash()
      expect(applied).toEqual({ invoiceId: invoice, reviewHash: newHash, previousReviewHash: oldHash, paymentTermsDueDays: 20,
        requiredDueDate: requiredInvoiceDueDate({ sendDate: sendToday, paymentDays: 20, consumer }), existing: false })
      expect(newHash).not.toBe(oldHash)
      const snapshot = after.calculation_snapshot as Row
      expect(snapshot).toMatchObject({ schema: 'gridex_consolidated_invoice_calculation_v1', paymentTermsDueDays: 20,
        paymentTermsCorrection: { previousPaymentTermsDueDays: 10, correctedBy: actor,
          previousCalculationSnapshotSha256: before.calculation_snapshot_sha256 } })
      // Same sha as preparation: sha256 of the jsonb text of the stored snapshot.
      const text = (await db.query<{ t: string }>('SELECT calculation_snapshot::text t FROM public.customer_invoices WHERE id=$1', [invoice])).rows[0].t
      expect(after.calculation_snapshot_sha256).toBe(sha(text))
      expect(after.underlays).toEqual(before.underlays)
      const audit = (await db.query<Row>('SELECT action, old_values, new_values, actor_user_id FROM public.audit_logs')).rows
      expect(audit).toEqual([{ action: 'invoice_payment_period_corrected', actor_user_id: actor,
        old_values: { paymentTermsDueDays: 10, calculationSnapshotSha256: before.calculation_snapshot_sha256, reviewHash: oldHash, approval: null },
        new_values: { paymentTermsDueDays: 20, calculationSnapshotSha256: after.calculation_snapshot_sha256, reviewHash: newHash, approval: null } }])

      await expect(approve(oldHash)).rejects.toMatchObject({ message: 'invoice_group_review_changed' })
      expect((await approve(newHash)).rows[0].r).toMatchObject({ invoiceId: invoice, reviewHash: newHash, existing: false })
      const issued = (await issue(newHash)).rows[0].r
      expect(issued).toMatchObject({ outcome: 'issued', dueDate: requiredInvoiceDueDate({ sendDate: sendToday, paymentDays: 20, consumer }) })
      expect((await draftState()).underlays).toEqual(before.underlays)
    })
  }

  it('returns the stored result for an exact repeat, with the old or the new review hash', async () => {
    const oldHash = await reviewHash()
    const first = (await apply(oldHash)).rows[0].r
    const state = await draftState()
    expect((await apply(oldHash)).rows[0].r).toEqual({ ...first, existing: true })
    expect((await apply(first.reviewHash as string)).rows[0].r).toEqual({ ...first, existing: true })
    expect(await draftState()).toEqual(state)
    expect(state).toMatchObject({ corrections: 1, audits: 1 })
  })

  it('removes an approval tied to the old review hash and records it', async () => {
    const oldHash = await reviewHash()
    await db.query('INSERT INTO gridex_invoice_groups.approvals(company_id,invoice_id,review_hash,approved_by) VALUES ($1,$2,$3,$4)',
      [companyA, invoice, oldHash, actor])
    // Issue revalidates the frozen sources first, so an old short approval is refused before any number is taken.
    await expect(issue(oldHash)).rejects.toMatchObject({ message: 'invoice_group_issuer_terms_missing' })
    expect((await db.query('SELECT 1 FROM gridex_invoice_groups.issue_outcomes')).rows).toHaveLength(0)
    await apply(oldHash)
    expect(await draftState()).toMatchObject({ approvals: 0 })
    const removed = (await db.query<{ r: Row }>('SELECT removed_approval r FROM gridex_invoice_groups.payment_period_corrections')).rows[0].r
    expect(removed).toMatchObject({ review_hash: oldHash, approved_by: actor })
    const newHash = await reviewHash()
    await expect(issue(newHash)).rejects.toMatchObject({ message: 'invoice_group_issue_approval_required' })
    await approve(newHash)
    expect((await issue(newHash)).rows[0].r).toMatchObject({ outcome: 'issued' })
  })

  for (const outcome of ['issued', 'cancelled']) {
    it(`refuses a ${outcome} draft and writes nothing`, async () => {
      const oldHash = await reviewHash()
      await db.query(`INSERT INTO gridex_invoice_groups.issue_outcomes(company_id,invoice_id,review_hash,outcome,actor_user_id,effective_at)
        VALUES ($1,$2,$3,$4,$5,now())`, [companyA, invoice, oldHash, outcome, actor])
      const state = await draftState()
      await expect(apply(oldHash)).rejects.toMatchObject({ message: 'invoice_group_not_reviewable', code: '23514' })
      expect(await draftState()).toEqual(state)
    })
  }

  it('refuses another company, an actor without the permission in the company and a non-service caller', async () => {
    const oldHash = await reviewHash()
    const state = await draftState()
    await expect(apply(oldHash, companyB, outsider)).rejects.toMatchObject({ message: 'invoice_group_review_missing' })
    await expect(apply(oldHash, companyA, outsider)).rejects.toMatchObject({ message: 'invoice_payment_period_update_forbidden', code: '42501' })
    await expect(apply(oldHash, companyB, actor)).rejects.toMatchObject({ message: 'invoice_payment_period_update_forbidden' })
    await db.exec(`UPDATE public.session_role SET name='authenticated'`)
    await expect(apply(oldHash)).rejects.toMatchObject({ message: 'invoice_group_service_role_required' })
    await db.exec(`UPDATE public.session_role SET name='service_role'`)
    expect(await draftState()).toEqual(state)
  })

  it('refuses a changed review hash and a term that is not short', async () => {
    const state = await draftState()
    await expect(apply('c'.repeat(64))).rejects.toMatchObject({ message: 'invoice_group_review_changed', code: '40001' })
    expect(await draftState()).toEqual(state)
    await seed({ days: 20 })
    await expect(apply(await reviewHash())).rejects.toMatchObject({ message: 'invoice_payment_period_not_short' })
  })

  it('refuses with 55P03 when a selected source is busy and writes nothing', async () => {
    // Another session's lock is simulated with the applied lock_source failing exactly like pg_try_advisory_xact_lock.
    await db.exec(`CREATE OR REPLACE FUNCTION gridex_invoice_groups.lock_source(p_company uuid, p_underlay uuid) RETURNS void
      LANGUAGE plpgsql AS $$ BEGIN
        IF EXISTS(SELECT FROM gridex_invoice_groups.busy_sources b WHERE b.company_id=p_company AND b.underlay_id=p_underlay) THEN
          RAISE EXCEPTION 'invoice_group_source_busy' USING ERRCODE='55P03';
        END IF; END $$`)
    await db.query('INSERT INTO gridex_invoice_groups.busy_sources VALUES ($1,$2)', [companyA, underlays[1]])
    const state = await draftState()
    await expect(apply(await reviewHash())).rejects.toMatchObject({ message: 'invoice_group_source_busy', code: '55P03' })
    expect(await draftState()).toEqual(state)
  })

  it('keeps every other write to a grouped draft refused, also after a correction', async () => {
    await expect(db.query(`UPDATE public.customer_invoices SET calculation_snapshot=jsonb_set(calculation_snapshot,'{paymentTermsDueDays}','30')`))
      .rejects.toMatchObject({ message: 'invoice_group_draft_requires_group_workflow' })
    await apply(await reviewHash())
    await expect(db.query(`UPDATE public.customer_invoices SET calculation_snapshot=jsonb_set(calculation_snapshot,'{paymentTermsDueDays}','30')`))
      .rejects.toMatchObject({ message: 'invoice_group_draft_requires_group_workflow' })
    await expect(db.query(`UPDATE public.customer_invoices SET amount_inc_vat=1`))
      .rejects.toMatchObject({ message: 'invoice_group_draft_requires_group_workflow' })
  })

  it('a correction of one invoice never lifts the preparation rule for another snapshot or source term', async () => {
    const oldHash = await reviewHash()
    await apply(oldHash)
    const corrected = (await draftState()).calculation_snapshot
    const check = async (company: string, snapshot: unknown, days: number) => (await db.query<{ ok: boolean }>(
      'SELECT gridex_invoice_groups.corrected_payment_period_v1($1,$2,$3,$4) ok', [company, invoice, JSON.stringify(snapshot), days])).rows[0].ok
    expect(await check(companyA, corrected, 10)).toBe(true)
    expect(await check(companyB, corrected, 10)).toBe(false)
    expect(await check(companyA, corrected, 5)).toBe(false)
    expect(await check(companyA, { ...(corrected as Row), paymentTermsDueDays: 25 }, 10)).toBe(false)
  })
})

describe('migration 20261203100500 repeat', () => {
  it('is a no-op on the installed bodies', async () => {
    const fresh = new PGlite()
    try {
      await fresh.exec(`SET check_function_bodies = off; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
        CREATE SCHEMA gridex_invoice_groups;`)
      await fresh.exec(appliedFunction('gridex_invoice_groups.protect_draft'))
      await fresh.exec(appliedFunction('public.gridex_prepare_consolidated_invoice_v1'))
      await fresh.exec(`CREATE FUNCTION public.gridex_invoice_approval_payment_terms_valid_v1(uuid,text,jsonb,jsonb,jsonb,text)
        RETURNS boolean LANGUAGE sql AS 'SELECT true'`)
      await fresh.exec(readFileSync('supabase/migrations/20261203100300_consolidated_invoice_payment_terms_minimum.sql', 'utf8'))
      const change = /DO \$change\$[\s\S]*END\n\$change\$;/.exec(migration)![0]
      await fresh.exec(change)
      const once = (await fresh.query('SELECT proname, prosrc FROM pg_proc WHERE proname IN (\'protect_draft\',\'gridex_prepare_consolidated_invoice_v1\') ORDER BY 1')).rows
      await fresh.exec(change)
      expect((await fresh.query('SELECT proname, prosrc FROM pg_proc WHERE proname IN (\'protect_draft\',\'gridex_prepare_consolidated_invoice_v1\') ORDER BY 1')).rows).toEqual(once)
    } finally {
      await fresh.close()
    }
  }, 60_000)
})
