// Credit of a consolidated production invoice (20261231890700), and the commit-time credit guards (20261231890500).
// The complete schema with its own triggers and constraints; commands run and commit as service_role, as the server does.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { CREDIT_NOTE_DEFAULT_EMAIL_TEMPLATES } from '@/lib/email/creditNoteEmails'
import { decodeFrozenGroupInvoiceDocument } from '@/lib/billing/frozenGroupInvoiceDocument'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const BEFORE = ['20261231282000_capway_credit_note_deduction_on_next_invoice.sql', '20261231330000_capway_credit_partial_carry_forward.sql', '20261231331000_capway_credit_release_on_cancel.sql',
  '20261231332000_invoice_credit_deduction_amount_to_pay.sql', '20261231380000_credit_note_capped_at_amount_to_pay.sql', '20261231381000_customer_credit_balance_read.sql',
  '20261231641000_invoice_file_credit_deduction.sql', '20261231660000_credit_deduction_all_delivery_paths.sql', '20261231690000_manual_credit_deduction_approval.sql',
  '20261231890300_consolidated_invoice_legal_information.sql', '20261231890400_single_credit_note_preview_and_read.sql']
const id = (n: number) => `89000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [companyA, companyB, customer, customerB, finance, outsider] = [1, 2, 3, 4, 5, 6].map(id)
const contracts = [id(0x10), id(0x11)], otherContract = id(0x12), sites = [id(0x20), id(0x21)]
type Json = Record<string, unknown>
type Receipt = { creditNoteId: string; creditNumber: string; originalStatus: string; amountIncVat: string; remainingAmountIncVat: string; existing: boolean; lines: Json[] }

let db: PGlite, next = 0x1000, drafts = 0
const rows = async <R = Json>(sql: string, args: unknown[] = []) => (await db.query<R>(sql, args)).rows
async function insert(table: string, value: Json) {
  const columns = Object.keys(value).map(key => `"${key}"`).join(',')
  await db.query(`insert into ${table}(${columns}) select ${columns} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(value)])
}
async function fixture(work: () => Promise<void>) {
  await db.exec('set session_replication_role = replica')
  try { await work() } finally { await db.exec('set session_replication_role = origin') }
}
/** One server command in its own transaction: the role that commits is service_role. */
async function service<R = Json>(sql: string, args: unknown[] = []): Promise<R> {
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role`)
  try { return (await rows<{ r: R }>(`select ${sql} r`, args))[0].r } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}

type Line = { label: string; ex: number; vat: number; rate: string }
const ore = (amount: number) => Math.round(amount * 100)
/** An approved consolidated draft with one source per contract; `issue` then does what the issuing function writes. */
async function draft(options: { environment?: string; lines?: Line[][] } = {}) {
  const invoice = id(next += 1), environment = options.environment ?? 'production', month = `${2020 + Math.floor((drafts += 1) / 12)}-${String(drafts % 12 + 1).padStart(2, '0')}`
  const siteLines = options.lines ?? [[{ label: 'Elhandel', ex: 100, vat: 25, rate: '0.25' }, { label: 'Fast avgift', ex: 40, vat: 10, rate: '0.25' }], [{ label: 'Elhandel', ex: 60, vat: 15, rate: '0.25' }]]
  const underlays = siteLines.map(() => id(next += 1)), runs = siteLines.map(() => id(next += 1))
  const sum = (list: Line[], key: 'ex' | 'vat') => list.reduce((total, line) => total + ore(line[key]), 0)
  const money = (list: Line[]) => ({ netMinor: sum(list, 'ex'), vatMinor: sum(list, 'vat'), grossMinor: sum(list, 'ex') + sum(list, 'vat') })
  const total = money(siteLines.flat()), two = (value: number) => (value / 100).toFixed(2)
  const snapshot = { groupMoney: { ...total, sources: siteLines.map((list, index) => ({ underlayId: underlays[index], pricingRunId: runs[index], ...money(list) })) },
    groupDocumentLines: siteLines.flatMap((list, index) => list.map((line, ordinal) => ({ underlayId: underlays[index], pricingRunId: runs[index], lineId: id(next += 1), ordinal, vatRate: line.rate,
      description: line.label, quantity: null, unit: null, unitPriceExVat: null, exVat: line.ex.toFixed(2), vat: line.vat.toFixed(2), total: (line.ex + line.vat).toFixed(2) }))) }
  await fixture(async () => {
    await insert('public.customer_invoices', { id: invoice, company_id: companyA, customer_id: customer, source_system: 'invoice_group_v1', status: 'draft', invoice_reference: `REF-${invoice.slice(-6)}`,
      currency: 'SEK', total_kwh: 20, amount_ex_vat: two(total.netMinor), vat_amount: two(total.vatMinor), amount_inc_vat: two(total.grossMinor), calculation_snapshot: snapshot, period_start: `${month}-01`, metadata: {},
      created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' })
    await db.query(`update public.customer_invoices set calculation_snapshot_sha256 = encode(sha256(convert_to(calculation_snapshot::text,'UTF8')),'hex') where id=$1`, [invoice])
    await insert('gridex_invoice_groups.drafts', { company_id: companyA, customer_id: customer, billing_month: month, provider: 'file_export', environment, invoice_id: invoice, intent: [] })
    for (const [index, underlay] of underlays.entries()) {
      await insert('public.billing_underlays', { id: underlay, company_id: companyA, customer_id: customer, status: 'received', underlay_year: 2026, underlay_month: 10, metadata: {}, payload: {} })
      await insert('gridex_invoice_groups.sources', { company_id: companyA, invoice_id: invoice, billing_underlay_id: underlay, snapshot: { siteId: sites[index], contractId: contracts[index], pricingRunId: runs[index],
        periodStart: `${month}-01`, periodEnd: '2028-12-01', calculation: { price_area: 'SE3', total_kwh: 10, pricing_lines: [{}] } } })
    }
  })
  return invoice
}
async function issue(invoice: string, number: string) {
  const hash = (await rows<{ h: string }>(`select gridex_invoice_groups.review_hash(g.company_id,g.invoice_id,g.billing_month,g.provider,g.environment,i.calculation_snapshot,g.intent) h
    from gridex_invoice_groups.drafts g join public.customer_invoices i on i.id=g.invoice_id where g.invoice_id=$1`, [invoice]))[0].h
  await fixture(async () => {
    await insert('gridex_invoice_groups.approvals', { company_id: companyA, invoice_id: invoice, review_hash: hash, approved_by: finance, approved_at: '2026-11-02T08:00:00Z' })
    await insert('gridex_invoice_groups.issue_outcomes', { company_id: companyA, invoice_id: invoice, review_hash: hash, outcome: 'issued', number, series_key: 'test_issuer', actor_user_id: finance,
      effective_at: '2026-11-02T09:00:00Z', due_date: '2026-11-30', result: {} })
  })
  await db.query(`update public.customer_invoices set status='issued', invoice_number=$2, issued_at='2026-11-02T09:00:00Z', due_date='2026-11-30', updated_by=$3, updated_at='2026-11-02T09:00:00Z' where id=$1`, [invoice, number, finance])
  return hash
}
const deliver = (invoice: string, hash: string) => fixture(() => insert('gridex_invoice_groups.neutral_files', { company_id: companyA, invoice_id: invoice, file_id: id(next += 1), issue_hash: hash,
  body_sha256: 'b'.repeat(64), created_by: finance, created_at: '2026-11-02T10:00:00Z' }))
const document = async (invoice: string) => JSON.parse((await rows<{ t: string }>(`select convert_from(body,'UTF8') t from gridex_invoice_groups.customer_documents where invoice_id=$1`, [invoice]))[0].t)
const invoiceRow = async (invoice: string) => (await rows(`select status, credit_deducted_inc_vat::text deducted, amount_to_pay_inc_vat::text to_pay from public.customer_invoices where id=$1`, [invoice]))[0]

type Approval = { intent: string; decision: string; hash: string }
async function approve(invoice: string, reviewHash: string, outcome = 'approved'): Promise<Approval> {
  const sha = (await rows<{ s: string }>('select body_sha256 s from gridex_invoice_groups.customer_documents where invoice_id=$1', [invoice]))[0].s
  const request = await service<{ intentId: string }>('public.gridex_request_group_full_credit_review_v1($1,$2,$3,$4,$5,$6)', [companyA, invoice, finance, reviewHash, sha, 'Fel pris på båda anläggningarna'])
  const hash = (await rows<{ h: string }>('select gridex_invoice_groups.full_credit_intent_sha256_v1(x) h from gridex_invoice_groups.full_credit_review_intents x where id=$1', [request.intentId]))[0].h
  await service('public.gridex_record_group_full_credit_finance_decision_v1($1,$2,$3,$4,$5)', [companyA, request.intentId, finance, hash, outcome])
  const decision = (await rows<{ id: string }>('select id from gridex_invoice_groups.full_credit_finance_decisions where intent_id=$1', [request.intentId]))[0].id
  return { intent: request.intentId, decision, hash }
}
const credit = (a: Approval, company = companyA, actor = finance, hash = a.hash) =>
  service<Receipt>('public.gridex_issue_group_invoice_credit_v1($1,$2,$3,$4,$5)', [company, a.intent, a.decision, hash, actor])

async function singleInvoice(amount: number, contract: string, sent: boolean) {
  const invoice = id(next += 1), item = id(next += 1)
  await fixture(async () => {
    await insert('public.invoice_export_items', { id: item, company_id: companyA, customer_id: customer, export_run_id: id(next += 1), provider: 'file_export', environment: 'production', status: sent ? 'sent' : 'pending', metadata: {}, attempt_count: 0,
      created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z' })
    await insert('public.customer_invoices', { id: invoice, company_id: companyA, customer_id: customer, customer_contract_id: contract, invoice_export_item_id: item, source_system: 'manual', status: 'issued', currency: 'SEK',
      invoice_number: `S-${invoice.slice(-6)}`, invoice_reference: `S-${invoice.slice(-6)}`, partner_invoice_reference: `P-${invoice}`, issued_at: '2026-10-02T08:00:00Z', due_date: '2026-10-30', amount_ex_vat: amount, vat_amount: amount / 4, amount_inc_vat: amount * 1.25,
      metadata: {}, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z' })
    await insert('public.customer_invoice_lines', { id: id(next += 1), company_id: companyA, customer_id: customer, invoice_id: invoice, line_type: 'energy', description: 'Elhandel', sort_order: 1, vat_rate: 0.25,
      amount_ex_vat: amount, vat_amount: amount / 4, amount_inc_vat: amount * 1.25, metadata: {}, created_at: '2026-10-01T00:00:00Z' })
  })
  return invoice
}
const creditSingle = (invoice: string, key: string) => service<Receipt>(`public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,'Fel pris',null)`, [companyA, invoice, finance, key])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  for (const file of BEFORE) await db.exec(readMigration(file))
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
  // The retention guards read their catalogs, which are data and not in the schema capture.
  for (const [file, table] of [['20261001070000_ediel_finance_copy_class_retention.sql', 'finance_class_catalog'], ['20261001071000_ediel_invoice_file_copy_class_retention.sql', 'invoice_file_catalog']]) {
    await db.exec(new RegExp(`INSERT INTO gridex_ediel_retention\\.${table} VALUES[\\s\\S]*?;`).exec(readMigration(file))![0])
  }
  // Who may do what is the permission tables' own subject; here one person holds both rights in company A.
  await db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable as
      $$ select p_actor_user_id='${finance}' and p_company_id='${companyA}' and p_permission in ('billing_adjustment.full_credit_decide','billing_underlay.export') $$;
    create or replace function gridex_invoice_groups.full_credit_finance_actor_v1(p_company uuid, p_actor uuid) returns boolean language sql as
      $$ select public.gridex_actor_has_company_permission(p_actor, p_company, 'billing_adjustment.full_credit_decide') $$`)
  await fixture(async () => {
    for (const company of [companyA, companyB]) await insert('public.companies', { id: company, name: 'Testel', status: 'active', is_active: true, is_paused: false })
    await insert('public.customers', { id: customer, company_id: companyA, status: 'active', metadata: {} })
    await insert('public.customers', { id: customerB, company_id: companyB, status: 'active', metadata: {} })
    for (const [index, site] of sites.entries()) await insert('public.customer_sites', { id: site, company_id: companyA, customer_id: customer, facility_reference: `73599910000000000${index}` })
    // The legal information of a production invoice has its own test (consolidated-invoice-legal-information-sql).
    await db.exec('alter table gridex_invoice_groups.issue_outcomes disable trigger invoice_group_legal_information_required')
  })
}, 300_000)
afterAll(() => db?.close())

