// finding: QB21 (owner decision 2026-12-20) — every credit note is deducted on the next invoice on every delivery path
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { companyA, companyB, customerA, foreignNext, id, item, laterInvoice, nextInvoice, sentOriginal, setRole,
  setupCapwayCreditFixture } from './helpers/capwayCreditFixture'
import { invoiceFileCreditSection } from '@/lib/billing/invoiceFileExport'

vi.mock('server-only', () => ({}))

// Tables come from supabase/schema.sql; the credit migrations run unchanged and then 20261219660000.
// The canonical Capway create reservation is replaced by a recording stub that writes the dispatch entry.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const migrations = [
  'supabase/migrations/20261219331000_capway_credit_release_on_cancel.sql',
  'supabase/migrations/20261219332000_invoice_credit_deduction_amount_to_pay.sql',
  'supabase/migrations/20261219381000_customer_credit_balance_read.sql',
  'supabase/migrations/20261219641000_invoice_file_credit_deduction.sql',
  'supabase/migrations/20261219660000_credit_deduction_all_delivery_paths.sql',
].map(path => readFileSync(path, 'utf8'))
const captured = (name: string) => schema.match(new RegExp(`CREATE TABLE ${name.replace('.', '\\.')} \\([\\s\\S]*?\\n\\);`))![0]

const lease = id(80)
const actor = id(3)
const run = id(40)

let db: PGlite
afterEach(async () => { if (db && !db.closed) await db.close() })

async function setup(providers: Record<string, string> = {}) {
  db = await setupCapwayCreditFixture()
  await db.exec(captured('public.invoice_export_files'))
  await db.exec(captured('public.automation_locks'))
  await db.exec(`
    create schema if not exists gridex_capway_dispatch;
    create table gridex_capway_dispatch.entries(company_id uuid not null, item_id uuid not null, phase text not null,
      entry_id uuid not null default gen_random_uuid() unique, lease_token uuid not null, request_hash text not null,
      target_guid text, provider_invoice_guid text, partner_ack_at timestamptz, primary key (company_id, item_id, phase));
    create function public.gridex_reserve_capway_dispatch_entry_v1(p_company uuid, p_item uuid, p_invoice uuid, p_run uuid,
      p_actor uuid, p_lease uuid, p_environment text, p_phase text, p_updated_at timestamptz, p_review_hash text,
      p_external_reference text, p_provider_key text, p_request_hash text, p_target_guid text default null)
      returns uuid language plpgsql as $$
    declare reserved uuid;
    begin
      insert into gridex_capway_dispatch.entries(company_id, item_id, phase, lease_token, request_hash, target_guid)
      values (p_company, p_item, p_phase, p_lease, p_request_hash, p_target_guid)
      on conflict do nothing returning entry_id into reserved;
      if reserved is null then raise exception 'capway_dispatch_previous_effect_unresolved' using errcode = '23514'; end if;
      return reserved;
    end $$;
  `)
  for (const [invoice, provider] of Object.entries(providers)) {
    await db.query('update public.invoice_export_items set provider = $1 where id = $2', [provider, item(invoice)])
  }
  for (const sql of migrations) await db.exec(sql)
  return db
}

async function derive(fn: string, invoice: string, company = companyA, provider?: string) {
  const args = provider ? [company, invoice, provider] : [company, invoice]
  const placeholders = args.map((_, index) => `$${index + 1}`).join(',')
  return (await db.query<{ value: unknown }>(`select public.${fn}(${placeholders}) as value`, args)).rows[0].value as
    Array<{ creditNumber: string; amountIncVat: string; rows: Array<{ rowReference: string; amountExVat: string; vatAmount: string; vatRate: string }> }>
}

async function active(invoice: string) {
  return (await db.query<{ ref: string }>(`select row_reference || ' ' || amount_inc_vat as ref
    from gridex_invoice_groups.single_credit_allocations where target_invoice_id = $1 and released_at is null
    order by row_reference`, [invoice])).rows.map(row => row.ref)
}

