// Omfakturering (20261224999100): a fully credited invoice gets a new basis for the same customer and period, the whole chain in
// the complete schema (PGlite) with the real engine, writer, pricing, price lock, credit and triggers, as service_role.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ rpc: null as unknown as (name: string, args: Record<string, unknown>) => Promise<unknown>, from: null as unknown as (table: string) => unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Record<string, unknown>) => io.rpc(name, args), from: (table: string) => io.from(table) } }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/billingGate', () => ({ evaluateBillingGate: () => ({ eligible: true, reasons: [] }) }))
vi.mock('@/lib/billing/historyRequest', () => ({ ensureHistoricalMeteringRequest: async () => 'draft_for_operator' }))
vi.mock('@/lib/customer-legal/preliminaryBilling', () => ({ trackPreliminaryBilling: async () => ({ warning: null }) }))
vi.mock('@/lib/billing/sourceBasis', async original => ({ ...await original<object>(),
  loadQualifiedBillingValues: async (_company: string, ids: string[]) => new Map((await rows<{ row: Row }>('select to_jsonb(n) as row from public.normalized_metering_values n where id = any($1)', [ids]))
    .map(({ row }) => [row.id, { ...row, quantity_kwh: String(row.quantity_kwh), billing_source_basis: { qualified: true, qualityEstablished: true, quality: null } }])) }))
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { calculatePricingPreviewForUnderlay } from '@/lib/pricing/engine'
import { rebillCreditedInvoice, recalculateUninvoicedUnderlay } from '@/lib/billing/invoiceRebill'
import { readInvoiceRebillLinks } from '@/lib/billing/invoiceRebillLinks'

const id = (n: number) => `99910000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [A, B, customer, point, site, supply, contract, snapshot, version, staff, invoiceId] = Array.from({ length: 11 }, (_, i) => id(i + 1))
const now = new Date(), monthOf = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)).toISOString().slice(0, 7)
const MONTH = monthOf(-1), CURRENT = monthOf(0), DELIVERY = `${monthOf(-3)}-01`
let db: PGlite
const rows = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
async function insert(table: string, value: Row) {
  const known = new Set((await rows<{ c: string }>(`select attname as c from pg_attribute where attrelid = $1::regclass and attnum > 0`, [table])).map(({ c }) => c))
  const columns = Object.keys(value).filter(key => known.has(key) || !/_at$/.test(key)).map(key => `"${key}"`).join(',')
  await db.query(`insert into ${table}(${columns}) select ${columns} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(value)])
}
async function fixture(run: () => Promise<unknown>) {
  await db.exec('set session_replication_role = replica')
  try { await run() } finally { await db.exec('set session_replication_role = origin') }
}

function query(table: string, inTurn: <T>(run: () => Promise<T>) => Promise<T>) {
  const where: string[] = [], params: unknown[] = []
  let order: string[] = [], limit = '', offset = ''
  const column = (name: string) => name.includes('->') ? name.replace(/(->>?)([a-z_]+)/g, "$1'$2'") : `"${name}"`
  const add = (sql: string, ...values: unknown[]) => { where.push(sql.replace(/\?/g, () => { params.push(values.shift()); return `$${params.length}` })) }
  const run = () => inTurn(async () => !(await rows('select to_regclass($1) as t', [`public.${table}`]))[0].t ? [] : (await rows<{ row: Row }>(`select to_jsonb(t)${aliases.map(([name, path]) => ` || jsonb_build_object('${name}', ${path})`).join('')} as row from public.${table} t ${where.length ? `where ${where.join(' and ')}` : ''} ${order.length ? `order by ${order.join(',')}` : ''} ${limit} ${offset}`, params)).map(({ row }) => row))
  const chain: Record<string, unknown> = {}
  let aliases: Array<[string, string]> = []
  chain.select = (columns = '') => { aliases = [...String(columns).matchAll(/([a-z_]+):([a-z_]+->>[a-z_]+)/g)].map(([, name, path]) => [name, column(path)]); return chain }
  chain.order = (name: string, options?: { ascending?: boolean; nullsFirst?: boolean }) => { order = [...order, `${column(name)} ${options?.ascending === false ? 'desc' : 'asc'} ${options?.nullsFirst ? 'nulls first' : ''}`]; return chain }
  chain.limit = (n: number) => { limit = `limit ${n}`; return chain }
  chain.range = (from: number, to: number) => { limit = `limit ${to - from + 1}`; offset = `offset ${from}`; return chain }
  for (const [method, operator] of Object.entries({ eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' })) chain[method] = (name: string, value: unknown) => { add(`${column(name)} ${operator} ?`, value); return chain }
  chain.in = (name: string, values: unknown[]) => { add(`(${column(name)})::text = any(?)`, values.map(String)); return chain }
  chain.is = (name: string, value: unknown) => { where.push(`${column(name)} is ${value === null ? 'null' : String(value)}`); return chain }
  chain.not = (name: string, operator: string, value: unknown) => { if (operator === 'is' && value === null) where.push(`${column(name)} is not null`); else throw new Error(`not ${operator}`); return chain }
  chain.or = (expression: string) => { // The history cursor; month bounds are not needed for one contract.
    const cursor = /^period_start\.gt\.([^,]+),and\(period_start\.eq\.[^,]+,id\.gt\.([^)]+)\)$/.exec(expression)
    if (cursor) add('(period_start, id) > (?::timestamptz, ?::uuid)', cursor[1], cursor[2])
    const open = /^([a-z_]+)\.is\.null,\1\.gte\.([0-9-]+)$/.exec(expression)
    if (open) add(`(${open[1]} is null or ${open[1]} >= ?::date)`, open[2])
    return chain
  }
  chain.maybeSingle = async () => ({ data: (await run())[0] ?? null, error: null })
  chain.single = chain.maybeSingle
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => run().then(data => ({ data, error: null })).then(resolve, reject)
  return chain
}

async function rpc<T>(name: string, args: Row): Promise<T> {
  const keys = Object.keys(args)
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role`)
  try {
    return (await rows<{ r: T }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(', ')}) r`, Object.values(args)))[0].r
  } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}

