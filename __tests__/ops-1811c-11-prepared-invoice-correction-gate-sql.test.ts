// finding: OPS-1811C-11, BILLNEG01.04
// OPS-1811C-11: an invoice that was prepared before a metering correction was
// journalled must not reach its first approval. The captured approval function
// and correction gate from supabase/schema.sql run in PGlite; tables are finite
// ports of the columns these functions read, and the unrelated helper guards
// (permissions, case hold, price timeline, Ediel source copies) are neutral stubs.
// The real lock graph, RLS and the remaining trigger graph are not installed here.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
// schema.sql (CI capture 836f2d95) already contains this branch's invoice forwards; the helper
// reverse-rebuilds the exact hash-pinned pre-branch bodies so each forward is applied to its predecessor.
import { readInvoicePaymentPredecessorSchema } from './helpers/invoicePaymentPredecessorSchema'

const schema = readInvoicePaymentPredecessorSchema()
function source(pattern: RegExp) {
  const found = schema.match(pattern)?.[0]
  if (!found) throw new Error('Missing captured SQL: ' + pattern.source)
  return found
}
const approve = source(/CREATE FUNCTION public\.gridex_approve_invoice_export_item_v1\(p_company_id uuid[\s\S]*?\nEND \$_\$;/)
// The gate asks open_correction_reason_v1 since 20261226500000. The captured functions it calls run
// unchanged; only underlay_finance_hold_v1 is a stub (a finance hold exists), its real body runs in r443-corrected-underlay-exits-sql.test.ts.
const gate = ['invoice_stands_v1', 'underlay_correction_block_v1', 'open_correction_reason_v1', 'assert_invoice_sources_uncorrected_v1']
  .map((name) => source(new RegExp(`CREATE FUNCTION gridex_billing_source\\.${name}\\([\\s\\S]*?\\n\\$\\$;`))).join('\n')

const id = (value: number) => `50000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), actor = id(3), customer = id(4), contract = id(5)
const underlay = id(6), pricing = id(7), item = id(8), invoice = id(9), run = id(10), otherUnderlay = id(11)
const reviewHash = 'a'.repeat(64), selectionSha = 'b'.repeat(64), calcSha = 'c'.repeat(64), snapshotSha = 'd'.repeat(64)
let db: PGlite

async function rowJson(table: string, rowId: string) {
  const { rows } = await db.query<{ row: Record<string, unknown> }>(`select to_jsonb(t) as row from ${table} t where id=$1`, [rowId])
  return rows[0].row
}
async function context() {
  return {
    item: await rowJson('public.invoice_export_items', item),
    invoice: await rowJson('public.customer_invoices', invoice),
    underlay: await rowJson('public.billing_underlays', underlay),
    pricing_run: await rowJson('public.pricing_runs', pricing),
    invoice_snapshot: {
      schema: 'gridex_invoice_approval_snapshot_v1',
      customer: { id: customer, name: 'Synthetic Customer' },
      site: null, metering_point: null, contract: null, distribution: null,
      payment_terms: { basis: 'provider_config', payment_days: null },
    },
    invoice_snapshot_sha256: snapshotSha,
    reviewed: { selection_sha256: selectionSha, invoice_export_item_id: item, customer_invoice_id: invoice, calculation_snapshot_sha256: calcSha },
  }
}
async function approveItem() {
  const { rows } = await db.query<{ result: { approved_now: boolean; approval: Record<string, unknown> } }>(
    'select public.gridex_approve_invoice_export_item_v1($1,$2,$3,$4::jsonb,$5) as result',
    [company, item, actor, JSON.stringify(await context()), reviewHash])
  return rows[0].result
}
async function approvalState() {
  const { rows } = await db.query<Record<string, unknown>>(`select
    (select metadata->'approval' from public.invoice_export_items where id=$1) as item_approval,
    (select metadata->'approval' from public.customer_invoices where id=$2) as invoice_approval,
    (select count(*)::int from public.domain_events) as events,
    (select count(*)::int from public.event_outbox) as outbox`, [item, invoice])
  return rows[0]
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create schema auth; create schema gridex_billing_source; create schema gridex_case_confirmation; create schema gridex_e66_intake;
    create function auth.role() returns text language sql as $$ select current_setting('fixture.role', true) $$;
    create table auth.users (id uuid primary key, deleted_at timestamptz, email_confirmed_at timestamptz, banned_until timestamptz);
    create table public.user_profiles (id uuid primary key, user_status text);
    create function public.gridex_actor_has_company_permission(uuid, uuid, text) returns boolean language sql as $$ select true $$;
    create table public.companies (id uuid primary key, status text, is_active boolean, invoice_export_target_system text, billing_provider_environment text);
    create table public.invoice_export_runs (id uuid primary key, company_id uuid, provider text, environment text);
    create table public.invoice_export_items (id uuid primary key, company_id uuid, export_run_id uuid, customer_id uuid, customer_contract_id uuid,
      billing_underlay_id uuid, pricing_run_id uuid, status text, export_file_id uuid, total_kwh numeric, amount_ex_vat numeric, vat_amount numeric,
      amount_inc_vat numeric, currency text, period_start date, period_end date, provider text, environment text, metadata jsonb, updated_at timestamptz);
    create table public.customer_invoices (id uuid primary key, company_id uuid, invoice_export_item_id uuid, customer_id uuid, billing_underlay_id uuid,
      customer_contract_id uuid, status text, total_kwh numeric, consumption_kwh numeric, amount_ex_vat numeric, vat_amount numeric, amount_inc_vat numeric,
      currency text, price_area_code text, calculation_snapshot_sha256 text, period_start date, period_end date, metadata jsonb, updated_at timestamptz);
    create table public.pricing_runs (id uuid primary key, company_id uuid, billing_underlay_id uuid, status text, total_ex_vat numeric, vat_amount numeric,
      total_inc_vat numeric, locked_at timestamptz);
    create table public.billing_underlays (id uuid primary key, company_id uuid, customer_id uuid, customer_contract_id uuid, contract_id uuid, status text,
      readiness_status text, missing_values_count integer, total_kwh numeric, price_area text, pricing_snapshot jsonb, pricing_snapshot_id uuid,
      contract_price_snapshot_id uuid, metering_point_id uuid, metadata jsonb, billing_block_reason text);
    create table public.customers (id uuid primary key, company_id uuid, name text);
    create table public.customer_sites (id uuid primary key, company_id uuid);
    create table public.metering_points (id uuid primary key, company_id uuid);
    create table public.customer_contracts (id uuid primary key, company_id uuid);
    create table public.billing_export_run_items (id uuid primary key, company_id uuid);
    create table public.domain_events (id uuid primary key default gen_random_uuid(), company_id uuid, event_type text, aggregate_type text, aggregate_id text,
      subject_customer_id uuid, actor_user_id uuid, source text, payload jsonb, idempotency_key text unique);
    create table public.event_outbox (id uuid primary key default gen_random_uuid(), company_id uuid, domain_event_id uuid, destination_type text,
      destination_key text, status text, max_attempts integer, payload jsonb);
    create table gridex_billing_source.underlay_bindings (underlay_id uuid primary key, company_id uuid, source_basis jsonb, source_basis_hash text);
    create table gridex_billing_source.correction_journal (id uuid primary key default gen_random_uuid(), company_id uuid not null, underlay_id uuid not null,
      created_at timestamptz not null default clock_timestamp());
    create table gridex_billing_source.correction_decisions (task_id uuid primary key default gen_random_uuid(), company_id uuid not null, underlay_id uuid not null,
      decision text not null, decided_at timestamptz not null);
    create function gridex_billing_source.underlay_finance_hold_v1(uuid, uuid) returns text language sql as $$ select 'invoiced' $$;
    create table gridex_e66_intake.mixed_billing_correction_holds (underlay_id uuid primary key, company_id uuid not null,
      recorded_at timestamptz not null default clock_timestamp());
    create function gridex_billing_source.lock_ordinary_invoice_pricing_source_v1(uuid, uuid, boolean default false) returns text language sql as $$ select null::text $$;
    create function gridex_billing_source.frozen_ordinary_invoice_source_v1(jsonb) returns boolean language sql as $$ select false $$;
    create function gridex_billing_source.require_current_invoice_price_timeline_v1(uuid, uuid) returns void language sql as $$ select $$;
    create function gridex_case_confirmation.require_underlay_invoice_open_v1(uuid, uuid) returns void language sql as $$ select $$;
    create function public.ediel_require_invoice_source_copies_available_v1(uuid, uuid, uuid default null, uuid default null) returns void language sql as $$ select $$;
  `)
  await db.exec(gate)
  await db.exec(approve)
})

