// OPS-1811-10 at DB level: gridex_approve_invoice_export_item_v1 refuses a first approval
// while the item's underlay carries an unsent, unfiled draft on another (or unknown) path,
// and takes the same per-underlay source lock that every draft insert takes.
// Real approval body (schema.sql capture of the current predecessor) + the forward migration in PGlite.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// schema.sql (CI capture 836f2d95) already contains this branch's invoice forwards; the helper
// reverse-rebuilds the exact hash-pinned pre-branch bodies so each forward is applied to its predecessor.
import { readInvoicePaymentPredecessorSchema } from './helpers/invoicePaymentPredecessorSchema'

const MIGRATION = 'supabase/migrations/20261202211000_invoice_approval_competing_draft_guard.sql'
const PREDECESSOR_SHA256 = '3f4dcb4e8d1a52ad24a632b21cf9a4765b800768a8ddb3580853436dce965e91'
const SIG = `'public.gridex_approve_invoice_export_item_v1(uuid,uuid,uuid,jsonb,text)'::regprocedure`

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const companyA = uuid(1), companyB = uuid(2), actor = uuid(3), customer = uuid(4)
const underlay = uuid(10), pricing = uuid(11), run = uuid(12), otherRun = uuid(13)
const item = uuid(20), invoice = uuid(21)
const REVIEW_HASH = 'a'.repeat(64)

function extract(sql: string, startMarker: string, endMarker: string) {
  const start = sql.indexOf(startMarker)
  if (start < 0) throw new Error(`missing ${startMarker}`)
  const end = sql.indexOf(endMarker, start)
  if (end < 0) throw new Error(`missing end of ${startMarker}`)
  return sql.slice(start, end + endMarker.length)
}