const CREDITS = ['20261224282000_capway_credit_note_deduction_on_next_invoice.sql', '20261224330000_capway_credit_partial_carry_forward.sql', '20261224331000_capway_credit_release_on_cancel.sql',
  '20261224332000_invoice_credit_deduction_amount_to_pay.sql', '20261224380000_credit_note_capped_at_amount_to_pay.sql', '20261224381000_customer_credit_balance_read.sql', '20261224641000_invoice_file_credit_deduction.sql',
  '20261224660000_credit_deduction_all_delivery_paths.sql', '20261224690000_manual_credit_deduction_approval.sql', '20261224890300_consolidated_invoice_legal_information.sql',
  '20261224890400_single_credit_note_preview_and_read.sql', '20261224890500_credit_guards_run_as_owner.sql', '20261224890700_group_invoice_credit_notes.sql']
// The supply contract change and the takeover of a facility, which the last two build on.
const LATER = ['20261224980000_supply_contract_change.sql', '20261224995100_customer_refunds.sql', '20261224995200_credit_follows_customer_to_next_invoice.sql', '20261224995300_contract_without_metering_point_follows_site.sql', '20261224990100_facility_takeover_after_previous_customer.sql',
  '20261224998400_invoices_after_facility_takeover.sql', '20261224998500_preliminary_invoice_reconciliation.sql', '20261224998600_invoice_file_delivery_issues_invoices.sql',
  '20261224999100_invoice_rebill_after_full_credit.sql']

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set check_function_bodies = on')
  // As on the platform: the retention objects have their own owner. The schema export does not carry it.
  await db.exec(`alter schema gridex_ediel_retention owner to gridex_ediel_retention_owner;
    alter function gridex_ediel_retention.finance_guard_v1_2a0dd5ac4e9330f1c07d8aae314f6f3b() owner to gridex_ediel_retention_owner;`)
  await db.exec(/CREATE TABLE public\.customer_withdrawal_settlements \([\s\S]*?\n\);/.exec(readMigration('20261224982000_withdrawal_after_supply_start.sql'))![0])
  for (const file of ['20261224340000_store_preliminary_reconciliation_pair.sql', '20261224640000_meter_value_billed_once.sql', '20261224890200_final_invoice_watch_and_invoice_deadline_tasks.sql', ...CREDITS, '20261224892000_estimated_consumption_invoicing.sql', '20261224965000_manual_invoice_lines.sql', ...LATER]) await db.exec(readMigration(file))
  await db.exec(/create function gridex_billing_source\.underlay_is_fully_credited_v1[\s\S]*?\$body\$;/.exec(readMigration('20261224999410_terms_change_price_after_full_credit.sql'))![0])
  // Only the functions that are installed here are amended; the full chain is replayed in the journeys.
  await db.exec(readMigration('20261224999990_replaced_and_rebilled_underlays_together.sql')
    .replace('    definition := pg_get_functiondef(', '    CONTINUE WHEN to_regprocedure(edit[1]) IS NULL;\n    definition := pg_get_functiondef('))
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
  for (const [file, table] of [['20261001070000_ediel_finance_copy_class_retention.sql', 'finance_class_catalog'], ['20261001071000_ediel_invoice_file_copy_class_retention.sql', 'invoice_file_catalog']]) {
    await db.exec(new RegExp(`INSERT INTO gridex_ediel_retention\\.${table} VALUES[\\s\\S]*?;`).exec(readMigration(file))![0])
  }
  await db.exec(`create or replace function private.gridex_normalize_fixed_area_snapshot_v1(jsonb) returns jsonb language sql immutable as $$select $1$$;
    create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable as
      $$ select p_actor_user_id='${staff}' and p_company_id='${A}' and p_permission in ('billing_underlay.export','billing_adjustment.full_credit_decide') $$;`)
  for (const [name, body] of [['billing_supply_basis_v1', `select '{"qualified":true}'::jsonb`]] as const) await replace('gridex_received_sources', name, body)
  await replace('gridex_billing_source', 'basis_v1', `select jsonb_build_object('id', $2, 'qualified', true, 'quality', null, 'qualityEstablished', true)`)
  await replace('gridex_billing_source', 'bases_v1', `select jsonb_agg(jsonb_build_object('id', id, 'qualified', true, 'quality', null, 'qualityEstablished', true) order by ord) from unnest($2) with ordinality u(id, ord)`)
  await replace('gridex_billing_source', 'basis_entry_v1', 'select $1')
  // One connection: a read in parallel with a command must not run in the command's role.
  let turn: Promise<unknown> = Promise.resolve()
  const inTurn = <T,>(run: () => Promise<T>) => { const next = turn.then(run); turn = next.catch(() => undefined); return next }
  io.from = table => query(table, inTurn)
  io.rpc = async (name, args) => {
    if (name === 'gridex_read_effective_contract_price_timeline_v1') return { data: { kind: 'legacy' }, error: null }
    try { return { data: await inTurn(() => rpc(name, args)), error: null } } catch (error) {
      const { code, message, detail } = error as { code?: string; message: string; detail?: string }
      return { data: null, error: { code, message, details: detail } }
    }
  }
  // Fixture rows carry only what the chain reads; the tables that the migration writes keep every constraint.
  for (const { sql } of await rows<{ sql: string }>(`select format('alter table %s alter column %I drop not null', a.attrelid::regclass, a.attname) as sql from pg_attribute a
    where a.attrelid = any(array['price_plan_versions','customer_contracts','contract_price_snapshots','customer_supply_periods','customer_sites','metering_points','normalized_metering_values','customer_invoices','customer_invoice_lines','billing_period_locks']::regclass[])
      and a.attnum > 0 and a.attnotnull and a.attname <> 'id'`)) await db.exec(sql)
  const stamps = { created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }
  const priceSnapshot = { pricing_model: 'fixed', contract_type: 'fixed', interval_resolution: 'monthly', vat_rate: 0.25, price_area: 'SE3', energy_direction: 'consumption', fixed_price_ore_per_kwh: 100,
    base_price_components_snapshot: [{ source_type: 'fixed', label: 'Fast pris', weight_percent: 100, fixed_price_sek_per_kwh: 1, price_area: 'SE3' }],
    price_components_snapshot: [{ name: 'Månadsavgift', component_code: 'monthly_fee', component_type: 'fixed_monthly_fee', calculation_type: 'fixed_monthly', unit: 'sek_month', amount: 40, status: 'active', vat_applicable: true }] }
  await fixture(async () => {
    for (const company of [A, B]) await insert('public.companies', { id: company, name: 'Testel', status: 'active', is_active: true, metadata: {} })
    await insert('public.customers', { id: customer, company_id: A, customer_type: 'private', full_name: 'Test Testkund', status: 'active', metadata: {} })
    await insert('public.customer_sites', { id: site, company_id: A, customer_id: customer, facility_id: '735999000000000001', ...stamps })
    await insert('public.metering_points', { id: point, company_id: A, customer_id: customer, ediel_metering_point_id: '735999000000000001', site_id: site, customer_site_id: site, estimated_annual_consumption_kwh: 12000, price_area_code: 'SE3', ...stamps })
    await insert('public.price_plan_versions', { id: version, company_id: A, status: 'published', locked_at: '2026-01-01T00:00:00Z', content_sha256: 'a'.repeat(64), snapshot_json: priceSnapshot, ...stamps })
    await insert('public.customer_contracts', { id: contract, company_id: A, customer_id: customer, metering_point_id: point, site_id: site, customer_site_id: site, status: 'active', contract_name: 'Avtal', contract_number: 'AV-1', contract_type: 'fixed',
      starts_at: DELIVERY, actual_start_date: DELIVERY, price_area_used: 'SE3', fixed_price_ore_per_kwh: 100, monthly_fee_sek: 40, vat_rate: 0.25, energy_direction: 'consumption', price_plan_version_id: version, contract_price_snapshot_id: snapshot, metadata: {}, ...stamps })
    await insert('public.contract_price_snapshots', { id: snapshot, company_id: A, contract_id: contract, customer_id: customer, price_plan_version_id: version, pricing_model: 'fixed', snapshot_json: priceSnapshot,
      base_price_components_snapshot: priceSnapshot.base_price_components_snapshot, price_components_snapshot: priceSnapshot.price_components_snapshot, valid_from: DELIVERY, source: 'signature_prepare', snapshot_hash: 'a'.repeat(64), ...stamps })
    await insert('public.customer_supply_periods', { id: supply, company_id: A, customer_id: customer, metering_point_id: point, contract_id: contract, status: 'active', start_date: DELIVERY, source: 'manual', ...stamps })
  })
}, 300_000)
afterAll(() => db?.close())

