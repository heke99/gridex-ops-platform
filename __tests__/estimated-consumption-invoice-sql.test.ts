// N26: a preliminary invoice on estimated consumption (20261231892000), the whole chain in the complete schema (PGlite):
// the real billing engine proposes and stores, the real approval, writer, pricing, price lock and reconciliation run.
// Ported as given facts, with tests of their own: the qualified supply source and the qualification of meter values.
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
import { hasEstimatedConsumption } from '@/lib/billing/estimatedConsumptionText'
import { approveEstimatedInvoice, listEstimateCandidates, proposeEstimatedInvoice } from '@/lib/billing/estimatedInvoicing'
import { estimateMissingConsumption } from '@/lib/billing/consumptionEstimate'
import type { EstimateProposal } from '@/lib/billing/estimatedUnderlay'

const id = (n: number) => `89200000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [A, B, customer, point, site, supply, contract, snapshot, version, staff, invoiceId] = Array.from({ length: 11 }, (_, i) => id(i + 1))
const now = new Date(), monthOf = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)).toISOString().slice(0, 7)
const MONTH = monthOf(-1), CURRENT = monthOf(0), DELIVERY = `${monthOf(-3)}-01`
const DEADLINE = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)).toISOString().slice(0, 10) // three months from the delivery start, less a day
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
  const run = () => inTurn(async () => !(await rows('select to_regclass($1) as t', [`public.${table}`]))[0].t ? [] : (await rows<{ row: Row }>(`select to_jsonb(t) as row from public.${table} t ${where.length ? `where ${where.join(' and ')}` : ''} ${order.length ? `order by ${order.join(',')}` : ''} ${limit} ${offset}`, params)).map(({ row }) => row))
  const chain: Record<string, unknown> = {}
  const aliases: Array<[string, string]> = []
  chain.select = (columns = '') => { aliases.push(...[...columns.matchAll(/(\w+):payload->>(\w+)/g)].map(([, alias, key]): [string, string] => [alias, key])); return chain }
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
    return chain
  }
  chain.maybeSingle = async () => ({ data: (await run())[0] ?? null, error: null })
  chain.single = chain.maybeSingle
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => run().then(data => ({ data: aliases.length ? data.map(row => ({ ...row, ...Object.fromEntries(aliases.map(([alias, key]) => [alias, (row.payload as Row | null)?.[key] ?? null])) })) : data, error: null })).then(resolve, reject)
  return chain
}

async function rpc<T>(name: string, args: Row): Promise<T> {
  const keys = Object.keys(args)
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role`)
  try {
    return (await rows<{ r: T }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(', ')}) r`, Object.values(args)))[0].r
  } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}

const CREDITS = ['20261231282000_capway_credit_note_deduction_on_next_invoice.sql', '20261231330000_capway_credit_partial_carry_forward.sql', '20261231331000_capway_credit_release_on_cancel.sql',
  '20261231332000_invoice_credit_deduction_amount_to_pay.sql', '20261231380000_credit_note_capped_at_amount_to_pay.sql', '20261231381000_customer_credit_balance_read.sql', '20261231641000_invoice_file_credit_deduction.sql',
  '20261231660000_credit_deduction_all_delivery_paths.sql', '20261231690000_manual_credit_deduction_approval.sql', '20261231890300_consolidated_invoice_legal_information.sql',
  '20261231890400_single_credit_note_preview_and_read.sql', '20261231890500_credit_guards_run_as_owner.sql', '20261231890700_group_invoice_credit_notes.sql']
// The supply contract change and the takeover of a facility, which the last two build on.
const LATER = ['20261231980000_supply_contract_change.sql', '20261231995300_contract_without_metering_point_follows_site.sql', '20261231990100_facility_takeover_after_previous_customer.sql',
  '20261231998400_invoices_after_facility_takeover.sql', '20261231998500_preliminary_invoice_reconciliation.sql']

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set check_function_bodies = on')
  // As on the platform: the retention objects have their own owner. The schema export does not carry it.
  await db.exec(`alter schema gridex_ediel_retention owner to gridex_ediel_retention_owner;
    alter function gridex_ediel_retention.finance_guard_v1_2a0dd5ac4e9330f1c07d8aae314f6f3b() owner to gridex_ediel_retention_owner;`)
  for (const file of ['20261231340000_store_preliminary_reconciliation_pair.sql', '20261231640000_meter_value_billed_once.sql', '20261231890200_final_invoice_watch_and_invoice_deadline_tasks.sql', ...CREDITS, '20261231892000_estimated_consumption_invoicing.sql', '20261231965000_manual_invoice_lines.sql', ...LATER]) await db.exec(readMigration(file))
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
  for (const [file, table] of [['20261001070000_ediel_finance_copy_class_retention.sql', 'finance_class_catalog'], ['20261001071000_ediel_invoice_file_copy_class_retention.sql', 'invoice_file_catalog']]) {
    await db.exec(new RegExp(`INSERT INTO gridex_ediel_retention\\.${table} VALUES[\\s\\S]*?;`).exec(readMigration(file))![0])
  }
  await db.exec(`create or replace function private.gridex_normalize_fixed_area_snapshot_v1(jsonb) returns jsonb language sql immutable as $$select $1$$;
    create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable as
      $$ select p_actor_user_id='${staff}' and p_company_id='${A}' and p_permission='billing_underlay.export' $$;`)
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
    delete from public.billing_period_locks; delete from public.price_period_locks; delete from gridex_consumption_estimates.intervals; delete from gridex_consumption_estimates.approvals; delete from public.audit_logs;`))
})