afterAll(async () => db?.close())

beforeEach(async () => {
  await db.exec(`truncate public.companies, public.invoice_export_runs, public.invoice_export_items, public.customer_invoices, public.pricing_runs,
    public.billing_underlays, public.customers, public.domain_events, public.event_outbox, auth.users, public.user_profiles,
    gridex_billing_source.correction_journal, gridex_billing_source.correction_decisions, gridex_e66_intake.mixed_billing_correction_holds;
    select set_config('fixture.role', 'service_role', false)`)
  await db.query(`insert into auth.users values ($1, null, now(), null)`, [actor])
  await db.query(`insert into public.user_profiles values ($1, 'active')`, [actor])
  await db.query(`insert into public.companies values ($1, 'active', true, 'capway', 'test')`, [company])
  await db.query(`insert into public.invoice_export_runs values ($1, $2, 'capway', 'test')`, [run, company])
  await db.query(`insert into public.customers values ($1, $2, 'Synthetic Customer')`, [customer, company])
  await db.query(`insert into public.billing_underlays values ($1, $2, $3, $4, $4, 'validated', 'ready', 0, 100, 'SE3', '{}', null, null),
    ($5, $2, $3, $4, $4, 'validated', 'ready', 0, 50, 'SE3', '{}', null, null)`, [underlay, company, customer, contract, otherUnderlay])
  await db.query(`insert into public.pricing_runs values ($1, $2, $3, 'locked', 100, 25, 125, now())`, [pricing, company, underlay])
  // A prepared, not yet approved invoice item and its mirror.
  await db.query(`insert into public.invoice_export_items values ($1, $2, $3, $4, $5, $6, $7, 'pending', null, 100, 100, 25, 125, 'SEK',
    '2026-10-01', '2026-10-31', 'capway', 'test', '{}', now())`, [item, company, run, customer, contract, underlay, pricing])
  await db.query(`insert into public.customer_invoices values ($1, $2, $3, $4, $5, $6, 'draft', 100, 100, 100, 25, 125, 'SEK', 'SE3', $7,
    '2026-10-01', '2026-10-31', '{}', now())`, [invoice, company, item, customer, underlay, contract, calcSha])
})

