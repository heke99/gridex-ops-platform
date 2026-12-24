// finding: OPS-1811C-11
// Variant of OPS-1811C-11: the invoice test center approval must run the same
// correction-journal gate as ordinary first approval. The captured predecessor
// function and the captured gate from supabase/schema.sql run in PGlite, then the
// forward migration 20261203000210 patches the function in place. Tables are
// finite ports of the columns these functions read; the platform-admin check
// is a neutral stub. RLS and the remaining finance trigger graph are not installed.
import { readFileSync } from 'node:fs'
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
const predecessor = source(/CREATE FUNCTION public\.gridex_approve_invoice_test_item_v1\(p_company_id uuid[\s\S]*?\nEND \$_\$;/)
// The gate asks open_correction_reason_v1 since 20261226500000. The captured functions it calls run
// unchanged; only underlay_finance_hold_v1 is a stub (a finance hold exists), its real body runs in r443-corrected-underlay-exits-sql.test.ts.
const gate = ['invoice_stands_v1', 'underlay_correction_block_v1', 'open_correction_reason_v1', 'assert_invoice_sources_uncorrected_v1']
  .map((name) => source(new RegExp(`CREATE FUNCTION gridex_billing_source\\.${name}\\([\\s\\S]*?\\n\\$\\$;`))).join('\n')
const forward = readFileSync('supabase/migrations/20261203000210_invoice_test_approval_correction_gate.sql', 'utf8')

const id = (value: number) => `70000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), actor = id(3), customer = id(4), underlay = id(5), otherUnderlay = id(6)
const run = id(7), item = id(8), invoice = id(9)
const calcSha = 'c'.repeat(64)
let db: PGlite

async function approve() {
  const approval = { status: 'approved', approval_source: 'invoice_test_center', review_hash: 'a'.repeat(64),
    calculation_snapshot_sha256: calcSha, approved_by: actor, approved_at: '2026-11-02T10:00:00Z' }
  const { rows } = await db.query<{ result: { approved_now: boolean; approval: Record<string, unknown> } }>(
    'select public.gridex_approve_invoice_test_item_v1($1,$2,$3::jsonb) as result', [company, item, JSON.stringify(approval)])
  return rows[0].result
}
async function state() {
  const { rows } = await db.query<Record<string, unknown>>(`select
    (select metadata->'approval' from public.invoice_export_items where id=$1) as item_approval,
    (select metadata->'approval' from public.customer_invoices where id=$2) as invoice_approval,
    (select count(*)::int from public.audit_logs) as audits`, [item, invoice])
  return rows[0]
}
async function journal(companyId: string, underlayId: string) {
  await db.query('insert into gridex_billing_source.correction_journal(company_id, underlay_id) values ($1, $2)', [companyId, underlayId])
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create schema auth; create schema gridex_billing_source; create schema gridex_e66_intake;
    create function auth.role() returns text language sql as $$ select 'service_role' $$;
    create function public.canonical_actor_is_platform_admin(uuid) returns boolean language sql as $$ select true $$;
    create table public.companies (id uuid primary key, status text, is_active boolean, invoice_export_target_system text,
      billing_provider_environment text, invoice_export_enabled boolean);
    create table public.invoice_export_runs (id uuid primary key, company_id uuid, provider text, environment text);
    create table public.invoice_export_items (id uuid primary key, company_id uuid, export_run_id uuid, customer_id uuid, billing_underlay_id uuid,
      status text, provider text, environment text, export_file_id uuid, metadata jsonb, updated_at timestamptz);
    create table public.customer_invoices (id uuid primary key, company_id uuid, invoice_export_item_id uuid, customer_id uuid, status text,
      calculation_snapshot_sha256 text, metadata jsonb, updated_at timestamptz);
    create table public.customers (id uuid primary key, company_id uuid, archived_at timestamptz, is_test_data boolean, source text, metadata jsonb);
    create table public.billing_provider_connections (company_id uuid, provider text, environment text, status text);
    create table public.billing_underlays (id uuid primary key, company_id uuid, status text, metering_point_id uuid, metadata jsonb, billing_block_reason text);
    create table public.audit_logs (id uuid primary key, company_id uuid, actor_user_id uuid, actor_type text, entity_type text, entity_id text,
      action text, new_values jsonb, resource_type text, resource_id text);
    create table gridex_billing_source.underlay_bindings (underlay_id uuid primary key, company_id uuid);
    create table gridex_billing_source.correction_journal (id uuid primary key default gen_random_uuid(), company_id uuid not null, underlay_id uuid not null,
      created_at timestamptz not null default clock_timestamp());
    create table gridex_billing_source.correction_decisions (task_id uuid primary key default gen_random_uuid(), company_id uuid not null, underlay_id uuid not null,
      decision text not null, decided_at timestamptz not null);
    create function gridex_billing_source.underlay_finance_hold_v1(uuid, uuid) returns text language sql as $$ select 'invoiced' $$;
    create table gridex_e66_intake.mixed_billing_correction_holds (underlay_id uuid primary key, company_id uuid not null,
      recorded_at timestamptz not null default clock_timestamp());
  `)
  await db.exec(gate)
  await db.exec(predecessor)
})