const bill = (month = MONTH, proposeEstimates = false) => generateBillingUnderlaysForMonth({ companyId: A, billingMonth: month, customerId: customer, meteringPointId: point, createdBy: staff, proposeEstimates })
async function propose(): Promise<EstimateProposal> {
  const result = await bill(MONTH, true)
  expect(result).toMatchObject({ readyForPricing: 0 })
  return result.results[0].estimateProposal!
}
const approve = (proposal: EstimateProposal, change: Row = {}, scope: Row = {}) => rpc<string>('gridex_approve_consumption_estimate_v1', { p_company_id: A, p_actor_user_id: staff, ...scope, p_estimate: {
  periodStart: proposal.start, periodEnd: proposal.end, supplyPeriodId: proposal.supplyPeriodId, method: proposal.method, referenceStart: proposal.referenceStart, referenceEnd: proposal.referenceEnd,
  annualKwh: proposal.annualKwh, intervals: proposal.intervals, deadlineKind: 'invoice_cadence', deadlineOn: DEADLINE, reason: 'Nätägaren har inte skickat mätvärden.', ...change } })
/** Hourly meter values of `kwh` each for the first `hours` hours of the period (all when omitted). */
const meter = (proposal: EstimateProposal, kwh: number, hours?: number) => fixture(() => db.query(`insert into public.normalized_metering_values(id, company_id, customer_id, metering_point_id, supply_period_id, period_start, period_end, quantity_kwh, unit, direction,
    revision_status, billing_status, billing_gate_status, billing_gate_snapshot, price_area, revision_number, source_message_id, source_metering_value_id, status)
  select gen_random_uuid(), $1, $2, $3, $4, h, h + interval '1 hour', $5, 'kWh', 'consumption', 'current', 'billable', 'eligible', '{"status":"eligible"}', 'SE3', 1, gen_random_uuid(), gen_random_uuid(), 'valid'
    from generate_series($6::timestamptz, $7::timestamptz - interval '1 hour', interval '1 hour') with ordinality g(h, n) where $8::int is null or n <= $8::int`,
[A, customer, point, supply, kwh, proposal.start, proposal.end, hours ?? null]))
const underlays = () => rows<Row & { id: string; payload: Record<string, Row> }>('select * from public.billing_underlays order by underlay_year, underlay_month, energy_direction')
const price = (underlay: string) => calculatePricingPreviewForUnderlay({ companyId: A, billingUnderlayId: underlay, persist: true })
const lock = (run: string) => rpc('gridex_lock_pricing_run', { p_company_id: A, p_pricing_run_id: run, p_actor_user_id: staff })
async function estimated() {
  const proposal = await propose()
  await approve(proposal)
  expect(await bill()).toMatchObject({ readyForPricing: 1, needsReview: 0 })
  return { proposal, underlay: (await underlays())[0] }
}