/** The stub keeps the real argument list, so every caller still resolves it. */
async function replace(schema: string, name: string, body: string) {
  const [{ args, returns }] = await rows<{ args: string; returns: string }>(`select pg_get_function_arguments(p.oid) args, pg_get_function_result(p.oid) returns from pg_proc p where p.pronamespace = $1::regnamespace and p.proname = $2`, [schema, name])
  await db.exec(`create or replace function ${schema}.${name}(${args}) returns ${returns} language sql as $$${body}$$`)
}

beforeEach(async () => {
  await fixture(() => db.exec(`delete from public.pricing_preview_lines; delete from public.pricing_runs; delete from public.customer_invoice_lines; delete from public.customer_invoices; delete from gridex_billing_source.billed_meter_values;
    delete from gridex_billing_source.underlay_bindings; delete from public.billing_underlay_items; delete from public.billing_underlay_events; delete from public.billing_underlays; delete from public.normalized_metering_values;
    delete from public.billing_period_locks; delete from gridex_billing_source.underlay_rebill_parts; delete from gridex_billing_source.underlay_rebills; delete from gridex_invoice_groups.single_credit_note_lines; delete from gridex_invoice_groups.single_credit_events; delete from gridex_invoice_groups.single_credit_notes; delete from gridex_invoice_groups.sources; delete from gridex_invoice_groups.manual_invoice_lines; delete from public.contract_charge_ledger;
    delete from public.contract_price_snapshots where id<>'${snapshot}'; update public.contract_price_snapshots set valid_to=null; update public.metering_points set customer_id='${customer}' where id='${point}'; delete from public.price_period_locks; delete from gridex_consumption_estimates.intervals; delete from gridex_consumption_estimates.approvals; delete from public.audit_logs;`))
})

