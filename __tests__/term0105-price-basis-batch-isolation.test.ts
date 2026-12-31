// finding: TERM01.05
// simulation: TERM01.05
// TERM01.05: one contract whose supply/contract/price basis no longer covers the month (its price version was
// closed mid-month after planning) made gridex_store_billing_underlay raise 23514
// billing_underlay_supply_contract_price_basis_required, which rolled back the whole company batch. The forward
// migration 20261205160000 names the refused contract in DETAIL and the engine isolates exactly that contract,
// then re-sends the remaining commands as a new atomic batch. Drives the real engine; its batch RPC is the real
// gridex_store_billing_underlay_batch + gridex_store_billing_underlay from supabase/schema.sql in PGlite
// (harness adapted from billing-term0203-zero-consumption-readiness.test.ts). Finite ports as there.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const rpcCalls: Array<{ fn: string; args: Row }> = []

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

// Rättelsen av fakturerade uppskattningar har egna prov (ratta-u-estimate-calculation och ratta-u-estimate-sql).
vi.mock('@/lib/billing/estimateCorrections', () => ({ saveEstimateCorrections: async () => [] }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => builder(table),
    rpc: async (fn: string, args: Row) => {
      rpcCalls.push({ fn, args })
      if (fn === 'gridex_read_effective_contract_price_timeline_v1') return { data: { kind: 'legacy' }, error: null }
      if (fn !== 'gridex_store_billing_underlay_batch') return { data: null, error: { code: 'XX000', message: `unexpected ${fn}` } }
      try {
        const { rows } = await queryAsServiceRole<{ ids: string[] }>(
          'select public.gridex_store_billing_underlay_batch($1, $2, $3) ids',
          [args.p_company_id, JSON.stringify(args.p_commands), args.p_actor_user_id],
        )
        return { data: rows[0].ids, error: null }
      } catch (error) {
        // PostgREST error shape: SQLSTATE, message and DETAIL as details.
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

const uuid = (n: number) => `21000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const C = uuid(1), PV = uuid(7), PP = uuid(10)
type Site = { cu: string; mp: string; sp: string; ct: string; snap: string; nmv: string; site: string }
const site = (base: number): Site => ({
  cu: uuid(base + 1), mp: uuid(base + 2), sp: uuid(base + 3), ct: uuid(base + 4), snap: uuid(base + 5), nmv: uuid(base + 6), site: uuid(base + 7),
})
const OK = site(0x100)
const REFUSED = site(0x200)
const snapshotJson = {
  snapshot_schema: 'gridex_contract_pricing_v7_signed_receipt', pricing_model: 'spot', price_area: 'SE3',
  energy_direction: 'consumption', markup_ore_per_kwh: 4.9, interval_resolution: 'monthly', vat_rate: 25,
}
const START = '2026-08-31T22:00:00.000Z', END = '2026-09-30T22:00:00.000Z'

const meteringValue = (s: Site) => ({
  id: s.nmv, company_id: C, customer_id: s.cu, metering_point_id: s.mp, supply_period_id: s.sp, site_id: s.site, customer_site_id: s.site,
  period_start: START, period_end: END, quantity_kwh: '612.5', unit: 'kWh', direction: 'consumption',
  revision_status: 'current', billing_status: 'billable', billing_gate_status: 'eligible', billing_gate_snapshot: { status: 'eligible' },
  price_area: 'SE3', metadata: {},
})

// The engine plans from an open-ended price version for both contracts.
function seedEngine() {
  rpcCalls.length = 0
  tables.normalized_metering_values = [OK, REFUSED].map(meteringValue)
  tables.customer_supply_periods = [OK, REFUSED].map(s => ({
    id: s.sp, company_id: C, customer_id: s.cu, metering_point_id: s.mp, contract_id: s.ct, site_id: s.site, customer_site_id: s.site,
    status: 'active', start_date: '2026-09-01', end_date: null,
  }))
  tables.customer_contracts = [OK, REFUSED].map(s => ({
    id: s.ct, company_id: C, customer_id: s.cu, metering_point_id: s.mp, status: 'active', starts_at: '2026-09-01', energy_direction: 'consumption', price_plan_id: PP,
  }))
  tables.contract_price_snapshots = [OK, REFUSED].map(s => ({
    id: s.snap, company_id: C, contract_id: s.ct, price_plan_version_id: PV, valid_from: '2026-09-01', valid_to: null, pricing_model: 'spot',
    snapshot_schema_version: 'gridex_contract_pricing_v7_signed_receipt', snapshot_json: snapshotJson,
    base_price_components_snapshot: [{ source_type: 'spot', weight_percent: 100 }], price_components_snapshot: [],
  }))
  tables.billing_underlays = []
  tables.billing_underlay_items = []
}

async function generate() {
  seedEngine()
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  return generateBillingUnderlaysForMonth({ companyId: C, billingMonth: '2026-09' })
}

const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261205160000_term0105_price_basis_contract_scope.sql', 'utf8')
function schemaFunction(name: string, delimiter: string, source = schema) {
  const start = source.indexOf(`CREATE FUNCTION ${name}(`)
  const end = source.indexOf(`\n${delimiter}`, start)
  if (start < 0 || end < 0) throw new Error(`Missing function definition for ${name}`)
  return source.slice(start, end + delimiter.length + 1)
}
const OLD_RAISE = ` THEN RAISE EXCEPTION 'billing_underlay_supply_contract_price_basis_required' USING ERRCODE='23514'; END IF;`
const NEW_RAISE = ` THEN RAISE EXCEPTION 'billing_underlay_supply_contract_price_basis_required' USING ERRCODE='23514',
  DETAIL=jsonb_build_object('companyId',p_company_id,'contractId',p_underlay->>'contract_id','reason','supply_contract_price_basis')::text; END IF;`
const PRE_SHA = '24da325a8f33097bba221deece88be7d42bd3ad0d6343eca44f7f66beeab6240'
const POST_SHA = 'ce260ffd83523b045e1d42b8b3c459c158aae648ce0cacc186df5ae3078d106f'
// The main body rebuilt from a capture that holds the forward but not PR #1607, which later extends the store.
const storeCaptureRef = '9fc7e8fad0d10acb78f02aa4e794fd726a932861'
const storeCapture = execFileSync('git', ['show', `${storeCaptureRef}:supabase/schema.sql`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const storePre = schemaFunction('public.gridex_store_billing_underlay', 'END $_$;', storeCapture).replace(NEW_RAISE, OLD_RAISE)
const sha = (value: string) => createHash('sha256').update(value).digest('hex')

let db: PGlite

async function storeSha(): Promise<string> {
  const { rows } = await db.query<{ src: string }>(
    "select prosrc src from pg_proc where oid='public.gridex_store_billing_underlay(uuid,jsonb,jsonb,uuid)'::regprocedure")
  return sha(rows[0].src)
}

async function installMainStore() {
  await db.exec(storePre.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
  expect(await storeSha()).toBe(PRE_SHA)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role service_role; create schema extensions; create schema gridex_billing_source; create schema gridex_received_sources;
    create schema gridex_utilts_binding; create schema gridex_bilateral_prodat; create schema gridex_regulated_supply;
    grant usage on schema public, gridex_billing_source, gridex_received_sources to service_role;
    create table public.billing_underlays(id uuid primary key default gen_random_uuid(), company_id uuid, customer_id uuid, metering_point_id uuid, underlay_year int, underlay_month int,
      billing_period_start date, billing_period_end date, energy_direction text, supply_period_id uuid, total_kwh numeric, payload jsonb, settlement_type text,
      contract_id uuid);
    create table public.normalized_metering_values(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid, supply_period_id uuid,
      period_start timestamptz, period_end timestamptz, quantity_kwh numeric, direction text, billing_gate_status text, billing_status text, revision_number int);
    create table public.customer_supply_periods(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid, contract_id uuid, status text, start_date date, end_date date);
    create table public.customer_contracts(id uuid primary key, company_id uuid, customer_id uuid, metering_point_id uuid, status text, starts_at date, ends_at date,
      termination_reason text, contract_type text, fixed_price_ore_per_kwh numeric);
    create table public.contract_price_snapshots(id uuid primary key, company_id uuid, contract_id uuid, price_plan_version_id uuid, snapshot_json jsonb, valid_from date, valid_to date);
    create table public.price_plan_versions(id uuid primary key, company_id uuid, status text, locked_at timestamptz, content_sha256 text);
    create table gridex_billing_source.underlay_bindings(underlay_id uuid primary key, company_id uuid, source_basis jsonb, source_basis_hash text, exact_total_kwh numeric, actor_user_id uuid);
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
    -- No earlier underlay exists here, so the batch replaces none. Replacement is proven in the r443 billing suites.
    create function gridex_billing_source.replace_before_batch_v1(uuid, jsonb, uuid) returns uuid[] language sql as $$select '{}'::uuid[]$$;
    create function extensions.digest(bytea, text) returns bytea language sql as $$select sha256($1) where $2='sha256'$$;
    create function gridex_billing_source.gridex_store_billing_underlay_before_source_v2(uuid,jsonb,jsonb,uuid) returns uuid language sql as $$
      insert into public.billing_underlays(company_id,customer_id,metering_point_id,underlay_year,underlay_month,billing_period_start,billing_period_end,energy_direction,supply_period_id,total_kwh,payload,contract_id)
      values($1,($2->>'customer_id')::uuid,($2->>'metering_point_id')::uuid,($2->>'underlay_year')::int,($2->>'underlay_month')::int,
        (($2->>'billing_period_start')::timestamptz at time zone 'Europe/Stockholm')::date,(($2->>'billing_period_end')::timestamptz at time zone 'Europe/Stockholm')::date,
        $2->>'energy_direction',($2->>'supply_period_id')::uuid,($2->>'total_kwh')::numeric,$2->'payload',($2->>'contract_id')::uuid) returning id$$;
  `)
  await db.exec(schemaFunction('public.gridex_normalize_billing_energy_flow', 'end $$;'))
  await db.exec('create trigger normalize_underlay before insert on public.billing_underlays for each row execute function public.gridex_normalize_billing_energy_flow()')
  await db.exec(schemaFunction('gridex_billing_source.require_contract_price_timeline_v1', ' END\n $$;'))
  await db.exec(schemaFunction('public.gridex_store_billing_underlay_batch', '$$;'))
  await db.exec(storePre)
  for (const s of [OK, REFUSED]) {
    await db.query('insert into public.customer_supply_periods values($1,$2,$3,$4,$5,$6,$7,null)', [s.sp, C, s.cu, s.mp, s.ct, 'active', '2026-09-01'])
    await db.query('insert into public.customer_contracts values($1,$2,$3,$4,$5,$6,null)', [s.ct, C, s.cu, s.mp, 'active', '2026-09-01'])
    // REFUSED: the price version was closed on 2026-09-15 after the engine planned the month.
    await db.query('insert into public.contract_price_snapshots values($1,$2,$3,$4,$5,$6,$7)',
      [s.snap, C, s.ct, PV, JSON.stringify(snapshotJson), '2026-09-01', s === REFUSED ? '2026-09-15' : null])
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
  await db.exec('truncate gridex_billing_source.underlay_bindings, public.billing_underlays')
  await installMainStore()
})

async function queryAsServiceRole<T>(query: string, args: unknown[]) {
  await db.exec('set role service_role')
  try {
    return await db.query<T>(query, args)
  } finally {
    await db.exec('reset role')
  }
}

async function storedContracts(): Promise<string[]> {
  const { rows } = await db.query<{ contract_id: string }>('select contract_id from public.billing_underlays order by contract_id')
  return rows.map(r => r.contract_id)
}

async function applyMigration() {
  await db.exec(migration)
}

describe('TERM01.05 price basis refusal isolates the contract, not the batch', () => {
  it('main: one refused contract rolls back the whole batch without naming the contract', async () => {
    await expect(generate()).rejects.toMatchObject({
      code: '23514', message: 'billing_underlay_supply_contract_price_basis_required', details: null,
    })
    expect(await storedContracts()).toEqual([])
  })

  it('forward: names the refused contract in DETAIL and keeps the batch atomic', async () => {
    await applyMigration()
    expect(await storeSha()).toBe(POST_SHA)
    await expect(generate()).resolves.toBeTruthy()
    const batches = rpcCalls.filter(c => c.fn === 'gridex_store_billing_underlay_batch')
    // First attempt carried both contracts and was refused as a whole (nothing from it persisted).
    expect((batches[0].args.p_commands as Array<{ underlay: Row }>).map(c => c.underlay.contract_id).sort()).toEqual([OK.ct, REFUSED.ct].sort())
    let refusal: { code?: string; detail?: string } = {}
    try {
      await queryAsServiceRole('select public.gridex_store_billing_underlay_batch($1,$2,null)', [C, JSON.stringify(batches[0].args.p_commands)])
    } catch (error) { refusal = error as typeof refusal }
    expect(refusal.code).toBe('23514')
    expect(JSON.parse(refusal.detail ?? 'null')).toEqual({ companyId: C, contractId: REFUSED.ct, reason: 'supply_contract_price_basis' })
  })

  it('engine stores the unaffected contract and holds only the refused one for review', async () => {
    await applyMigration()
    const result = await generate()
    const batches = rpcCalls.filter(c => c.fn === 'gridex_store_billing_underlay_batch')
    expect(batches).toHaveLength(2)
    expect((batches[1].args.p_commands as Array<{ underlay: Row }>).map(c => c.underlay.contract_id)).toEqual([OK.ct])
    expect(await storedContracts()).toEqual([OK.ct])
    const stored = result.results.filter(r => r.underlayId)
    expect(stored).toHaveLength(1)
    expect(stored[0].status).toBe('ready_for_pricing')
    const held = result.results.filter(r => r.status === 'needs_review' &&
      r.warnings.some(w => w.startsWith('billing_underlay_supply_contract_price_basis_required:')))
    expect(held).toHaveLength(1)
    expect(held[0].underlayId).toBeNull()
    expect(result.readyForPricing).toBe(1)
  })

  it('migration is fail-closed on an unexpected body and a no-op on re-apply', async () => {
    await applyMigration()
    await applyMigration()
    expect(await storeSha()).toBe(POST_SHA)
    await db.exec(storePre.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION').replace("ERRCODE='23514'; END IF;\n legal_basis", "ERRCODE='23514'; END IF;\n  legal_basis"))
    await expect(applyMigration()).rejects.toThrow(/term0105_store_billing_underlay_precondition_failed/)
  })

  it('keeps the contract named in DETAIL in the current store', () => {
    const current = schemaFunction('public.gridex_store_billing_underlay', 'END $_$;')
    expect(current).toContain(NEW_RAISE)
    expect(current).not.toContain(OLD_RAISE)
  })

  it('pins the reviewed body transformation', () => {
    expect(sha(storePre.slice(storePre.indexOf('AS $_$') + 6, storePre.lastIndexOf('$_$;')))).toBe(PRE_SHA)
    const post = storePre.replace(OLD_RAISE, NEW_RAISE)
    expect(sha(post.slice(post.indexOf('AS $_$') + 6, post.lastIndexOf('$_$;')))).toBe(POST_SHA)
    expect(migration).toContain(PRE_SHA)
  })
})