/** The preliminary invoice of the underlay is issued, with the month locked or still open. */
async function invoiced(underlayId: string, priced: Awaited<ReturnType<typeof price>>, locked: boolean) {
  await fixture(async () => {
    await insert('public.customer_invoices', { id: invoiceId, company_id: A, customer_id: customer, billing_underlay_id: underlayId, invoice_number: 'F-1', invoice_reference: 'R-1', partner_invoice_reference: 'P-1', status: 'sent', currency: 'SEK', amount_ex_vat: priced.totalExVat, vat_amount: priced.vatAmount,
      amount_inc_vat: priced.totalIncVat, source_system: 'canonical_invoice_export', issued_at: now.toISOString(), metadata: {}, created_at: now.toISOString(), updated_at: now.toISOString() })
    for (const [i, line] of priced.lines.entries()) await insert('public.customer_invoice_lines', { id: id(100 + i), company_id: A, invoice_id: invoiceId, customer_id: customer, line_type: line.lineType, description: line.description, quantity: line.quantity, unit: line.unit,
      unit_price: line.unitPriceExVat, amount_ex_vat: line.amountExVat, vat_rate: line.vatRate, vat_amount: line.vatAmount, amount_inc_vat: line.amountIncVat, sort_order: i, metadata: {}, created_at: now.toISOString() })
    if (locked) await insert('public.billing_period_locks', { id: id(90), company_id: A, billing_year: Number(MONTH.slice(0, 4)), billing_month: Number(MONTH.slice(5)), status: 'locked', created_at: now.toISOString(), updated_at: now.toISOString() })
  })
}

