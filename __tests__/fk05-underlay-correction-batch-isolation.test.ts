// finding: FK-05 (U1)
// FK-05: when the source of an already finalized (source-bound) underlay changed, gridex_store_billing_underlay raises
// 55000 billing_source_finalized_underlay_requires_correction (or 23514 billing_underlay_qualified_source_mismatch when
// the source moved between planning and the write). Neither names the underlay, so the whole company batch rolled back
// and the monthly run failed for every customer. The engine now isolates the refused command by splitting the batch:
// every half that commits keeps its underlays and only the refused underlay is held for review. Drives the real engine;
// its batch RPC is the real gridex_store_billing_underlay_batch + gridex_store_billing_underlay from supabase/schema.sql
// in PGlite (harness from term0105-price-basis-batch-isolation.test.ts).
// R11: the same rollback happened when a new underlay contains a meter value that is already in another finalized
// underlay (23505 billing_meter_value_already_billed, trigger of 20261231640000, installed here unchanged): a corrected
// supply start gives the month a new period, so the store sees a new underlay with an already billed value.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const rpcCalls: Array<{ fn: string; args: Row }> = []
let injectedBatchError: { code: string; message: string } | null = null
let injectedReceiptError: { code: string; message: string; details: string } | null = null

function builder(table: string) {
  const eqs: Array<[string, unknown]> = []
  const rows = () => (tables[table] ?? []).filter(row => eqs.every(([column, value]) => row[column] === value))
  const result = () => Promise.resolve({ data: rows(), error: null })
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'in', 'not', 'lt', 'lte', 'gt', 'gte', 'or', 'order', 'limit', 'is', 'neq'])
    chain[method] = () => chain
  chain.eq = (column: string, value: unknown) => { eqs.push([column, value]); return chain }
  chain.range = result
  chain.maybeSingle = () => Promise.resolve({ data: rows()[0] ?? null, error: null })
  chain.single = chain.maybeSingle
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => result().then(resolve, reject)
  return chain
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => builder(table),
    rpc: async (fn: string, args: Row) => {
      rpcCalls.push({ fn, args })
      if (fn === 'gridex_read_effective_contract_price_timeline_v1') return { data: { kind: 'legacy' }, error: null }
      if (fn === 'gridex_store_underlay_generation_receipt_v1') return storeReceipt(args)
      if (fn !== 'gridex_store_billing_underlay_batch') return { data: null, error: { code: 'XX000', message: `unexpected ${fn}` } }
      if (injectedBatchError) return { data: null, error: { ...injectedBatchError, details: null, hint: null } }
      try {
        const { rows } = await queryAsServiceRole<{ ids: string[] }>(
          'select public.gridex_store_billing_underlay_batch($1, $2, $3) ids',
          [args.p_company_id, JSON.stringify(args.p_commands), args.p_actor_user_id],
        )
        return { data: rows[0].ids, error: null }
      } catch (error) {
        const e = error as { code?: string; message?: string; detail?: string }
        return { data: null, error: { code: e.code, message: e.message, details: e.detail ?? null, hint: null } }
      }
    },
  },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: async () => undefined, getBillingPeriodLock: async () => null }))
vi.mock('@/lib/billing/sourceBasis', () => ({
  loadQualifiedBillingValues: async (_c: string, ids: string[]) => new Map(ids.map(id => [id, (tables.normalized_metering_values ?? []).find(r => r.id === id)])),
}))
vi.mock('@/lib/billing/billingGate', () => ({ evaluateBillingGate: () => ({ eligible: true, reasons: [] }) }))
vi.mock('@/lib/billing/consumptionEstimate', () => ({
  companyEstimatesMissingConsumption: async () => false, estimateMissingConsumption: async () => null, missingWindows: () => [],
}))
vi.mock('@/lib/billing/historyRequest', () => ({ ensureHistoricalMeteringRequest: async () => 'requested' }))