const bill = (month = MONTH) => generateBillingUnderlaysForMonth({ companyId: A, billingMonth: month, customerId: customer, meteringPointId: point, createdBy: staff })
/** Hourly meter values of `kwh` each for the first `hours` hours of the period (all when omitted). */
const meter = (period: { start: string; end: string }, kwh: number) => fixture(() => db.query(`insert into public.normalized_metering_values(id, company_id, customer_id, metering_point_id, supply_period_id, period_start, period_end, quantity_kwh, unit, direction,
    revision_status, billing_status, billing_gate_status, billing_gate_snapshot, price_area, revision_number, source_message_id, source_metering_value_id, status)
  select gen_random_uuid(), $1, $2, $3, $4, h, h + interval '1 hour', $5, 'kWh', 'consumption', 'current', 'billable', 'eligible', '{"status":"eligible"}', 'SE3', 1, gen_random_uuid(), gen_random_uuid(), 'valid'
    from generate_series($6::timestamptz, $7::timestamptz - interval '1 hour', interval '1 hour') g(h)`,
[A, customer, point, supply, kwh, period.start, period.end]))
const underlays = () => rows<Row & { id: string; payload: Record<string, Row> }>('select * from public.billing_underlays order by underlay_year, underlay_month, energy_direction')
const price = (underlay: string) => calculatePricingPreviewForUnderlay({ companyId: A, billingUnderlayId: underlay, persist: true })
const lock = (run: string) => rpc('gridex_lock_pricing_run', { p_company_id: A, p_pricing_run_id: run, p_actor_user_id: staff })
/** The invoice of the underlay is issued, with the month locked or still open. */
async function invoiced(underlayId: string, priced: Awaited<ReturnType<typeof price>>, locked: boolean) {
  await fixture(async () => {
    await insert('public.customer_invoices', { id: invoiceId, company_id: A, customer_id: customer, billing_underlay_id: underlayId, invoice_number: 'F-1', invoice_reference: 'R-1', partner_invoice_reference: 'P-1', status: 'sent', currency: 'SEK', amount_ex_vat: priced.totalExVat, vat_amount: priced.vatAmount,
      amount_inc_vat: priced.totalIncVat, source_system: 'canonical_invoice_export', issued_at: now.toISOString(), metadata: {}, created_at: now.toISOString(), updated_at: now.toISOString() })
    for (const [i, line] of priced.lines.entries()) await insert('public.customer_invoice_lines', { id: id(100 + i), company_id: A, invoice_id: invoiceId, customer_id: customer, line_type: line.lineType, description: line.description, quantity: line.quantity, unit: line.unit,
      unit_price: line.unitPriceExVat, amount_ex_vat: line.amountExVat, vat_rate: line.vatRate, vat_amount: line.vatAmount, amount_inc_vat: line.amountIncVat, sort_order: i, metadata: {}, created_at: now.toISOString() })
    if (locked) await insert('public.billing_period_locks', { id: id(90), company_id: A, billing_year: Number(MONTH.slice(0, 4)), billing_month: Number(MONTH.slice(5)), status: 'locked', created_at: now.toISOString(), updated_at: now.toISOString() })
  })
}


const CREDIT_REASON = 'Fel pris på fakturan.'
let key = 0
const start = () => rows<{ s: string; e: string }>(`select ($1||'-01')::timestamp at time zone 'Europe/Stockholm' s, (($1||'-01')::timestamp + interval '1 month') at time zone 'Europe/Stockholm' e`, [MONTH])
/** The month is metered with `kwh` each hour, billed at the price in force, and price-locked. */
async function billedMonth(kwh = 1) {
  const [{ s, e }] = await start()
  await meter({ start: s, end: e }, kwh)
  expect(await bill()).toMatchObject({ readyForPricing: 1, needsReview: 0 })
  const [underlay] = await underlays()
  const priced = await price(underlay.id)
  expect(priced).toMatchObject({ status: 'success', errors: [] })
  await lock(priced.pricingRunId!)
  return { underlay, priced }
}
const credit = (invoice = invoiceId, lines: Row[] | null = null) => rpc<Row>('gridex_issue_single_invoice_credit_v1', { p_company_id: A, p_original_invoice_id: invoice, p_actor_user_id: staff, p_reason: CREDIT_REASON, p_idempotency_key: `credit-key-${key += 1}`, p_lines: lines ? JSON.stringify(lines) : null })
const rebill = (over: Partial<Parameters<typeof rebillCreditedInvoice>[0]> = {}) => rebillCreditedInvoice({ companyId: A, actorUserId: staff, invoiceId, requestKey: `rebill-key-${key += 1}`, reason: 'Priset var fel.', ...over })
/** The same product at half the price from the month's first day. */
const lowerPrice = () => fixture(async () => {
  const [{ j }] = await rows<{ j: Row & { base_price_components_snapshot: Row[] } }>('select snapshot_json j from public.contract_price_snapshots where id=$1', [snapshot])
  const lower = { ...j, fixed_price_ore_per_kwh: 50, base_price_components_snapshot: j.base_price_components_snapshot.map(part => ({ ...part, fixed_price_sek_per_kwh: 0.5 })) }
  await db.query(`update public.contract_price_snapshots set valid_to = ($1||'-01')::date - 1`, [MONTH])
  await insert('public.contract_price_snapshots', { ...(await rows<{ row: Row }>('select to_jsonb(s) as row from public.contract_price_snapshots s where id=$1', [snapshot]))[0].row, id: id(60), valid_from: `${MONTH}-01`, valid_to: null,
    snapshot_json: lower, base_price_components_snapshot: lower.base_price_components_snapshot })
})