describe('estimated consumption, from approval to reconciliation', () => {
  it('without an approval the period waits; with it the invoice is marked and later settled against the meter values', async () => {
    const proposal = await propose()
    expect(proposal).toMatchObject({ supplyPeriodId: supply, method: 'annual_consumption_profile', annualKwh: 12000 })
    expect(await rows('select 1 from gridex_billing_source.underlay_bindings')).toEqual([])
    const approval = await approve(proposal)
    expect(await rows(`select actor_user_id, metadata->>'method' as method from public.audit_logs where action='consumption_estimate_approved' and entity_id=$1`, [approval])).toEqual([{ actor_user_id: staff, method: 'annual_consumption_profile' }])

    expect(await bill()).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    const [underlay] = await underlays()
    expect(underlay).toMatchObject({ source_system: 'consumption_estimate', readiness_status: 'ready', payload: { estimate: { approval_id: approval, preliminary: true, method: 'annual_consumption_profile' } } })
    expect(Number(underlay.total_kwh)).toBeCloseTo(proposal.estimatedKwh, 3)
    expect((await rows(`select source_basis->'estimate' as e from gridex_billing_source.underlay_bindings`))[0].e).toMatchObject({ approvalId: approval, approvedBy: staff, annualKwh: 12000, deadlineKind: 'invoice_cadence' })
    // The same run again changes nothing.
    expect(await bill()).toMatchObject({ readyForPricing: 1 })
    expect(await underlays()).toHaveLength(1)

    const priced = await price(underlay.id)
    expect(priced).toMatchObject({ status: 'success', errors: [] })
    expect(priced.lines.every(line => line.description.startsWith('Preliminär – uppskattad förbrukning'))).toBe(true)
    expect(hasEstimatedConsumption(priced.lines)).toBe(true)
    await lock(priced.pricingRunId!)

    // Invoiced; the values arrive. The month is locked, so they are settled on the next one.
    await invoiced(underlay.id, priced, true)
    await meter(proposal, 2)
    const settled = await bill(CURRENT)
    expect(settled.results.flatMap(row => row.warnings).filter(w => /reconcil/.test(w)), JSON.stringify(settled).slice(0, 900)).toEqual([])
    expect(settled.results.filter(row => row.underlayId)).toHaveLength(2)
    const pair = (await underlays()).filter(row => row.source_system === 'consumption_estimate_reconciliation')
    const credit = pair.find(row => row.payload.reconciliation_role === 'credit_preliminary' as never)!, charge = pair.find(row => row.payload.reconciliation_role === 'charge_final' as never)!
    const creditPriced = await price(credit.id), chargePriced = await price(charge.id)
    expect(creditPriced.totalIncVat).toBe(-priced.totalIncVat)
    expect(creditPriced.pricingRunId).toEqual(expect.any(String))
    expect(Number(charge.total_kwh)).toBe(proposal.intervals.length * 2)
    expect(chargePriced).toMatchObject({ status: 'success' })
    // Only once.
    await bill(CURRENT)
    expect((await underlays()).filter(row => row.source_system === 'consumption_estimate_reconciliation')).toHaveLength(2)
  }, 60_000)

  it('gives way to the meter values until the price is locked', async () => {
    const { proposal, underlay } = await estimated()
    const priced = await price(underlay.id)
    await meter(proposal, 2)
    await expect(lock(priced.pricingRunId!)).rejects.toThrow('billing_estimate_replaced_by_meter_values')
    expect(await bill()).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    const [after] = await underlays()
    expect(after).toMatchObject({ id: underlay.id, total_kwh: String(proposal.intervals.length * 2) })
    expect(after.payload.estimate).toBeUndefined()
    expect(await rows(`select source_basis ? 'estimate' as e from gridex_billing_source.underlay_bindings`)).toEqual([{ e: false }])
    expect(await rows('select status from public.pricing_runs')).toEqual([{ status: 'superseded' }])
    expect((await price(underlay.id)).lines.some(line => line.description.includes('uppskattad'))).toBe(false)
  }, 60_000)

  it('uses the values that exist and estimates only the rest', async () => {
    const first = await propose()
    await meter(first, 2, 24)
    const proposal = await propose()
    expect(proposal.intervals).toHaveLength(first.intervals.length - 24)
    // An estimate of time that has values is refused.
    await expect(approve(first)).rejects.toThrow('consumption_estimate_meter_value_exists')
    await approve(proposal)
    expect(await bill()).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    const [underlay] = await underlays()
    expect(underlay.source_system).toBe('normalized_metering_values+consumption_estimate')
    expect(await rows('select source_table, count(*)::int as n from public.billing_underlay_items group by 1 order by 1')).toEqual([{ source_table: 'consumption_estimate', n: proposal.intervals.length }, { source_table: 'normalized_metering_values', n: 24 }])
    expect(await rows('select 1 from gridex_billing_source.billed_meter_values')).toEqual([])
  }, 60_000)
})

