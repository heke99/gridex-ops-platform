// Manual invoice lines (20261231965000): four eyes, fee support, one invoice per line, withdraw until approval, and the
// same stored lines for totals, issued invoice and credit note. Complete schema, commands run as service_role.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MANUAL_FEE_TYPES } from '@/lib/billing/manualInvoiceLines'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const id = (n: number) => `96500000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [A, B, privateCustomer, business, foreign, clerk, attester, both, outsider] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id)
const contractA = id(0x10), unsigned = id(0x11), contractBusiness = id(0x12), contractB = id(0x13)
const [association, contractAssociation, successor, samePoint, over] = [0x14, 0x15, 0x16, 0x17, 0x18].map(id)
const LATER = ['20261231980000_supply_contract_change.sql', '20261231890200_final_invoice_watch_and_invoice_deadline_tasks.sql', '20261231891300_contract_price_change_requires_notice.sql', '20261231996000_one_consumer_definition.sql', '20261231996100_manual_invoice_fee_types.sql', '20261231996200_manual_invoice_line_follows_customer.sql']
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

type Receipt = { lineId: string; status: string; existing: boolean; draftReopened?: boolean }
type New = Partial<{ company: string; customer: string; contract: string; actor: string; key: string; kind: string; text: string; amount: number; vat: number; reason: string | null; type: string | null; reference: string | null }>
const create = (o: New = {}) => service<Receipt>('public.gridex_create_manual_invoice_line_v2($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
  [o.company ?? A, o.customer ?? privateCustomer, o.contract ?? contractA, o.actor ?? clerk, o.key ?? id(next += 1), o.kind ?? 'deduction', o.text ?? 'Goodwill',
    o.amount ?? 100, o.vat ?? 0.25, o.reason === undefined ? 'Beslut i ärende' : o.reason, o.type ?? null, o.reference ?? null])
const decide = (line: string, actor = attester, decision = 'approved', reason: string | null = null, company = A, customer = privateCustomer) =>
  service<Receipt>('public.gridex_decide_manual_invoice_line_v1($1,$2,$3,$4,$5,$6)', [company, customer, line, actor, decision, reason])
const withdraw = (line: string, actor = clerk, reason: string | null = 'Fel belopp', company = A) =>
  service<Receipt>('public.gridex_withdraw_manual_invoice_line_v1($1,$2,$3,$4,$5)', [company, privateCustomer, line, actor, reason])
const include = (line: string) => service<Receipt>('public.gridex_include_manual_invoice_line_v1($1,$2,$3,$4)', [A, privateCustomer, line, clerk])
type Priced = { id: string; kind: string; description: string; amountExVat: number; vatRate: number }
const forPricing = (underlay: string, company = A) => service<Priced[]>('public.gridex_manual_invoice_lines_for_pricing_v1($1,$2)', [company, underlay])
const list = () => service<Json[]>('public.gridex_list_manual_invoice_lines_v1($1,$2)', [A, privateCustomer])
const shown = async (line: string) => (await list()).find(row => row.lineId === line)!
const status = async (line: string) => (await rows<{ s: string }>('select status s from gridex_invoice_groups.manual_invoice_lines where id=$1', [line]))[0].s
async function attested(o: New = {}) {
  const line = (await create(o)).lineId
  await decide(line, attester, 'approved', null, o.company ?? A, o.customer ?? privateCustomer)
  return line
}

