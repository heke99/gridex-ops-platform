// Slutgranskning 2026-12-22: a credit note follows the customer to the next invoice whichever contract it is on, or is
// paid back when no invoice can come. Never both. Complete schema, commands run as service_role.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { asRole, createWaveDatabase, insertFixture } from './helpers/waveDatabase'

const id = (n: number) => `99510000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [A, B, customer, stranger, foreign, staff, clerk] = [1, 2, 3, 4, 5, 6, 7].map(id)
const [oldContract, newContract, strangerContract, foreignContract] = [0x10, 0x11, 0x12, 0x13].map(id)
const [original, second, nextInvoice, strangerInvoice, foreignInvoice] = [0x20, 0x21, 0x22, 0x23, 0x24].map(id)
const [note, secondNote] = [0x30, 0x31].map(id)
type Json = Record<string, unknown>
const at = { created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }

let db: PGlite
const rows = async <R = Json>(sql: string, args: unknown[] = []) => (await db.query<R>(sql, args)).rows
const service = async <R = Json>(sql: string, args: unknown[] = []) => (await asRole<{ r: R }>(db, 'service_role', `select ${sql} r`, args))[0].r

async function invoice(key: string, company: string, owner: string, contract: string, status: string, exported: string, over: Json = {}) {
  await insertFixture(db, 'public.invoice_export_items', { id: `${key.slice(0, -3)}f${key.slice(-2)}`, company_id: company, customer_id: owner, export_run_id: id(9), provider: 'file_export', environment: 'production',
    status: exported, amount_ex_vat: 800, vat_amount: 200, amount_inc_vat: 1000, attempt_count: 0, ...at })
  await insertFixture(db, 'public.customer_invoices', { id: key, company_id: company, customer_id: owner, customer_contract_id: contract, invoice_export_item_id: `${key.slice(0, -3)}f${key.slice(-2)}`,
    invoice_number: `F-${key.slice(-2)}`, invoice_reference: `R-${key.slice(-2)}`, partner_invoice_reference: `P-${key}`, status, currency: 'SEK', amount_ex_vat: 800, vat_amount: 200, amount_inc_vat: 1000, source_system: 'canonical_invoice_export',
    period_start: '2026-11-01', period_end: '2026-11-30', metadata: {}, ...at, ...over })
}
async function creditNote(key: string, number: string, of: string, company = A) {
  await insertFixture(db, 'gridex_invoice_groups.single_credit_notes', { id: key, company_id: company, original_invoice_id: of, original_invoice_number: `F-${of.slice(-2)}`, credit_number: number, mode: 'full',
    idempotency_key: `key-${number}`, request_sha256: 'b'.repeat(64), reason: 'Fel', currency: 'SEK', amount_ex_vat: -400, vat_amount: -100, amount_inc_vat: -500, issued_by: staff, issued_at: '2026-12-10T10:00:00Z' })
  await insertFixture(db, 'public.customer_invoice_lines', { id: `${key.slice(0, -3)}e${key.slice(-2)}`, company_id: company, invoice_id: of, description: 'El', amount_ex_vat: 800, vat_amount: 200, amount_inc_vat: 1000, vat_rate: 0.25, sort_order: 1, ...at })
  await insertFixture(db, 'gridex_invoice_groups.single_credit_note_lines', { company_id: company, credit_note_id: key, original_invoice_id: of, original_line_id: `${key.slice(0, -3)}e${key.slice(-2)}`, vat_rate: 0.25,
    amount_ex_vat: -400, vat_amount: -100, amount_inc_vat: -500 })
}
const deductions = async (target: string, company = A) =>
  (await service<Json[]>(`public.gridex_invoice_file_credit_deductions_v2($1,$2,'file_export')`, [company, target])).map(row => `${row.creditNumber} ${row.amountIncVat}`)
const states = async () => Object.fromEntries((await asRole<{ credit_number: string; deduction_state: string; deductible: boolean }>(db, 'service_role',
  'select * from public.gridex_customer_credit_balance_v2($1,$2)', [A, customer])).map(row => [row.credit_number, `${row.deduction_state} ${row.deductible}`]))
const request = (type: string, source: string, amount: number | null, o: Json = {}) => service<Json>('public.gridex_request_customer_refund_v1($1,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,$11)',
  [o.company ?? A, o.customer ?? customer, o.contract === undefined ? oldContract : o.contract, type, source, amount, 'Kunden ska få tillbaka pengarna.', o.due ?? null, o.actor ?? null, o.invoices ?? [], o.notes ?? []])
const decideRefund = (refund: unknown, decision: string, actor = staff, text: string | null = 'Bankreferens 123', paidOn: string | null = decision === 'paid' ? '2026-12-20' : null, amount: number | null = decision === 'paid' ? 500 : null) =>
  service<Json>('public.gridex_decide_customer_refund_v2($1,$2,$3,$4,$5,$6,$7::date,$8)', [A, customer, refund, actor, decision, text, paidOn, amount])
const allocate = (target: string) => db.query(`insert into gridex_invoice_groups.single_credit_allocations (company_id, credit_note_id, original_invoice_id, vat_rate, row_reference, target_invoice_id, target_item_id, dispatch_entry_id,
    amount_ex_vat, vat_amount, amount_inc_vat) values ($1,$2,$3,0.25,'KR-000001-1',$4,$4,$4,-400,-100,-500)`, [A, note, original, target])
const endContracts = async () => {
  await db.exec('set session_replication_role = replica')
  await db.query(`update public.customer_contracts set status = 'terminated' where customer_id = $1`, [customer])
  await db.query(`update public.customer_invoices set status = 'cancelled' where id = $1`, [nextInvoice])
  await db.exec('set session_replication_role = origin')
}

beforeAll(async () => {
  db = await createWaveDatabase()
  for (const [file, table] of [['20261001070000_ediel_finance_copy_class_retention.sql', 'finance_class_catalog'], ['20261001071000_ediel_invoice_file_copy_class_retention.sql', 'invoice_file_catalog']]) {
    await db.exec(new RegExp(`INSERT INTO gridex_ediel_retention\\.${table} VALUES[\\s\\S]*?;`).exec(readMigration(file))![0])
  }
  for (const [company, slug] of [[A, 'a'], [B, 'b']]) await insertFixture(db, 'public.companies', { id: company, name: `Bolag ${slug}`, slug: `bolag-${slug}`, status: 'active', is_active: true, is_paused: false })
  for (const [key, company] of [[customer, A], [stranger, A], [foreign, B]]) await insertFixture(db, 'public.customers', { id: key, company_id: company, customer_type: 'private', status: 'active' })
  for (const [key, company, owner, status] of [[oldContract, A, customer, 'terminated'], [newContract, A, customer, 'active'], [strangerContract, A, stranger, 'active'], [foreignContract, B, foreign, 'active']]) {
    await insertFixture(db, 'public.customer_contracts', { id: key, company_id: company, customer_id: owner, status, contract_name: 'Elavtal', customer_contract_reference: `K-${key.slice(-2)}`, energy_direction: 'consumption', starts_at: '2026-01-01', ...at })
  }
  await invoice(original, A, customer, oldContract, 'sent', 'sent')
  await invoice(second, A, customer, oldContract, 'sent', 'sent')
  await invoice(nextInvoice, A, customer, newContract, 'draft', 'pending')
  await invoice(strangerInvoice, A, stranger, strangerContract, 'draft', 'pending')
  await invoice(foreignInvoice, B, foreign, foreignContract, 'draft', 'pending')
  await creditNote(note, 'KR-000001', original)
  await insertFixture(db, 'auth.users', { id: staff, email: 'staff@example.test' })
  await insertFixture(db, 'auth.users', { id: clerk, email: 'clerk@example.test' })
  await insertFixture(db, 'public.user_profiles', { id: staff, full_name: 'Anna Andersson' })
  await db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable security definer set search_path = pg_catalog as
    $$ select p_company_id = '${A}' and (p_actor_user_id = '${staff}' and p_permission = 'billing_adjustment.full_credit_decide' or p_actor_user_id = '${clerk}' and p_permission = 'billing_underlay.write') $$`)
  // Only what the customer has paid is paid back.
  await service<Json>('public.gridex_register_invoice_payment_v1($1,$2,$3,$4,$5::date,$6,$7)', [A, original, staff, id(77), '2026-12-05', 1000, 'BG 1'])
}, 300000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback; reset role') })
/** A refused command inside the test's own transaction. */
async function refused(work: () => Promise<unknown>, message: string) {
  await db.exec('savepoint refused')
  await expect(work()).rejects.toThrow(message)
  await db.exec(`rollback to savepoint refused; reset role; select set_config('request.jwt.claims', '', false)`)
}

