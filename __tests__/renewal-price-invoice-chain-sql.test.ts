// N6: an extended contract with a new price could never be invoiced (price_timeline_invoice_review_required).
// The whole chain in PostgreSQL (PGlite): the real renewal functions choose, lock, notify and continue the
// price; the real billing engine plans the month; the real gridex_store_billing_underlay stores and binds
// it; the real pricing engine prices what was stored; the real invoice guard accepts or refuses the link.
// Ported as given facts, with tests of their own: the qualified supply source and the qualification of
// meter values, the signed price addendum (none), the locks, and the published average spot price.
import { readdirSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OLD_PRICE_CONTINUES_SENTENCE, RENEWAL_MIX_VARIABLE_PERMISSION_SENTENCE, RENEWAL_VARIABLE_PERMISSION_SENTENCE } from '@/lib/contract-renewals/renewalPermission'

type Row = Record<string, unknown>
const read = (file: string) => readFileSync(file, 'utf8')
const schema = read('supabase/schema.sql')
const migration = (name: string) => read(`supabase/migrations/${name}.sql`)
const TIMELINE_MIGRATION = migration('20261224985000_renewal_price_invoice_timeline')
const uid = (n: number) => `e6000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(901), B = uid(902), OWNER = uid(1), PLAN_VERSION = uid(31), VARIABLE_PLAN = uid(32)
const PRIVATE = uid(101), BUSINESS = uid(102), OTHER = uid(103)
const SPOT_SEK = 0.4

let db: PGlite
const q = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
/** Rows as PostgREST returns them: dates as text. */
const json = async (table: string) => (await q<{ row: Row }>(`select to_jsonb(t) as row from public.${table} t`)).map(({ row }) => row)
async function rpc<T = Row>(name: string, args: unknown[]): Promise<T> {
  await db.query(`select set_config('test.role', 'service_role', false)`)
  await db.exec('set role service_role')
  try {
    return (await q<{ result: T }>(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as result`, args))[0].result
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('test.role', '', false)`)
  }
}

function query(table: string) {
  const tests: Array<(row: Row) => boolean> = []
  const value = (row: Row, column: string) => row[column] as string | null | undefined
  const compare: Record<string, (a: string, b: string) => boolean> = {
    lt: (a, b) => a < b, lte: (a, b) => a <= b, gt: (a, b) => a > b, gte: (a, b) => a >= b }
  let range: [number, number] | null = null
  const rows = async () => {
    const stored = (await q<{ n: string | null }>(`select to_regclass($1)::text as n`, [`public.${table}`]))[0].n ? await json(table) : []
    const found = stored.filter((row) => tests.every((test) => test(row)))
      .sort((a, b) => String(a.valid_from ?? a.id).localeCompare(String(b.valid_from ?? b.id)))
    return range ? found.slice(range[0], range[1] + 1) : found
  }
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'order', 'limit', 'not', 'is']) chain[method] = () => chain
  chain.eq = (column: string, expected: unknown) => { tests.push((row) => row[column] === undefined || row[column] === expected); return chain }
  chain.neq = (column: string, expected: unknown) => { tests.push((row) => row[column] !== expected); return chain }
  chain.in = (column: string, expected: unknown[]) => { tests.push((row) => row[column] === undefined || expected.includes(row[column])); return chain }
  for (const [method, holds] of Object.entries(compare)) {
    chain[method] = (column: string, limit: string) => {
      tests.push((row) => {
        const stored = value(row, column)
        if (stored == null) return false
        return column === 'id' || /^\d{4}-\d{2}-\d{2}$/.test(limit) ? holds(stored, limit) : holds(new Date(stored).toISOString(), new Date(limit).toISOString())
      })
      return chain
    }
  }
  chain.or = (expression: string) => {
    const open = /^valid_to\.is\.null,valid_to\.gte\.(\d{4}-\d{2}-\d{2})$/.exec(expression)
    if (open) tests.push((row) => row.valid_to == null || String(row.valid_to) >= open[1])
    return chain
  }
  chain.range = (from: number, to: number) => { range = [from, to]; return chain }
  chain.maybeSingle = async () => ({ data: (await rows())[0] ?? null, error: null })
  chain.single = chain.maybeSingle
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => rows().then((data) => ({ data, error: null })).then(resolve, reject)
  return chain
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => query(table),
    rpc: async (name: string, args: Row) => {
      try {
        if (name === 'gridex_read_effective_contract_price_timeline_v1') return { data: { kind: 'legacy' }, error: null }
        if (name === 'ediel_require_invoice_source_copies_available_v1') return { data: null, error: null }
        if (name === 'gridex_read_billing_underlay_source_basis_v1') return { data: [], error: null }
        if (name === 'gridex_check_contract_renewal_price_notice_v1') return { data: await rpc(name, [args.p_company_id, args.p_snapshot_id]), error: null }
        if (name === 'gridex_store_billing_underlay_batch') {
          return { data: await rpc(name, [args.p_company_id, JSON.stringify(args.p_commands), null]), error: null }
        }
        return { data: [], error: null }
      } catch (error) {
        const { code, message, detail } = error as { code?: string; message: string; detail?: string }
        return { data: null, error: { code, message, details: detail } }
      }
    },
  },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined, getBillingPeriodLock: async () => null }))
vi.mock('@/lib/billing/sourceBasis', () => ({
  loadQualifiedBillingValues: async (_company: string, ids: string[]) => new Map((await json('normalized_metering_values')).filter((row) => ids.includes(String(row.id))).map((row) => [row.id, { ...row, quantity_kwh: String(row.quantity_kwh) }])),
}))
vi.mock('@/lib/billing/billingGate', () => ({ evaluateBillingGate: () => ({ eligible: true, reasons: [] }) }))
vi.mock('@/lib/billing/consumptionEstimate', async (original) => ({
  ...await original<typeof import('@/lib/billing/consumptionEstimate')>(),
  companyEstimatesMissingConsumption: async () => false, estimateMissingConsumption: async () => null }))
vi.mock('@/lib/billing/historyRequest', () => ({ ensureHistoricalMeteringRequest: async () => 'draft_for_operator' }))
vi.mock('@/lib/pricing/spot/spotImportScheduler', () => ({ ensureSpotPricesForBillingMonth: async () => ({ imported: false }) }))
vi.mock('@/lib/pricing/priceSourceResolver', async (original) => ({
  ...await original<typeof import('@/lib/pricing/priceSourceResolver')>(),
  resolveBasePriceSourceValues: async ({ fixedSekPerKwh }: { fixedSekPerKwh: number | null }) => ({ spotSekPerKwh: SPOT_SEK, fixedSekPerKwh }) }))

function functionDdl(name: string): string {
  const start = schema.indexOf(`CREATE FUNCTION ${name}(`)
  if (start < 0) throw new Error(`${name} not found`)
  const quote = /AS (\$\w*\$)/.exec(schema.slice(start))!
  const body = start + quote.index + quote[0].length
  return `${schema.slice(start, schema.indexOf(quote[1], body) + quote[1].length)};`
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create schema extensions; create schema gridex_billing_source; create schema gridex_received_sources;
    create schema gridex_bilateral_prodat; create schema gridex_regulated_supply;
    create role anon; create role authenticated; create role service_role;
    grant usage on schema auth, public, gridex_billing_source, gridex_received_sources to anon, authenticated, service_role;
    create function auth.role() returns text language sql stable as $$select current_setting('test.role', true)$$;
    create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
    create function public.gridex_is_current_session_allowed() returns boolean language sql stable as $$select false$$;
    create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$select false$$;
    set timezone = 'UTC';`)
  for (const name of ['companies', 'company_memberships', 'audit_logs', 'customers', 'customer_contracts', 'contract_price_snapshots',
    'customer_legal_records', 'platform_table_classification', 'contract_price_options', 'contract_price_option_area_prices',
    'customer_invoices', 'customer_contract_signature_requests', 'price_plan_versions', 'contract_publication_versions', 'contract_product_versions',
    'customer_sites', 'metering_points', 'customer_supply_periods', 'normalized_metering_values', 'billing_underlays', 'billing_underlay_items',
    'billing_underlay_events', 'invoice_export_items']) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
    const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT (public|private|gridex[a-z_]*)\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      return column.startsWith('id uuid') ? 'id uuid primary key default gen_random_uuid()' : column
    })
    await db.exec(`create table public.${name} (${columns.join(', ')})`)
  }
  await db.exec(`alter table public.platform_table_classification add primary key (table_name);
    alter table public.customer_contract_signature_requests add column contract_document jsonb;
    alter table public.customer_contracts add column notice_days integer, add column binding_start_basis text;
    create unique index on public.customers (company_id, id);
    create unique index on public.customer_contracts (company_id, id);
    create unique index on public.contract_price_options (company_id, id);
    create unique index on public.contract_price_snapshots (company_id, contract_id, valid_from);
    create unique index on public.billing_underlays (company_id, customer_id, metering_point_id, underlay_year, underlay_month, billing_period_start, billing_period_end, energy_direction);
    create function public.gridex_actor_has_company_permission(uuid, uuid, text) returns boolean language sql stable as $$select true$$;`)
  await db.exec(schema.match(/CREATE FUNCTION public\.gridex_can_read_company\(p_company_id uuid\)[\s\S]*?\n\$\$;/)![0])
  const term = migration('20261224620000_contract_term_single_source'), binding = migration('20261224670000_contract_binding_from_supply_start')
  const renewalFunction = (source: string, name: string) => source.match(new RegExp(String.raw`CREATE OR REPLACE FUNCTION public\.${name}[\s\S]*?\n\$(?:body|function)\$;`, 'i'))![0]
  await db.exec(renewalFunction(term, 'gridex_contract_binding_end_v1'))
  await db.exec(renewalFunction(binding, 'gridex_contract_binding_start_v1'))
  await db.exec(renewalFunction(binding, 'gridex_contract_binding_ends_on_v1'))
  await db.exec(renewalFunction(term, 'gridex_contract_notice_period_end_v1'))
  // Who may see a protected customer is proven in the r443 protected suites.
  await db.exec(`create schema gridex_protected_customers;
    create function gridex_protected_customers.assert_caller_v1(uuid, uuid) returns void language sql as $$select$$;
    create function gridex_protected_customers.hidden_from_caller_v1() returns setof uuid language sql as $$select null::uuid where false$$`)
  await db.exec(migration('20261224790000_contract_renewal_notices'))
  await db.exec(migration('20261224820000_contract_renewal_price_decisions'))
  await db.exec(migration('20261224880000_contract_renewal_notice_deadline_and_reason'))

  // The billing side: the real store, binding and invoice guard over the ported facts.
  await db.exec(`create table gridex_billing_source.underlay_bindings(underlay_id uuid primary key, company_id uuid, source_basis jsonb, source_basis_hash text, exact_total_kwh numeric, actor_user_id uuid);
    create table gridex_billing_source.correction_journal(underlay_id uuid);
    -- A stored month is locked here: a changed source is refused. Replacement is proven in the r443 billing suites.
    create function gridex_billing_source.invoice_stands_v1(uuid, uuid) returns boolean language sql as $$select false$$;
    create function gridex_billing_source.underlay_finance_hold_v1(uuid, uuid) returns text language sql as $$select 'locked'::text$$;
    create function gridex_billing_source.refuse_finalized_v1(uuid, public.billing_underlays) returns void language plpgsql as $$
      begin raise exception 'billing_source_finalized_underlay_requires_correction' using errcode='55000'; end $$;
    create table gridex_billing_source.test_price_addendum_reviews(company_id uuid, contract_id uuid, effective_at timestamptz);
    create function public.ediel_require_invoice_source_copies_available_v1(uuid, uuid) returns void language sql as $$select$$;
    create function gridex_billing_source.lock_values_v1(uuid, uuid[], uuid) returns void language sql as $$select$$;
    create function gridex_bilateral_prodat.lock_supply_v1() returns void language sql as $$select$$;
    create function gridex_regulated_supply.lock_graph_v1() returns void language sql as $$select$$;
    create function gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods, public.customer_contracts, timestamptz, timestamptz) returns boolean language sql as $$select false$$;
    create function gridex_received_sources.planned_move_out_supply_window_v1(public.customer_supply_periods, public.customer_contracts, timestamptz, timestamptz) returns boolean language sql as $$select false$$;
    create function gridex_billing_source.read_planned_move_out_receipt_v1(public.normalized_metering_values, jsonb) returns jsonb language sql as $$select null::jsonb$$;
    create function gridex_received_sources.billing_supply_basis_v1(uuid, uuid, timestamptz, timestamptz) returns jsonb language sql as $$select '{"qualified":true}'::jsonb$$;
    create function gridex_billing_source.basis_v1(uuid, uuid) returns jsonb language sql as $$select jsonb_build_object('id', $2, 'qualified', true, 'quality', null, 'qualityEstablished', true)$$;
    create function gridex_billing_source.bases_v1(uuid, uuid[], boolean, boolean) returns jsonb language sql as $$select jsonb_agg(gridex_billing_source.basis_v1($1, id) order by ord) from unnest($2) with ordinality u(id, ord)$$;
    create function gridex_billing_source.basis_entry_v1(jsonb) returns jsonb language sql as $$select $1$$;
    -- No earlier underlay exists here, so the batch replaces none. Replacement is proven in the r443 billing suites.
    create function gridex_billing_source.replace_before_batch_v1(uuid, jsonb, uuid) returns uuid[] language sql as $$select '{}'::uuid[]$$;
    create function extensions.digest(bytea, text) returns bytea language sql as $$select sha256($1)$$;`)
  for (const name of ['gridex_billing_source.has_unapplied_test_price_addendum_v1', 'gridex_billing_source.require_no_unapplied_test_price_addendum_v1',
    'gridex_billing_source.require_contract_price_timeline_v1', 'gridex_billing_source.gridex_store_billing_underlay_before_source_v2',
    'public.gridex_store_billing_underlay', 'public.gridex_store_billing_underlay_batch',
    'gridex_billing_source.require_current_invoice_price_timeline_v1', 'gridex_billing_source.guard_price_timeline_invoice_hold_v1',
    'public.gridex_fill_contract_price_snapshot_binding_v1']) await db.exec(functionDdl(name))
  await db.exec(TIMELINE_MIGRATION)
  await db.exec(`create trigger fill_binding before insert on public.contract_price_snapshots for each row execute function public.gridex_fill_contract_price_snapshot_binding_v1();
    create trigger hold_invoice before insert on public.invoice_export_items for each row execute function gridex_billing_source.guard_price_timeline_invoice_hold_v1();
    insert into public.companies(id, name, status) values ('${A}', 'Bolag A AB', 'active'), ('${B}', 'Bolag B AB', 'active');
    insert into public.company_memberships(company_id, user_id, membership_role, status, is_active) values ('${A}', '${OWNER}', 'owner', 'active', true);
    insert into public.customers(id, company_id, customer_type, full_name) values ('${PRIVATE}', '${A}', 'private', 'Kund P'), ('${BUSINESS}', '${A}', 'business', 'Kund F'), ('${OTHER}', '${B}', 'private', 'Kund B');
    insert into public.price_plan_versions(id, company_id, status, locked_at, content_sha256) values ('${PLAN_VERSION}', '${A}', 'published', now(), repeat('a', 64));
    grant select, insert, update, delete on all tables in schema public to service_role;`)
  await db.query(`insert into public.price_plan_versions(id, company_id, status, snapshot_json) values ($1, $2, 'published', $3)`, [VARIABLE_PLAN, A, JSON.stringify({
    contract_type: 'variable_monthly', interval_resolution: 'monthly', energy_direction: 'consumption', base_components: [{ source_type: 'spot', weight_percent: 100, price_area: 'SE3' }],
    price_components: [fee(29), markup] })])
  await db.exec(`insert into public.contract_publication_versions(id, status, energy_direction) values ('${uid(41)}', 'published', 'consumption');
    insert into public.contract_product_versions(id, contract_type, customer_type, price_areas) values ('${uid(42)}', 'variable_monthly', 'both', '{SE3}');
    insert into public.contract_price_options(id, company_id, contract_product_version_id, price_plan_version_id, contract_publication_version_id,
      option_reference, option_code, customer_name, contract_type, binding_months, notice_months, auto_renew_enabled, status, is_default, customer_type)
    values ('${uid(43)}', '${A}', '${uid(42)}', '${VARIABLE_PLAN}', '${uid(41)}', 'rm', 'rm', 'Rörligt månadspris', 'variable_monthly', 0, 1, false, 'active', false, 'both');`)
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec(`truncate public.invoice_export_items, public.billing_underlays, public.billing_underlay_items, public.billing_underlay_events, gridex_billing_source.underlay_bindings,
    public.normalized_metering_values, public.customer_supply_periods, public.contract_renewal_price_decisions, public.contract_renewal_notices,
    public.customer_contract_signature_requests, public.contract_price_snapshots, public.audit_logs, public.metering_points, public.company_contract_renewal_settings cascade;
    truncate public.customer_contracts cascade;`)
})