const uuid = (n: number) => `fc050000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const C = uuid(1), OTHER_COMPANY = uuid(2), PV = uuid(7), PP = uuid(10), RUN = uuid(11), LOCK = uuid(12)
type Site = { cu: string; mp: string; sp: string; ct: string; snap: string; nmv: string; site: string; early: string }
const site = (base: number): Site => ({
  cu: uuid(base + 1), mp: uuid(base + 2), sp: uuid(base + 3), ct: uuid(base + 4), snap: uuid(base + 5), nmv: uuid(base + 6), site: uuid(base + 7), early: uuid(base + 8),
})
const SITES = [site(0x100), site(0x200), site(0x300), site(0x400), site(0x500)]
const snapshotJson = {
  snapshot_schema: 'gridex_contract_pricing_v7_signed_receipt', pricing_model: 'spot', price_area: 'SE3',
  energy_direction: 'consumption', markup_ore_per_kwh: 4.9, interval_resolution: 'monthly', vat_rate: 25,
}
const START = '2026-08-31T22:00:00.000Z', END = '2026-09-30T22:00:00.000Z'
const CUT = '2026-09-14T22:00:00.000Z'
const quantities = new Map<string, string>()
/** Sites whose month has two values (START-CUT and CUT-END), by the registered supply start. */
const supplyStart = new Map<string, '2026-09-01' | '2026-09-15'>()

// Finite port of gridex_store_underlay_generation_receipt_v1: the real batch store, then the receipt.
async function storeReceipt(args: Row) {
  if (injectedReceiptError) return { data: null, error: injectedReceiptError }
  try {
    const { rows } = await queryAsServiceRole<{ ids: string[] }>('select public.gridex_store_billing_underlay_batch($1, $2, $3) ids',
      [args.p_company_id, JSON.stringify(args.p_commands), args.p_actor_user_id])
    const saved = (args.p_command_results as Row[]).map((row, index) => ({ ...row, underlayId: rows[0].ids[index] }))
    const results: Row[] = [...args.p_before as Row[], ...saved, ...args.p_after as Row[]]
    const { billingMonth, ...scope } = args.p_scope as Row
    return { data: { billingMonth, scope, sourceTable: 'normalized_metering_values', sourceRows: args.p_source_rows, underlays: results.length,
      readyForPricing: results.filter(row => row.status === 'ready_for_pricing').length,
      needsReview: results.filter(row => row.status === 'needs_review').length, results }, error: null }
  } catch (error) {
    const e = error as { code?: string; message?: string; detail?: string }
    return { data: null, error: { code: e.code, message: e.message, details: e.detail ?? null, hint: null } }
  }
}

const meteringValue = (s: Site) => ({
  id: s.nmv, company_id: C, customer_id: s.cu, metering_point_id: s.mp, supply_period_id: s.sp, site_id: s.site, customer_site_id: s.site,
  period_start: START, period_end: END, quantity_kwh: quantities.get(s.nmv) ?? '612.5', unit: 'kWh', direction: 'consumption',
  revision_status: 'current', billing_status: 'billable', billing_gate_status: 'eligible', billing_gate_snapshot: { status: 'eligible' },
  price_area: 'SE3', metadata: {},
})

function seedEngine(sites: Site[]) {
  tables.normalized_metering_values = sites.flatMap(s => {
    const start = supplyStart.get(s.sp)
    if (!start) return [meteringValue(s)]
    const late = { ...meteringValue(s), period_start: CUT }
    return start === '2026-09-15' ? [late] : [{ ...meteringValue(s), id: s.early, period_end: CUT }, late]
  })
  tables.customer_supply_periods = sites.map(s => ({
    id: s.sp, company_id: C, customer_id: s.cu, metering_point_id: s.mp, contract_id: s.ct, site_id: s.site, customer_site_id: s.site,
    status: 'active', start_date: supplyStart.get(s.sp) ?? '2026-09-01', end_date: null,
  }))
  tables.customer_contracts = sites.map(s => ({
    id: s.ct, company_id: C, customer_id: s.cu, metering_point_id: s.mp, status: 'active', starts_at: '2026-09-01', energy_direction: 'consumption', price_plan_id: PP,
  }))
  tables.contract_price_snapshots = sites.map(s => ({
    id: s.snap, company_id: C, contract_id: s.ct, price_plan_version_id: PV, valid_from: '2026-09-01', valid_to: null, pricing_model: 'spot',
    snapshot_schema_version: 'gridex_contract_pricing_v7_signed_receipt', snapshot_json: snapshotJson,
    base_price_components_snapshot: [{ source_type: 'spot', weight_percent: 100 }], price_components_snapshot: [],
  }))
}

async function generate(sites: Site[], monthly = true, intentKey?: string) {
  rpcCalls.length = 0
  seedEngine(sites)
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  return generateBillingUnderlaysForMonth({
    companyId: C, billingMonth: '2026-09',
    ...(intentKey ? { createdBy: uuid(3), intentKey } : {}),
    ...(monthly && !intentKey ? { createdBy: uuid(3), automationRun: { id: RUN, lockToken: LOCK } } : {}),
  })
}

const schema = readFileSync('supabase/schema.sql', 'utf8')
function schemaFunction(name: string, delimiter: string) {
  const start = schema.indexOf(`CREATE FUNCTION ${name}(`)
  const end = schema.indexOf(`\n${delimiter}`, start)
  if (start < 0 || end < 0) throw new Error(`Missing function definition for ${name}`)
  return schema.slice(start, end + delimiter.length + 1)
}

let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create schema extensions; create schema gridex_billing_source; create schema gridex_received_sources;
    create schema gridex_utilts_binding; create schema gridex_bilateral_prodat; create schema gridex_regulated_supply;
    grant usage on schema public, gridex_billing_source, gridex_received_sources to service_role;
    create table public.billing_underlays(id uuid primary key default gen_random_uuid(), company_id uuid, customer_id uuid, metering_point_id uuid, underlay_year int, underlay_month int,
      billing_period_start date, billing_period_end date, energy_direction text, supply_period_id uuid, total_kwh numeric, payload jsonb, settlement_type text,
      contract_id uuid, status text, billing_block_reason text, source_system text);
    create table public.normalized_metering_values(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid, supply_period_id uuid,
      period_start timestamptz, period_end timestamptz, quantity_kwh numeric, direction text, billing_gate_status text, billing_status text, revision_number int);
    create table public.customer_supply_periods(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid, contract_id uuid, status text, start_date date, end_date date);
    create table public.customer_contracts(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid, status text, starts_at date, ends_at date,
      termination_reason text, contract_type text, fixed_price_ore_per_kwh numeric);
    create table public.contract_price_snapshots(id uuid primary key, company_id uuid, contract_id uuid, price_plan_version_id uuid, snapshot_json jsonb, valid_from date, valid_to date);
    create table public.price_plan_versions(id uuid primary key, company_id uuid, status text, locked_at timestamptz, content_sha256 text);
    create table gridex_billing_source.underlay_bindings(underlay_id uuid primary key, company_id uuid, source_basis jsonb, source_basis_hash text, exact_total_kwh numeric, actor_user_id uuid);
    create table public.billing_underlay_items(id uuid primary key default gen_random_uuid(), company_id uuid, billing_underlay_id uuid, metering_point_id uuid,
      source_normalized_metering_value_id uuid, meter_value_id uuid);
    create table gridex_billing_source.correction_journal(underlay_id uuid);
    create table gridex_received_sources.fixture_qualified_supply(company_id uuid, period_id uuid);
    grant all on all tables in schema public, gridex_billing_source, gridex_received_sources to service_role;
    create function public.ediel_require_invoice_source_copies_available_v1(uuid, uuid) returns void language sql as $$select$$;
    create function gridex_billing_source.lock_values_v1(uuid, uuid[], uuid) returns void language sql as $$select$$;
    create function gridex_bilateral_prodat.lock_supply_v1() returns void language sql as $$select$$;
    create function gridex_regulated_supply.lock_graph_v1() returns void language sql as $$select$$;
    create function gridex_billing_source.require_no_unapplied_test_price_addendum_v1(uuid, uuid, timestamptz, timestamptz) returns void language sql as $$select$$;
    create function gridex_billing_source.has_unapplied_test_price_addendum_v1(uuid, uuid, timestamptz) returns boolean language sql as $$select false$$;
    create function gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods, public.customer_contracts, timestamptz, timestamptz)
      returns boolean language sql as $$select false$$;
    create function gridex_received_sources.planned_move_out_supply_window_v1(public.customer_supply_periods, public.customer_contracts, timestamptz, timestamptz)
      returns boolean language sql as $$select false$$;
    create function gridex_billing_source.is_planned_move_out_underlay_v1(public.billing_underlays, jsonb) returns boolean language sql as $$select false$$;
    create function gridex_billing_source.read_planned_move_out_receipt_v1(public.normalized_metering_values, jsonb) returns jsonb language sql as $$select null::jsonb$$;
    create function gridex_billing_source.ordinary_ended_pricing_v1(public.billing_underlays) returns boolean language sql as $$select false$$;
    create function gridex_received_sources.billing_supply_basis_v1(uuid, uuid, timestamptz, timestamptz) returns jsonb language sql as $$
      select jsonb_build_object('qualified',true) from gridex_received_sources.fixture_qualified_supply where company_id=$1 and period_id=$2$$;
    create function gridex_billing_source.basis_v1(uuid, uuid) returns jsonb language sql as $$
      select jsonb_build_object('qualified',true,'quality',null,'qualityEstablished',true) from public.normalized_metering_values where company_id=$1 and id=$2$$;
    create function gridex_billing_source.bases_v1(uuid, uuid[], boolean, boolean) returns jsonb language sql as $$
      select coalesce(jsonb_agg(gridex_billing_source.basis_v1($1, id) order by ord), '[]') from unnest($2) with ordinality u(id, ord)$$;
    create function gridex_billing_source.basis_entry_v1(jsonb) returns jsonb language sql as $$select $1$$;
    -- Every stored underlay here is locked, so a corrected value is refused. An open underlay is replaced instead (r443 billing suites).
    create function gridex_billing_source.is_live_underlay_v1(u public.billing_underlays) returns boolean language sql as $$select u.status in ('pending','received','validated','exported')$$;
    create function gridex_billing_source.invoice_stands_v1(uuid, uuid) returns boolean language sql as $$select false$$;
    create function gridex_billing_source.underlay_finance_hold_v1(uuid, uuid) returns text language sql as $$select 'locked'::text$$;
    create function gridex_billing_source.refuse_finalized_v1(p_company uuid, u public.billing_underlays) returns void language plpgsql as $$
      begin raise exception 'billing_source_finalized_underlay_requires_correction' using errcode='55000', detail=jsonb_build_object('companyId',p_company,
        'meteringPointId',u.metering_point_id,'energyDirection',u.energy_direction,'underlayId',u.id,'reason','locked')::text; end $$;
    -- No earlier underlay exists here, so the batch replaces none. Replacement is proven in the r443 billing suites.
    create function gridex_billing_source.replace_before_batch_v1(uuid, jsonb, uuid) returns uuid[] language sql as $$select '{}'::uuid[]$$;
    create function extensions.digest(bytea, text) returns bytea language sql as $$select sha256($1) where $2='sha256'$$;
    create function gridex_billing_source.gridex_store_billing_underlay_before_source_v2(uuid,jsonb,jsonb,uuid) returns uuid language sql as $$
      with u as (insert into public.billing_underlays(company_id,customer_id,metering_point_id,underlay_year,underlay_month,billing_period_start,billing_period_end,energy_direction,supply_period_id,total_kwh,payload,contract_id,status)
      values($1,($2->>'customer_id')::uuid,($2->>'metering_point_id')::uuid,($2->>'underlay_year')::int,($2->>'underlay_month')::int,
        (($2->>'billing_period_start')::timestamptz at time zone 'Europe/Stockholm')::date,(($2->>'billing_period_end')::timestamptz at time zone 'Europe/Stockholm')::date,
        $2->>'energy_direction',($2->>'supply_period_id')::uuid,($2->>'total_kwh')::numeric,$2->'payload',($2->>'contract_id')::uuid,$2->>'status') returning id),
      i as (insert into public.billing_underlay_items(company_id,billing_underlay_id,metering_point_id,source_normalized_metering_value_id)
        select $1,u.id,(e->>'metering_point_id')::uuid,(e->>'source_normalized_metering_value_id')::uuid from u cross join jsonb_array_elements($3) e)
      select id from u$$;
  `)
  await db.exec(schemaFunction('public.gridex_normalize_billing_energy_flow', 'end $$;'))
  await db.exec('create trigger normalize_underlay before insert on public.billing_underlays for each row execute function public.gridex_normalize_billing_energy_flow()')
  await db.exec(schemaFunction('gridex_billing_source.require_contract_price_timeline_v1', ' END\n $$;'))
  await db.exec(schemaFunction('public.gridex_store_billing_underlay_batch', '$$;'))
  await db.exec(schemaFunction('public.gridex_store_billing_underlay', 'END $_$;'))
  await db.exec(readFileSync('supabase/migrations/20261231640000_meter_value_billed_once.sql', 'utf8'))
  for (const s of SITES) {
    await db.query('insert into public.customer_supply_periods values($1,$2,$3,$4,$5,$6,$7,null)', [s.sp, C, s.cu, s.mp, s.ct, 'active', '2026-09-01'])
    await db.query('insert into public.customer_contracts values($1,$2,$3,$4,$5,$6,null)', [s.ct, C, s.cu, s.mp, 'active', '2026-09-01'])
    await db.query('insert into public.contract_price_snapshots values($1,$2,$3,$4,$5,$6,null)', [s.snap, C, s.ct, PV, JSON.stringify(snapshotJson), '2026-09-01'])
    await db.query('insert into gridex_received_sources.fixture_qualified_supply values($1,$2)', [C, s.sp])
    await db.query('insert into public.normalized_metering_values values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1)', [
      s.nmv, C, s.cu, s.mp, s.sp, START, END, '612.5', 'consumption', 'eligible', 'billable',
    ])
  }
  await db.query('insert into public.price_plan_versions values($1,$2,$3,now(),$4)', [PV, C, 'active', 'a'.repeat(64)])
})

