// FK-10 / row 4v: an individual invoice in the mixed month file carries its full row and the customer's open credit
// note (20261224891000). The complete schema with its own triggers; commands commit as service_role, as the server does.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { invoiceFileCreditSection } from '@/lib/billing/invoiceFileExport'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

vi.mock('server-only', () => ({}))

const BEFORE = ['20261224282000_capway_credit_note_deduction_on_next_invoice.sql', '20261224330000_capway_credit_partial_carry_forward.sql', '20261224331000_capway_credit_release_on_cancel.sql',
  '20261224332000_invoice_credit_deduction_amount_to_pay.sql', '20261224380000_credit_note_capped_at_amount_to_pay.sql', '20261224381000_customer_credit_balance_read.sql',
  '20261224641000_invoice_file_credit_deduction.sql', '20261224660000_credit_deduction_all_delivery_paths.sql', '20261224690000_manual_credit_deduction_approval.sql',
  '20261224890300_consolidated_invoice_legal_information.sql', '20261224890400_single_credit_note_preview_and_read.sql', '20261224890500_credit_guards_run_as_owner.sql',
  '20261224890700_group_invoice_credit_notes.sql']
const id = (n: number) => `89100000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [company, customer, actor, outsider] = [1, 2, 3, 4].map(id)
const contracts = [id(0x10), id(0x11)], contract = id(0x12), month = '2026-11'
type Json = Record<string, unknown>

let db: PGlite, next = 0x1000
const rows = async <R = Json>(sql: string, args: unknown[] = []) => (await db.query<R>(sql, args)).rows
async function insert(table: string, value: Json) {
  const columns = Object.keys(value).map(key => `"${key}"`).join(',')
  await db.query(`insert into ${table}(${columns}) select ${columns} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(value)])
}
async function fixture(work: () => Promise<void>) {
  await db.exec('set session_replication_role = replica')
  try { await work() } finally { await db.exec('set session_replication_role = origin') }
}
async function service<R = Json>(sql: string, args: unknown[] = []): Promise<R> {
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role`)
  try { return (await rows<{ r: R }>(`select ${sql} r`, args))[0].r } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}
const stamps = { created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }

/** An issued consolidated invoice; the file is mixed only when it holds at least one. */
async function groupInvoice() {
  const sites = [id(next += 1), id(next += 1)]
  const invoice = id(next += 1), underlays = sites.map(() => id(next += 1)), runs = sites.map(() => id(next += 1)), owner = id(next += 1)
  const money = { netMinor: 10000, vatMinor: 2500, grossMinor: 12500 }
  const snapshot = { groupMoney: { netMinor: 20000, vatMinor: 5000, grossMinor: 25000, sources: underlays.map((underlayId, i) => ({ underlayId, pricingRunId: runs[i], ...money })) },
    groupDocumentLines: underlays.map((underlayId, i) => ({ underlayId, pricingRunId: runs[i], lineId: id(next += 1), ordinal: 0, vatRate: '0.25', description: 'Elhandel', quantity: null, unit: null,
      unitPriceExVat: null, exVat: '100.00', vat: '25.00', total: '125.00' })) }
  await fixture(async () => {
    await insert('public.customers', { id: owner, company_id: company, status: 'active', metadata: {} })
    for (const site of sites) await insert('public.customer_sites', { id: site, company_id: company, customer_id: owner, facility_reference: `7359991${site.slice(-11)}` })
    await insert('public.customer_invoices', { id: invoice, company_id: company, customer_id: owner, source_system: 'invoice_group_v1', status: 'draft', invoice_reference: `REF-${next}`, currency: 'SEK', total_kwh: 20,
      amount_ex_vat: 200, vat_amount: 50, amount_inc_vat: 250, calculation_snapshot: snapshot, period_start: '2026-11-01', metadata: {}, ...stamps })
    await db.query(`update public.customer_invoices set calculation_snapshot_sha256 = encode(sha256(convert_to(calculation_snapshot::text,'UTF8')),'hex') where id=$1`, [invoice])
    await insert('gridex_invoice_groups.drafts', { company_id: company, customer_id: owner, billing_month: month, provider: 'file_export', environment: 'production', invoice_id: invoice, intent: [] })
    for (const [i, underlay] of underlays.entries()) {
      await insert('public.billing_underlays', { id: underlay, company_id: company, customer_id: owner, status: 'received', underlay_year: 2026, underlay_month: 11, metadata: {}, payload: {} })
      await insert('gridex_invoice_groups.sources', { company_id: company, invoice_id: invoice, billing_underlay_id: underlay, snapshot: { siteId: sites[i], contractId: contracts[i], pricingRunId: runs[i],
        periodStart: '2026-11-01', periodEnd: '2026-12-01', calculation: { price_area: 'SE3', total_kwh: 10, pricing_lines: [{}] } } })
    }
  })
  const hash = (await rows<{ h: string }>(`select gridex_invoice_groups.review_hash(g.company_id,g.invoice_id,g.billing_month,g.provider,g.environment,i.calculation_snapshot,g.intent) h
    from gridex_invoice_groups.drafts g join public.customer_invoices i on i.id=g.invoice_id where g.invoice_id=$1`, [invoice]))[0].h
  await fixture(async () => {
    await insert('gridex_invoice_groups.approvals', { company_id: company, invoice_id: invoice, review_hash: hash, approved_by: actor, approved_at: '2026-12-02T08:00:00Z' })
    await insert('gridex_invoice_groups.issue_outcomes', { company_id: company, invoice_id: invoice, review_hash: hash, outcome: 'issued', number: `G-${next}`, series_key: 'test_issuer', actor_user_id: actor,
      effective_at: '2026-12-02T09:00:00Z', due_date: '2026-12-30', result: {} })
  })
  await db.query(`update public.customer_invoices set status='issued', invoice_number=$2, issued_at='2026-12-02T09:00:00Z', due_date='2026-12-30', updated_by=$3, updated_at='2026-12-02T09:00:00Z' where id=$1`, [invoice, `G-${next}`, actor])
  return { kind: 'group', invoiceId: invoice, reviewHash: hash }
}

/** An ordinary invoice: sent earlier, or an approved draft in the month's export run. */
async function single(options: { sent?: boolean; amount?: number; contractId?: string } = {}) {
  const invoice = id(next += 1), item = id(next += 1), run = id(next += 1), underlay = id(next += 1), amount = options.amount ?? 400
  const approval = { status: 'approved', review_hash: 'a'.repeat(64), approved_at: '2026-12-01T10:00:00Z', approved_by: actor, calculation_snapshot_sha256: 'c'.repeat(64),
    customer_identity: { version: 1, customer_id: customer, name: 'Syntetisk kund', number: 'K-1' } }
  const money = { amount_ex_vat: amount, vat_amount: amount / 4, amount_inc_vat: amount * 1.25 }
  await fixture(async () => {
    await insert('public.billing_underlays', { id: underlay, company_id: company, customer_id: customer, status: 'received', underlay_year: 2026, underlay_month: 11, metadata: {}, payload: {} })
    await insert('public.invoice_export_runs', { id: run, company_id: company, provider: 'file_export', environment: 'production', billing_month: options.sent ? '2026-10' : month, ...stamps })
    await insert('public.invoice_export_items', { id: item, company_id: company, customer_id: customer, billing_underlay_id: underlay, export_run_id: run, provider: 'file_export', environment: 'production',
      status: options.sent ? 'sent' : 'pending', metadata: { approval }, ...stamps })
    await insert('public.customer_invoices', { id: invoice, company_id: company, customer_id: customer, customer_contract_id: options.contractId ?? contract, invoice_export_item_id: item, source_system: 'manual', currency: 'SEK',
      status: options.sent ? 'issued' : 'draft', invoice_reference: `S-${next}`, partner_invoice_reference: `P-${invoice}`, ...(options.sent ? { invoice_number: `S-${next}`, issued_at: '2026-11-02T08:00:00Z', due_date: '2026-11-30' } : {}),
      total_kwh: 100, period_start: '2026-11-01', period_end: '2026-12-01', calculation_snapshot_sha256: 'c'.repeat(64), metadata: { approval }, ...money, ...stamps })
    await insert('public.customer_invoice_lines', { id: id(next += 1), company_id: company, customer_id: customer, invoice_id: invoice, line_type: 'energy', description: 'Elhandel', sort_order: 1, vat_rate: 0.25, metadata: {}, ...money, created_at: stamps.created_at })
  })
  const reference = (await rows<{ r: string }>('select invoice_reference r from public.customer_invoices where id=$1', [invoice]))[0].r
  return { invoice, selection: { kind: 'individual', itemId: item, reviewHash: approval.review_hash, approvedAt: approval.approved_at, approvedBy: actor },
    row: { invoice_export_item_id: item, invoice_reference: reference, invoice_number: null, customer_name: 'Syntetisk kund', customer_number: 'K-1', currency: 'SEK', due_date: '2026-12-31',
      ...money, lines: [{ description: 'Elhandel', vat_rate: 0.25, ...money }] } as Json }
}
const creditNote = (invoice: string, key: string) => service(`public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,'Fel pris',null)`, [company, invoice, actor, key])
const section = async (invoice: string, amount: number) =>
  ({ ...invoiceFileCreditSection(await service(`public.gridex_invoice_file_credit_deductions_v2($1,$2,'file_export')`, [company, invoice]), amount) })
const prepare = (selection: Json[], fileRows: Json[], intent = id(next += 1), person = actor) =>
  service<{ fileId: string; replayed: boolean; rowCount: number }>('public.gridex_prepare_mixed_invoice_month_file_v2($1,$2,$3,$4,$5,$6,$7)',
    [company, month, 'production', person, intent, JSON.stringify(selection), JSON.stringify(fileRows)])
const fileDocument = async (file: string) => JSON.parse((await rows<{ t: string }>(`select convert_from(body,'UTF8') t from gridex_invoice_file_archive.artifacts where file_id=$1`, [file]))[0].t) as { format: string; invoices: Json[] }
const allocated = (invoice: string) => rows('select amount_inc_vat::text amount, dispatch_entry_id::text file from gridex_invoice_groups.single_credit_allocations where target_invoice_id=$1 and released_at is null', [invoice])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set check_function_bodies = on')
  for (const file of BEFORE) await db.exec(readMigration(file))
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
  for (const [file, table] of [['20261001070000_ediel_finance_copy_class_retention.sql', 'finance_class_catalog'], ['20261001071000_ediel_invoice_file_copy_class_retention.sql', 'invoice_file_catalog']]) {
    await db.exec(new RegExp(`INSERT INTO gridex_ediel_retention\\.${table} VALUES[\\s\\S]*?;`).exec(readMigration(file))![0])
  }
  await db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable as
      $$ select p_actor_user_id='${actor}' and p_company_id='${company}' and p_permission in ('billing_adjustment.full_credit_decide','billing_underlay.export') $$`)
  await fixture(async () => {
    await insert('public.companies', { id: company, name: 'Testel', status: 'active', is_active: true, is_paused: false, invoice_export_target_system: 'file_export', billing_provider_environment: 'production', invoice_export_enabled: true })
    await insert('public.customers', { id: customer, company_id: company, status: 'active', metadata: {} })
    await insert('public.customer_contracts', { id: contract, company_id: company, customer_id: customer, status: 'active', metadata: {}, ...stamps })
    await db.exec('alter table gridex_invoice_groups.issue_outcomes disable trigger invoice_group_legal_information_required')
  })
}, 300_000)
afterAll(() => db?.close())