const fee = (amount: number) => ({ name: 'Månadsavgift', component_code: 'monthly_fee', component_type: 'fixed_monthly_fee', calculation_type: 'fixed_monthly', unit: 'sek_month', amount, status: 'active', vat_applicable: true })
const markup = { name: 'Påslag', component_code: 'spot_markup', component_type: 'spot_markup', calculation_type: 'per_kwh', unit: 'ore_per_kwh', amount: 6 }
/** What a real signed contract also freezes: fees that are never charged at the binding end. */
const oneOffs = [
  { name: 'Startavgift', component_code: 'start_fee', component_type: 'start_fee', calculation_type: 'fixed_once', unit: 'sek_contract', amount: 100, metadata: { lifecycle: 'once_per_contract' } },
  { name: 'Brytavgift', component_code: 'break_fee', component_type: 'break_fee', calculation_type: 'fixed_once', unit: 'sek_event', amount: 500, metadata: { lifecycle: 'event_only', event: 'early_termination' } },
]
const fixedBases = [{ source_type: 'fixed', label: 'Fast pris', weight_percent: 100, fixed_price_sek_per_kwh: 0.895, price_area: 'SE3' }]
const mixBases = [{ source_type: 'spot', label: 'Rörlig andel', weight_percent: 40, price_area: 'SE3' }, { source_type: 'fixed', label: 'Fast andel', weight_percent: 60, fixed_price_sek_per_kwh: 0.895, price_area: 'SE3' }]
const CONTRACT = uid(201), METER = uid(301), PERIOD = uid(302), SIGNED = uid(501)