describe('a portfolio contract', () => {
  const portfolio = id(70), settlement = id(71)
  it('is invoiced again with the settled price of the delivery month', async () => {
    const method = { portfolio_method: { pricing_model: 'portfolio_monthly_settlement', portfolio_id: portfolio } }
    const change = (json: Row, base: Row[], type: string, model: string) => fixture(async () => {
      await db.query(`update public.price_plan_versions set snapshot_json=$2::jsonb where id=$1`, [version, JSON.stringify(json)])
      await db.query(`update public.contract_price_snapshots set snapshot_json=$2::jsonb, base_price_components_snapshot=$3::jsonb, pricing_model=$4 where id=$1`, [snapshot, JSON.stringify(json), JSON.stringify(base), model])
      await db.query(`update public.customer_contracts set contract_type=$2 where id=$1`, [contract, type])
    })
    const [{ j: fixed }] = await rows<{ j: Row & { base_price_components_snapshot: Row[] } }>('select snapshot_json j from public.contract_price_snapshots where id=$1', [snapshot])
    const base = [{ source_type: 'portfolio', label: 'Portföljpris', weight_percent: 100, price_area: 'SE3' }]
    await change({ ...fixed, ...method, pricing_model: 'portfolio', contract_type: 'portfolio', fixed_price_ore_per_kwh: null, base_price_components_snapshot: base }, base, 'portfolio', 'portfolio')
    try {
      await fixture(async () => {
        await db.query(`insert into auth.users(id) values ($1) on conflict do nothing`, [staff])
        await insert('public.portfolios', { id: portfolio, company_id: A, code: 'P1', name: 'Portfölj', status: 'active', metadata: {}, created_at: now.toISOString(), updated_at: now.toISOString() })
        await insert('public.portfolio_monthly_settlements', { id: settlement, company_id: A, portfolio_id: portfolio, price_area_code: 'SE3', delivery_month: `${MONTH}-01`, price_plan_version_id: version, revision_no: 1, is_current: true, status: 'locked', source: 'manual',
          hedging_result_sek: 0, balancing_cost_sek: 0, other_allowed_cost_sek: 0, portfolio_price_ore_per_kwh: 80, vat_included: false, management_fee_ore_per_kwh: 0, calculation_base: 'portfolio_cost', vat_rate: 0.25, currency: 'SEK', settlement_timing: 'after_month_close',
          calculation_snapshot: {}, calculation_snapshot_sha256: 'a'.repeat(64), created_by: staff, locked_by: staff, locked_at: now.toISOString(), created_at: now.toISOString(), updated_at: now.toISOString() })
      })
      const { underlay, priced } = await billedMonth()
      const energy = (result: typeof priced) => result.lines.find(line => /portfölj/i.test(line.description))
      expect(energy(priced)).toMatchObject({ unitPriceExVat: 0.8 })
      await invoiced(underlay.id, priced, false)
      await credit()
      await rebill()
      const next = (await underlays()).find(row => row.id !== underlay.id)!
      expect(next).toMatchObject({ underlay_year: Number(CURRENT.slice(0, 4)), underlay_month: Number(CURRENT.slice(5)), payload: { rebilled_month: MONTH } })
      const again = await price(next.id)
      expect(again).toMatchObject({ status: 'success', errors: [] })
      expect(energy(again)).toMatchObject({ unitPriceExVat: 0.8 })
      expect(again.totalIncVat).toBe(priced.totalIncVat)
      await lock(again.pricingRunId!)
      expect(await rows('select status from public.pricing_runs where id=$1', [again.pricingRunId])).toEqual([{ status: 'locked' }])
      // The unused command that would write the settlement on a basis refuses every generated basis, an ordinary one too.
      await expect(rpc('gridex_bind_locked_portfolio_settlement_to_underlay', { p_company_id: A, p_billing_underlay_id: underlay.id, p_portfolio_monthly_settlement_id: settlement, p_actor_user_id: staff, p_idempotency_key: 'bind-ordinary' })).rejects.toThrow('billing_source_finalized_underlay_immutable')
    } finally { await change(fixed, fixed.base_price_components_snapshot, 'fixed', 'fixed'); await fixture(() => db.exec('delete from public.portfolio_monthly_settlements; delete from public.portfolios')) }
  }, 60_000)
})