async function toPay(invoice: string) {
  return (await db.query<{ deducted: string | null; to_pay: string | null }>(`select credit_deducted_inc_vat::text as deducted,
    amount_to_pay_inc_vat::text as to_pay from public.customer_invoices where id = $1`, [invoice])).rows[0]
}

let fileSeq = 700
async function file(invoice: string, section: Record<string, unknown> | null, company = companyA) {
  const fileId = id(fileSeq++)
  const row = { invoice_export_item_id: item(invoice), amount_inc_vat: 500, ...(section ?? {}) }
  await db.query(`insert into public.invoice_export_files(id, company_id, billing_month, environment, row_count, total_inc_vat,
    rows, rows_sha256, created_by) values ($1,$2,'2026-12','production',1,500,$3,$4,$5)`,
  [fileId, company, JSON.stringify([row]), 'c'.repeat(64), actor])
  await db.query('update public.invoice_export_items set export_file_id = $1 where id = $2', [fileId, item(invoice)])
  return fileId
}

// The Capway wire body as the payload builder writes it: the invoice's own row plus one row per deducted credit row.
function wireBody(deductions: Awaited<ReturnType<typeof derive>>, ownEx = 400, ownVat = 100) {
  const credit = deductions.flatMap(note => note.rows.map(row => ({ rowReference: row.rowReference, itemNetAmount: Number(row.amountExVat),
    rowPrincipalAmount: Number(row.amountExVat), vatAmount: Number(row.vatAmount), includingVAT: false })))
  const rows = [{ rowReference: 'line-1', itemNetAmount: ownEx, rowPrincipalAmount: ownEx, vatAmount: ownVat, includingVAT: false }, ...credit]
  const principal = Math.round(rows.reduce((sum, row) => sum + row.rowPrincipalAmount * 100, 0)) / 100
  const vat = Math.round(rows.reduce((sum, row) => sum + row.vatAmount * 100, 0)) / 100
  return JSON.stringify([{ externalReferenceCode: 'ref', debts: [{ originalPrincipal: principal, originalVat: vat, debtRows: rows }] }])
}

async function sha(text: string) {
  return (await db.query<{ h: string }>(`select encode(sha256(convert_to($1, 'UTF8')), 'hex') as h`, [text])).rows[0].h
}

async function purchaseMode(invoice: string, mode = 'factoring_with_recourse') {
  await db.query('update public.invoice_export_items set financing_mode = $1 where id = $2', [mode, item(invoice)])
}

async function holdLease(invoice: string, company = companyA) {
  await db.query(`insert into public.automation_locks(lock_key, company_id, lock_token, expires_at)
    values ($1, $2, $3, now() + make_interval(hours => 1))`, [`approved-invoice:${company}:${item(invoice)}`, company, lease])
}

async function reservePurchase(invoice: string, body: string, company = companyA) {
  return (await db.query<{ entry: string }>(`select public.gridex_reserve_purchase_capway_invoice_v1($1,$2,$3,$4,$5,$6,'production',
    now(),$7,'ref','key',$8,$9) as entry`, [company, item(invoice), invoice, run, actor, lease, 'd'.repeat(64), await sha(body), body])).rows[0].entry
}

async function release(invoice: string, entry: string, status = 400, company = companyA) {
  return (await db.query<{ n: number }>(`select public.gridex_release_capway_purchase_credit_v1($1,$2,$3,$4,$5,$6) as n`,
    [company, item(invoice), entry, lease, status, 'Capway avvisade fakturan.'])).rows[0].n
}