/** A signed 12-month contract in supply; the binding ends 12 months after `start`. */
async function contract(args: { start: string; customer?: string; mix?: boolean; half?: boolean; monthlyFee?: number; received?: boolean; resolution?: string }) {
  const customer = args.customer ?? PRIVATE, type = args.mix ? 'mixed' : 'fixed', monthly = args.monthlyFee ?? 49
  const bases = args.half ? mixBases.map((base) => ({ ...base, weight_percent: 50 })) : args.mix ? mixBases : fixedBases
  const components = [fee(monthly), ...(args.mix ? [markup] : []), ...oneOffs]
  await db.query(`insert into public.metering_points(id, company_id, customer_id) values ($1, $2, $3)`, [METER, A, customer])
  await db.query(`insert into public.customer_contracts(id, company_id, customer_id, metering_point_id, status, contract_name, contract_number, contract_type, binding_months,
      auto_renew_enabled, starts_at, actual_start_date, binding_start_basis, price_area_used, fixed_price_ore_per_kwh, monthly_fee_sek, start_fee_sek, break_fee_sek, vat_rate,
      energy_direction, price_plan_version_id, contract_price_snapshot_id)
    values ($1, $2, $3, $4, 'active', 'Avtal', 'AV-1', $5, 12, true, $6, $6, 'supply_start', 'SE3', 89.5, $7, 100, 500, 0.25, 'consumption', $8, $9)`,
  [CONTRACT, A, customer, METER, type, args.start, monthly, PLAN_VERSION, SIGNED])
  await db.query(`insert into public.contract_price_snapshots(id, company_id, contract_id, customer_id, price_plan_version_id, pricing_model, snapshot_json, base_price_components_snapshot,
      price_components_snapshot, valid_from, source, snapshot_hash) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'signature_prepare', repeat('a', 64))`,
  [SIGNED, A, CONTRACT, customer, PLAN_VERSION, type, JSON.stringify({ pricing_model: type, contract_type: type, interval_resolution: args.resolution ?? 'monthly', vat_rate: 0.25, price_area: 'SE3',
    energy_direction: 'consumption', ...(args.mix ? {} : { fixed_price_ore_per_kwh: 89.5 }), base_price_components_snapshot: bases, price_components_snapshot: components }),
  JSON.stringify(bases), JSON.stringify(components), args.start])
  await db.query(`insert into public.customer_supply_periods(id, company_id, customer_id, metering_point_id, contract_id, status, start_date, source, source_message_id, market_start_at)
    values ($1, $2, $3, $4, $5, 'active', $6::date, $7, $8, $9)`, [PERIOD, A, customer, METER, CONTRACT, args.start,
    ...(args.received ? ['ediel_qualified_source', uid(99), `${args.start}T00:00:00+01:00`] : ['manual', null, null])])
  await db.query(`insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, used_at, contract_document) values ($1, $2, $3, '2026-01-02T10:00:00Z', $4)`,
    [A, customer, CONTRACT, JSON.stringify({ blocks: [RENEWAL_VARIABLE_PERMISSION_SENTENCE, RENEWAL_MIX_VARIABLE_PERMISSION_SENTENCE, OLD_PRICE_CONTINUES_SENTENCE]
      .map((text) => ({ type: 'paragraph', lines: [[{ text }]] })) })])
  return customer
}
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** The company chooses and locks the price after the binding; the notice is sent in time with it, or not at all. */
async function renew(end: string, choice: 'new_prices' | 'variable_monthly', args: { price?: number; fee?: number; told: boolean }) {
  const mixed = (await q(`select contract_type from public.customer_contracts where id = $1`, [CONTRACT]))[0].contract_type === 'mixed'
  await rpc('gridex_choose_contract_renewal_price_v2', [A, OWNER, CONTRACT, end, choice, args.price ?? null, args.fee ?? null,
    choice === 'variable_monthly' && !mixed ? uid(43) : null, shift(end, -100), 'Våra inköpskostnader för el har ökat.'])
  const locked = await rpc<Row>('gridex_lock_contract_renewal_price_v1', [A, CONTRACT, end, shift(end, -75), null, null])
  expect(locked.status).toBe('locked')
  if (args.told) {
    await db.query(`insert into public.contract_renewal_notices(id, company_id, customer_id, contract_id, kind, term_end_on, due_by, status, channel, sent_at, details)
      select gen_random_uuid(), $1, customer_id, $2, 'binding_end_notice', $3, $3, 'sent', 'post', now(), $4 from public.customer_contracts where id = $2`,
    [A, CONTRACT, end, JSON.stringify({ posted_on: shift(end, -70), renewal_price: { fixed_price_ore_per_kwh: locked.fixed_price_ore_per_kwh, spot_markup_ore_per_kwh: locked.spot_markup_ore_per_kwh,
      monthly_fee_sek: Number(locked.monthly_fee_sek ?? 0) } })])
  }
  return String(locked.successor_snapshot_id)
}
const continueOldPrice = async (end: string) => String((await rpc<Row>('gridex_continue_contract_old_price_v1', [A, CONTRACT, end, end])).continued_snapshot_id)

