// finding: OPS-1711-70
// OPS-1711-70: creating an invoice file must not mark the invoice as sent or publish
// invoice.sent before a verified handoff. The captured file command, the period
// reconciliation trigger and the receipt effect trigger from supabase/schema.sql run
// in PGlite. Tables are finite ports of the columns these functions read; the
// source lock, case hold and correction gates are neutral stubs. RLS, the full
// finance trigger graph and the TypeScript artifact archive step are not installed.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PORTAL_PUBLISHED_INVOICE_STATUSES } from '@/lib/customer-portal/format'

const schema = readFileSync('supabase/schema.sql', 'utf8')
function source(pattern: RegExp) {
  const found = schema.match(pattern)?.[0]
  if (!found) throw new Error('Missing captured SQL: ' + pattern.source)
  return found
}
const createFile = source(/CREATE FUNCTION gridex_invoice_file_archive\.create_file\(p_company_id uuid[\s\S]*?\nEND \$_\$;/)
const queueReconciliation = source(/CREATE FUNCTION gridex_invoice_file_archive\.queue_period_reconciliation\(\)[\s\S]*?\nEND\n\$\$;/)
const queueEffects = source(/CREATE FUNCTION gridex_invoice_file_archive\.queue_file_effects\(\)[\s\S]*?\nEND\n\$\$;/)

const id = (value: number) => `60000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const company = id(1), actor = id(2), customer = id(3), underlay = id(4), run = id(5), item = id(6), invoice = id(7)
const approval = { status: 'approved', review_hash: 'a'.repeat(64), approved_at: '2026-11-02T10:00:00Z', approved_by: actor,
  calculation_snapshot_sha256: 'c'.repeat(64) }
const selection = [{ itemId: item, reviewHash: approval.review_hash, approvedAt: approval.approved_at, approvedBy: actor }]
const fileRow = { invoice_export_item_id: item, invoice_number: null, invoice_reference: 'BILLING-2026-10-60000000',
  customer_name: 'Syntetisk kund', amount_inc_vat: 125, due_date: '2026-11-30' }
let db: PGlite

async function createInvoiceFile() {
  const { rows } = await db.query<{ file_id: string }>(
    `select gridex_invoice_file_archive.create_file($1,'2026-10','test',$2,$3::jsonb,$4,null,null,'file_export',$5::jsonb) as file_id`,
    [company, actor, JSON.stringify([fileRow]), 'f'.repeat(64), JSON.stringify(selection)])
  return rows[0].file_id
}
async function state(fileId: string) {
  const { rows } = await db.query<Record<string, unknown>>(`select
    (select status from public.invoice_export_items where id=$1) as item_status,
    (select provider_status from public.invoice_export_items where id=$1) as provider_status,
    (select status from public.customer_invoices where id=$2) as invoice_status,
    (select handoff_phase from public.invoice_export_files where id=$3) as handoff_phase,
    (select reason from gridex_invoice_file_archive.period_reconciliations where file_id=$3) as reconciliation_reason,
    (select count(*)::int from public.domain_events where event_type='invoice.sent') as sent_events,
    (select count(*)::int from public.event_outbox) as outbox,
    (select count(*)::int from gridex_invoice_file_archive.legacy_projection_jobs) as legacy_jobs`, [item, invoice, fileId])
  return rows[0]
}
async function recordReceipt(fileId: string) {
  await db.query(`insert into gridex_invoice_file_archive.receipts values ($1,$2,gen_random_uuid(),$3,'2026-11-02T10:05:00Z',$4::jsonb,'{}')`,
    [company, actor, fileId, JSON.stringify(selection)])
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create schema gridex_billing_source; create schema gridex_case_confirmation; create schema gridex_invoice_file_archive;
    create table public.companies (id uuid primary key, invoice_export_target_system text, billing_provider_environment text, invoice_export_enabled boolean);
    create table public.invoice_export_runs (id uuid primary key, company_id uuid, provider text, environment text, billing_month text);
    create table public.invoice_export_items (id uuid primary key, company_id uuid, export_run_id uuid, billing_underlay_id uuid, customer_id uuid,
      status text, export_file_id uuid, provider text, environment text, provider_status text, next_retry_at timestamptz, error_code text,
      metadata jsonb, updated_at timestamptz, pricing_run_id uuid);
    create table public.customer_invoices (id uuid primary key, company_id uuid, invoice_export_item_id uuid, customer_id uuid, status text,
      invoice_number text, invoice_reference text, calculation_snapshot_sha256 text, due_date date, metadata jsonb, updated_at timestamptz, amount_to_pay numeric);
    create table public.invoice_export_files (id uuid primary key, company_id uuid not null, billing_month text not null, environment text not null,
      provider text not null default 'file_export', row_count integer not null, total_inc_vat numeric not null, rows jsonb not null,
      rows_sha256 text not null, created_by uuid not null, created_at timestamptz not null default now(), artifact_archive_version integer,
      preparation_kind text, handoff_phase text not null default 'legacy_unverified' check (handoff_phase in ('legacy_unverified','created')),
      handoff_recipient text);
    create table public.audit_logs (company_id uuid, actor_user_id uuid, actor_type text, entity_type text, entity_id text, action text,
      new_values jsonb, metadata jsonb, resource_type text, resource_id text);
    create table public.billing_provider_connections (company_id uuid, provider text, environment text, settings jsonb);
    create table public.billing_period_locks (id uuid primary key, company_id uuid, billing_year integer, billing_month integer, status text,
      updated_at timestamptz, unlocked_at timestamptz);
    create table public.billing_export_runs (id uuid primary key, company_id uuid, period_month text, metadata jsonb, created_at timestamptz);
    create table public.billing_export_run_items (id uuid primary key, company_id uuid, billing_export_run_id uuid, export_run_id uuid, created_at timestamptz);
    create table public.domain_events (id uuid primary key default gen_random_uuid(), company_id uuid, event_type text, aggregate_type text,
      aggregate_id text, actor_user_id uuid, source text, idempotency_key text unique, payload jsonb);
    create table public.event_outbox (id uuid primary key default gen_random_uuid(), company_id uuid, domain_event_id uuid, destination_type text,
      destination_key text, status text, attempts integer, max_attempts integer, available_at timestamptz, payload jsonb);
    create table gridex_billing_source.underlay_bindings (underlay_id uuid primary key, company_id uuid, source_basis jsonb, source_basis_hash text);
    create table gridex_invoice_file_archive.period_reconciliations (company_id uuid not null, file_id uuid not null, billing_month text not null,
      actor_id uuid not null, expected_period jsonb, status text not null default 'pending', reason text);
    create table gridex_invoice_file_archive.receipts (company_id uuid not null, actor_user_id uuid not null, intent_id uuid not null,
      file_id uuid not null, created_at_wire text not null, selection jsonb not null, manifest jsonb not null);
    create table gridex_invoice_file_archive.legacy_projection_jobs (company_id uuid not null, file_id uuid not null, status text not null default 'pending',
      reason text, primary key (company_id, file_id));
    create table gridex_invoice_file_archive.file_effect_members (company_id uuid, file_id uuid, item_id uuid, run_id uuid, event_id uuid,
      legacy_run_created_at timestamptz, legacy_item_created_at timestamptz);
    create function gridex_billing_source.lock_ordinary_invoice_sources_v1(uuid, uuid[]) returns jsonb language sql as $$ select '{}'::jsonb $$;
    create function gridex_billing_source.assert_invoice_sources_uncorrected_v1(uuid, uuid[]) returns void language sql as $$ select $$;
    create function gridex_billing_source.frozen_ordinary_invoice_source_v1(jsonb) returns boolean language sql as $$ select false $$;
    create function gridex_billing_source.refuse_locked_invoice_fee_v1(uuid, uuid[]) returns void language sql as $$ select $$;
    create function gridex_case_confirmation.require_underlay_invoice_open_v1(uuid, uuid) returns void language sql as $$ select $$;
  `)
  await db.exec(createFile)
  await db.exec(queueReconciliation)
  await db.exec(queueEffects)
  // Production trigger definitions (supabase/schema.sql).
  await db.exec(`
    CREATE TRIGGER queue_invoice_export_period_reconciliation AFTER INSERT ON public.invoice_export_files FOR EACH ROW
      WHEN (((new.artifact_archive_version = 2) AND (new.preparation_kind IS NULL))) EXECUTE FUNCTION gridex_invoice_file_archive.queue_period_reconciliation();
    CREATE TRIGGER queue_invoice_file_effects AFTER INSERT ON gridex_invoice_file_archive.receipts FOR EACH ROW
      WHEN ((NOT jsonb_path_exists(new.selection, '$[*]?(@."kind" == "group")'::jsonpath))) EXECUTE FUNCTION gridex_invoice_file_archive.queue_file_effects();
  `)
})

