// finding: QB22 (owner decision 2026-12-20) — a credit note on an invoice the provider credited is deducted after staff approval
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { companyA, companyB, customerA, foreignOriginal, foreignNext, id, item, KR1, KR2, KR_FOREIGN, laterInvoice, nextInvoice,
  sentOriginal, setRole, setupCapwayCreditFixture } from './helpers/capwayCreditFixture'
import { invoiceFileCreditSection } from '@/lib/billing/invoiceFileExport'

vi.mock('server-only', () => ({}))

// Tables come from supabase/schema.sql; the credit migrations run unchanged, then 20261219690000. The permission
// check is a stub that grants exactly the rows in fixture_permissions, so the test proves which permission and
// which company the functions ask for.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const migrations = [
  'supabase/migrations/20261219331000_capway_credit_release_on_cancel.sql',
  'supabase/migrations/20261219332000_invoice_credit_deduction_amount_to_pay.sql',
  'supabase/migrations/20261219381000_customer_credit_balance_read.sql',
  'supabase/migrations/20261219641000_invoice_file_credit_deduction.sql',
  'supabase/migrations/20261219660000_credit_deduction_all_delivery_paths.sql',
].map(path => readFileSync(path, 'utf8'))
const qb22 = readFileSync('supabase/migrations/20261219690000_manual_credit_deduction_approval.sql', 'utf8')
const captured = (name: string) => schema.match(new RegExp(`CREATE TABLE ${name.replace('.', '\\.')} \\([\\s\\S]*?\\n\\);`))![0]

const staffA = id(100)
const staffB = id(101)
const staffANoRight = id(102)
const actor = id(3)

let db: PGlite
afterEach(async () => { if (db && !db.closed) await db.close() })

async function setup(options: { applyQb22?: boolean } = {}) {
  db = await setupCapwayCreditFixture()
  await db.exec(captured('public.invoice_export_files'))
  await db.exec(captured('public.automation_locks'))
  await db.exec(captured('public.audit_logs'))
  await db.exec(`
    alter table public.companies add column status text not null default 'active',
      add column is_active boolean not null default true, add column is_paused boolean not null default false;
    create table public.user_profiles(id uuid primary key, email text, full_name text);
    insert into public.user_profiles values ('${staffA}', 'anna@a.example', 'Anna Andersson'), ('${staffB}', 'bo@b.example', null);
    create table public.fixture_permissions(actor uuid, company uuid, permission text);
    insert into public.fixture_permissions values
      ('${staffA}', '${companyA}', 'billing_adjustment.full_credit_decide'),
      ('${staffB}', '${companyB}', 'billing_adjustment.full_credit_decide'),
      ('${staffANoRight}', '${companyA}', 'billing_underlay.export');
    create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
      returns boolean language sql stable as $$
      select exists(select from public.fixture_permissions f
        where (f.actor, f.company, f.permission) = (p_actor_user_id, p_company_id, p_permission)) $$;
    create schema if not exists gridex_capway_dispatch;
    create table gridex_capway_dispatch.entries(company_id uuid not null, item_id uuid not null, phase text not null,
      entry_id uuid not null default gen_random_uuid() unique, lease_token uuid not null, request_hash text not null,
      target_guid text, provider_invoice_guid text, partner_ack_at timestamptz, primary key (company_id, item_id, phase));
    create function public.gridex_reserve_capway_dispatch_entry_v1(p_company uuid, p_item uuid, p_invoice uuid, p_run uuid,
      p_actor uuid, p_lease uuid, p_environment text, p_phase text, p_updated_at timestamptz, p_review_hash text,
      p_external_reference text, p_provider_key text, p_request_hash text, p_target_guid text default null)
      returns uuid language plpgsql as $$ begin return gen_random_uuid(); end $$;
  `)
  for (const invoice of [nextInvoice, laterInvoice, foreignNext]) {
    await db.query(`update public.invoice_export_items set provider = 'nordfin' where id = $1`, [item(invoice)])
  }
  for (const sql of migrations) await db.exec(sql)
  // The provider (Capway) credited the original itself: the customer was charged there and got the credit there.
  await db.query(`update public.invoice_export_items set status = 'credited' where id in ($1, $2)`,
    [item(sentOriginal), item(foreignOriginal)])
  if (options.applyQb22 !== false) await db.exec(qb22)
  return db
}