async function underlay(o: { contract?: string; customer?: string; company?: string } = {}) {
  const key = id(next += 1)
  await fixture(() => insert('public.billing_underlays', { id: key, company_id: o.company ?? A, customer_id: o.customer ?? privateCustomer, customer_contract_id: o.contract ?? contractA,
    contract_id: o.contract ?? contractA, status: 'validated', readiness_status: 'ready', underlay_year: 2026, underlay_month: 11, payload: {}, energy_direction: 'consumption', settlement_type: 'invoice', created_at: '2026-12-01T00:00:00Z' }))
  return key
}
/** A priced run: 400 kr of energy and the manual lines, with VAT per rate as the price engine stores it. */
async function priced(under: string, manual: Priced[], o: { company?: string; customer?: string } = {}) {
  const run = id(next += 1), lines = [{ line_type: 'base_price', description: 'Elhandel', amount: 400, rate: 0.25, metadata: {} as Json },
    ...manual.map(line => ({ line_type: `manual_${line.kind}`, description: line.description, amount: line.amountExVat, rate: line.vatRate, metadata: { manual_invoice_line_id: line.id } }))]
  const ex = lines.reduce((sum, line) => sum + line.amount, 0), vat = lines.reduce((sum, line) => sum + line.amount * line.rate, 0)
  await fixture(async () => {
    await insert('public.pricing_runs', { id: run, company_id: o.company ?? A, billing_underlay_id: under, customer_id: o.customer ?? privateCustomer, status: 'success', total_ex_vat: ex, vat_amount: vat,
      total_inc_vat: ex + vat, metadata: {}, warnings: [], errors: [], created_at: '2026-12-01T00:00:00Z', billing_period_start: '2026-10-31T23:00:00Z', billing_period_end: '2026-11-30T23:00:00Z', energy_direction: 'consumption', settlement_type: 'invoice' })
    for (const [index, line] of lines.entries()) await insert('public.pricing_preview_lines', { id: id(next += 1), company_id: o.company ?? A, pricing_run_id: run, billing_underlay_id: under, line_type: line.line_type,
      description: line.description, quantity: 1, unit: 'st', unit_price_ex_vat: line.amount, amount_ex_vat: line.amount, vat_rate: line.rate, vat_amount: line.amount * line.rate,
      amount_inc_vat: line.amount * (1 + line.rate), sort_order: index, metadata: line.metadata, created_at: '2026-12-01T00:00:00Z' })
  })
  return { run, ex, vat }
}
const lock = (run: string, company = A) => service<Json>('public.gridex_lock_pricing_run($1,$2,$3)', [company, run, clerk])
async function draft(under: string, p: { run: string; ex: number; vat: number }) {
  const item = id(next += 1), invoice = id(next += 1)
  await fixture(async () => {
    const at = { created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }
    await insert('public.billing_export_run_items', { id: item, company_id: A, billing_export_run_id: id(next += 1), billing_underlay_id: under, customer_id: privateCustomer, blocker_reasons: [], status: 'ready', readiness_status: 'ready', export_status: 'not_queued', ...at })
    await insert('public.invoice_export_items', { id: item, company_id: A, customer_id: privateCustomer, customer_contract_id: contractA, export_run_id: id(next += 1), billing_underlay_id: under, billing_export_run_item_id: item,
      pricing_run_id: p.run, provider: 'file_export', environment: 'production', status: 'pending', attempt_count: 0, amount_ex_vat: p.ex, vat_amount: p.vat, amount_inc_vat: p.ex + p.vat, metadata: { approval: { status: 'pending_review' } }, ...at })
    await insert('public.customer_invoices', { id: invoice, company_id: A, customer_id: privateCustomer, customer_contract_id: contractA, billing_underlay_id: under, invoice_export_item_id: item, source_system: 'canonical_invoice_export',
      status: 'draft', invoice_reference: `R-${invoice.slice(-6)}`, partner_invoice_reference: `P-${invoice}`, currency: 'SEK', amount_ex_vat: p.ex, vat_amount: p.vat, amount_inc_vat: p.ex + p.vat, metadata: { approval: { status: 'pending_review' } }, ...at })
  })
  return { item, invoice }
}
const states = async (d: { item: string; invoice: string }, run: string) => (await rows(`select (select status from public.invoice_export_items where id=$1) item, (select status from public.customer_invoices where id=$2) invoice,
  (select status from public.pricing_runs where id=$3) run`, [d.item, d.invoice, run]))[0]