/** Hourly values of 1 kWh for the month, as whole days, with the hour boundaries of the supply's month. */
async function meter(from: string, until: string) {
  await db.query(`insert into public.normalized_metering_values(company_id, customer_id, metering_point_id, supply_period_id, period_start, period_end, quantity_kwh, unit, direction,
      revision_status, billing_status, billing_gate_status, billing_gate_snapshot, price_area, revision_number)
    select $1, c.customer_id, $2, $3, h, h + interval '1 hour', 1, 'kWh', 'consumption', 'current', 'billable', 'eligible', '{"status":"eligible"}', 'SE3', 1
      from public.customer_contracts c, generate_series($4::timestamptz, $5::timestamptz - interval '1 hour', interval '1 hour') h where c.id = $6`, [A, METER, PERIOD, from, until, CONTRACT])
}
async function bill(month: string) {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  return generateBillingUnderlaysForMonth({ companyId: A, billingMonth: month })
}
const underlays = async (month: string) => (await json('billing_underlays')).filter((row) => Number(row.underlay_month) === Number(month.slice(5)))
  .sort((a, b) => String(a.billing_period_start).localeCompare(String(b.billing_period_start)))
const link = (underlay: unknown) => q(`insert into public.invoice_export_items(company_id, billing_underlay_id) values ($1, $2) returning id`, [A, underlay])

/** Prices the stored underlays, links each to an invoice and returns [snapshot, kWh, energy kr, monthly fee kr]. */
async function invoice(month: string) {
  const { calculatePricingPreviewForUnderlay } = await import('@/lib/pricing/engine')
  const result: unknown[] = []
  for (const row of await underlays(month)) {
    expect(row).toMatchObject({ readiness_status: 'ready', billing_block_reason: null })
    const priced = await calculatePricingPreviewForUnderlay({ companyId: A, billingUnderlayId: String(row.id) })
    expect(priced.errors).toEqual([])
    const isFee = (line: { description: string }) => line.description.includes('avgift')
    const sum = (lines: Array<{ amountExVat: number }>) => Math.round(lines.reduce((total, line) => total + line.amountExVat, 0) * 100) / 100
    result.push([row.contract_price_snapshot_id, Number(row.total_kwh), sum(priced.lines.filter((line) => !isFee(line))), sum(priced.lines.filter(isFee))])
    expect(await link(row.id)).toHaveLength(1)
  }
  return result
}
const FEB = ['2027-01-31T23:00:00Z', '2027-02-28T23:00:00Z'] as const, MARCH = ['2027-02-28T23:00:00Z', '2027-03-31T22:00:00Z'] as const
const E = '2027-03-01', MID = '2027-03-15'