describe('first approval of an already prepared invoice re-checks the correction journal (OPS-1811C-11)', () => {
  it('refuses the first approval when a correction was journalled after preparation and stores nothing', async () => {
    await db.query('insert into gridex_billing_source.correction_journal(company_id, underlay_id) values ($1, $2)', [company, underlay])

    await expect(approveItem()).rejects.toMatchObject({ code: '23514', message: 'billing_source_correction_required' })
    expect(await approvalState()).toEqual({ item_approval: null, invoice_approval: null, events: 0, outbox: 0 })
  })

  it('refuses the first approval while a mixed E66 correction hold exists', async () => {
    await db.query('insert into gridex_e66_intake.mixed_billing_correction_holds(company_id, underlay_id) values ($1, $2)', [company, underlay])

    await expect(approveItem()).rejects.toMatchObject({ code: '23514', message: 'billing_source_correction_required' })
    expect(await approvalState()).toEqual({ item_approval: null, invoice_approval: null, events: 0, outbox: 0 })
  })

  it('is not blocked by a correction of another underlay or another tenant', async () => {
    await db.query('insert into gridex_billing_source.correction_journal(company_id, underlay_id) values ($1, $2), ($3, $4)',
      [company, otherUnderlay, otherCompany, underlay])

    const result = await approveItem()

    expect(result.approved_now).toBe(true)
    expect(await approvalState()).toMatchObject({ events: 1, outbox: 1 })
  })

  it('keeps an approval that was stored before the correction as the immutable original', async () => {
    const first = await approveItem()
    await db.query('insert into gridex_billing_source.correction_journal(company_id, underlay_id) values ($1, $2)', [company, underlay])

    const replay = await approveItem()

    expect(replay).toEqual({ approved_now: false, approval: first.approval })
    expect(await approvalState()).toMatchObject({ item_approval: first.approval, invoice_approval: first.approval, events: 1 })
  })
})