async function bootstrap() {
  const schema = readInvoicePaymentPredecessorSchema()
  const approval = extract(schema, 'CREATE FUNCTION public.gridex_approve_invoice_export_item_v1(', 'END $_$;')
  const lockSource = extract(schema, 'CREATE FUNCTION gridex_invoice_groups.lock_source(', '$$;')
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema gridex_billing_source; create schema gridex_case_confirmation; create schema gridex_invoice_groups;
    create function auth.role() returns text language sql as $$ select 'service_role'::text $$;
    create table auth.users(id uuid primary key, deleted_at timestamptz, email_confirmed_at timestamptz, banned_until timestamptz);
    create table public.user_profiles(id uuid primary key, user_status text);
    create table public.companies(id uuid primary key, status text, is_active boolean,
      invoice_export_target_system text, billing_provider_environment text);
    create table public.customers(id uuid primary key, company_id uuid, customer_number text, name text);
    create table public.customer_sites(id uuid primary key, company_id uuid);
    create table public.metering_points(id uuid primary key, company_id uuid);
    create table public.customer_contracts(id uuid primary key, company_id uuid);
    create table public.billing_export_run_items(id uuid primary key, company_id uuid);
    create table public.billing_underlays(id uuid primary key, company_id uuid, customer_id uuid, customer_contract_id uuid,
      contract_id uuid, status text, readiness_status text, missing_values_count int, total_kwh numeric, price_area text,
      pricing_snapshot jsonb, pricing_snapshot_id uuid, contract_price_snapshot_id uuid);
    create table public.pricing_runs(id uuid primary key, company_id uuid, billing_underlay_id uuid, status text,
      total_ex_vat numeric, vat_amount numeric, total_inc_vat numeric, locked_at timestamptz);
    create table public.invoice_export_runs(id uuid primary key, company_id uuid, provider text, environment text);
    create table public.invoice_export_items(id uuid primary key, company_id uuid, export_run_id uuid, customer_id uuid,
      customer_contract_id uuid, billing_underlay_id uuid, pricing_run_id uuid, status text, export_file_id uuid,
      total_kwh numeric, amount_ex_vat numeric, vat_amount numeric, amount_inc_vat numeric, currency text,
      period_start date, period_end date, provider text, environment text, metadata jsonb, updated_at timestamptz);
    create table public.customer_invoices(id uuid primary key, company_id uuid, invoice_export_item_id uuid, customer_id uuid,
      billing_underlay_id uuid, customer_contract_id uuid, status text, total_kwh numeric, consumption_kwh numeric,
      amount_ex_vat numeric, vat_amount numeric, amount_inc_vat numeric, currency text, price_area_code text,
      calculation_snapshot_sha256 text, period_start date, period_end date, metadata jsonb, updated_at timestamptz);
    create table public.domain_events(id uuid primary key default gen_random_uuid(), company_id uuid, event_type text,
      aggregate_type text, aggregate_id text, subject_customer_id uuid, actor_user_id uuid, source text, payload jsonb,
      idempotency_key text unique);
    create table public.event_outbox(id uuid primary key default gen_random_uuid(), company_id uuid, domain_event_id uuid,
      destination_type text, destination_key text, status text, max_attempts int, payload jsonb);
    create table gridex_billing_source.underlay_bindings(company_id uuid, underlay_id uuid, source_basis jsonb, source_basis_hash text);
    create function public.gridex_actor_has_company_permission(uuid,uuid,text) returns boolean language sql as $$ select true $$;
    create function public.ediel_require_invoice_source_copies_available_v1(uuid,uuid,uuid,uuid) returns void language sql as $$ select $$;
    create function gridex_billing_source.lock_ordinary_invoice_pricing_source_v1(uuid,uuid,boolean) returns text language sql as $$ select null::text $$;
    create function gridex_billing_source.frozen_ordinary_invoice_source_v1(jsonb) returns boolean language sql as $$ select false $$;
    create function gridex_billing_source.require_current_invoice_price_timeline_v1(uuid,uuid) returns void language sql as $$ select $$;
    create function gridex_billing_source.assert_invoice_sources_uncorrected_v1(uuid,uuid[]) returns void language sql as $$ select $$;
    create function gridex_case_confirmation.require_underlay_invoice_open_v1(uuid,uuid) returns void language sql as $$ select $$;
  `)
  await db.exec(lockSource)
  await db.exec(approval)
  await db.exec(`
    insert into auth.users values ('${actor}',null,now(),null);
    insert into public.user_profiles values ('${actor}','active');
    insert into public.companies values ('${companyA}','active',true,'capway_aptic','test'),('${companyB}','active',true,'capway_aptic','test');
    insert into public.customers values ('${customer}','${companyA}','K-1','Kund');
    insert into public.billing_underlays values ('${underlay}','${companyA}','${customer}',null,null,'validated','ready',0,100,'SE3',null,null,null);
    insert into public.pricing_runs values ('${pricing}','${companyA}','${underlay}','locked',80,20,100,now());
    insert into public.invoice_export_runs values ('${run}','${companyA}','capway_aptic','test'),('${otherRun}','${companyA}','fortnox','production');
    insert into public.invoice_export_items values ('${item}','${companyA}','${run}','${customer}',null,'${underlay}','${pricing}',
      'pending',null,100,80,20,100,'SEK','2026-11-01','2026-11-30','capway_aptic','test','{}',now());
    insert into public.customer_invoices values ('${invoice}','${companyA}','${item}','${customer}','${underlay}',null,'draft',100,null,
      80,20,100,'SEK','SE3','${'c'.repeat(64)}','2026-11-01','2026-11-30','{}',now());
  `)
  return db
}

async function addDraft(db: PGlite, n: number, values: { company?: string; provider: string | null; environment: string | null; status?: string; filed?: boolean }) {
  await db.query(`insert into public.invoice_export_items(id,company_id,export_run_id,customer_id,billing_underlay_id,pricing_run_id,
      status,export_file_id,total_kwh,provider,environment,metadata)
    values ($1,$2,$3,$4,$5,$6,$7,$8,100,$9,$10,'{}')`,
  [uuid(n), values.company ?? companyA, otherRun, customer, underlay, pricing, values.status ?? 'pending',
    values.filed ? uuid(n + 1000) : null, values.provider, values.environment])
}

async function approve(db: PGlite) {
  const { rows } = await db.query<{ result: { approved_now: boolean } }>(`
    with ctx as (
      select (select to_jsonb(i) from public.invoice_export_items i where i.id=$2) as item,
             (select to_jsonb(c) from public.customer_invoices c where c.invoice_export_item_id=$2) as invoice,
             (select to_jsonb(u) from public.billing_underlays u where u.id=$3) as underlay,
             (select to_jsonb(p) from public.pricing_runs p where p.id=$4) as pricing_run,
             (select jsonb_build_object('id',k.id,'customer_number',k.customer_number,'name',k.name) from public.customers k where k.id=$5) as customer
    )
    select public.gridex_approve_invoice_export_item_v1($1,$2,$6,jsonb_build_object(
      'item',item,'invoice',invoice,'underlay',underlay,'pricing_run',pricing_run,
      'reviewed',jsonb_build_object('selection_sha256',repeat('b',64),'invoice_export_item_id',$2::text,
        'customer_invoice_id',invoice->>'id','calculation_snapshot_sha256',invoice->>'calculation_snapshot_sha256'),
      'invoice_snapshot',jsonb_build_object('schema','gridex_invoice_approval_snapshot_v1','customer',customer,'site',null,
        'metering_point',null,'contract',null,'distribution',null,
        'payment_terms',jsonb_build_object('basis','provider_config','payment_days',null)),
      'invoice_snapshot_sha256',repeat('d',64)),$7) as result from ctx`,
  [companyA, item, underlay, pricing, customer, actor, REVIEW_HASH])
  return rows[0].result
}

const approvalError = (db: PGlite) => approve(db).then(() => null, (error: Error) => error.message)

describe('OPS-1811-10 DB approval guard against competing drafts', () => {
  let db: PGlite
  beforeEach(async () => {
    db = await bootstrap()
    await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
  })
  afterEach(async () => { await db.close() })

  it('patches exactly the reviewed predecessor body', async () => {
    const fresh = await bootstrap()
    const { rows } = await fresh.query<{ h: string }>(`select encode(sha256(convert_to(prosrc,'UTF8')),'hex') h from pg_proc where oid=${SIG}`)
    expect(rows[0].h).toBe(PREDECESSOR_SHA256)
    await fresh.close()
  })

  it('refuses a first approval while a committed draft on another path is pending for the same underlay', async () => {
    await addDraft(db, 30, { provider: 'fortnox', environment: 'production' })
    expect(await approvalError(db)).toBe('invoice_approval_competing_draft')
    const { rows } = await db.query<{ n: number }>(`select count(*)::int n from public.domain_events`)
    expect(rows[0].n).toBe(0)
    const stored = await db.query<{ s: string | null }>(`select metadata#>>'{approval,status}' s from public.invoice_export_items where id=$1`, [item])
    expect(stored.rows[0].s).toBeNull()
  })

  it.each([
    ['provider', { provider: null, environment: 'test' }],
    ['environment', { provider: 'capway_aptic', environment: null }],
  ])('treats a draft with NULL %s as competing (fail closed)', async (_label, path) => {
    await addDraft(db, 31, path)
    expect(await approvalError(db)).toBe('invoice_approval_competing_draft')
  })

  it('approves when the only other drafts are on the same path, already filed, cancelled or in another tenant', async () => {
    await addDraft(db, 40, { provider: 'capway_aptic', environment: 'test' })
    await addDraft(db, 41, { provider: 'fortnox', environment: 'production', filed: true })
    await addDraft(db, 42, { provider: 'fortnox', environment: 'production', status: 'cancelled' })
    await addDraft(db, 43, { company: companyB, provider: 'fortnox', environment: 'production' })
    expect((await approve(db)).approved_now).toBe(true)
  })

  it('holds the per-underlay source lock that draft inserts take until the approval commits', async () => {
    await db.exec('begin')
    expect((await approve(db)).approved_now).toBe(true)
    const { rows } = await db.query<{ held: boolean }>(`
      with k as (select hashtextextended($1::text||':invoice-basis:'||$2::text,0) as key)
      select exists(select from pg_locks l, k where l.locktype='advisory' and l.granted and l.objsubid=1
        and l.classid::bigint=((k.key>>32)&4294967295) and l.objid::bigint=(k.key&4294967295)) held`, [companyA, underlay])
    await db.exec('commit')
    expect(rows[0].held).toBe(true)
  })

  it('replays a historical approval unchanged even if a competing draft appears later', async () => {
    expect((await approve(db)).approved_now).toBe(true)
    await addDraft(db, 50, { provider: 'fortnox', environment: 'production' })
    expect((await approve(db)).approved_now).toBe(false)
  })

  it('is a no-op on replay and refuses an unknown predecessor', async () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8')
    await db.exec(sql)
    await addDraft(db, 60, { provider: 'fortnox', environment: 'production' })
    expect(await approvalError(db)).toBe('invoice_approval_competing_draft')
    const drifted = await bootstrap()
    await drifted.exec(`do $$ declare d text; begin
      select replace(pg_get_functiondef(${SIG}),'invoice_approval_not_ready','invoice_approval_not_ready ') into d; execute d; end $$`)
    await expect(drifted.exec(sql)).rejects.toThrow('invoice_approval_competing_draft_predecessor_changed')
    await drifted.close()
  })
})