describe('a credit note follows the customer to the next invoice', () => {
  it('is deducted on the first invoice of the new contract, never on another customer or company', async () => {
    expect(await deductions(nextInvoice)).toEqual(['KR-000001 -500.00'])
    expect(await deductions(strangerInvoice)).toEqual([])
    expect(await deductions(foreignInvoice, B)).toEqual([])
    expect(await states()).toEqual({ 'KR-000001': 'automatic true' })
  })

  it('is not deducted on an invoice in another currency or environment', async () => {
    for (const change of [`public.invoice_export_items set environment = 'test' where company_id = $1 and status = 'pending'`, `public.customer_invoices set currency = 'EUR' where company_id = $1 and status = 'draft'`]) {
      await db.exec('savepoint other; set local session_replication_role = replica')
      await db.query(`update ${change}`, [A])
      expect(await deductions(nextInvoice)).toEqual([])
      await db.exec('rollback to savepoint other')
    }
  })

  it('is used once: a part taken by one invoice is not available to the next', async () => {
    await db.exec('set local session_replication_role = replica')
    await allocate(second)
    await db.exec('set local session_replication_role = origin')
    expect(await deductions(nextInvoice)).toEqual([])
  })
})

describe('a credit note without a coming invoice is paid back', () => {
  it('opens one refund and one task, shows it on the customer card and never deducts it as well', async () => {
    expect(await service<number>('public.gridex_open_credit_refund_tasks_v1($1)', [A])).toBe(0)
    await endContracts()
    expect(await states()).toEqual({ 'KR-000001': 'no_upcoming_invoice false' })
    expect(await service<number>('public.gridex_open_credit_refund_tasks_v1($1)', [B])).toBe(0)
    expect(await service<number>('public.gridex_open_credit_refund_tasks_v1($1)', [A])).toBe(1)
    expect(await service<number>('public.gridex_open_credit_refund_tasks_v1($1)', [A])).toBe(0)
    const tasks = await rows(`select task_type, status, title, metadata->>'amountIncVat' amount, company_id from public.customer_operation_tasks where customer_id = $1`, [customer])
    expect(tasks).toEqual([{ task_type: 'customer_refund', status: 'open', title: 'Betala tillbaka 500,00 kr till kunden', amount: '500.00', company_id: A }])
    expect(await states()).toEqual({ 'KR-000001': 'refund_open false' })
    // The customer signs again: the money is already on its way back.
    await db.exec('set local session_replication_role = replica')
    await db.query(`update public.customer_contracts set status = 'active' where id = $1`, [newContract])
    await db.exec('set local session_replication_role = origin')
    expect(await deductions(nextInvoice)).toEqual([])
    await refused(() => allocate(nextInvoice), 'credit_deduction_has_refund')
  })

  it('is registered as paid by a person with the credit decision right, and closes the task', async () => {
    const refund = await request('credit_note', note, null)
    expect(refund).toMatchObject({ status: 'open', amountIncVat: '500.00', existing: false })
    await refused(() => decideRefund(refund.refundId, 'paid', clerk), 'customer_refund_forbidden')
    await refused(() => decideRefund(refund.refundId, 'paid', staff, ' '), 'customer_refund_input_invalid')
    await refused(() => decideRefund(refund.refundId, 'paid', staff, 'x', null), 'customer_refund_input_invalid')
    await refused(() => decideRefund(refund.refundId, 'paid', staff, 'x', '2026-12-20', null), 'customer_refund_input_invalid')
    await refused(() => decideRefund(refund.refundId, 'cancelled', staff, 'x', '2026-12-20', 500), 'customer_refund_input_invalid')
    await refused(() => decideRefund(refund.refundId, 'paid', staff, 'x', '2999-01-01'), 'customer_refund_paid_on_in_future')
    await refused(() => decideRefund(refund.refundId, 'paid', staff, 'x', '2026-12-20', 499.99), 'customer_refund_amount_mismatch')
    expect(await decideRefund(refund.refundId, 'paid')).toMatchObject({ status: 'paid', existing: false })
    expect((await rows(`select paid_on::text, decided_by from public.customer_refunds where id = $1`, [refund.refundId]))[0]).toEqual({ paid_on: '2026-12-20', decided_by: staff })
    await refused(() => decideRefund(refund.refundId, 'paid', staff, 'x', '2026-12-19'), 'customer_refund_state_changed')
    expect(await decideRefund(refund.refundId, 'paid')).toMatchObject({ status: 'paid', existing: true })
    await refused(() => decideRefund(refund.refundId, 'cancelled'), 'customer_refund_state_changed')
    expect((await rows(`select status from public.customer_operation_tasks where id = $1`, [refund.taskId]))[0].status).toBe('done')
    expect(await states()).toEqual({ 'KR-000001': 'refund_paid false' })
    expect(await deductions(nextInvoice)).toEqual([])
    expect(await request('credit_note', note, null)).toMatchObject({ refundId: refund.refundId, existing: true })
  })

  it('can be deducted again when the refund is cancelled, and a task closed by hand is opened again', async () => {
    const refund = await request('credit_note', note, 500)
    await db.query(`update public.customer_operation_tasks set status = 'done' where id = $1`, [refund.taskId])
    await service<number>('public.gridex_open_credit_refund_tasks_v1($1)', [A])
    expect((await rows(`select status from public.customer_operation_tasks where id = $1`, [refund.taskId]))[0].status).toBe('open')
    await decideRefund(refund.refundId, 'cancelled')
    expect(await deductions(nextInvoice)).toEqual(['KR-000001 -500.00'])
  })

  it('refuses a credit note that is already deducted, a changed amount and foreign references', async () => {
    await refused(() => request('credit_note', note, 400), 'customer_refund_changed')
    await refused(() => request('credit_note', note, null, { customer: stranger, contract: null }), 'customer_refund_source_missing')
    await refused(() => request('credit_note', note, null, { company: B, customer: foreign, contract: null }), 'customer_refund_source_missing')
    await refused(() => request('withdrawal', oldContract, 100, { contract: strangerContract }), 'customer_refund_source_missing')
    await db.exec('set local session_replication_role = replica')
    await allocate(second)
    await db.exec('set local session_replication_role = origin')
    await refused(() => request('credit_note', note, null), 'customer_refund_credit_already_deducted')
    await refused(() => request('withdrawal', oldContract, 100, { notes: [note] }), 'customer_refund_credit_already_deducted')
  })

  it('a refund after withdrawal covers later credit notes on its own invoices, not on other invoices of the contract', async () => {
    const refund = await request('withdrawal', oldContract, 1000, { due: '2026-12-01', invoices: [original] })
    expect(refund).toMatchObject({ status: 'open', amountIncVat: '1000.00' })
    expect((await rows(`select to_char(due_at at time zone 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI') due from public.customer_operation_tasks where id = $1`, [refund.taskId]))[0].due).toBe('2026-12-02 00:00')
    expect(await deductions(nextInvoice)).toEqual([])
    await refused(() => request('credit_note', note, null), 'customer_refund_credit_in_other_refund')
    await creditNote(secondNote, 'KR-000002', second)
    expect(await deductions(nextInvoice)).toEqual(['KR-000002 -500.00'])
    await refused(() => request('withdrawal', oldContract, 900), 'customer_refund_changed')
    expect(await request('withdrawal', oldContract, 1000)).toMatchObject({ refundId: refund.refundId, existing: true })
    // A payment that arrives after the decision is a source of its own.
    expect(await request('withdrawal', second, 250)).toMatchObject({ existing: false })
  })

  it('is only written by the server functions', async () => {
    await refused(() => asRole(db, 'authenticated', 'select * from public.customer_refunds'), 'permission denied')
    await refused(() => asRole(db, 'service_role', `update public.customer_refunds set status = 'paid'`), 'permission denied')
    expect(await asRole(db, 'service_role', 'select id from public.customer_refunds')).toEqual([])
  })
})