describe('an individual invoice in the mixed month file', () => {
  it('was asked for in full, without rows, although the customer had an open credit note', async () => {
    const own = id(0x13)
    await creditNote((await single({ sent: true, amount: 100, contractId: own })).invoice, 'mixed-key-0')
    const target = await single({ contractId: own }), group = await groupInvoice()
    const receipt = await service<{ fileId: string }>('public.gridex_prepare_mixed_invoice_month_file_v1($1,$2,$3,$4,$5,$6)', [company, month, 'production', actor, id(next += 1), JSON.stringify([target.selection, group])])
    const row = (await fileDocument(receipt.fileId)).invoices.find(value => value.kind === 'individual')!
    expect(row).toEqual({ kind: 'individual', invoice: expect.objectContaining({ amountIncVat: expect.stringMatching(/^500/) }) })
    expect(await allocated(target.invoice)).toEqual([])
    await db.exec(readMigration('20261224891000_mixed_invoice_file_individual_rows_and_credit.sql'))
  })

  it('carries its lines, customer, due date and the deducted credit note, which is settled once', async () => {
    await creditNote((await single({ sent: true, amount: 100 })).invoice, 'mixed-key-1')
    const target = await single(), group = await groupInvoice(), intent = id(next += 1), selection = [target.selection, group]
    // Without the deduction no file is made: the customer would be asked for the full amount.
    await expect(prepare(selection, [target.row])).rejects.toThrow('invoice_file_credit_deduction_changed')
    const deduction = await section(target.invoice, 500)
    expect(deduction).toMatchObject({ credit_deducted_inc_vat: 125, amount_to_pay_inc_vat: 375 })
    await expect(prepare(selection, [{ ...target.row, ...deduction, amount_to_pay_inc_vat: 500 }])).rejects.toThrow('invoice_file_credit_deduction_changed')

    const receipt = await prepare(selection, [{ ...target.row, ...deduction }], intent)
    expect(receipt).toMatchObject({ rowCount: 2, replayed: false })
    const document = await fileDocument(receipt.fileId)
    expect(document.format).toBe('gridex_mixed_neutral_invoice_file_v2')
    expect(document.invoices.find(value => value.kind === 'individual')).toMatchObject({ ...target.row, ...deduction, invoice: { quantityKwh: expect.stringMatching(/^100/), currency: 'SEK' } })
    expect(document.invoices.find(value => value.kind === 'group')).toMatchObject({ invoice: { format: 'gridex_customer_group_invoice_v1' } })
    expect(await allocated(target.invoice)).toEqual([{ amount: '-125.00', file: receipt.fileId }])
    expect((await rows('select due_date::text due, amount_to_pay_inc_vat::text pay from public.customer_invoices where id=$1', [target.invoice]))[0]).toEqual({ due: '2026-12-31', pay: '375.00' })
    expect(await rows(`select actor_user_id, metadata->>'kind' kind from public.audit_logs where action='invoice_file_created' and entity_id=$1`, [receipt.fileId])).toEqual([{ actor_user_id: actor, kind: 'mixed_neutral_v1' }])
    // The same request gives the same file; the credit note is not used twice.
    expect(await prepare(selection, [{ ...target.row, ...deduction }], intent)).toMatchObject({ fileId: receipt.fileId, replayed: true })
    expect(await allocated(target.invoice)).toHaveLength(1)
  })

  it('is refused when the row is not the approved invoice, is missing, or the person lacks the right', async () => {
    const target = await single(), group = await groupInvoice(), selection = [target.selection, group]
    for (const change of [{ amount_inc_vat: 1 }, { vat_amount: 0 }, { customer_name: 'Annan kund' }, { invoice_reference: 'X' }, { invoice_number: '1' }, { lines: [] }, { due_date: null }, { currency: 'EUR' }]) {
      await expect(prepare(selection, [{ ...target.row, ...change }]), JSON.stringify(change)).rejects.toThrow('invoice_file_selection_changed')
    }
    await expect(prepare(selection, [])).rejects.toThrow('invoice_file_rows_invalid')
    await expect(prepare(selection, [target.row, target.row])).rejects.toThrow('invoice_file_rows_invalid')
    await expect(prepare(selection, [{ ...target.row, kind: 'group' }])).rejects.toThrow('invoice_file_rows_invalid')
    await expect(prepare(selection, [target.row], id(next += 1), outsider)).rejects.toThrow('invoice_file_prepare_forbidden')
    expect((await rows('select export_file_id from public.invoice_export_items where id=$1', [target.selection.itemId]))[0].export_file_id).toBeNull()
  })

  it('leaves the old function closed and takes a second invoice of the same contract without a second deduction', async () => {
    await expect(service('public.gridex_prepare_mixed_invoice_month_file_v1($1,$2,$3,$4,$5,$6)', [company, month, 'production', actor, id(next += 1), '[]'])).rejects.toThrow(/permission denied/)
    await creditNote((await single({ sent: true, amount: 100 })).invoice, 'mixed-key-2')
    const first = await single(), second = await single(), group = await groupInvoice()
    await prepare([second.selection, group, first.selection], [second.row, { ...first.row, ...await section(first.invoice, 500) }])
    expect([(await allocated(first.invoice)).length, (await allocated(second.invoice)).length]).toEqual([1, 0])
    // Only consolidated invoices: no individual rows are needed.
    expect(await prepare([await groupInvoice()], [])).toMatchObject({ rowCount: 1 })
  })

  it('is issued when the file is confirmed, and is free for a new file with the same deduction when the file is rejected', async () => {
    for (const file of ['20261224340000_store_preliminary_reconciliation_pair.sql', '20261224640000_meter_value_billed_once.sql', '20261224890200_final_invoice_watch_and_invoice_deadline_tasks.sql', '20261224892000_estimated_consumption_invoicing.sql', '20261224965000_manual_invoice_lines.sql']) await db.exec(readMigration(file))
    await db.exec(/CREATE TABLE public\.customer_withdrawal_settlements \([\s\S]*?\n\);/.exec(readMigration('20261224982000_withdrawal_after_supply_start.sql'))![0])
    await db.exec(/create (?:or replace )?function gridex_billing_source\.withdrawal_case_of_contract_v1[\s\S]*?\$f\$;/i.exec(readMigration('20261224992000_customer_withdrawal_decision.sql'))![0])
    for (const file of ['20261224980000_supply_contract_change.sql', '20261224995100_customer_refunds.sql', '20261224995200_credit_follows_customer_to_next_invoice.sql', '20261224995300_contract_without_metering_point_follows_site.sql', '20261224990100_facility_takeover_after_previous_customer.sql',
      '20261224998400_invoices_after_facility_takeover.sql', '20261224998500_preliminary_invoice_reconciliation.sql', '20261224998600_invoice_file_delivery_issues_invoices.sql']) await db.exec(readMigration(file))
    await db.exec(/INSERT INTO gridex_ediel_retention\.record_class_catalog[\s\S]*?;/i.exec(readMigration('20261001012305_ediel_customer_record_class_retention.sql'))![0])
    await fixture(async () => {
      await db.query(`insert into auth.users(id, email, email_confirmed_at) values ($1, 'personal@example.invalid', now()) on conflict (id) do update set email_confirmed_at = now()`, [actor])
      await insert('public.user_profiles', { id: actor, user_status: 'active', ...stamps })
    })
    const own = id(0x14)
    await fixture(() => insert('public.customer_contracts', { id: own, company_id: company, customer_id: customer, status: 'active', metadata: {}, ...stamps }))
    await creditNote((await single({ sent: true, amount: 100, contractId: own })).invoice, 'mixed-key-3')
    const target = await single({ contractId: own }), group = await groupInvoice(), selection = [target.selection, group]
    await fixture(async () => { await db.query(`update public.customer_invoices set invoice_number='KR-900', billing_underlay_id=(select billing_underlay_id from public.invoice_export_items where id=$2) where id=$1`, [target.invoice, target.selection.itemId])
      await db.query('update public.invoice_export_items set customer_contract_id=$2 where id=$1', [target.selection.itemId, own]) })
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }), row = { ...target.row, invoice_number: 'KR-900', invoice_date: today, due_date: '2027-01-28' }
    const deduction = await section(target.invoice, 500)
    const download = (file: string) => fixture(async () => { await insert('public.invoice_export_file_transfers', { id: id(next += 1), company_id: company, file_id: file, transferred_by: actor, transferred_at: new Date().toISOString() }) })
    const first = await prepare(selection, [{ ...row, ...deduction }])
    const amounts = async () => (await allocated(target.invoice)).map(({ amount }) => amount), taken = await amounts()
    await download(first.fileId)
    const reject = (file: string) => service('public.gridex_reject_invoice_file_v1($1,$2,$3,$4)', [company, file, actor, 'Fel format i filen'])
    const confirm = (file: string) => service('public.gridex_confirm_invoice_file_delivered_v1($1,$2,$3,$4)', [company, file, actor, today])
    const state = async () => (await rows('select status, issued_at is not null as issued, due_date::text due, amount_to_pay_inc_vat::text pay from public.customer_invoices where id=$1', [target.invoice]))[0]
    expect(await reject(first.fileId)).toMatchObject({ outcome: 'rejected', issuedCount: 0, releasedCount: 2 })
    expect(await state()).toMatchObject({ status: 'draft', issued: false })
    await expect(confirm(first.fileId)).rejects.toThrow('invoice_file_rejected')
    // The deduction follows the invoice, once, into the new file.
    expect(await section(target.invoice, 500)).toEqual(deduction)
    const second = await prepare(selection, [{ ...row, ...deduction }])
    expect(second.fileId).not.toBe(first.fileId)
    expect(await amounts()).toEqual(taken)
    await download(second.fileId)
    expect(await confirm(second.fileId)).toMatchObject({ outcome: 'delivered', issuedCount: 1, replayed: false })
    expect(await state()).toEqual({ status: 'sent', issued: true, due: '2027-01-28', pay: (deduction as { amount_to_pay_inc_vat: number }).amount_to_pay_inc_vat.toFixed(2) })
    expect(await rows('select status from public.customer_invoices where id=$1', [group.invoiceId])).toEqual([{ status: 'issued' }])
    expect(await confirm(second.fileId)).toMatchObject({ replayed: true })
    await expect(reject(second.fileId)).rejects.toThrow('invoice_file_already_delivered')
  })
})