afterAll(async () => { await db?.close() })

beforeEach(async () => {
  rpcCalls.length = 0
  injectedBatchError = null
  injectedReceiptError = null
  quantities.clear()
  supplyStart.clear()
  await db.exec(`alter table gridex_billing_source.billed_meter_values disable trigger user;
    truncate gridex_billing_source.billed_meter_values, gridex_billing_source.underlay_bindings, public.billing_underlays, public.billing_underlay_items;
    alter table gridex_billing_source.billed_meter_values enable trigger user;`)
  await db.exec("update public.normalized_metering_values set quantity_kwh = 612.5")
})

async function queryAsServiceRole<T>(query: string, args: unknown[]) {
  await db.exec('set role service_role')
  try {
    return await db.query<T>(query, args)
  } finally {
    await db.exec('reset role')
  }
}

async function storedUnderlays(): Promise<Array<{ id: string; contract_id: string; total_kwh: string }>> {
  const { rows } = await db.query<{ id: string; contract_id: string; total_kwh: string }>(
    'select id, contract_id, total_kwh::text from public.billing_underlays order by contract_id')
  return rows
}

// A finalized underlay's metering value is corrected after it was bound.
async function correctSource(s: Site, quantity: string) {
  quantities.set(s.nmv, quantity)
  await db.query('update public.normalized_metering_values set quantity_kwh=$1 where id=$2', [quantity, s.nmv])
}