type Receipt = { status: string; existing: boolean; approvedBy?: string; approvedByLabel?: string; reason?: string; approvalId?: string }

async function approve(note: string, staff = staffA, company = companyA, reason: string | null = 'Granskat: Capway krediterade fel faktura', customer = customerA) {
  return (await db.query<{ r: Receipt }>('select public.gridex_approve_credit_note_deduction_v1($1,$2,$3,$4,$5) as r',
    [company, customer, note, staff, reason])).rows[0].r
}

async function withdraw(note: string, staff = staffA, company = companyA) {
  return (await db.query<{ r: Receipt }>('select public.gridex_withdraw_credit_note_deduction_v1($1,$2,$3,$4,$5) as r',
    [company, customerA, note, staff, 'Fel kreditnota'])).rows[0].r
}

async function derive(invoice: string, company = companyA) {
  return (await db.query<{ value: Array<{ creditNumber: string; amountIncVat: string }> }>(
    `select public.gridex_invoice_file_credit_deductions_v2($1,$2,'nordfin') as value`, [company, invoice])).rows[0].value
}

let fileSeq = 700
async function file(invoice: string, company = companyA) {
  const section = invoiceFileCreditSection(await derive(invoice, company) as never, 500)
  const fileId = id(fileSeq++)
  const row = { invoice_export_item_id: item(invoice), amount_inc_vat: 500, ...section }
  await db.query(`insert into public.invoice_export_files(id, company_id, billing_month, environment, row_count, total_inc_vat,
    rows, rows_sha256, created_by) values ($1,$2,'2026-12','production',1,500,$3,$4,$5)`,
  [fileId, company, JSON.stringify([row]), 'c'.repeat(64), actor])
  await db.query('update public.invoice_export_items set export_file_id = $1 where id = $2', [fileId, item(invoice)])
}

async function active(invoice: string) {
  return (await db.query<{ ref: string }>(`select row_reference || ' ' || amount_inc_vat as ref
    from gridex_invoice_groups.single_credit_allocations where target_invoice_id = $1 and released_at is null
    order by row_reference`, [invoice])).rows.map(row => row.ref)
}

async function audits() {
  return (await db.query<{ company_id: string; actor_user_id: string; action: string; entity_id: string; reason: string | null }>(
    `select company_id, actor_user_id, action, entity_id, metadata->>'reason' as reason from public.audit_logs order by created_at, action`)).rows
}

async function balance(company = companyA) {
  return (await db.query<{ credit_number: string; deductible: boolean; deduction_state: string; approval: Record<string, unknown> | null }>(
    `select credit_number, deductible, deduction_state, approval from public.gridex_customer_credit_balance_v2($1,$2) order by credit_number`,
    [company, customerA])).rows
}