describe('what staff see and approve', () => {
  it('lists the months without an underlay, shows the estimate and stores exactly the one shown', async () => {
    const candidates = await listEstimateCandidates(A)
    expect(candidates.map(row => row.month)).toEqual([monthOf(-3), monthOf(-2), MONTH])
    expect(candidates[2]).toMatchObject({ meteringPointId: point, deadlineKind: 'invoice_cadence', deadlineOn: DEADLINE, label: expect.stringContaining('735999000000000001') })
    expect(candidates[2].label).not.toContain('Testkund')
    expect(await listEstimateCandidates(B)).toEqual([])
    const scope = { companyId: A, actorUserId: staff, customerId: customer, meteringPointId: point, month: MONTH }
    const shown = await proposeEstimatedInvoice(scope)
    if (shown.kind !== 'proposal') throw new Error(JSON.stringify(shown))
    const reason = 'Nätägaren har inte skickat mätvärden.', sha = shown.estimates.map(row => row.sha256)
    expect(await approveEstimatedInvoice({ ...scope, shown: sha, reason: '' })).toMatchObject({ kind: 'unavailable' })
    // Another estimate than the one shown is shown again, not stored.
    expect(await approveEstimatedInvoice({ ...scope, shown: ['0'.repeat(64)], reason })).toMatchObject({ kind: 'proposal' })
    expect(await approveEstimatedInvoice({ ...scope, month: CURRENT, shown: sha, reason })).toMatchObject({ kind: 'unavailable' })
    expect(await rows('select 1 from gridex_consumption_estimates.approvals')).toEqual([])
    expect(await approveEstimatedInvoice({ ...scope, shown: sha, reason })).toEqual({ kind: 'ready', underlays: 1 })
    expect((await listEstimateCandidates(A)).map(row => row.month)).toEqual([monthOf(-3), monthOf(-2)])
  }, 60_000)

  it('counts a rebill as the month it bills, not the month it is stored in', async () => {
    const underlay = (payload: Row) => fixture(() => insert('public.billing_underlays', { id: id(200), company_id: A, customer_id: customer, metering_point_id: point, contract_id: contract,
      underlay_year: Number(MONTH.slice(0, 4)), underlay_month: Number(MONTH.slice(5)), billing_period_start: `${monthOf(-3)}-01`, billing_period_end: `${monthOf(-2)}-01`, status: 'validated', readiness_status: 'ready',
      energy_direction: 'consumption', settlement_type: 'invoice', total_kwh: 1, currency: 'SEK', payload, pricing_snapshot: {}, created_at: now.toISOString(), updated_at: now.toISOString() }))
    await underlay({ rebill_of: id(1), rebilled_month: monthOf(-3) })
    expect((await listEstimateCandidates(A)).map(row => row.month)).toEqual([monthOf(-2), MONTH])
  }, 60_000)

  it('offers the last month of an ended delivery when the final invoice is due', async () => {
    const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10)
    await fixture(() => insert('public.customer_legal_records', { id: id(95), company_id: A, customer_id: customer, metering_point_id: point, contract_id: contract, kind: 'final_invoice_watch', occurred_on: day(-32), due_by: day(10), details: {}, legal_basis: 'ellagen', created_at: now.toISOString() }))
    try {
      expect((await listEstimateCandidates(A)).filter(row => row.deadlineKind === 'final_invoice').at(-1)).toMatchObject({ month: day(-33).slice(0, 7), deadlineOn: day(10) })
      const proposal = await propose()
      expect(await approve(proposal, { deadlineKind: 'final_invoice', deadlineOn: day(10) })).toEqual(expect.any(String))
    } finally { await fixture(() => db.exec(`delete from public.customer_legal_records where id='${id(95)}'`)) }
  }, 60_000)
})