const correctionHeld = (result: { results: Array<{ status: string; underlayId: string | null; warnings: string[] }> }) =>
  result.results.filter(r => r.status === 'needs_review' && r.warnings.some(w => w.startsWith('billing_source_finalized_underlay_requires_correction:')))

describe('FK-05 a source correction does not stop the monthly run', () => {
  it('stores every other customer and holds only the corrected underlay for review', async () => {
    const [a, b] = SITES
    const first = await generate([a, b])
    expect(first.readyForPricing).toBe(2)
    const firstIds = new Map((await storedUnderlays()).map(u => [u.contract_id, u.id]))

    await correctSource(b, '700')
    const second = await generate([a, b])

    // A keeps its stored, unchanged underlay; B's finalized underlay is not rewritten.
    expect(second.readyForPricing).toBe(1)
    const stored = second.results.filter(r => r.underlayId)
    expect(stored.map(r => r.underlayId)).toEqual([firstIds.get(a.ct)])
    const held = correctionHeld(second)
    expect(held).toHaveLength(1)
    expect(held[0].underlayId).toBeNull()
    expect(second.needsReview).toBe(1)
    expect((await storedUnderlays()).map(u => [u.contract_id, u.total_kwh])).toEqual([[a.ct, '612.5'], [b.ct, '612.5']])
  })

  it('isolates the corrected underlay among many and commits the rest in batches', async () => {
    // Only the middle site was finalized earlier; the other four are new underlays in this run.
    await generate([SITES[2]])
    await correctSource(SITES[2], '1')

    const result = await generate(SITES)
    expect(result.readyForPricing).toBe(4)
    expect(correctionHeld(result)).toHaveLength(1)
    const storedContracts = result.results.filter(r => r.underlayId).length
    expect(storedContracts).toBe(4)
    expect((await storedUnderlays()).map(u => u.contract_id).sort()).toEqual(SITES.map(s => s.ct).sort())
    // The first attempt carried all five commands; no batch after it carried more than the half it split from.
    const batches = rpcCalls.filter(c => c.fn === 'gridex_store_billing_underlay_batch').map(c => (c.args.p_commands as unknown[]).length)
    expect(batches[0]).toBe(5)
    expect(batches.slice(1).every(n => n < 5)).toBe(true)
    // Every batch stays inside the run's company.
    expect(rpcCalls.filter(c => c.fn === 'gridex_store_billing_underlay_batch').every(c => c.args.p_company_id === C)).toBe(true)
  })

  it('isolates a source that moved between planning and the write (qualified source mismatch)', async () => {
    const [a, b] = SITES
    // The engine planned 612.5 kWh for B, but the stored source now differs.
    await db.query("update public.normalized_metering_values set quantity_kwh=650 where id=$1", [b.nmv])
    const result = await generate([a, b])
    expect(result.readyForPricing).toBe(1)
    // This refusal names no metering point; the engine finds the command by splitting the batch.
    expect(result.results.filter(r => r.status === 'needs_review' && r.warnings.some(w => w.startsWith('billing_source_correction_required:')))).toHaveLength(1)
    expect((await storedUnderlays()).map(u => u.contract_id)).toEqual([a.ct])
  })

  it('still fails the run for an error that is not a correction', async () => {
    injectedBatchError = { code: '42501', message: 'service_role_required' }
    await expect(generate(SITES.slice(0, 2))).rejects.toMatchObject({ message: 'service_role_required' })
    expect(rpcCalls.filter(c => c.fn === 'gridex_store_billing_underlay_batch')).toHaveLength(1)
  })

  it('a correction in another company never touches this run', async () => {
    const [a] = SITES
    await db.query('insert into public.billing_underlays(company_id, customer_id, metering_point_id, contract_id) values($1,$2,$3,$4)',
      [OTHER_COMPANY, a.cu, a.mp, a.ct])
    const result = await generate([a])
    expect(result.readyForPricing).toBe(1)
    expect(correctionHeld(result)).toHaveLength(0)
    await db.exec(`delete from public.billing_underlays where company_id='${OTHER_COMPANY}'`)
  })

  it('a manual run without an automation run also isolates the correction', async () => {
    const [a, b] = SITES
    await generate([a, b], false)
    await correctSource(a, '3')
    const result = await generate([a, b], false)
    expect(result.readyForPricing).toBe(1)
    expect(correctionHeld(result)).toHaveLength(1)
  })
})