describe('20261219690000 manual credit deduction approval', () => {
  it('applies only on the exact QB21 deduction function body', async () => {
    await setup({ applyQb22: false })
    await db.exec(`create or replace function gridex_invoice_groups.provider_credit_deductions_v1(p_company uuid, p_invoice uuid, p_provider text)
      returns jsonb language sql stable set search_path to 'pg_catalog' as $$ select '[]'::jsonb $$`)
    await expect(db.exec(qb22)).rejects.toMatchObject({ message: 'manual_credit_deduction_exact_predecessor_required' })
  })

  it('does not deduct a credit note on a provider-credited original without approval', async () => {
    await setup()
    expect(await derive(nextInvoice)).toEqual([])
    await file(nextInvoice)
    expect(await active(nextInvoice)).toEqual([])
    expect(await balance()).toEqual([
      { credit_number: 'KR-000001', deductible: false, deduction_state: 'awaiting_review', approval: null },
      { credit_number: 'KR-000002', deductible: false, deduction_state: 'awaiting_review', approval: null },
    ])
  })

  it('deducts an approved credit note on the next invoice with the same cap and carry-forward', async () => {
    await setup()
    const receipt = await approve(KR1)
    expect(receipt).toMatchObject({ status: 'approved', existing: false, approvedBy: staffA, approvedByLabel: 'Anna Andersson',
      reason: 'Granskat: Capway krediterade fel faktura' })
    // Only the approved note counts; KR-000002 still waits for review.
    expect((await derive(nextInvoice)).map(note => [note.creditNumber, note.amountIncVat])).toEqual([['KR-000001', '-145.00']])
    await approve(KR2)
    // Both together exceed the 500 kr invoice: capped there, 20 kr carried to the next invoice.
    await file(nextInvoice)
    expect(await active(nextInvoice)).toEqual(['KR-000001-1 -20.00', 'KR-000001-2 -125.00', 'KR-000002-1 -355.00'])
    expect((await derive(laterInvoice)).map(note => [note.creditNumber, note.amountIncVat])).toEqual([['KR-000002', '-20.00']])
    // Cancelling the target releases the deduction as before.
    await db.query(`update public.customer_invoices set status = 'cancelled' where id = $1`, [nextInvoice])
    expect(await active(nextInvoice)).toEqual([])
    expect((await derive(laterInvoice)).map(note => note.amountIncVat)).toEqual(['-145.00', '-355.00'])
    const rows = await balance()
    expect(rows.map(row => [row.credit_number, row.deductible, row.deduction_state])).toEqual([
      ['KR-000001', true, 'approved'], ['KR-000002', true, 'approved']])
    expect(rows[0].approval).toMatchObject({ approvedBy: staffA, approvedByLabel: 'Anna Andersson',
      reason: 'Granskat: Capway krediterade fel faktura', approvedAt: expect.any(String) })
  })

  it('is idempotent and records who, when, why and the company in one audit row', async () => {
    await setup()
    const first = await approve(KR1)
    const second = await approve(KR1, staffA, companyA, 'Ett annat skäl')
    expect(second).toMatchObject({ approvalId: first.approvalId, existing: true, reason: 'Granskat: Capway krediterade fel faktura' })
    expect((await db.query('select 1 from gridex_invoice_groups.single_credit_deduction_approvals')).rows).toHaveLength(1)
    expect(await audits()).toEqual([{ company_id: companyA, actor_user_id: staffA, action: 'credit_note.deduction_approved',
      entity_id: KR1, reason: 'Granskat: Capway krediterade fel faktura' }])
  })

  it('requires a reason', async () => {
    await setup()
    for (const reason of [null, '', '   ', 'x'.repeat(1001)]) {
      await expect(approve(KR1, staffA, companyA, reason)).rejects.toMatchObject({ message: 'credit_deduction_approval_reason_required', code: '22023' })
    }
    expect(await audits()).toEqual([])
  })

  it('refuses another company\'s staff, a missing permission and callers other than the service role', async () => {
    await setup()
    // Company B staff, with the right in company B only, cannot approve in company A.
    await expect(approve(KR1, staffB, companyA)).rejects.toMatchObject({ message: 'credit_deduction_approval_forbidden', code: '42501' })
    // Nor reach company A's note through company B.
    await expect(approve(KR1, staffB, companyB)).rejects.toMatchObject({ message: 'credit_deduction_approval_note_missing' })
    await expect(approve(KR1, staffANoRight)).rejects.toMatchObject({ message: 'credit_deduction_approval_forbidden' })
    // The note must belong to the customer named.
    await expect(approve(KR1, staffA, companyA, 'Granskat', id(11))).rejects.toMatchObject({ message: 'credit_deduction_approval_note_missing' })
    await db.query(`update public.companies set is_paused = true where id = $1`, [companyA])
    await expect(approve(KR1)).rejects.toMatchObject({ message: 'credit_deduction_approval_forbidden' })
    await db.query(`update public.companies set is_paused = false where id = $1`, [companyA])
    await setRole(db, 'authenticated')
    await expect(approve(KR1)).rejects.toMatchObject({ message: 'credit_deduction_approval_forbidden' })
    await expect(withdraw(KR1)).rejects.toMatchObject({ message: 'credit_deduction_approval_forbidden' })
    await expect(db.query('select public.gridex_customer_credit_balance_v2($1,$2)', [companyA, customerA]))
      .rejects.toMatchObject({ message: 'customer_credit_balance_forbidden' })
    await setRole(db, 'service_role')
    expect((await db.query('select 1 from gridex_invoice_groups.single_credit_deduction_approvals')).rows).toEqual([])
    // Company B approves its own note; company A is untouched.
    expect(await approve(KR_FOREIGN, staffB, companyB)).toMatchObject({ status: 'approved', approvedByLabel: 'bo@b.example' })
    expect((await derive(foreignNext, companyB)).map(note => note.amountIncVat)).toEqual(['-25.00'])
    expect(await derive(nextInvoice)).toEqual([])
    expect((await balance()).every(row => row.deduction_state === 'awaiting_review')).toBe(true)
  })

  it('applies only to a provider-credited original', async () => {
    await setup()
    for (const status of ['sent', 'needs_review']) {
      await db.query(`update public.invoice_export_items set status = $1 where id = $2`, [status, item(sentOriginal)])
      await expect(approve(KR1)).rejects.toMatchObject({ message: 'credit_deduction_approval_not_applicable', code: '55000' })
    }
    await db.query(`update public.invoice_export_items set status = 'needs_review' where id = $1`, [item(sentOriginal)])
    expect((await balance()).map(row => row.deduction_state)).toEqual(['not_sent', 'not_sent'])
  })

  it('withdraws an approval before allocation, and refuses withdrawal after allocation', async () => {
    await setup()
    await approve(KR1)
    expect(await withdraw(KR1)).toMatchObject({ status: 'withdrawn', existing: false })
    expect(await withdraw(KR1)).toMatchObject({ status: 'withdrawn', existing: true })
    expect(await derive(nextInvoice)).toEqual([])
    expect((await audits()).map(row => row.action)).toEqual(['credit_note.deduction_approved', 'credit_note.deduction_approval_withdrawn'])
    // Approve again after review, and allocate.
    await approve(KR1)
    await file(nextInvoice)
    expect(await active(nextInvoice)).toEqual(['KR-000001-1 -20.00', 'KR-000001-2 -125.00'])
    await expect(withdraw(KR1)).rejects.toMatchObject({ message: 'credit_deduction_approval_already_allocated', code: '55000' })
    expect((await balance())[0]).toMatchObject({ deduction_state: 'approved' })
    // Another company's staff cannot withdraw either.
    await expect(withdraw(KR1, staffB, companyA)).rejects.toMatchObject({ message: 'credit_deduction_approval_forbidden' })
  })

  it('makes a file built before a withdrawal fail closed instead of deducting', async () => {
    await setup()
    await approve(KR1)
    const section = invoiceFileCreditSection(await derive(nextInvoice) as never, 500)
    await withdraw(KR1)
    const fileId = id(900)
    await db.query(`insert into public.invoice_export_files(id, company_id, billing_month, environment, row_count, total_inc_vat,
      rows, rows_sha256, created_by) values ($1,$2,'2026-12','production',1,500,$3,$4,$5)`,
    [fileId, companyA, JSON.stringify([{ invoice_export_item_id: item(nextInvoice), amount_inc_vat: 500, ...section }]), 'c'.repeat(64), actor])
    await expect(db.query('update public.invoice_export_items set export_file_id = $1 where id = $2', [fileId, item(nextInvoice)]))
      .rejects.toMatchObject({ message: 'invoice_file_credit_deduction_changed' })
    expect(await active(nextInvoice)).toEqual([])
  })
})