describe('20261219660000 credit deduction on every delivery path', () => {
  it('derives the same deduction for Capway, the neutral file and Nordfin, whichever path the original went', async () => {
    await setup({ [sentOriginal]: 'nordfin' })
    // The original went out in a Nordfin file; the next invoice goes via Capway.
    const capway = await derive('gridex_capway_credit_deductions_v2', nextInvoice)
    expect(capway.map(note => [note.creditNumber, note.amountIncVat])).toEqual([['KR-000001', '-145.00'], ['KR-000002', '-355.00']])
    await db.query(`update public.invoice_export_items set provider = 'nordfin' where id = $1`, [item(nextInvoice)])
    expect(await derive('gridex_invoice_file_credit_deductions_v2', nextInvoice, companyA, 'nordfin')).toEqual(capway)
    await db.query(`update public.invoice_export_items set provider = 'file_export' where id = $1`, [item(nextInvoice)])
    expect(await derive('gridex_invoice_file_credit_deductions_v2', nextInvoice, companyA, 'file_export')).toEqual(capway)
    // The path argument must match the target's own path.
    expect(await derive('gridex_invoice_file_credit_deductions_v2', nextInvoice, companyA, 'nordfin')).toEqual([])
  })

  it('does not deduct a credit note whose original was never sent or was credited by the provider', async () => {
    await setup()
    // A disputed original was still sent and charged: its credit note is deducted.
    await db.query(`update public.invoice_export_items set status = 'disputed' where id = $1`, [item(sentOriginal)])
    expect(await derive('gridex_capway_credit_deductions_v2', nextInvoice)).toHaveLength(2)
    for (const status of ['needs_review', 'credited']) {
      await db.query(`update public.invoice_export_items set status = $1 where id = $2`, [status, item(sentOriginal)])
      expect(await derive('gridex_capway_credit_deductions_v2', nextInvoice)).toEqual([])
      expect((await db.query<{ deductible: boolean }>('select deductible from public.gridex_customer_credit_balance_v1($1,$2)',
        [companyA, customerA])).rows.every(row => !row.deductible)).toBe(true)
    }
  })

  it('allocates in a Nordfin file, caps at the amount to pay and carries the rest forward', async () => {
    await setup({ [nextInvoice]: 'nordfin', [laterInvoice]: 'nordfin' })
    const section = invoiceFileCreditSection(await derive('gridex_invoice_file_credit_deductions_v2', nextInvoice, companyA, 'nordfin'), 500)
    expect(section).toMatchObject({ credit_deducted_inc_vat: 500, amount_to_pay_inc_vat: 0 })
    await file(nextInvoice, section)
    expect(await active(nextInvoice)).toEqual(['KR-000001-1 -20.00', 'KR-000001-2 -125.00', 'KR-000002-1 -355.00'])
    expect(await toPay(nextInvoice)).toEqual({ deducted: '500.00', to_pay: '0.00' })
    // 20 kr of KR-000002 is left for the next Nordfin invoice.
    const rest = invoiceFileCreditSection(await derive('gridex_invoice_file_credit_deductions_v2', laterInvoice, companyA, 'nordfin'), 500)
    expect(rest).toMatchObject({ credit_deducted_inc_vat: 20, amount_to_pay_inc_vat: 480 })
  })

  it('refuses a Nordfin file whose row does not carry the derived deduction, and releases on cancel', async () => {
    await setup({ [nextInvoice]: 'nordfin', [laterInvoice]: 'nordfin' })
    const section = invoiceFileCreditSection(await derive('gridex_invoice_file_credit_deductions_v2', nextInvoice, companyA, 'nordfin'), 500)
    await expect(file(nextInvoice, { ...section, amount_to_pay_inc_vat: 5 }))
      .rejects.toMatchObject({ message: 'invoice_file_credit_deduction_changed', code: '40001' })
    expect(await active(nextInvoice)).toEqual([])
    await file(nextInvoice, section)
    await db.query(`update public.customer_invoices set status = 'cancelled' where id = $1`, [nextInvoice])
    expect(await active(nextInvoice)).toEqual([])
    // KR-000001 has two VAT rows: staff see one release of it, not one per row.
    const balance = (await db.query<{ allocations: Array<Record<string, unknown>> }>(
      `select allocations from public.gridex_customer_credit_balance_v1($1,$2) where credit_number = 'KR-000001'`,
      [companyA, customerA])).rows[0].allocations
    expect(balance).toMatchObject([{ releaseReason: 'target_invoice_cancelled', amountIncVat: '145.00' }])
    const after = invoiceFileCreditSection(await derive('gridex_invoice_file_credit_deductions_v2', laterInvoice, companyA, 'nordfin'), 500)
    expect(after.credit_deducted_inc_vat).toBe(500)
  })

  it('reserves the Capway sale with the credit rows and allocates them in the same transaction', async () => {
    await setup()
    await purchaseMode(nextInvoice)
    const deductions = await derive('gridex_capway_credit_deductions_v2', nextInvoice)
    const entry = await reservePurchase(nextInvoice, wireBody(deductions))
    expect((await db.query<{ phase: string }>('select phase from gridex_capway_dispatch.entries where entry_id = $1', [entry])).rows)
      .toEqual([{ phase: 'create' }])
    expect(await active(nextInvoice)).toEqual(['KR-000001-1 -20.00', 'KR-000001-2 -125.00', 'KR-000002-1 -355.00'])
    expect(await toPay(nextInvoice)).toEqual({ deducted: '500.00', to_pay: '0.00' })
    expect((await db.query<{ d: string }>('select distinct dispatch_entry_id::text as d from gridex_invoice_groups.single_credit_allocations'))
      .rows).toEqual([{ d: entry }])
  })

  it('refuses a Capway sale whose wire body does not carry exactly the derived credit rows', async () => {
    await setup()
    await purchaseMode(nextInvoice)
    const deductions = await derive('gridex_capway_credit_deductions_v2', nextInvoice)
    await expect(reservePurchase(nextInvoice, wireBody(deductions.slice(0, 1))))
      .rejects.toMatchObject({ message: 'capway_credit_deduction_changed', code: '40001' })
    expect(await active(nextInvoice)).toEqual([])
    expect((await db.query('select 1 from gridex_capway_dispatch.entries')).rows).toEqual([])
  })

  it('refuses the sale reservation on the direct path and for an unverified wire body', async () => {
    await setup()
    const body = wireBody(await derive('gridex_capway_credit_deductions_v2', nextInvoice))
    await expect(reservePurchase(nextInvoice, body)).rejects.toMatchObject({ message: 'capway_purchase_invoice_mode_invalid' })
    await purchaseMode(nextInvoice)
    await expect(db.query(`select public.gridex_reserve_purchase_capway_invoice_v1($1,$2,$3,$4,$5,$6,'production',now(),$7,'ref','key',$8,$9)`,
      [companyA, item(nextInvoice), nextInvoice, run, actor, lease, 'd'.repeat(64), 'e'.repeat(64), body]))
      .rejects.toMatchObject({ message: 'capway_purchase_invoice_wire_unverified' })
    await setRole(db, 'authenticated')
    await expect(reservePurchase(nextInvoice, body)).rejects.toMatchObject({ message: 'capway_purchase_invoice_wire_unverified' })
  })

  it('fails closed when Capway rejects the sale: releases the allocation and parks the unsold invoice for staff', async () => {
    await setup()
    await purchaseMode(nextInvoice)
    await holdLease(nextInvoice)
    const entry = await reservePurchase(nextInvoice, wireBody(await derive('gridex_capway_credit_deductions_v2', nextInvoice)))
    expect(await release(nextInvoice, entry, 422)).toBe(3)
    expect(await active(nextInvoice)).toEqual([])
    expect(await toPay(nextInvoice)).toEqual({ deducted: null, to_pay: null })
    const parked = (await db.query<{ status: string; error_code: string; error_payload: Record<string, unknown> }>(
      'select status, error_code, error_payload from public.invoice_export_items where id = $1', [item(nextInvoice)])).rows[0]
    expect(parked).toMatchObject({ status: 'needs_review', error_code: 'capway_purchase_credit_rejected',
      error_payload: { message: 'Capway avvisade fakturan.', http_status: 422, released_credit_rows: 3 } })
    expect((await db.query<{ s: string }>(`select status as s from public.customer_invoices where id = $1`, [nextInvoice])).rows)
      .toEqual([{ s: 'draft' }])
    // The released credit goes to the next invoice instead.
    const later = await derive('gridex_capway_credit_deductions_v2', laterInvoice)
    expect(later.map(note => note.amountIncVat)).toEqual(['-145.00', '-355.00'])
    // Staff see why it was released.
    const balance = (await db.query<{ allocations: Array<Record<string, unknown>> }>(
      `select allocations from public.gridex_customer_credit_balance_v1($1,$2) where credit_number = 'KR-000001'`,
      [companyA, customerA])).rows[0].allocations
    expect(balance).toMatchObject([{ releaseReason: 'capway_create_rejected', releasedAt: expect.any(String) }])
  })

  it('never releases on an uncertain outcome, after a partner receipt, after a purchase or without the lease', async () => {
    await setup()
    await purchaseMode(nextInvoice)
    const entry = await reservePurchase(nextInvoice, wireBody(await derive('gridex_capway_credit_deductions_v2', nextInvoice)))
    await expect(release(nextInvoice, entry)).rejects.toMatchObject({ message: 'capway_purchase_credit_release_not_allowed' })
    await holdLease(nextInvoice)
    for (const status of [408, 409, 429, 500, 503]) {
      await expect(release(nextInvoice, entry, status)).rejects.toMatchObject({ message: 'capway_purchase_credit_release_invalid' })
    }
    await expect(release(nextInvoice, id(999))).rejects.toMatchObject({ message: 'capway_purchase_credit_release_not_allowed' })
    await db.query(`update gridex_capway_dispatch.entries set partner_ack_at = now() where entry_id = $1`, [entry])
    await expect(release(nextInvoice, entry)).rejects.toMatchObject({ message: 'capway_purchase_credit_release_not_allowed' })
    await db.query(`update gridex_capway_dispatch.entries set partner_ack_at = null where entry_id = $1`, [entry])
    await db.query(`insert into gridex_capway_dispatch.entries(company_id, item_id, phase, lease_token, request_hash, target_guid)
      values ($1,$2,'purchase',$3,$4,'guid')`, [companyA, item(nextInvoice), lease, 'f'.repeat(64)])
    await expect(release(nextInvoice, entry)).rejects.toMatchObject({ message: 'capway_purchase_credit_release_not_allowed' })
    expect(await active(nextInvoice)).toHaveLength(3)
    await setRole(db, 'authenticated')
    await expect(release(nextInvoice, entry)).rejects.toMatchObject({ message: 'capway_purchase_credit_release_forbidden' })
  })

  it('keeps companies apart on every path', async () => {
    await setup({ [foreignNext]: 'nordfin' })
    expect(await derive('gridex_invoice_file_credit_deductions_v2', nextInvoice, companyB, 'nordfin')).toEqual([])
    const foreign = invoiceFileCreditSection(await derive('gridex_invoice_file_credit_deductions_v2', foreignNext, companyB, 'nordfin'), 500)
    expect(foreign.credit_deductions!.map(note => [note.creditNumber, note.amountIncVat])).toEqual([['KR-000003', '-25.00']])
    await file(foreignNext, foreign, companyB)
    expect(await active(foreignNext)).toEqual(['KR-000003-1 -25.00'])
    // Company A is untouched: nothing allocated, the full credit still waits.
    expect((await db.query(`select 1 from gridex_invoice_groups.single_credit_allocations where company_id = $1`, [companyA])).rows).toEqual([])
    expect((await derive('gridex_capway_credit_deductions_v2', nextInvoice)).map(note => note.amountIncVat)).toEqual(['-145.00', '-355.00'])
    // A sale reservation for company A's invoice under company B finds no item.
    await purchaseMode(nextInvoice)
    await expect(reservePurchase(nextInvoice, wireBody([]), companyB)).rejects.toMatchObject({ message: 'capway_purchase_invoice_mode_invalid' })
  })

  it('counts every credit note on a sent invoice as deductible for staff, whichever path it went', async () => {
    await setup({ [sentOriginal]: 'nordfin' })
    const rows = (await db.query<{ credit_number: string; deductible: boolean }>(
      'select credit_number, deductible from public.gridex_customer_credit_balance_v1($1,$2) order by credit_number',
      [companyA, customerA])).rows
    expect(rows).toEqual([{ credit_number: 'KR-000001', deductible: true }, { credit_number: 'KR-000002', deductible: true }])
  })
})