describe.each([['privat', PRIVATE], ['företag', BUSINESS]])('N6: ett förlängt avtal faktureras, %s', (_label, customer) => {
  it('fast pris → nytt fast pris: månaden före på det gamla priset, månaden efter på det nya', async () => {
    await contract({ start: '2026-03-01', customer })
    const next = await renew(E, 'new_prices', { price: 99, fee: 39, told: true })
    await meter(...FEB); await meter(...MARCH)
    expect(await bill('2027-02')).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    expect(await invoice('2027-02')).toEqual([[SIGNED, 672, 601.44, 49]])
    expect(await invoice('2027-03')).toEqual([[next, 743, 735.57, 39]])
  })

  it('fast pris → rörligt månadspris: månadens medelspotpris och påslaget', async () => {
    await contract({ start: '2026-03-01', customer })
    const next = await renew(E, 'variable_monthly', { told: true })
    await meter(...MARCH)
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    expect(await invoice('2027-03')).toEqual([[next, 743, 341.78, 29]]) // 743 × (0,40 + 0,06)
  })

  it('utebliven notis → det gamla priset fortsätter och faktureras, aldrig det nya', async () => {
    await contract({ start: '2026-03-01', customer })
    const next = await renew(E, 'new_prices', { price: 150, told: false })
    await meter(...FEB); await meter(...MARCH)
    // Before the old price is registered nothing after the binding end is billed.
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 0 })
    const continued = await continueOldPrice(E)
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    expect(await invoice('2027-03')).toEqual([[continued, 743, 664.99, 49]])
    // The continued version starts the day before: February still has the signed price.
    expect(await bill('2027-02')).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    expect(await invoice('2027-02')).toEqual([[SIGNED, 672, 601.44, 49]])
    expect((await underlays('2027-03')).some((row) => row.contract_price_snapshot_id === next)).toBe(false)
  })

  it('mix med fast andel: nytt fast pris på den fasta andelen, resten oförändrat', async () => {
    await contract({ start: '2026-03-01', customer, mix: true })
    const next = await renew(E, 'new_prices', { price: 99, told: true })
    await meter(...FEB); await meter(...MARCH)
    await bill('2027-02'); await bill('2027-03')
    expect(await invoice('2027-02')).toEqual([[SIGNED, 672, 508.7, 49]]) // 672 × (0,4 × 0,40 + 0,6 × 0,895 + 0,06)
    expect(await invoice('2027-03')).toEqual([[next, 743, 604.8, 49]]) // 743 × (0,4 × 0,40 + 0,6 × 0,99 + 0,06)
  })
})

describe('N6: priset byts mitt i månaden', () => {
  const days = (first: number, last: number) => (last - first + 1) * 24

  it.each([
    ['lika månadsavgift tas en gång, på den första delen', 49, 49, [49, 0]],
    ['lägre ny månadsavgift tas en gång, på den nya delen', 49, 39, [0, 39]],
    ['högre ny månadsavgift: den tidigare tas en gång', 39, 49, [39, 0]],
    ['ingen ny månadsavgift: ingen avgift för månaden', 49, 0, [0, 0]],
  ])('fast → fast: %s', async (_label, before, after, fees) => {
    await contract({ start: '2026-03-15', monthlyFee: before })
    const next = await renew(MID, 'new_prices', { price: 99, fee: after, told: true })
    await meter(...MARCH)
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 2, needsReview: 0 })
    const first = days(1, 14), second = days(15, 31) - 1
    expect(await invoice('2027-03')).toEqual([[SIGNED, first, Math.round(first * 89.5) / 100, fees[0]], [next, second, Math.round(second * 99) / 100, fees[1]]])
  })

  it('fast → rörligt månadspris', async () => {
    await contract({ start: '2026-03-15' })
    const variable = await renew(MID, 'variable_monthly', { told: true })
    await meter(...MARCH)
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 2, needsReview: 0 })
    expect(await invoice('2027-03')).toEqual([[SIGNED, 336, 300.72, 0], [variable, 407, 187.22, 29]])
  })

  it.each([['new_prices', 331.3], ['variable_monthly', 187.22]] as const)('mix med fast andel, %s', async (choice, amount) => {
    await contract({ start: '2026-03-15', mix: true })
    const next = await renew(MID, choice, { price: choice === 'new_prices' ? 99 : undefined, told: true })
    await meter(...MARCH)
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 2, needsReview: 0 })
    expect(await invoice('2027-03')).toEqual([[SIGNED, 336, 254.35, 49], [next, 407, amount, 0]])
  })

  it('utan besked i tid: dagarna före faktureras, dagarna efter väntar tills det gamla priset är registrerat', async () => {
    await contract({ start: '2026-03-15' })
    await renew(MID, 'new_prices', { price: 99, fee: 0, told: false })
    await meter(...MARCH)
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 1, needsReview: 1 })
    const continued = await continueOldPrice(MID)
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 2, needsReview: 0 })
    // The fee of a price that never applied does not decide the month's fee.
    expect(await invoice('2027-03')).toEqual([[SIGNED, 336, 300.72, 49], [continued, 407, 364.27, 0]])
  })
})

describe('50/50-mix som förlängs till rörligt månadspris', () => {
  const spotLegs = async (snapshot: string) => (await q<{ base: Row[] }>('select base_price_components_snapshot base from public.contract_price_snapshots where id = $1', [snapshot]))[0].base.map((leg) => [leg.source_type, Number(leg.weight_percent)])
  const billed = async () => {
    await contract({ start: '2026-03-01', mix: true, half: true })
    const next = await renew(E, 'variable_monthly', { told: true })
    await meter(...MARCH)
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    expect(await invoice('2027-03')).toEqual([[next, 743, 341.78, 49]]) // 743 × (0,40 + 0,06): hela energin på spotpriset
    return next
  }
  it('en redan låst prisversion med två lika spotandelar faktureras med båda', async () => {
    expect(await spotLegs(await billed())).toEqual([['spot', 50], ['spot', 50]])
  })
  it('en ny prisversion får en spotandel med hela vikten, och en ny fast andel är oförändrad', async () => {
    await db.exec(migration('20261224996300_mixed_price_variable_single_spot_leg'))
    expect(await spotLegs(await billed())).toEqual([['spot', 100]])
  })
})

describe('fast andel efter att låsfunktionen har ändrats', () => {
  it('mix 40/60 med nytt fast pris', async () => {
    await contract({ start: '2026-03-01', mix: true })
    const next = await renew(E, 'new_prices', { price: 99, told: true })
    await meter(...MARCH)
    await bill('2027-03')
    expect(await invoice('2027-03')).toEqual([[next, 743, 604.8, 49]])
  })
})