/** Withdraws every line left by an earlier test, so each test starts with an empty queue. */
async function clear() { await db.exec(`update gridex_invoice_groups.manual_invoice_lines set status='withdrawn', withdrawn_by='${clerk}', withdrawn_at=now() where status in ('pending','approved')`) }

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set check_function_bodies = on')
  for (const file of ['20261231280000_issue_single_invoice_lines_at_dispatch.sql', '20261231282000_capway_credit_note_deduction_on_next_invoice.sql', '20261231330000_capway_credit_partial_carry_forward.sql', '20261231331000_capway_credit_release_on_cancel.sql',
    '20261231332000_invoice_credit_deduction_amount_to_pay.sql', '20261231380000_credit_note_capped_at_amount_to_pay.sql', '20261231890500_credit_guards_run_as_owner.sql'])
    await db.exec(readMigration(file))
  await db.exec(readMigration('20261231965000_manual_invoice_lines.sql'))
  // The shared refund task is owned by 20261231995100; here only what the manual line sends to it.
  await db.exec(`create table public.fixture_refunds(source_type text, source_id uuid, amount numeric, reason text, primary key(source_type, source_id));
    create function gridex_invoice_groups.request_customer_refund_v1(p_company uuid, p_customer uuid, p_contract uuid, p_source_type text, p_source_id uuid, p_amount_inc_vat numeric, p_reason text, p_due_on date, p_actor uuid, p_invoice_ids uuid[] default '{}', p_credit_note_ids uuid[] default '{}')
    returns jsonb language sql as $$ insert into public.fixture_refunds values (p_source_type, p_source_id, p_amount_inc_vat, p_reason) returning '{}'::jsonb $$`)
  for (const file of LATER) await db.exec(readMigration(file))
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
  for (const [file, table] of [['20261001015945_ediel_process_journal_class_retention.sql', 'process_class_catalog'], ['20261001070000_ediel_finance_copy_class_retention.sql', 'finance_class_catalog'], ['20261001071000_ediel_invoice_file_copy_class_retention.sql', 'invoice_file_catalog']])
    await db.exec(new RegExp(`INSERT INTO gridex_ediel_retention\\.${table}\\s*(?:\\([^)]*\\)\\s*)?VALUES[\\s\\S]*?;`).exec(readMigration(file))![0])
  await db.exec(`create table public.fixture_permissions(actor uuid, company uuid, permission text); grant select on public.fixture_permissions to public;
    insert into public.fixture_permissions values ('${clerk}','${A}','billing_underlay.write'), ('${attester}','${A}','billing_adjustment.full_credit_decide'),
      ('${both}','${A}','billing_underlay.write'), ('${both}','${A}','billing_adjustment.full_credit_decide'), ('${outsider}','${B}','billing_underlay.write'), ('${outsider}','${B}','billing_adjustment.full_credit_decide');
    create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable as
      $$ select exists(select from public.fixture_permissions f where (f.actor,f.company,f.permission)=(p_actor_user_id,p_company_id,p_permission)) $$`)
  await fixture(async () => {
    for (const company of [A, B]) await insert('public.companies', { id: company, name: 'Testel', status: 'active', is_active: true, is_paused: false })
    for (const [key, company, type] of [[privateCustomer, A, 'private'], [business, A, 'business'], [foreign, B, 'private'], [association, A, 'association']]) await insert('public.customers', { id: key, company_id: company, customer_type: type, status: 'active', metadata: {} })
    for (const [key, company, customer, signed] of [[contractA, A, privateCustomer, '2026-01-02T10:00:00Z'], [unsigned, A, privateCustomer, null], [contractBusiness, A, business, '2026-01-02T10:00:00Z'], [contractB, B, foreign, '2026-01-02T10:00:00Z'], [contractAssociation, A, association, '2026-01-02T10:00:00Z']])
      await insert('public.customer_contracts', { id: key, company_id: company, customer_id: customer, status: 'active', contract_number: `AV-${String(key).slice(-2)}`, signed_at: signed, energy_direction: 'consumption' })
  })
}, 300_000)
afterAll(() => db?.close())