describe('the approval', () => {
  it('needs the right, the own company, a near deadline, a reason and an ended period', async () => {
    const proposal = await propose()
    await expect(approve(proposal, {}, { p_actor_user_id: id(77) })).rejects.toThrow('consumption_estimate_forbidden')
    await expect(approve(proposal, {}, { p_company_id: B })).rejects.toThrow('consumption_estimate_forbidden')
    await expect(approve(proposal, { reason: '' })).rejects.toThrow(/check constraint/)
    await expect(approve(proposal, { deadlineOn: '2099-01-01' })).rejects.toThrow('consumption_estimate_deadline_not_near')
    await expect(approve(proposal, { deadlineOn: '2026-01-05' })).rejects.toThrow('consumption_estimate_deadline_not_near')
    await expect(approve(proposal, { deadlineKind: 'final_invoice' })).rejects.toThrow('consumption_estimate_deadline_not_near')
    await expect(approve(proposal, { periodEnd: '2099-01-01T00:00:00Z' })).rejects.toThrow('consumption_estimate_period_invalid')
    await expect(approve(proposal, { intervals: [proposal.intervals[1], proposal.intervals[1]] })).rejects.toThrow('consumption_estimate_intervals_invalid')
    expect(await rows('select 1 from gridex_consumption_estimates.approvals')).toEqual([])
  })

  it('counts once per period, is replaced until the price is locked and is never changed', async () => {
    const { proposal, underlay } = await estimated()
    const [{ id: first }] = await rows<{ id: string }>('select id from gridex_consumption_estimates.approvals')
    expect(await approve(proposal)).toBe(first)
    for (const sql of ['update gridex_consumption_estimates.approvals set reason = \'Ändrat skäl\'', 'delete from gridex_consumption_estimates.approvals', 'update gridex_consumption_estimates.intervals set quantity_kwh = 9'])
      await expect(db.exec(sql), sql).rejects.toThrow('consumption_estimate_is_unchangeable')
    const lower = { ...proposal, intervals: proposal.intervals.map(([s, e]): [string, string, string] => [s, e, '0.5']) }
    const second = await approve(lower)
    expect(second).not.toBe(first)
    expect(await rows('select id from gridex_consumption_estimates.approvals where replaced_at is null')).toEqual([{ id: second }])
    expect(await bill()).toMatchObject({ readyForPricing: 1 })
    expect(Number((await underlays())[0].total_kwh)).toBe(proposal.intervals.length / 2)
    await lock((await price(underlay.id)).pricingRunId!)
    await expect(approve(proposal)).rejects.toThrow('consumption_estimate_period_already_invoiced')
    await expect(db.exec('delete from gridex_billing_source.underlay_bindings')).rejects.toThrow('received_source_evidence_is_append_only')
  }, 60_000)

  it('leaves the ordinary rows as strict as before and the tables closed', async () => {
    const { underlay } = await estimated()
    const item = { ...(await rows<{ row: Row }>('select to_jsonb(i) as row from public.billing_underlay_items i limit 1'))[0].row, id: id(80) }
    await fixture(() => db.exec('delete from gridex_billing_source.underlay_bindings'))
    await expect(insert('public.billing_underlay_items', { ...item, source_table: 'normalized_metering_values' })).rejects.toThrow('billing_underlay_source_normalized_value_required')
    await expect(insert('public.billing_underlay_items', { ...item, quantity: 99, quantity_kwh: 99 })).rejects.toThrow('billing_underlay_estimate_approval_required')
    await expect(insert('public.billing_underlay_items', { ...item, metadata: {} })).rejects.toThrow('billing_underlay_estimate_approval_required')
    expect(underlay.company_id).toBe(A)
    for (const role of ['anon', 'authenticated', 'service_role']) expect((await rows(`select has_schema_privilege($1,'gridex_consumption_estimates','usage') s, has_table_privilege($1,'gridex_consumption_estimates.approvals','select') t`, [role]))[0]).toEqual({ s: false, t: false })
    for (const role of ['anon', 'authenticated']) expect((await rows(`select has_function_privilege($1,'public.gridex_approve_consumption_estimate_v1(uuid,uuid,jsonb)','execute') f`, [role]))[0]).toEqual({ f: false })
  }, 60_000)
})

describe('a month that is still open when the values arrive', () => {
  it('settles the issued preliminary invoice on the next month, once, and it can not be credited as well', async () => {
    const { proposal, underlay } = await estimated()
    const priced = await price(underlay.id)
    await lock(priced.pricingRunId!)
    await invoiced(underlay.id, priced, false)
    await meter(proposal, 2)
    const settled = await bill(CURRENT)
    expect(settled.results.filter(row => row.underlayId), JSON.stringify(settled.results).slice(0, 900)).toHaveLength(2)
    await bill(CURRENT)
    expect((await underlays()).map(row => [row.source_system, (row.payload as Row).reconciliation_role ?? null])).toEqual(expect.arrayContaining([
      ['consumption_estimate', null], ['consumption_estimate_reconciliation', 'charge_final'], ['consumption_estimate_reconciliation', 'credit_preliminary']]))
    expect(await underlays()).toHaveLength(3)
    await credit(async run => { await expect(run('avstamd-0001')).rejects.toThrow('single_invoice_credit_already_reconciled') })
    expect(await rows('select 1 from gridex_invoice_groups.single_credit_notes')).toEqual([])
  }, 60_000)

  it('leaves an estimate without an invoice to the run of its own month', async () => {
    const { proposal } = await estimated()
    await meter(proposal, 2)
    const next = await bill(CURRENT)
    expect(next.results.filter(row => row.underlayId)).toEqual([])
    expect(next.results.flatMap(row => row.warnings).filter(warning => /reconciliation/.test(warning))).toEqual([])
    expect(await bill()).toMatchObject({ readyForPricing: 1 })
  }, 60_000)

  it('can still be credited before it is settled', async () => {
    const { underlay } = await estimated()
    const priced = await price(underlay.id)
    await lock(priced.pricingRunId!)
    await invoiced(underlay.id, priced, false)
    await credit(async run => { expect(await run('fore-avstamning-1')).toMatchObject({ amountIncVat: expect.anything() }) })
  }, 60_000)
})