it('en Edielmånad som slutar kl. 01 sommartid delas inte för en timme: priset byts vid månadsskiftet', async () => {
  await contract({ start: '2026-05-01', received: true })
  const next = await renew('2027-05-01', 'new_prices', { price: 99, fee: 39, told: true })
  await meter('2027-02-28T23:00:00Z', '2027-05-31T23:00:00Z')
  await bill('2027-03'); await bill('2027-04'); await bill('2027-05')
  expect(await invoice('2027-04')).toEqual([[SIGNED, 720, 644.4, 49]])
  expect(await invoice('2027-05')).toEqual([[next, 744, 736.56, 39]])
})

describe('N6: spärren finns kvar för allt som inte är förklarat', () => {
  const applies = async (selected: string, from: string, until: string, company = A) =>
    (await q<{ ok: boolean }>(`select gridex_billing_source.renewal_price_applies_v1($1, $2, $3, $4, $5) as ok`, [company, CONTRACT, selected, from, until]))[0].ok

  it('databasen släpper bara det pris som gäller hela perioden', async () => {
    await contract({ start: '2026-03-15' })
    const next = await renew(MID, 'new_prices', { price: 99, told: true })
    const change = '2027-03-14T23:00:00Z'
    expect(await applies(next, change, MARCH[1])).toBe(true)
    expect(await applies(SIGNED, change, MARCH[1])).toBe(false) // the old price after the change
    expect(await applies(next, ...MARCH)).toBe(false) // the new price before the change
    expect(await applies(SIGNED, ...MARCH)).toBe(false) // the change is inside the period
    expect(await applies(next, change, MARCH[1], B)).toBe(false) // another company
    await db.exec('delete from public.contract_renewal_notices')
    expect(await applies(next, change, MARCH[1])).toBe(false) // no notice
  })

  it('ett sent besked släpper inte det nya priset', async () => {
    await contract({ start: '2026-03-01' })
    const next = await renew(E, 'new_prices', { price: 99, told: true })
    await db.query(`update public.contract_renewal_notices set details = details || '{"posted_on":"2027-01-15"}'`)
    expect(await applies(next, ...MARCH)).toBe(false)
  })

  it('en okänd prisversion bredvid förlängningen håller fakturan, även när den bara finns i databasen', async () => {
    await contract({ start: '2026-03-01' })
    const next = await renew(E, 'new_prices', { price: 99, told: true })
    const unknown = (from: string) => db.query(`insert into public.contract_price_snapshots(company_id, contract_id, customer_id, price_plan_version_id, pricing_model, snapshot_json, valid_from, source, snapshot_hash)
      values ($1, $2, $3, $4, 'fixed', '{"fixed_price_ore_per_kwh": 10, "price_area": "SE3"}', $5, 'staff_note', repeat('b', 64))`, [A, CONTRACT, PRIVATE, PLAN_VERSION, from])
    await meter(...MARCH)
    await bill('2027-03')
    const [stored] = await underlays('2027-03')
    await unknown('2027-03-10')
    expect(await applies(next, ...MARCH)).toBe(false)
    // The invoice link checks the price versions again.
    await expect(link(stored.id)).rejects.toThrow(/price_timeline_invoice_review_required/)
    await db.exec('truncate public.billing_underlays, public.billing_underlay_items, gridex_billing_source.underlay_bindings cascade')
    expect(await bill('2027-03')).toMatchObject({ readyForPricing: 0, needsReview: 1 })
    // An open version from before the binding end: stored, but kept from the invoice as before.
    await db.exec(`delete from public.contract_price_snapshots where valid_from = '2027-03-10'`)
    await unknown('2026-06-01')
    await bill('2027-03')
    const [held] = await underlays('2027-03')
    expect(held).toMatchObject({ billing_block_reason: 'price_timeline_invoice_review_required', invoice_readiness_status: 'blocked' })
    await expect(link(held.id)).rejects.toThrow(/price_timeline_invoice_review_required/)
  })

  it('en månad som redan är sparad och fakturerad ändras inte av prisbytet eller en ny körning', async () => {
    await contract({ start: '2026-03-01' })
    await meter(...FEB)
    await bill('2027-02')
    await invoice('2027-02')
    const before = [await json('billing_underlays'), await json('invoice_export_items'), await q('select * from gridex_billing_source.underlay_bindings')]
    await renew(E, 'new_prices', { price: 150, told: false })
    await continueOldPrice(E) // its version starts on 28 February
    await bill('2027-02')
    expect([await json('billing_underlays'), await json('invoice_export_items'), await q('select * from gridex_billing_source.underlay_bindings')]).toEqual(before)
  })

  it('timpris i den tidigare avtalsperioden delas inte automatiskt', async () => {
    await contract({ start: '2026-03-15', mix: true })
    await renew(MID, 'new_prices', { price: 99, told: true })
    await db.query(`update public.contract_price_snapshots set snapshot_json = snapshot_json || '{"interval_resolution":"hourly"}' where id = $1`, [SIGNED])
    await meter(...MARCH)
    const result = await bill('2027-03')
    expect(result).toMatchObject({ readyForPricing: 0, needsReview: 1 })
    expect(result.results[0].warnings[0]).toMatch(/^billing_price_version_period_charges_require_review:/)
  })
})

it('migreringen kräver exakt den kända versionen och ger ingen roll rätt att köra den nya funktionen', async () => {
  await expect(db.exec(TIMELINE_MIGRATION.replace('create function gridex_billing_source', 'create or replace function gridex_billing_source'))).rejects.toThrow(/renewal_price_timeline_preimage_changed/)
  await db.exec('rollback')
  for (const role of ['anon', 'authenticated', 'service_role']) {
    expect((await q<{ ok: boolean }>(`select has_function_privilege($1, 'gridex_billing_source.renewal_price_applies_v1(uuid,uuid,uuid,timestamptz,timestamptz)', 'execute') as ok`, [role]))[0].ok).toBe(false)
  }
})