describe('adding a line', () => {
  it('needs the right in the company, a contract of that customer, a reason and exact money', async () => {
    await expect(create({ actor: attester })).rejects.toThrow('manual_invoice_line_forbidden')
    await expect(create({ actor: outsider })).rejects.toThrow('manual_invoice_line_forbidden')
    await expect(create({ contract: contractBusiness })).rejects.toThrow('manual_invoice_line_contract_missing')
    await expect(create({ company: B, actor: outsider })).rejects.toThrow('manual_invoice_line_contract_missing')
    await expect(create({ reason: ' ' })).rejects.toThrow('manual_invoice_line_reason_required')
    for (const bad of [{ amount: 0 }, { amount: -5 }, { amount: 1.005 }, { vat: 0.2 }, { kind: 'other' }, { text: ' ' }]) await expect(create(bad)).rejects.toThrow('manual_invoice_line_input_invalid')
  })

  it('takes a fee only with a type from the list, and the type decides the legal ground', async () => {
    const fee = { kind: 'fee', text: 'Byte av elmätare utöver avtalet', amount: 80, type: 'agreed_service' }
    for (const type of [null, 'invoice_fee', 'other']) await expect(create({ ...fee, type, reference: 'Avtalet punkt 7' })).rejects.toThrow('manual_invoice_line_fee_type_required')
    await expect(create({ kind: 'deduction', type: 'agreed_service' })).rejects.toThrow('manual_invoice_line_input_invalid')
    await expect(create({ ...fee, contract: unsigned, reference: 'Avtalet punkt 7' })).rejects.toThrow('manual_invoice_line_contract_unsigned')
    // The same rule for every customer: private, association and company.
    for (const [customer, contract] of [[privateCustomer, contractA], [association, contractAssociation], [business, contractBusiness]]) {
      await expect(create({ ...fee, customer, contract, reference: ' ' })).rejects.toThrow('manual_invoice_line_support_required')
      expect(await create({ ...fee, customer, contract, reference: 'Avtalet punkt 7' })).toMatchObject({ status: 'pending' })
    }
    for (const type of Object.keys(MANUAL_FEE_TYPES)) expect(await create({ kind: 'fee', text: 'Åtgärd', amount: 40, type, reference: 'Punkt 7' })).toMatchObject({ status: 'pending' })
    await clear()
  })

  it('fills in the law itself: disconnection costs follow the law for a consumer and the contract for an association', async () => {
    const fee = { kind: 'fee', text: 'Avgift för avisering om avbrott', amount: 150, type: 'disconnection' }
    expect(await shown((await create(fee)).lineId)).toMatchObject({ feeType: 'disconnection', supportKind: 'law', supportReference: expect.stringMatching(/^1(1 kap. 4 § ellagen|6 kap. 4 § elmarknadslagen)/) })
    await expect(create({ ...fee, customer: association, contract: contractAssociation })).rejects.toThrow('manual_invoice_line_support_required')
    expect(await shown((await create({ kind: 'fee', text: 'Inkassokrav', amount: 180, vat: 0, type: 'collection_demand' })).lineId)).toMatchObject({ supportKind: 'law', supportReference: expect.stringContaining('1981:739') })
    for (const [type, amount, vat] of [['payment_reminder', 60.01, 0], ['payment_reminder', 60, 0.25], ['collection_demand', 181, 0], ['payment_plan', 171, 0]] as const)
      await expect(create({ kind: 'fee', text: 'Åtgärd', type, amount, vat, reference: 'Punkt 7' })).rejects.toThrow('manual_invoice_line_fee_above_highest')
    await clear()
  })

  it.each(['Fakturaavgift', 'faktura-avgift', 'Aviavgift', 'Betalavgift', 'Betalningsavgift', 'Avgift för pappersfaktura', 'Autogiroavgift', 'Pappersfaktura', 'Faktura per post', 'Betalning med kort', 'Porto', 'Portokostnad',
    'Pappersavi', 'Avi per post', 'Betalsätt Swish', 'E-faktura', 'Fak tura', 'Kortavgift', 'Aviseringsavgift', 'Pappersutskick', 'Inbetalningskort'])('never takes the fee %s, whatever the type, and leaves compensation and deduction alone', async text => {
    await expect(create({ kind: 'fee', text, type: 'agreed_service', reference: 'Punkt 7', amount: 10 })).rejects.toThrow('manual_invoice_line_invoice_fee_forbidden')
    await expect(create({ kind: 'fee', text, type: 'agreed_service', reference: 'Punkt 7', amount: 10, customer: business, contract: contractBusiness })).rejects.toThrow('manual_invoice_line_invoice_fee_forbidden')
    for (const kind of ['compensation', 'deduction']) expect(await create({ kind, text })).toMatchObject({ status: 'pending' })
    await clear()
  })

  it.each(['Avgift för avisering om avbrott', 'Betalningspåminnelse', 'Påminnelse om utebliven betalning', 'Kravbrev', 'Amorteringsplan', 'Avläsning vid kort avbrott', 'Slutavräkning på begäran', 'Tariffavigelse'])('takes the lawful fee %s', async text => {
    expect(await create({ kind: 'fee', text, type: 'agreed_service', reference: 'Punkt 7', amount: 10 })).toMatchObject({ status: 'pending' })
    await clear()
  })

  it('has no way left to add a fee without a type', async () => {
    expect(await rows(`select 1 from pg_proc where proname='gridex_create_manual_invoice_line_v1'`)).toEqual([])
    await expect(fixture(() => insert('gridex_invoice_groups.manual_invoice_lines', { id: id(next += 1), company_id: A, customer_id: privateCustomer, customer_contract_id: contractA, request_key: id(next += 1), kind: 'fee', description: 'x', amount_ex_vat: 1, vat_rate: 0, reason: 'x', status: 'pending', created_by: clerk, created_by_label: 'x', created_at: '2026-12-01T00:00:00Z' }))).rejects.toThrow('manual_invoice_lines_fee')
  })

  it('gives one line for one form, however often it is sent', async () => {
    const key = id(next += 1), first = await create({ key })
    expect(await create({ key })).toEqual({ ...first, existing: true })
    await expect(create({ key, amount: 101 })).rejects.toThrow('manual_invoice_line_request_reused')
    await clear()
  })
})