// The month of a site as two values, first with a supply start on the 15th.
async function splitMonth(s: Site) {
  await db.query("update public.normalized_metering_values set period_start=$1 where id=$2", [CUT, s.nmv])
  await db.query(`insert into public.normalized_metering_values values($1,$2,$3,$4,$5,$6,$7,612.5,'consumption','eligible','billable',1)
    on conflict (id) do nothing`, [s.early, C, s.cu, s.mp, s.sp, START, CUT])
  supplyStart.set(s.sp, '2026-09-15')
}
const alreadyBilled = (result: { results: Array<{ status: string; underlayId: string | null; warnings: string[] }> }) =>
  result.results.filter(r => r.status === 'needs_review' && r.warnings.some(w => w.startsWith('billing_meter_value_already_billed:')))

describe('R11 a value that is already billed in another period does not stop the run', () => {
  afterEach(async () => {
    await db.query('update public.normalized_metering_values set period_start=$1 where id = any($2)', [START, SITES.map(s => s.nmv)])
  })

  it.each([['monthly', true], ['manual', false]] as const)('%s run: stores the others and holds the contract whose period changed', async (_label, monthly) => {
    const [a, b, c] = SITES
    await splitMonth(b)
    expect((await generate([b], monthly)).readyForPricing).toBe(1)
    supplyStart.set(b.sp, '2026-09-01') // the supply start is corrected after the first underlay was finalized

    const result = await generate([a, b, c], monthly)
    expect(result).toMatchObject({ readyForPricing: 2, needsReview: 1 })
    expect(alreadyBilled(result)).toHaveLength(1)
    expect(correctionHeld(result)).toHaveLength(0)
    expect((await storedUnderlays()).map(u => [u.contract_id, u.total_kwh])).toEqual([[a.ct, '612.5'], [b.ct, '612.5'], [c.ct, '612.5']])
  })

  it('a manual run with a receipt holds the named contract and stores the others in one receipt', async () => {
    const [a, b, c] = SITES
    await splitMonth(b)
    await generate([b])
    supplyStart.set(b.sp, '2026-09-01')

    const result = await generate([a, b, c], false, 'intent-r11')
    expect(result).toMatchObject({ readyForPricing: 2, needsReview: 1 })
    expect(alreadyBilled(result)).toHaveLength(1)
    const receipts = rpcCalls.filter(call => call.fn === 'gridex_store_underlay_generation_receipt_v1')
    expect(receipts.map(call => (call.args.p_commands as Array<{ underlay: Row }>).map(({ underlay }) => underlay.contract_id)))
      .toEqual([[a.ct, b.ct, c.ct], [a.ct, c.ct]])
  })

  it('a manual run with a receipt for one metering point holds a source correction instead of failing', async () => {
    const [a] = SITES
    await generate([a])
    await correctSource(a, '700')
    const result = await generate([a], false, 'intent-fk05')
    expect(result).toMatchObject({ readyForPricing: 0, needsReview: 1 })
    expect(correctionHeld(result)).toHaveLength(1)
  })

  it('a receipt run still fails when the refusal names another company', async () => {
    injectedReceiptError = { code: '23505', message: 'billing_meter_value_already_billed', details: JSON.stringify({ companyId: OTHER_COMPANY, contractId: SITES[0].ct }) }
    await expect(generate(SITES.slice(0, 2), false, 'intent-foreign')).rejects.toMatchObject({ message: 'billing_meter_value_already_billed' })
  })

  it('the same value id billed by another company does not hold this company', async () => {
    const [a] = SITES
    const foreign = uuid(0x900)
    await db.query('insert into public.billing_underlays(id, company_id, metering_point_id, contract_id) values($1,$2,$3,$4)', [foreign, OTHER_COMPANY, a.mp, uuid(0x901)])
    await db.query('insert into public.billing_underlay_items(company_id,billing_underlay_id,metering_point_id,source_normalized_metering_value_id) values($1,$2,$3,$4)',
      [OTHER_COMPANY, foreign, a.mp, a.nmv])
    await db.query('insert into gridex_billing_source.underlay_bindings(underlay_id,company_id) values($1,$2)', [foreign, OTHER_COMPANY])
    const result = await generate([a])
    expect(result).toMatchObject({ readyForPricing: 1, needsReview: 0 })
  })
})