describe('nytt pris efter meddelande om ändrade villkor (20261224996400)', () => {
  const RIGHT = 'Vid avtal utan bindningstid, och efter bindningstidens slut, får Bolag A även justera påslaget på den rörliga prisandelen och månadsavgiften vid dokumenterade förändringar av relevanta kostnader.'
  const NOTICE = uid(700)
  const OCT = ['2026-09-30T22:00:00Z', '2026-10-31T23:00:00Z'] as const, SEP = ['2026-08-31T22:00:00Z', '2026-09-30T22:00:00Z'] as const
  beforeAll(async () => {
    await db.exec(migration('20261224996000_one_consumer_definition').split('create or replace function gridex_invoice_groups')[0].replace(/^begin;$/m, ''))
    await db.exec(migration('20261224891300_contract_price_change_requires_notice'))
    await db.exec(migration('20261224996400_terms_change_price_step'))
  })
  const sign = (sentences: string[]) => db.query('update public.customer_contract_signature_requests set contract_document = $1', [JSON.stringify({ blocks: sentences.map((text) => {
    const cut = text.indexOf(' ', text.length / 2) // The company's name (with a full stop in it) and bold words are segments of their own.
    return { type: 'paragraph', lines: [[{ text: text.slice(0, cut) }, ...text.slice(cut).split(/(Bolag A)/).map((part) => part === 'Bolag A' ? { text: 'El & Co. AB', field: 'bolag.kortnamn' } : { text: part })]] }
  }) })])
  const notice = async (sentOn: string, effectiveOn: string, extra: Row = {}) => {
    const row = { id: NOTICE, company_id: A, customer_id: PRIVATE, contract_id: CONTRACT, kind: 'terms_change_notice', occurred_on: sentOn, due_by: effectiveOn, details: { noticeReference: 'BREV-1' }, ...extra }
    await db.query(`insert into public.customer_legal_records (${Object.keys(row).join(', ')}) values (${Object.keys(row).map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row))
  }
  const plan = (amounts: { fixed?: number; fee?: number; markup?: number }) => rpc<Row>('gridex_plan_terms_change_price_v1', [A, OWNER, NOTICE, amounts.fixed ?? null, amounts.fee ?? null, amounts.markup ?? null])
  const apply = () => rpc<Row>('gridex_apply_terms_change_price_v1', [A, OWNER, NOTICE])
  const state = async () => (await rpc<Row[]>('gridex_list_terms_change_prices_v1', [A]))[0]
  const versions = () => q('select id, valid_from::text, source from public.contract_price_snapshots order by valid_from')
  const running = async (sentences = [RIGHT]) => { await contract({ start: '2025-05-01', mix: true }); await db.exec('update public.customer_contracts set binding_months = 0'); await sign(sentences) }
  beforeEach(async () => { await db.exec('delete from public.customer_legal_records') })

  it('gamla priset gäller tills personalen har godkänt; därefter faktureras det nya från dagen i meddelandet', async () => {
    await running()
    await notice('2026-07-20', '2026-10-01')
    expect(await state()).toMatchObject({ state: 'price_missing', current: { fixed_price_ore_per_kwh: 89.5, monthly_fee_sek: 49, spot_markup_ore_per_kwh: 6 }, rights: { fixed_price_ore_per_kwh: false, monthly_fee_sek: true, spot_markup_ore_per_kwh: true } })
    await plan({ markup: 8, fee: 59 })
    expect((await state()).state).toBe('ready')
    expect(await versions()).toHaveLength(1)
    const applied = await apply()
    expect(applied).toMatchObject({ valid_from: '2026-10-01', unchanged: false })
    expect(await apply()).toMatchObject({ valid_from: '2026-10-01', unchanged: true })
    const [, next] = await versions()
    expect(next).toMatchObject({ valid_from: '2026-10-01', source: 'contract_terms_change_price_v1' })
    expect(await state()).toMatchObject({ state: 'applied', valid_from: '2026-10-01' })
    await meter(...SEP); await meter(...OCT)
    expect(await bill('2026-09')).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    expect(await bill('2026-10')).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    expect(await invoice('2026-09')).toEqual([[SIGNED, 720, 545.04, 49]]) // 720 × (0,4 × 0,40 + 0,6 × 0,895 + 0,06)
    expect(await invoice('2026-10')).toEqual([[next.id, 745, 578.87, 59]]) // 745 × (0,4 × 0,40 + 0,6 × 0,895 + 0,08)
    expect((await q(`select action from public.audit_logs where entity_type = 'terms_change_price' order by action`)).map((row) => row.action)).toEqual(['terms_change_price.applied', 'terms_change_price.planned'])
  })

  it('mitt i månaden delas månaden, och tid som redan är fakturerad behåller det tidigare priset', async () => {
    await running()
    await notice('2026-07-20', '2026-10-15')
    await plan({ markup: 8 })
    await apply()
    const [, next] = await versions()
    await meter(...OCT)
    expect(await bill('2026-10')).toMatchObject({ readyForPricing: 2, needsReview: 0 })
    expect(await invoice('2026-10')).toEqual([[SIGNED, 336, 254.35, 49], [next.id, 409, 317.79, 0]])
  })

  it('redan fakturerad tid: höjningen börjar efteråt, en sänkning stoppas', async () => {
    await running()
    await notice('2026-07-20', '2026-10-01')
    await meter(...OCT)
    await bill('2026-10'); await invoice('2026-10')
    await db.query(`insert into public.customer_invoices(id, company_id, contract_id, status, period_start, period_end) values ($1, $2, $3, 'sent', '2026-10-01', '2026-10-31')`, [uid(800), A, CONTRACT])
    await plan({ markup: 4 })
    await expect(apply()).rejects.toThrow('terms_change_price_lower_already_invoiced')
    await plan({ markup: 8 })
    expect(await apply()).toMatchObject({ valid_from: '2026-11-01' })
    await db.exec('delete from public.customer_invoices')
  })

  it('utan ändringsrätt i det signerade avtalet stoppas ändringen', async () => {
    await running(['Vill Bolag A ändra det fasta elpriset, påslaget, månadsavgiften eller andra avtalsvillkor lämnar Bolag A ett särskilt meddelande till Kunden senast två månader innan ändringen träder i kraft.'])
    await notice('2026-07-20', '2026-10-01')
    expect(await state()).toMatchObject({ state: 'blocked', problem: 'terms_change_price_right_missing' })
    await expect(plan({ markup: 8 })).rejects.toThrow('terms_change_price_right_missing')
    await db.exec('update public.customer_contract_signature_requests set contract_document = null')
    await expect(plan({ markup: 8 })).rejects.toThrow('terms_change_price_right_missing')
    await sign([RIGHT])
    await expect(plan({ fixed: 99 })).rejects.toThrow('terms_change_price_right_missing')
    await plan({ markup: 8 })
    // The right is checked again when the price is approved.
    await sign(['Bolag A får inte justera påslaget eller månadsavgiften.'])
    await expect(apply()).rejects.toThrow('terms_change_price_right_missing')
    expect(await versions()).toHaveLength(1)
  })

  it('den fasta andelen ändras bara på årsdagen, och aldrig under bindningstid', async () => {
    const yearly = 'Därefter får Bolag A justera den fasta prisdelen vid respektive årsdag utifrån dokumenterade förändringar i kostnaden.'
    await running([yearly])
    await db.exec(`update public.customer_contracts set actual_start_date = '2025-10-01', starts_at = '2025-10-01', binding_months = 0`)
    await notice('2026-07-20', '2026-11-01')
    await expect(plan({ fixed: 99 })).rejects.toThrow('terms_change_price_right_missing')
    await db.exec('delete from public.customer_legal_records')
    await notice('2026-07-20', '2026-10-01')
    await plan({ fixed: 99 })
    await db.exec('update public.customer_contracts set binding_months = 24')
    expect(await state()).toMatchObject({ state: 'blocked', problem: 'terms_change_price_contract_bound' })
    await expect(apply()).rejects.toThrow('terms_change_price_contract_bound')
    await db.exec('update public.customer_contracts set binding_months = 0')
    await apply()
    await meter(...OCT); await bill('2026-10')
    expect((await invoice('2026-10') as unknown[][])[0].slice(1)).toEqual([745, 606.43, 49]) // 745 × (0,4 × 0,40 + 0,6 × 0,99 + 0,06)
  })

  it('efter bindningstiden måste priset därefter vara avgjort först; sedan tar villkorsändringen över från det', async () => {
    await contract({ start: '2025-09-01', mix: true })
    await notice('2026-07-20', '2026-10-01')
    expect(await state()).toMatchObject({ state: 'blocked', problem: 'terms_change_price_renewal_unsettled' })
    await renew('2026-09-01', 'new_prices', { price: 99, told: false })
    await expect(plan({ markup: 8 })).rejects.toThrow('terms_change_price_renewal_unsettled')
    const continued = await continueOldPrice('2026-09-01')
    await sign([RIGHT])
    await plan({ markup: 8 })
    await apply()
    const next = (await versions()).at(-1)!
    await meter(...SEP); await meter(...OCT)
    expect(await bill('2026-09')).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    expect(await bill('2026-10')).toMatchObject({ readyForPricing: 1, needsReview: 0 })
    expect(await invoice('2026-09')).toEqual([[continued, 720, 545.04, 49]])
    expect(await invoice('2026-10')).toEqual([[next.id, 745, 578.87, 49]])
  })

  it('stoppas före dagen, vid för sent eller återkallat besked, uppsagt avtal, annat bolag och utan behörighet', async () => {
    await running()
    await notice('2026-12-01', '2099-01-01')
    await plan({ markup: 8 })
    expect((await state()).state).toBe('waiting')
    await expect(apply()).rejects.toThrow('terms_change_price_not_due')
    await expect(rpc('gridex_apply_terms_change_price_v1', [B, OWNER, NOTICE])).rejects.toThrow('terms_change_price_amount_required')
    await expect(rpc('gridex_plan_terms_change_price_v1', [B, OWNER, NOTICE, null, null, 9])).rejects.toThrow('terms_change_price_notice_not_found')
    expect(await rpc('gridex_list_terms_change_prices_v1', [B])).toEqual([])
    await expect(plan({ markup: 6 })).rejects.toThrow('terms_change_price_unchanged')
    await expect(plan({})).rejects.toThrow('terms_change_price_amount_required')
    for (const [change, problem] of [[`update public.customer_legal_records set due_by = '2026-12-20'`, 'notice_not_valid'], [`update public.customer_legal_records set closed_at = now()`, 'notice_not_valid']]) {
      await db.exec(`begin; ${change}`)
      expect((await q('select gridex_billing_source.terms_change_price_basis_v1($1, $2) b', [A, NOTICE]))[0].b).toMatchObject({ problem: `terms_change_price_${problem}` })
      await db.exec('rollback')
    }
    await db.exec(`update public.customer_contracts set termination_notice_date = '2026-12-10'`)
    await expect(plan({ markup: 9 })).rejects.toThrow('terms_change_price_contract_terminated')
    await db.exec(`create or replace function public.gridex_actor_has_company_permission(uuid, uuid, text) returns boolean language sql stable as $$select false$$`)
    await expect(plan({ markup: 9 })).rejects.toThrow('terms_change_price_permission_required')
    await expect(apply()).rejects.toThrow('terms_change_price_permission_required')
    await db.exec(`create or replace function public.gridex_actor_has_company_permission(uuid, uuid, text) returns boolean language sql stable as $$select true$$`)
    for (const role of ['anon', 'authenticated']) {
      const { rows } = await db.query<{ ok: boolean }>(`select has_function_privilege($1, 'public.gridex_apply_terms_change_price_v1(uuid,uuid,uuid)', 'execute') or has_table_privilege($1, 'gridex_billing_source.terms_change_prices', 'select') ok`, [role])
      expect(rows[0].ok).toBe(false)
    }
  })

  it('en prisversion kan inte skrivas förbi godkännandet', async () => {
    await running()
    await notice('2026-07-20', '2026-10-01')
    await expect(db.query(`insert into public.contract_price_snapshots(company_id, contract_id, customer_id, valid_from, source) values ($1, $2, $3, '2026-10-01', 'contract_terms_change_price_v1')`, [A, CONTRACT, PRIVATE]))
      .rejects.toThrow('terms_change_price_origin_service_role_required')
  })

  it('läser rätten ur varje avtalsmall', async () => {
    await running()
    const folder = 'lib/contract-documents/starter-templates'
    const rights: Record<string, string> = {}
    for (const file of readdirSync(folder).filter((name) => name.endsWith('.md') && name !== 'DIFFERENCES.md')) {
      const text = read(`${folder}/${file}`).replace(/\{\{#om tidsbestamt\}\}[\s\S]*?\{\{\/om\}\}/g, '').replace(/\{\{[#/]om.*?\}\}/g, '').replaceAll('{{bolag.kortnamn}}', 'Bolag A')
      await sign(text.split(/\n\s*\n/).filter((part) => part.length > 40))
      const found = (await q<{ r: Record<string, boolean> }>('select gridex_billing_source.signed_price_change_rights_v1($1, $2) r', [A, CONTRACT]))[0].r
      rights[file] = ['spot_markup_ore_per_kwh', 'monthly_fee_sek', 'fixed_price_ore_per_kwh'].map((key) => found[key] ? 'x' : '.').join('')
    }
    expect(rights).toEqual(Object.fromEntries(Object.keys(rights).map((file) => [file, file.startsWith('fastpris') ? '...' : file.startsWith('mixpris_fast') ? 'xxx' : 'xx.'])))
    expect(Object.keys(rights).length).toBeGreaterThan(10)
  })
})