describe('the guards at commit', () => {
  it('refuse every credit note for the server role until they run as their owner', async () => {
    const invoice = await singleInvoice(100, otherContract, true)
    await expect(creditSingle(invoice, 'guard-key-1')).rejects.toThrow(/permission denied/)
    await db.exec(readMigration('20261231890500_credit_guards_run_as_owner.sql'))
    expect(await creditSingle(invoice, 'guard-key-1')).toMatchObject({ creditNumber: 'KR-000001', amountIncVat: '-125.00', originalStatus: 'credited' })
  })
})

describe('a consolidated production invoice', () => {
  let original: string, hash: string, approval: Approval
  beforeAll(async () => {
    const earlier = await draft()
    await issue(earlier, 'G-0')
    const before = await document(earlier)
    await db.exec(readMigration('20261231890700_group_invoice_credit_notes.sql'))
    original = await draft()
    hash = await issue(original, 'G-1')
    // Without an open credit note the document is what it was.
    expect(Object.keys(await document(original))).toEqual(Object.keys(before))
    expect((await invoiceRow(original)).to_pay).toBeNull()
  }, 60_000)

  it('is credited only after finance approved exactly this request, by a person with the finance right in the company', async () => {
    const refused = await draft()
    const rejected = await approve(refused, await issue(refused, 'G-2'), 'rejected')
    await expect(credit(rejected)).rejects.toThrow('invoice_group_credit_approval_required')
    approval = await approve(original, hash)
    await expect(credit(approval, companyA, outsider)).rejects.toThrow('invoice_group_credit_forbidden')
    await expect(credit(approval, companyB)).rejects.toThrow('invoice_group_credit_forbidden')
    await expect(credit(approval, companyA, finance, 'c'.repeat(64))).rejects.toThrow('invoice_group_credit_approval_required')
    await expect(credit({ ...approval, decision: rejected.decision })).rejects.toThrow('invoice_group_credit_approval_required')
    await expect(credit({ ...approval, intent: id(0xffff) })).rejects.toThrow('invoice_group_credit_request_missing')
    expect((await invoiceRow(original)).status).toBe('issued')
  })

  it('gets one credit note in the ordinary number series, with the frozen rows mirrored, however often the command runs', async () => {
    const receipt = await credit(approval)
    expect(receipt).toMatchObject({ creditNumber: 'KR-000002', originalStatus: 'credited', amountIncVat: '-250.00', remainingAmountIncVat: '0.00', existing: false })
    expect(receipt.lines).toEqual([
      { originalLineId: null, label: 'Elhandel (anläggning 735999100000000000)', vatRate: '0.25', amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00' },
      { originalLineId: null, label: 'Fast avgift (anläggning 735999100000000000)', vatRate: '0.25', amountExVat: '-40.00', vatAmount: '-10.00', amountIncVat: '-50.00' },
      { originalLineId: null, label: 'Elhandel (anläggning 735999100000000001)', vatRate: '0.25', amountExVat: '-60.00', vatAmount: '-15.00', amountIncVat: '-75.00' }])
    expect(await credit(approval)).toMatchObject({ creditNoteId: receipt.creditNoteId, existing: true })
    expect(await rows('select count(*)::int n from gridex_invoice_groups.single_credit_notes where original_invoice_id=$1', [original])).toEqual([{ n: 1 }])
    expect(await service('public.gridex_read_single_invoice_credit_notes_v1($1,$2)', [companyA, original])).toMatchObject([{ creditNumber: 'KR-000002', originalInvoiceNumber: 'G-1', reason: 'Fel pris på båda anläggningarna' }])
    expect(await service('public.gridex_read_single_invoice_credit_notes_v1($1,$2)', [companyB, original])).toEqual([])
  })

  it('cannot be changed afterwards, and the draft guard still refuses any other write', async () => {
    await expect(db.query(`update gridex_invoice_groups.group_credit_note_lines set amount_ex_vat=0`)).rejects.toThrow('single_invoice_credit_immutable')
    await expect(db.query(`update public.customer_invoices set status='issued' where id=$1`, [original])).rejects.toThrow('invoice_group_draft_requires_group_workflow')
    const untouched = (await rows<{ id: string }>(`select id from public.customer_invoices where invoice_number='G-2'`))[0].id
    await expect(db.query(`update public.customer_invoices set status='credited' where id=$1`, [untouched])).rejects.toThrow('invoice_group_draft_requires_group_workflow')
    await expect(db.query(`update public.customer_invoices set credit_deducted_inc_vat=1, amount_to_pay_inc_vat=249 where id=$1`, [untouched])).rejects.toThrow('invoice_group_draft_requires_group_workflow')
  })

  it('has its credit deducted on the next consolidated invoice once the original has been sent, partly when it is larger', async () => {
    const small = [[{ label: 'Elhandel', ex: 80, vat: 20, rate: '0.25' }], [{ label: 'Elhandel', ex: 40, vat: 10, rate: '0.25' }]]
    const unsent = await draft({ lines: small })
    await issue(unsent, 'G-3')
    expect((await invoiceRow(unsent)).to_pay).toBeNull()
    const balance = () => rows(`select * from (select set_config('request.jwt.claims', '{"role":"service_role"}', false)) x, public.gridex_customer_credit_balance_v2($1,$2) where credit_number='KR-000002'`, [companyA, customer])
    expect((await balance())[0]).toMatchObject({ deduction_state: 'not_sent', remaining_inc_vat: '250.00' })
    await deliver(original, hash)
    expect((await balance())[0]).toMatchObject({ deduction_state: 'automatic', deductible: true })

    const target = await draft({ lines: small })
    const targetHash = await issue(target, 'G-4')
    expect(await invoiceRow(target)).toEqual({ status: 'issued', deducted: '150.00', to_pay: '0.00' })
    expect(await document(target)).toMatchObject({ amountIncVat: '150.00', creditDeductedIncVat: '150.00', amountToPayIncVat: '0.00',
      creditDeductions: [{ creditNumber: 'KR-000002', originalInvoiceNumber: 'G-1', amountIncVat: '-150.00', rows: [{ rowReference: 'KR-000002-1', vatRate: '0.25', amountExVat: '-120.00', vatAmount: '-30.00' }] }] })
    // Nothing was charged on it, so there is nothing to give back.
    await expect(credit(await approve(target, targetHash))).rejects.toThrow('invoice_group_credit_nothing_charged')

    const last = await draft()
    const lastHash = await issue(last, 'G-5')
    expect(await invoiceRow(last)).toEqual({ status: 'issued', deducted: '100.00', to_pay: '150.00' })
    expect((await balance())[0]).toMatchObject({ remaining_inc_vat: '0.00' })
    // A credit of that invoice gives back what it charged: 150, not 250.
    const receipt = await credit(await approve(last, lastHash))
    expect(receipt).toMatchObject({ amountIncVat: '-150.00', remainingAmountIncVat: '0.00', originalStatus: 'credited' })
    expect(receipt.lines.map(line => line.amountIncVat)).toEqual(['-125.00', '-25.00'])
  })

  it('deducts the credit of a single invoice on one of its contracts, and never that of another contract', async () => {
    const own = await singleInvoice(20, contracts[1], true), other = await singleInvoice(30, otherContract, true)
    await creditSingle(own, 'single-own-1'); await creditSingle(other, 'single-other-1')
    const target = await draft()
    await issue(target, 'G-6')
    expect((await document(target)).creditDeductions.map((row: Json) => row.amountIncVat)).toEqual(['-25.00'])
  })

  it('has its credit deducted on a later single invoice of one of its contracts', async () => {
    const group = await draft()
    const groupHash = await issue(group, 'G-7')
    await deliver(group, groupHash)
    const note = await credit(await approve(group, groupHash))
    const target = await singleInvoice(400, contracts[0], false)
    const deductions = await service<Json[]>(`public.gridex_invoice_file_credit_deductions_v2($1,$2,'file_export')`, [companyA, target])
    expect(deductions).toMatchObject([{ creditNumber: note.creditNumber, originalInvoiceNumber: 'G-7' }])
    expect(await service(`public.gridex_invoice_file_credit_deductions_v2($1,$2,'file_export')`, [companyA, await singleInvoice(400, otherContract, false)])).not.toEqual(deductions)
  })

  it('is refused once the preliminary invoice is settled against the measured consumption', async () => {
    const source = readMigration('20261231998500_preliminary_invoice_reconciliation.sql')
    const cut = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)) + to.length)
    await db.exec('create schema if not exists gridex_consumption_estimates')
    await db.exec(cut('create function pg_temp.', '$patch$;') + cut('create function gridex_consumption_estimates.', '$body$;') + cut("select pg_temp.gridex_patch_v1('public.gridex_issue_group", ']);'))
    const invoice = await draft()
    const approval = await approve(invoice, await issue(invoice, 'G-SETTLED'))
    const [{ id: original }] = await rows<{ id: string }>('select billing_underlay_id id from gridex_invoice_groups.sources where invoice_id=$1 limit 1', [invoice])
    const pair = id(next += 1)
    const settle = (company: string) => fixture(async () => { await db.query('delete from public.billing_underlays where id=$1', [pair])
      await insert('public.billing_underlays', { id: pair, company_id: company, customer_id: customer, status: 'validated', underlay_year: 2026, underlay_month: 11, metadata: {},
        source_system: 'consumption_estimate_reconciliation', payload: { reconciliation_of: original } }) })
    await settle(companyA)
    await expect(credit(approval)).rejects.toThrow('invoice_group_credit_already_reconciled')
    await settle(companyB)
    // Past that check: an earlier credit covers this invoice, so there is nothing left to credit.
    await expect(credit(approval)).rejects.toThrow('invoice_group_credit_nothing_charged')
    await fixture(async () => { await db.query('delete from public.billing_underlays where id=$1', [pair]) })
  })

  it('leaves test invoices alone', async () => {
    const test = await draft({ environment: 'test' })
    const approvalInTest = await approve(test, await issue(test, 'T-1'))
    await expect(credit(approvalInTest)).rejects.toThrow('invoice_group_credit_request_missing')
    expect(await document(test)).not.toHaveProperty('creditDeductions')
  })

  it('keeps the new table and functions closed', async () => {
    const open = await rows<{ role: string }>(`select r role from unnest(array['anon','authenticated','service_role']) r where has_table_privilege(r,'gridex_invoice_groups.group_credit_note_lines','select')
      or (r<>'service_role' and has_function_privilege(r,'public.gridex_issue_group_invoice_credit_v1(uuid,uuid,uuid,text,uuid)','execute'))
      or has_function_privilege(r,'gridex_invoice_groups.deduct_credits_on_group_invoice_v1(uuid,uuid)','execute')`)
    expect(open).toEqual([])
  })
})