/** The credit of the whole invoice by a person with that right; everything is rolled back. */
async function credit(check: (run: (key: string) => Promise<unknown>) => Promise<void>) {
  const [{ definition }] = await rows<{ definition: string }>(`select pg_get_functiondef('public.gridex_actor_has_company_permission(uuid,uuid,text)'::regprocedure) as definition`)
  await db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable as $$ select p_company_id = '${A}' $$`)
  try {
    await check(key => rpc('gridex_issue_single_invoice_credit_v1', { p_company_id: A, p_original_invoice_id: invoiceId, p_actor_user_id: staff, p_idempotency_key: key, p_reason: 'Fel faktura', p_lines: null }))
  } finally { await db.exec(definition) }
}

describe('a metering point with a new customer', () => {
  const [newcomer, newSite] = [id(60), id(61)]
  it('keeps each household to its own consumption, months and last day', async () => {
    const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10)
    const first = `${MONTH}-01`, second = `${MONTH}-02`
    await fixture(async () => {
      await insert('public.customers', { id: newcomer, company_id: A, customer_type: 'private', full_name: 'Ny Boende', status: 'active', metadata: {} })
      await insert('public.customer_sites', { id: newSite, company_id: A, customer_id: newcomer, annual_consumption_kwh: 3000, created_at: now.toISOString(), updated_at: now.toISOString() })
      await db.exec(`update public.customer_sites set annual_consumption_kwh = 9000 where id = '${site}';
        update public.metering_points set customer_id = '${newcomer}', site_id = '${newSite}', customer_site_id = '${newSite}', estimated_annual_consumption_kwh = 1200 where id = '${point}';
        update public.customer_supply_periods set status = 'ended', end_date = '${first}', actual_end_date = '${first}', market_end_at = '${second}'::timestamp at time zone 'Europe/Stockholm' where id = '${supply}'`)
      await insert('public.metering_point_handovers', { id: id(62), company_id: A, metering_point_id: point, previous_customer_id: customer, previous_site_id: site, new_customer_id: newcomer, new_site_id: newSite, effective_date: second, created_at: now.toISOString() })
      await insert('public.customer_supply_periods', { id: id(63), company_id: A, customer_id: newcomer, metering_point_id: point, status: 'active', start_date: second, source: 'manual', created_at: now.toISOString(), updated_at: now.toISOString() })
      for (const [n, owner] of [customer, newcomer].entries()) await insert('public.customer_legal_records', { id: id(64 + n), company_id: A, customer_id: owner, metering_point_id: point, kind: 'final_invoice_watch', occurred_on: n ? day(-1) : first, due_by: day(10), details: {}, legal_basis: 'ellagen', created_at: now.toISOString() })
      // The previous household's last four weeks before the takeover.
      await db.query(`insert into public.normalized_metering_values(id, company_id, customer_id, metering_point_id, supply_period_id, period_start, period_end, quantity_kwh, unit, direction, revision_status, status, quality_status)
        select gen_random_uuid(), $1, $2, $3, $4, h, h + interval '1 hour', 7, 'kWh', 'consumption', 'current', 'valid', 'measured' from generate_series($5::date::timestamp at time zone 'Europe/Stockholm' - interval '28 days', $5::date::timestamp at time zone 'Europe/Stockholm' - interval '1 hour', interval '1 hour') h`, [A, customer, point, supply, second])
    })
    try {
      const start = Date.parse(new Date(`${second}T00:00:00+01:00`).toISOString())
      const estimate = (customerId: string) => estimateMissingConsumption({ companyId: A, meteringPointId: point, customerId, windows: [{ start, end: start + 86_400_000 }], stepMs: 3_600_000 })
      expect(await estimate(customer)).toMatchObject({ method: 'recent_four_weeks', estimatedKwh: 168 })
      expect(await estimate(newcomer)).toMatchObject({ method: 'annual_consumption_profile', annualKwh: 1200 })
      await fixture(() => db.exec('delete from public.normalized_metering_values'))
      // The earlier customer's own site, never the new customer's figure on the metering point.
      expect(await estimate(customer)).toMatchObject({ method: 'annual_consumption_profile', annualKwh: 9000 })

      const months = async (owner: string) => (await listEstimateCandidates(A)).filter(row => row.customerId === owner && row.deadlineKind === 'final_invoice').map(row => row.month)
      expect((await months(customer)).at(-1)).toBe(MONTH) // The delivery ended on the 1st, and that day is delivered.
      expect((await months(newcomer))[0]).toBe(MONTH)
      // One household's finished month does not hide the other's.
      await fixture(() => insert('public.billing_underlays', { id: id(66), company_id: A, customer_id: newcomer, metering_point_id: point, underlay_year: Number(MONTH.slice(0, 4)), underlay_month: Number(MONTH.slice(5)), status: 'validated', readiness_status: 'ready', energy_direction: 'consumption', settlement_type: 'invoice', payload: {}, currency: 'SEK', source_system: 'x', created_at: now.toISOString(), updated_at: now.toISOString() }))
      expect((await months(customer)).at(-1)).toBe(MONTH)
      expect(await months(newcomer)).not.toContain(MONTH)
      const scope = { companyId: A, actorUserId: staff, meteringPointId: point, month: MONTH }
      expect(await proposeEstimatedInvoice({ ...scope, customerId: newcomer })).toMatchObject({ kind: 'unavailable', reason: expect.stringContaining('Fristen') })
      expect(await proposeEstimatedInvoice({ ...scope, customerId: customer })).toMatchObject({ kind: 'proposal', estimates: [{ supplyPeriodId: supply, annualKwh: 9000 }] })
    } finally {
      await fixture(() => db.exec(`delete from public.customer_legal_records where id in ('${id(64)}','${id(65)}'); delete from public.billing_underlays; delete from public.customer_supply_periods where id = '${id(63)}'; delete from public.metering_point_handovers;
        update public.metering_points set customer_id = '${customer}', site_id = '${site}', customer_site_id = '${site}', estimated_annual_consumption_kwh = 12000 where id = '${point}';
        update public.customer_supply_periods set status = 'active', end_date = null, actual_end_date = null, market_end_at = null where id = '${supply}'; delete from public.customer_sites where id = '${newSite}'; delete from public.customers where id = '${newcomer}'`))
    }
  }, 60_000)

  it('stores the estimate for a contract without a metering point when a completed change names it', async () => {
    const proposal = await propose()
    await approve(proposal)
    await fixture(() => db.exec(`update public.customer_contracts set metering_point_id = null where id = '${contract}'`))
    try {
      expect((await bill().catch((error: Error) => error)) as object).not.toMatchObject({ readyForPricing: 1 })
      await fixture(async () => {
        await db.exec('alter table public.customer_supply_contract_changes disable trigger all')
        for (const { sql } of await rows<{ sql: string }>(`select format('alter table public.customer_supply_contract_changes alter column %I drop not null', attname) as sql from pg_attribute where attrelid = 'public.customer_supply_contract_changes'::regclass and attnum > 0 and attnotnull and attname <> 'id'`)) await db.exec(sql)
        await insert('public.customer_supply_contract_changes', { id: id(70), company_id: A, customer_id: customer, new_contract_id: contract, metering_point_id: point, status: 'applied', effective_on: DELIVERY, closed_period_id: supply, market_image: {}, previous_image: {}, applied_image: {}, applied_at: now.toISOString(), created_at: now.toISOString(), updated_at: now.toISOString() })
      })
      expect(await bill()).toMatchObject({ readyForPricing: 1 })
    } finally { await fixture(() => db.exec(`delete from public.customer_supply_contract_changes; update public.customer_contracts set metering_point_id = '${point}' where id = '${contract}'`)) }
  }, 60_000)
})