describe('attesting', () => {
  it('takes another person with the finance right in the company', async () => {
    const own = (await create({ actor: both })).lineId
    await expect(decide(own, both)).rejects.toThrow('manual_invoice_line_four_eyes_required')
    await expect(decide(own, clerk)).rejects.toThrow('manual_invoice_line_forbidden')
    await expect(decide(own, outsider, 'approved', null, B)).rejects.toThrow('manual_invoice_line_missing')
    expect(await decide(own)).toMatchObject({ status: 'approved', existing: false })
    expect(await decide(own)).toMatchObject({ status: 'approved', existing: true })
    await expect(decide(own, attester, 'rejected', 'Nej')).rejects.toThrow('manual_invoice_line_state_changed')
    await expect(db.exec(`update gridex_invoice_groups.manual_invoice_lines set decided_by=created_by where id='${own}'`)).rejects.toThrow('manual_invoice_lines_four_eyes')
    await clear()
  })

  it('only gives attested lines of the same customer, contract and company to the price calculation', async () => {
    const waiting = await create(), rejected = (await create()).lineId, ready = await attested({ text: 'Goodwill', amount: 50 })
    await expect(decide(rejected, attester, 'rejected')).rejects.toThrow('manual_invoice_line_reason_required')
    await decide(rejected, attester, 'rejected', 'Fel kund')
    await attested({ customer: business, contract: contractBusiness })
    const under = await underlay()
    expect(await forPricing(under)).toEqual([{ id: ready, kind: 'deduction', description: 'Goodwill', amountExVat: -50, vatRate: 0.25 }])
    expect(await forPricing(under, B)).toEqual([])
    expect(await forPricing(await underlay({ contract: unsigned }))).toEqual([])
    expect(await status(waiting.lineId)).toBe('pending')
    await clear()
  })
})