describe('the customer mail about a credit note', () => {
  it('gets its template and rule in every company, without touching what a company has saved', async () => {
    await fixture(() => insert('public.company_email_templates', { id: id(0xfff0), company_id: companyB, template_key: 'invoice.credit_note_issued', name: 'Egen', subject: 'Egen', body_html: 'Egen', body_text: 'Egen', language: 'sv', is_active: false,
      created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }))
    await db.exec(readMigration('20261231890600_credit_note_customer_email.sql'))
    const { template_key, name, subject, body_html, body_text } = CREDIT_NOTE_DEFAULT_EMAIL_TEMPLATES[0]
    const read = (company: string) => rows(`select template_key, name, subject, body_html, body_text, is_active from public.company_email_templates where company_id=$1 and template_key='invoice.credit_note_issued'`, [company])
    expect(await read(companyA)).toEqual([{ template_key, name, subject, body_html, body_text, is_active: true }])
    expect(await read(companyB)).toMatchObject([{ name: 'Egen', is_active: false }])
    expect(await rows(`select enabled from public.email_event_rules where event_key='invoice.credit_note_issued'`)).toEqual([{ enabled: true }, { enabled: true }])
  })
  it('is listed as missing until the note has a communication log, inside the company only', async () => {
    const list = (company: string) => service<Array<{ creditNoteId: string }>>(`public.gridex_list_credit_notes_without_customer_email_v1($1, now() - interval '1 day', now() + interval '1 minute')`, [company])
    const missing = await list(companyA)
    expect(missing.length).toBeGreaterThan(1)
    expect(await list(companyB)).toEqual([])
    await fixture(() => insert('public.communication_logs', { id: id(0xfff1), company_id: companyA, event_key: 'invoice.credit_note_issued', status: 'queued', channel: 'email', recipient_email: 'kund@example.test', metadata: { credit_note_id: missing[0].creditNoteId },
      created_at: '2026-11-01T00:00:00Z' }))
    expect((await list(companyA)).map(row => row.creditNoteId)).toEqual(missing.slice(1).map(row => row.creditNoteId))
    await expect(rows(`select public.gridex_list_credit_notes_without_customer_email_v1($1, now(), now())`, [companyA])).rejects.toThrow('credit_note_email_forbidden')
  })
})