describe('a fully credited invoice is invoiced again', () => {
  it('gets the right price, once, with the old invoice and basis untouched', async () => {
    const { underlay, priced } = await billedMonth()
    await invoiced(underlay.id, priced, true)
    const evidence = () => rows(`select (select to_jsonb(u) - array['invoice_readiness_status','invoice_export_locked_at','updated_at','invoice_export_run_id'] from public.billing_underlays u where id=$1) u,
      (select to_jsonb(b) from gridex_billing_source.underlay_bindings b where underlay_id=$1) b, (select count(*)::int from public.billing_underlay_items where billing_underlay_id=$1) i,
      (select to_jsonb(c) - array['status','updated_at','updated_by'] from public.customer_invoices c where id=$2) c, (select jsonb_agg(to_jsonb(l) order by l.id) from public.pricing_preview_lines l where pricing_run_id=$3) l`, [underlay.id, invoiceId, priced.pricingRunId])
    const before = await evidence()
    await lowerPrice()
    // Never without a full credit.
    await expect(rebill()).rejects.toThrow('inte helt krediterad')
    await credit(invoiceId, [{ line_id: id(100), amount_ex_vat: '10.00' }])
    await expect(rebill()).rejects.toThrow('inte helt krediterad')
    await credit()

    const request = { requestKey: 'rebill-request-1' }
    // A customer who has left gets the credit deducted on the new invoice, which is what remains to come.
    const upcoming = () => rows('select gridex_invoice_groups.customer_has_upcoming_invoice_v1($1,$2) u', [A, customer])
    await fixture(() => db.exec(`update public.customer_contracts set status='terminated'`))
    expect(await upcoming()).toEqual([{ u: false }])
    await fixture(() => db.exec(`update public.customer_contracts set status='active'`))
    const receipt = await rebill(request)
    await fixture(() => db.exec(`update public.customer_contracts set status='terminated'`))
    expect(await upcoming()).toEqual([{ u: true }])
    await fixture(() => db.exec(`update public.customer_contracts set status='active'`))
    expect(receipt).toMatchObject({ existing: false, underlays: [{ originalUnderlayId: underlay.id }] })
    expect(await rebill(request)).toEqual({ ...receipt, existing: true })
    await expect(rebill()).rejects.toThrow('redan ersatt')
    expect(await evidence()).toEqual(before)

    const next = (await underlays()).find(row => row.id === receipt.underlays[0].underlayId)!
    expect(next).toMatchObject({ customer_id: customer, metering_point_id: point, billing_period_start: underlay.billing_period_start, billing_period_end: underlay.billing_period_end, total_kwh: underlay.total_kwh })
    expect(next.payload).toMatchObject({ rebill_of: underlay.id, rebilled_month: MONTH, replaces_invoice_number: 'F-1' })
    expect(receipt.underlays[0].month).toBe(CURRENT) // MONTH is locked
    expect(await rows('select distinct underlay_id from gridex_billing_source.billed_meter_values')).toEqual([{ underlay_id: next.id }])

    const again = await price(next.id)
    expect(again).toMatchObject({ status: 'success', errors: [] })
    const energy = (lines: typeof again.lines) => lines.filter(line => line.unit === 'kWh').reduce((sum, line) => sum + line.amountExVat, 0)
    expect(energy(again.lines)).toBeCloseTo(energy(priced.lines) / 2, 2)
    expect(again.lines.filter(line => line.amountExVat === 40)).toHaveLength(1)
    expect(again.lines.at(-1)).toMatchObject({ description: 'Fakturan ersätter faktura F-1, som har krediterats', amountExVat: 0, amountIncVat: 0 })
    await lock(again.pricingRunId!)

    // The old basis can never become an invoice again, whichever way.
    const old = await price(underlay.id).catch(() => null)
    if (old?.pricingRunId && old.pricingRunId !== priced.pricingRunId) await expect(lock(old.pricingRunId)).rejects.toThrow('invoice_rebill_source_replaced')
    await expect(insert('public.customer_invoices', { id: id(71), company_id: A, customer_id: customer, billing_underlay_id: underlay.id, partner_invoice_reference: 'P-71', status: 'draft', source_system: 'canonical_invoice_export', currency: 'SEK', metadata: {}, created_at: now.toISOString(), updated_at: now.toISOString() })).rejects.toThrow('invoice_rebill_source_replaced')
    for (const sql of ['delete from gridex_billing_source.underlay_rebills', 'update gridex_billing_source.underlay_rebill_parts set company_id=company_id', 'delete from gridex_billing_source.billed_meter_values']) await expect(db.exec(sql), sql).rejects.toThrow(/invoice_rebill_is_unchangeable|billed_meter_values_immutable/)

    // The customer paid F-1: the whole credit is open for the new invoice, which is what the customer really owes.
    await fixture(() => insert('public.customer_invoices', { id: id(72), company_id: A, customer_id: customer, billing_underlay_id: next.id, invoice_number: 'F-2', partner_invoice_reference: 'P-2', status: 'sent', currency: 'SEK', amount_ex_vat: again.totalExVat, vat_amount: again.vatAmount, amount_inc_vat: again.totalIncVat,
      source_system: 'canonical_invoice_export', issued_at: now.toISOString(), metadata: {}, created_at: now.toISOString(), updated_at: now.toISOString() }))
    const notes = await rows<{ n: string }>('select -sum(amount_inc_vat) as n from gridex_invoice_groups.single_credit_notes where original_invoice_id=$1', [invoiceId])
    expect(Number(notes[0].n)).toBe(priced.totalIncVat)
    await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false)`)
    expect(await rows('select sum(remaining_inc_vat)::float8 as r from public.gridex_customer_credit_balance_v2($1,$2)', [A, customer])).toEqual([{ r: priced.totalIncVat }])
    await db.exec(`select set_config('request.jwt.claims', '', false)`)
    expect(await rows(`select sum(amount_inc_vat)::float8 as owed from (select amount_inc_vat from public.customer_invoices union all select amount_inc_vat from gridex_invoice_groups.single_credit_notes) x`)).toEqual([{ owed: again.totalIncVat }])
    const links = await readInvoiceRebillLinks(A, [invoiceId, id(72)])
    expect(links.get(id(72))).toMatchObject({ replaces: { invoiceId, invoiceNumber: 'F-1' }, replacedBy: null })
    expect(links.get(invoiceId)).toMatchObject({ replaces: null, replacedBy: [{ underlayId: next.id, invoiceId: id(72), invoiceNumber: 'F-2', status: 'sent' }], rebilled: { reason: 'Priset var fel.' } })
    expect((await readInvoiceRebillLinks(B, [invoiceId])).size).toBe(0)
    expect(await rows(`select actor_user_id, metadata->>'reason' as reason from public.audit_logs where action='invoice.rebilled_after_full_credit'`)).toEqual([{ actor_user_id: staff, reason: 'Priset var fel.' }])

    // The ordinary run neither bills the period again nor asks for a correction.
    await fixture(() => db.exec('delete from public.billing_period_locks'))
    expect(await bill()).toMatchObject({ readyForPricing: 0, needsReview: 0 })
    expect(await underlays()).toHaveLength(2)

    // The new invoice can be credited and invoiced again in turn.
    await fixture(async () => { for (const [i, line] of again.lines.entries()) await insert('public.customer_invoice_lines', { id: id(300 + i), company_id: A, invoice_id: id(72), customer_id: customer, line_type: line.lineType, description: line.description, quantity: line.quantity, unit: line.unit,
      unit_price: line.unitPriceExVat, amount_ex_vat: line.amountExVat, vat_rate: line.vatRate, vat_amount: line.vatAmount, amount_inc_vat: line.amountIncVat, sort_order: i, metadata: {}, created_at: now.toISOString() }) })
    await credit(id(72))
    const third = await rebill({ invoiceId: id(72) })
    expect(third.underlays).toHaveLength(1)
    expect((await underlays()).find(row => row.id === third.underlays[0].underlayId)!.payload).toMatchObject({ replaces_invoice_number: 'F-2', rebilled_month: MONTH })
    expect((await price(third.underlays[0].underlayId)).lines.filter(line => line.amountExVat === 40)).toHaveLength(1)
  }, 120_000)

  it('bills the previous customer also after the facility has a new one, with corrected values', async () => {
    const { underlay, priced } = await billedMonth()
    await invoiced(underlay.id, priced, false)
    await credit()
    await fixture(async () => {
      await insert('public.customers', { id: id(40), company_id: A, customer_type: 'private', full_name: 'Test Ny', status: 'active', metadata: {} })
      await db.query('update public.metering_points set customer_id=$1 where id=$2', [id(40), point])
      await db.query('update public.normalized_metering_values set quantity_kwh=0.5')
    })
    const receipt = await rebill()
    expect(receipt.underlays[0].totalKwh).toBe(Number(underlay.total_kwh) / 2)
    expect((await underlays()).map(row => row.customer_id)).toEqual([customer, customer])
  }, 60_000)

  it('charges manual lines and one-time fees again, once', async () => {
    const line = { id: id(50), company_id: A, customer_id: customer, customer_contract_id: contract, request_key: id(51), kind: 'compensation', description: 'Ersättning vid avbrott', amount_ex_vat: -10, vat_rate: 0.25, reason: 'Avbrott.', status: 'approved', created_by: id(52), created_by_label: 'A', decided_by: staff, decided_by_label: 'B', decided_at: now.toISOString(), created_at: now.toISOString() }
    await fixture(() => insert('gridex_invoice_groups.manual_invoice_lines', line))
    const { underlay, priced } = await billedMonth()
    expect(priced.lines.filter(row => row.description === line.description)).toHaveLength(1)
    await fixture(() => insert('public.contract_charge_ledger', { id: id(53), company_id: A, customer_contract_id: contract, component_key: 'start_fee', event_key: 'contract', pricing_run_id: priced.pricingRunId, amount_ex_vat: 100, charged_at: now.toISOString(), metadata: {} }))
    await invoiced(underlay.id, priced, false)
    await credit()
    const lines = () => rows('select status, applied_pricing_run_id as run from gridex_invoice_groups.manual_invoice_lines')
    expect(await lines()).toEqual([{ status: 'applied', run: priced.pricingRunId }])
    const { underlays: [next] } = await rebill()
    expect(await lines()).toEqual([{ status: 'approved', run: null }])
    expect(await rows('select 1 from public.contract_charge_ledger')).toEqual([])
    const again = await price(next.underlayId)
    expect(again.lines.filter(row => row.description === line.description)).toHaveLength(1)
    await lock(again.pricingRunId!)
    expect(await lines()).toEqual([{ status: 'applied', run: again.pricingRunId }])
    expect(again.totalIncVat).toBe(priced.totalIncVat)
  }, 60_000)

  it('is decided by staff with the right, in the own company', async () => {
    const { underlay, priced } = await billedMonth()
    await invoiced(underlay.id, priced, false)
    await credit()
    await expect(rebill({ actorUserId: id(77) })).rejects.toThrow('Du saknar behörighet')
    await expect(rebill({ companyId: B })).rejects.toThrow('inget underlag')
    await expect(rebill({ reason: '  ' })).rejects.toThrow('Ange ett skäl')
    // Another customer's or another period's command is refused by the database itself.
    const command = async (change: Row) => {
      const [row] = await rows<{ row: Row }>('select to_jsonb(u) as row from public.billing_underlays u'), items = await rows<{ row: Row }>('select to_jsonb(i) as row from public.billing_underlay_items i')
      return rpc('gridex_rebill_underlays_v1', { p_company_id: A, p_actor_user_id: staff, p_request_key: `rebill-key-${key += 1}`, p_invoice_id: invoiceId, p_underlay_id: null, p_reason: 'Test', p_commands: JSON.stringify([{ originalUnderlayId: underlay.id, stores: [{ underlay: { ...row.row, ...change }, items: items.map(item => item.row) }] }]) })
    }
    await expect(command({ customer_id: id(40) })).rejects.toThrow('invoice_rebill_input_invalid')
    await expect(command({ billing_period_start: '2020-01-01T00:00:00Z' })).rejects.toThrow('invoice_rebill_input_invalid')
    expect(await rows('select 1 from gridex_billing_source.underlay_rebills')).toEqual([])
    for (const role of ['anon', 'authenticated']) for (const fn of ['gridex_rebill_underlays_v1(uuid,uuid,text,uuid,uuid,text,jsonb)', 'gridex_invoice_rebill_links_v1(uuid,uuid[])', 'gridex_invoice_rebill_sources_v1(uuid,uuid,uuid)', 'gridex_rebilled_underlay_ids_v1(uuid,uuid[])'])
      expect(await rows(`select has_function_privilege($1,$2,'execute') f`, [role, `public.${fn}`])).toEqual([{ f: false }])
    for (const table of ['underlay_rebills', 'underlay_rebill_parts']) expect(await rows(`select relrowsecurity r, has_table_privilege('service_role', oid, 'select') s from pg_class where oid=$1::regclass`, [`gridex_billing_source.${table}`])).toEqual([{ r: true, s: false }])
  }, 60_000)

  it('invoices every facility of a credited consolidated invoice again, each on its own', async () => {
    const { underlay } = await billedMonth()
    await fixture(async () => {
      await insert('public.customer_invoices', { id: invoiceId, company_id: A, customer_id: customer, invoice_number: 'S-1', status: 'credited', currency: 'SEK', amount_inc_vat: 100, source_system: 'invoice_group_v1', issued_at: now.toISOString(), metadata: {}, created_at: now.toISOString(), updated_at: now.toISOString() })
      await insert('gridex_invoice_groups.sources', { company_id: A, billing_underlay_id: underlay.id, invoice_id: invoiceId, snapshot: {} })
    })
    await fixture(async () => {
      await db.query(`update public.companies set invoice_export_target_system='file_export', billing_provider_environment='production', billing_settings=$2::jsonb where id=$1`,
        [A, JSON.stringify({ invoice_profile: { consolidation: { issuer_company_id: A, environment: 'production', issuer_series_key: 'S' } } })])
    })
    const { underlays: [next] } = await rebill()
    expect((await price(next.underlayId)).lines.at(-1)!.description).toBe('Fakturan ersätter faktura S-1, som har krediterats')
    await expect(rpc('gridex_prepare_consolidated_invoice_v1', { p_company_id: A, p_customer_id: customer, p_billing_month: next.month, p_provider: 'file_export', p_environment: 'production', p_actor_user_id: staff, p_sources: JSON.stringify([next.underlayId, underlay.id].map(underlayId => ({ underlayId }))) })).rejects.toThrow('invoice_group_estimate_billed_separately')
  }, 60_000)
})

describe('a finished basis that was never invoiced', () => {
  const recalculate = (underlayId: string) => recalculateUninvoicedUnderlay({ companyId: A, actorUserId: staff, underlayId, requestKey: `rebill-key-${key += 1}`, reason: 'Priset är sänkt.' })

  it('is recalculated with the lowered price before it is invoiced', async () => {
    const { underlay, priced } = await billedMonth()
    await expect(recalculate(underlay.id)).rejects.toThrow('desamma som förut')
    expect(await rows('select status from public.pricing_runs')).toEqual([{ status: 'locked' }])
    await lowerPrice()
    expect((await bill()).needsReview).toBe(1) // the ordinary run can only ask for a correction
    const { underlays: [next] } = await recalculate(underlay.id)
    const again = await price(next.underlayId)
    expect(again.totalIncVat).toBeLessThan(priced.totalIncVat)
    expect(again.lines.some(line => line.description.includes('ersätter'))).toBe(false)
    expect(again.lines.filter(line => line.amountExVat === 40)).toHaveLength(1)
    expect(await rows(`select status from public.pricing_runs where billing_underlay_id=$1`, [underlay.id])).toEqual([{ status: 'superseded' }])
    expect(await rpc('gridex_rebilled_underlay_ids_v1', { p_company_id: A, p_underlay_ids: [underlay.id, next.underlayId] })).toEqual([underlay.id])
    expect(await bill()).toMatchObject({ needsReview: 0 })
  }, 60_000)

  it('is not recalculated once it is on an invoice', async () => {
    const { underlay, priced } = await billedMonth()
    await invoiced(underlay.id, priced, false)
    await lowerPrice()
    await expect(recalculate(underlay.id)).rejects.toThrow('ingår redan i en godkänd eller utfärdad faktura')
    expect(await rows('select status from public.pricing_runs')).toEqual([{ status: 'locked' }])
  }, 60_000)
})