afterAll(async () => db?.close())

beforeEach(async () => {
  await db.exec(`truncate public.companies, public.invoice_export_runs, public.invoice_export_items, public.customer_invoices, public.customers,
    public.billing_provider_connections, public.billing_underlays, public.audit_logs, gridex_billing_source.correction_journal, gridex_billing_source.correction_decisions,
    gridex_e66_intake.mixed_billing_correction_holds`)
  await db.query(`insert into public.companies values ($1,'active',true,'capway_aptic','test',true)`, [company])
  await db.query(`insert into public.invoice_export_runs values ($1,$2,'capway_aptic','test')`, [run, company])
  await db.query(`insert into public.customers values ($1,$2,null,true,'invoice_test_center','{"test_center":{"kind":"invoice_test_customer"}}')`, [customer, company])
  await db.query(`insert into public.billing_provider_connections values ($1,'capway_aptic','test','ready')`, [company])
  await db.query(`insert into public.billing_underlays values ($1,$2), ($3,$2)`, [underlay, company, otherUnderlay])
  await db.query(`insert into public.invoice_export_items values ($1,$2,$3,$4,$5,'pending','capway_aptic','test',null,'{}',now())`, [item, company, run, customer, underlay])
  await db.query(`insert into public.customer_invoices values ($1,$2,$3,$4,'draft',$5,'{}',now())`, [invoice, company, item, customer, calcSha])
})

describe('invoice test center approval checks the correction journal (OPS-1811C-11 variant)', () => {
  it('predecessor: approves a prepared test invoice despite a journalled correction (the gap)', async () => {
    await journal(company, underlay)
    await expect(approve()).resolves.toMatchObject({ approved_now: true })
  })

  describe('after forward migration 20261203000210', () => {
    beforeAll(async () => { await db.exec(forward) })

    it('refuses the first approval after a journalled correction and stores nothing', async () => {
      await journal(company, underlay)
      await expect(approve()).rejects.toMatchObject({ code: '23514', message: 'billing_source_correction_required' })
      expect(await state()).toEqual({ item_approval: null, invoice_approval: null, audits: 0 })
    })

    it('refuses the first approval while an E66 mixed correction hold exists', async () => {
      await db.query('insert into gridex_e66_intake.mixed_billing_correction_holds values ($1,$2)', [underlay, company])
      await expect(approve()).rejects.toMatchObject({ code: '23514', message: 'billing_source_correction_required' })
      expect(await state()).toEqual({ item_approval: null, invoice_approval: null, audits: 0 })
    })

    it.each([['a journalled correction', 'gridex_billing_source.correction_journal'], ['an E66 hold', 'gridex_e66_intake.mixed_billing_correction_holds']])(
      '%s stays closed for a credited or older decision and opens when the invoice is decided to stand', async (_name, table) => {
        await db.query(`insert into ${table}(company_id, underlay_id) values ($1, $2)`, [company, underlay])
        const decide = (decision: string, age: string) => db.query(`insert into gridex_billing_source.correction_decisions(company_id, underlay_id, decision, decided_at)
          values ($1, $2, $3, clock_timestamp() - $4::interval)`, [company, underlay, decision, age])
        await decide('invoice_stands', '1 hour')
        await decide('credited', '0')
        await expect(approve()).rejects.toMatchObject({ code: '23514', message: 'billing_source_correction_required' })
        expect(await state()).toEqual({ item_approval: null, invoice_approval: null, audits: 0 })
        await decide('invoice_stands', '0')
        await expect(approve()).resolves.toMatchObject({ approved_now: true })
      })

    it('is not blocked by a correction of another underlay or another tenant', async () => {
      await journal(company, otherUnderlay)
      await journal(otherCompany, underlay)
      await expect(approve()).resolves.toMatchObject({ approved_now: true })
      expect(await state()).toMatchObject({ audits: 1 })
    })

    it('returns an approval stored before the correction unchanged', async () => {
      const first = await approve()
      await journal(company, underlay)
      await expect(approve()).resolves.toEqual({ invoice_export_item_id: item, invoice_id: invoice, approved_now: false, approval: first.approval })
    })

    it('refuses to apply twice because the predecessor body no longer matches', async () => {
      await expect(db.exec(forward)).rejects.toThrow(/invoice_test_approval_correction_predecessor_required/)
    })
  })
})