describe('with a manual compensation at 0 % VAT and the whole invoice creditable (20261231998000, 20261231998100)', () => {
  const lines = [[{ label: 'Elhandel', ex: 100, vat: 25, rate: '0.25' }, { label: 'Avbrottsersättning', ex: -30, vat: 0, rate: '0' }], [{ label: 'Elhandel', ex: 60, vat: 15, rate: '0.25' }]]
  const notes = async (invoice: string) => ((await document(invoice)).creditDeductions ?? []) as Array<{ amountIncVat: string; rows: Json[] }>
  let first: string, second: string, secondHash: string
  beforeAll(async () => {
    for (const file of ['20261231891000_mixed_invoice_file_individual_rows_and_credit.sql', '20261231998000_credit_deduction_with_mixed_vat_signs.sql', '20261231998100_full_credit_of_invoice_with_deduction.sql']) await db.exec(readMigration(file))
    // Takes what earlier tests left to deduct, so that only this describe's credit notes remain.
    await issue(await draft({ lines: [[{ label: 'Elhandel', ex: 4000, vat: 1000, rate: '0.25' }], [{ label: 'Elhandel', ex: 60, vat: 15, rate: '0.25' }]] }), 'M-0')
  }, 60_000)

  it('shows the compensation on the document, credits it and deducts exactly the net on the next one', async () => {
    first = await draft({ lines })
    const hash = await issue(first, 'M-1')
    expect(await notes(first)).toEqual([])
    const shown = decodeFrozenGroupInvoiceDocument(await document(first))
    expect(shown).toMatchObject({ amountIncVat: '170.00' })
    expect(shown!.sites[0].pricing[1]).toMatchObject({ description: 'Avbrottsersättning', exVat: '-30.00', vat: '0.00', total: '-30.00' })
    await deliver(first, hash)
    const receipt = await credit(await approve(first, hash))
    expect(receipt).toMatchObject({ amountIncVat: '-170.00', remainingAmountIncVat: '0.00' })
    expect(receipt.lines[1]).toMatchObject({ label: 'Avbrottsersättning (anläggning 735999100000000000)', amountExVat: '30.00', vatAmount: '0.00' })
    second = await draft()
    secondHash = await issue(second, 'M-2')
    expect(await invoiceRow(second)).toMatchObject({ deducted: '170.00', to_pay: '80.00' })
    expect((await notes(second)).map(note => note.amountIncVat)).toEqual(['-170.00'])
    expect((await notes(second))[0].rows).toHaveLength(2)
  })

  it('credits the whole invoice although 170 kr was deducted on it: the customer paid 170 + 80 and gets 250 back, once', async () => {
    await deliver(second, secondHash)
    expect(await credit(await approve(second, secondHash))).toMatchObject({ amountIncVat: '-250.00', remainingAmountIncVat: '0.00' })
    const third = await draft({ lines: [[{ label: 'Elhandel', ex: 400, vat: 100, rate: '0.25' }], [{ label: 'Elhandel', ex: 60, vat: 15, rate: '0.25' }]] })
    await issue(third, 'M-3')
    expect((await notes(third)).map(note => note.amountIncVat)).toEqual(['-250.00'])
    const fourth = await draft()
    await issue(fourth, 'M-4')
    expect(await notes(fourth)).toEqual([])
  })
})