describe('a manual line needs a coming invoice', () => {
  const line = (contract: string) => insertLine(contract)
  const insertLine = (contract: string) => db.query(`insert into gridex_invoice_groups.manual_invoice_lines (company_id, customer_id, customer_contract_id, request_key, kind, description, amount_ex_vat, vat_rate, reason, created_by, created_by_label)
    values ($1,$2,$3,gen_random_uuid(),'deduction','Goodwill',-100,0.25,'Beslut',$4,'Anna')`, [A, customer, contract, clerk])
  it('is refused on an ended contract that is finally invoiced, and accepted while the final invoice remains', async () => {
    await line(newContract)
    await refused(() => line(oldContract), 'manual_invoice_line_no_upcoming_invoice')
    const [{ today }] = await rows<{ today: string }>(`select (now() at time zone 'Europe/Stockholm')::date::text today`)
    await insertFixture(db, 'public.customer_supply_periods', { id: id(0x40), company_id: A, customer_id: customer, metering_point_id: id(0x41), customer_contract_id: oldContract, contract_id: oldContract, status: 'ended', start_date: '2026-01-01', end_date: today, metadata: {}, ...at })
    await line(oldContract)
    await db.exec('set local session_replication_role = replica')
    await db.query('update public.customer_invoices set period_end = $2 where id = $1', [original, today])
    await db.exec('set local session_replication_role = origin')
    await refused(() => line(oldContract), 'manual_invoice_line_no_upcoming_invoice')
  })
})