afterAll(async () => db?.close())

beforeEach(async () => {
  await db.exec(`truncate public.companies, public.invoice_export_runs, public.invoice_export_items, public.customer_invoices, public.invoice_export_files,
    public.audit_logs, public.domain_events, public.event_outbox, gridex_invoice_file_archive.period_reconciliations, gridex_invoice_file_archive.receipts,
    gridex_invoice_file_archive.legacy_projection_jobs, gridex_invoice_file_archive.file_effect_members`)
  await db.query(`insert into public.companies values ($1,'file_export','test',true)`, [company])
  await db.query(`insert into public.invoice_export_runs values ($1,$2,'file_export','test','2026-10')`, [run, company])
  await db.query(`insert into public.invoice_export_items values ($1,$2,$3,$4,$5,'pending',null,'file_export','test',null,null,null,$6::jsonb,now())`,
    [item, company, run, underlay, customer, JSON.stringify({ approval })])
  await db.query(`insert into public.customer_invoices values ($1,$2,$3,$4,'draft',null,'BILLING-2026-10-60000000',$5,null,$6::jsonb,now())`,
    [invoice, company, item, customer, approval.calculation_snapshot_sha256, JSON.stringify({ approval })])
})

describe('invoice file stays reserved until a verified handoff (OPS-1711-70)', () => {
  it('creates the file without marking the invoice sent and waits for the handoff before period effects', async () => {
    const fileId = await createInvoiceFile()

    expect(await state(fileId)).toEqual({
      item_status: 'pending', provider_status: 'file_created', invoice_status: 'draft', handoff_phase: 'created',
      reconciliation_reason: 'awaiting_verified_handoff', sent_events: 0, outbox: 0, legacy_jobs: 0,
    })
    // The customer portal only publishes invoices in these statuses; a reserved draft is not shown as sent.
    expect(PORTAL_PUBLISHED_INVOICE_STATUSES).not.toContain('draft')
  })

  it('does not publish invoice.sent or project the legacy sent view when the archive receipt is recorded', async () => {
    const fileId = await createInvoiceFile()
    await recordReceipt(fileId)

    expect(await state(fileId)).toMatchObject({ item_status: 'pending', invoice_status: 'draft', sent_events: 0, outbox: 0, legacy_jobs: 0 })
  })

  it('control: a legacy unverified file with a sent item still gets its historical effects', async () => {
    const fileId = await createInvoiceFile()
    await db.exec(`alter table public.invoice_export_files disable trigger user`)
    await db.query(`update public.invoice_export_files set handoff_phase='legacy_unverified' where id=$1`, [fileId])
    await db.query(`update public.invoice_export_items set status='sent' where id=$1`, [item])
    await db.exec(`alter table public.invoice_export_files enable trigger user`)
    await recordReceipt(fileId)

    expect(await state(fileId)).toMatchObject({ sent_events: 1, outbox: 1, legacy_jobs: 1 })
  })
})