describe('one invoice per line', () => {
  it('is taken into use when the price is locked, and a second invoice with the same line cannot be locked', async () => {
    const line = await attested(), first = await underlay(), second = await underlay()
    const one = await priced(first, await forPricing(first)), two = await priced(second, await forPricing(second))
    await lock(one.run)
    expect(await status(line)).toBe('applied')
    expect(await lock(one.run)).toMatchObject({ status: 'locked' })
    await expect(lock(two.run)).rejects.toThrow('manual_invoice_line_changed_recalculate')
    expect(await forPricing(second)).toEqual([])
  })

  it('refuses to lock a line that was withdrawn, changed, never attested or belongs to somebody else', async () => {
    const line = await attested(), under = await underlay(), [stored] = await forPricing(under)
    const changed = await priced(under, [{ ...stored, amountExVat: -99 }]), good = await priced(await underlay(), [stored])
    await expect(lock(changed.run)).rejects.toThrow('manual_invoice_line_changed_recalculate')
    await expect(lock((await priced(await underlay(), [stored, stored])).run)).rejects.toThrow('manual_invoice_line_changed_recalculate')
    await expect(lock((await priced(await underlay({ company: B, customer: foreign, contract: contractB }), [stored], { company: B, customer: foreign })).run, B)).rejects.toThrow('manual_invoice_line_changed_recalculate')
    await withdraw(line)
    await expect(lock(good.run)).rejects.toThrow('manual_invoice_line_changed_recalculate')
    const pending = await create()
    await expect(lock((await priced(await underlay(), [{ ...stored, id: pending.lineId, amountExVat: -100 }])).run)).rejects.toThrow('manual_invoice_line_changed_recalculate')
    await clear()
  })

  it('follows to the issued invoice row and to the credit note', async () => {
    await attested({ amount: 60, vat: 0 })
    const under = await underlay(), run = await priced(under, await forPricing(under))
    await lock(run.run)
    const d = await draft(under, run)
    await db.query(`update public.customer_invoices set status='issued', invoice_number='F-9001', issued_at=now() where id=$1`, [d.invoice])
    expect(await rows('select line_type, description, amount_ex_vat::float ex, vat_amount::float vat from public.customer_invoice_lines where invoice_id=$1 order by sort_order', [d.invoice])).toEqual([
      { line_type: 'base_price', description: 'Elhandel', ex: 400, vat: 100 }, { line_type: 'manual_deduction', description: 'Goodwill', ex: -60, vat: 0 }])
    await fixture(async () => { await db.query(`update public.invoice_export_items set status='sent' where id=$1`, [d.item]) })
    const credit = await service<{ amountIncVat: string; lines: Array<{ amountExVat: string }> }>(`public.gridex_issue_single_invoice_credit_v1($1,$2,$3,'manual-credit-1','Fel pris',null)`, [A, d.invoice, attester])
    expect(credit.amountIncVat).toBe('-440.00')
    expect(credit.lines.map(line => line.amountExVat).sort()).toEqual(['-400.00', '60.00'])
  })
})

describe('until the invoice is approved', () => {
  it('a line can be withdrawn from the draft: the draft and its price are taken back and one-time charges are charged again', async () => {
    const line = await attested(), under = await underlay(), run = await priced(under, await forPricing(under))
    await lock(run.run)
    await fixture(() => insert('public.contract_charge_ledger', { id: id(next += 1), company_id: A, customer_contract_id: contractA, component_key: 'start_fee', event_key: 'contract', pricing_run_id: run.run, amount_ex_vat: 100, metadata: {}, charged_at: '2026-12-01T00:00:00Z' }))
    const d = await draft(under, run)
    expect(await shown(line)).toMatchObject({ status: 'applied', withdrawable: true })
    await expect(withdraw(line, clerk, '')).rejects.toThrow('manual_invoice_line_reason_required')
    expect(await withdraw(line)).toMatchObject({ status: 'withdrawn', draftReopened: true })
    expect(await states(d, run.run)).toEqual({ item: 'cancelled', invoice: 'cancelled', run: 'superseded' })
    expect(await rows('select 1 from public.contract_charge_ledger where pricing_run_id=$1', [run.run])).toEqual([])
    expect(await forPricing(under)).toEqual([])
    // The invoice can be prepared again without the line.
    const again = await priced(under, [])
    await lock(again.run)
    expect(await withdraw(line)).toMatchObject({ existing: true, draftReopened: false })
    await expect(db.query('update public.pricing_runs set total_ex_vat=0 where id=$1', [again.run])).rejects.toThrow('Locked pricing runs are immutable')
  })

  it('an attested line can be taken into the draft that waits, and a line already there comes along', async () => {
    const early = await attested({ text: 'Tidig' }), under = await underlay(), run = await priced(under, await forPricing(under))
    await lock(run.run)
    const d = await draft(under, run), late = await attested({ text: 'Sen' })
    expect(await shown(late)).toMatchObject({ status: 'approved', draftAvailable: true })
    expect(await include(late)).toMatchObject({ draftReopened: true })
    expect(await states(d, run.run)).toEqual({ item: 'cancelled', invoice: 'cancelled', run: 'superseded' })
    expect((await forPricing(under)).map(line => line.id)).toEqual([early, late])
    await clear()
    await expect(include(await attested())).rejects.toThrow('manual_invoice_line_draft_missing')
    await clear()
  })

  it('an approved, sent or consolidated invoice is never touched', async () => {
    const line = await attested(), under = await underlay(), run = await priced(under, await forPricing(under))
    await lock(run.run)
    const d = await draft(under, run), before = await states(d, run.run)
    const refuse = async (set: string, undo: string) => {
      await fixture(async () => { await db.exec(set) })
      await expect(withdraw(line)).rejects.toThrow(/manual_invoice_line_(invoice_locked|group_invoice)/)
      expect(await shown(line)).toMatchObject({ withdrawable: false })
      await fixture(async () => { await db.exec(undo) })
      expect(await states(d, run.run)).toEqual(before)
    }
    const item = (set: string) => `update public.invoice_export_items set ${set} where id='${d.item}'`
    await refuse(item(`metadata='{"approval":{"status":"approved"}}'`), item(`metadata='{"approval":{"status":"pending_review"}}'`))
    await refuse(item(`status='sent'`), item(`status='pending'`))
    await refuse(item(`export_file_id='${id(0xfff)}'`), item('export_file_id=null'))
    await refuse(`insert into gridex_invoice_groups.sources(company_id, invoice_id, billing_underlay_id, snapshot) values ('${A}','${id(0xffe)}','${under}','{}')`, `delete from gridex_invoice_groups.sources where billing_underlay_id='${under}'`)
    await db.query(`update public.customer_invoices set status='issued', invoice_number='F-9002', issued_at=now() where id=$1`, [d.invoice])
    await expect(withdraw(line)).rejects.toThrow('manual_invoice_line_invoice_locked')
    expect(await shown(line)).toMatchObject({ withdrawable: false, invoiceNumber: 'F-9002' })
  })
})

describe('when the contract is replaced or ends', () => {
  const add = (key: string, value: Json) => fixture(() => insert('public.customer_contracts', { id: key, company_id: A, customer_id: privateCustomer, contract_number: `AV-${String(key).slice(-2)}`, signed_at: '2026-11-02T10:00:00Z', energy_direction: 'consumption', status: 'active', created_at: '2026-11-02T10:00:00Z', ...value }))
  const settle = (company = A) => service<number>('public.gridex_settle_left_manual_invoice_lines_v1($1,$2)', [company, '2026-12-15'])
  const setContract = (key: string, set: string) => fixture(async () => { await db.exec(`update public.customer_contracts set ${set} where id='${key}'`) })
  const period = (contract: string, end: string | null) => fixture(() => insert('public.customer_supply_periods', { id: id(next += 1), company_id: A, customer_id: privateCustomer, metering_point_id: id(0x900), contract_id: contract, start_date: '2026-01-01', actual_end_date: end, status: end ? 'ended' : 'active', source: 'manual', metadata: {}, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }))

  it('follows a completed contract change to the new contract, once, and never to another contract', async () => {
    await add(successor, {})
    const line = await attested(), next1 = await underlay({ contract: successor })
    expect(await forPricing(next1)).toEqual([])
    const run = await priced(next1, [{ id: line, kind: 'deduction', description: 'Goodwill', amountExVat: -100, vatRate: 0.25 }])
    await expect(lock(run.run)).rejects.toThrow('manual_invoice_line_changed_recalculate')
    await fixture(async () => { await insert('public.customer_supply_contract_changes', { id: id(next += 1), company_id: A, customer_id: privateCustomer, metering_point_id: id(1), supply_period_id: id(1), closed_period_id: id(1), old_contract_id: contractA, new_contract_id: successor,
      effective_on: '2026-11-01', status: 'applied', origin: 'staff', market_image: {}, previous_image: {}, applied_image: {}, applied_at: '2026-11-01T00:00:00Z', created_at: '2026-10-01T00:00:00Z' }) })
    expect((await forPricing(next1)).map(row => row.id)).toEqual([line])
    await lock(run.run)
    expect(await status(line)).toBe('applied')
    expect(await forPricing(await underlay())).toEqual([])
    const back = await attested({ contract: successor })
    expect(await forPricing(await underlay())).toEqual([])
    expect(await settle()).toBe(0)
    expect(await status(back)).toBe('approved')
    await clear()
  })

  it('pays out a deduction and gives staff a task for a fee when the final invoice is issued and nothing follows', async () => {
    const last = '2026-11-30'
    await add(over, { metering_point_id: id(0x900), created_at: '2026-01-01T00:00:00Z' })
    const deduction = await attested({ contract: over, amount: 5000 }), fee = await attested({ contract: over, kind: 'fee', text: 'Betalningspåminnelse', amount: 60, vat: 0, type: 'payment_reminder', reference: 'Punkt 7' })
    await period(over, '2026-12-01')
    expect(await settle()).toBe(0)
    await setContract(over, `status='terminated'`)
    // The contract is over, but its final invoice is not issued.
    expect(await settle()).toBe(0)
    const invoice = id(next += 1)
    await fixture(() => insert('public.customer_invoices', { id: invoice, company_id: A, customer_id: privateCustomer, customer_contract_id: over, invoice_reference: 'R-over', partner_invoice_reference: 'P-over', status: 'draft', period_start: '2026-11-01', period_end: last, currency: 'SEK', metadata: {}, created_at: '2026-12-02T00:00:00Z', updated_at: '2026-12-02T00:00:00Z' }))
    expect(await settle()).toBe(0)
    await fixture(async () => { await db.query(`update public.customer_invoices set status='issued' where id=$1`, [invoice]) })
    expect(await settle(B)).toBe(0)
    expect(await settle()).toBe(2)
    expect(await settle()).toBe(0)
    expect(await rows('select source_type, source_id, amount::float amount, reason from public.fixture_refunds')).toEqual([{ source_type: 'manual_invoice_line', source_id: deduction, amount: 6250, reason: 'Avdrag som inte rymdes på kundens sista faktura: Goodwill' }])
    expect(await shown(deduction)).toMatchObject({ status: 'refunded', withdrawable: false })
    expect((await forPricing(await underlay({ contract: over }))).map(row => row.id)).toEqual([fee])
    await expect(withdraw(deduction)).rejects.toThrow('manual_invoice_line')
    const tasks = () => rows(`select status, metadata->>'manual_invoice_line_id' line from public.customer_operation_tasks where task_type='manual_invoice_line_left'`)
    expect(await tasks()).toEqual([{ status: 'open', line: fee }])
    await withdraw(fee)
    expect(await tasks()).toEqual([{ status: 'done', line: fee }])
  })

  it('follows the customer to a newer signed contract for the same metering point instead of paying out', async () => {
    const line = await attested({ contract: over })
    await add(samePoint, { metering_point_id: id(0x900), created_at: '2026-12-01T00:00:00Z' })
    expect(await settle()).toBe(0)
    expect((await forPricing(await underlay({ contract: samePoint }))).map(row => row.id)).toEqual([line])
    expect(await forPricing(await underlay({ contract: contractBusiness, customer: business }))).toEqual([])
    await clear()
  })
})

it('writes who did what to the audit log and keeps the table closed', async () => {
  const line = await attested(), under = await underlay()
  await lock((await priced(under, await forPricing(under))).run)
  expect(await rows(`select action, actor_type, actor_user_id actor, new_status s from public.audit_logs where entity_id=$1 order by created_at`, [line])).toEqual([
    { action: 'invoice.manual_line_created', actor_type: 'user', actor: clerk, s: 'pending' }, { action: 'invoice.manual_line_approved', actor_type: 'user', actor: attester, s: 'approved' },
    { action: 'invoice.manual_line_applied', actor_type: 'system', actor: null, s: 'applied' }])
  for (const role of ['anon', 'authenticated', 'service_role']) {
    expect((await rows<{ p: boolean }>(`select has_table_privilege('${role}','gridex_invoice_groups.manual_invoice_lines','select,insert,update,delete') p`))[0].p).toBe(false)
    expect((await rows<{ p: boolean }>(`select bool_or(has_function_privilege('${role}', oid, 'execute')) p from pg_proc where proname like '%manual\\_invoice\\_line%' and pronamespace='public'::regnamespace`))[0].p).toBe(role === 'service_role')
  }
})
