// ediel-defect: D6-Z03-FULLMAKT
// Behaviour tests for supabase/migrations/20261208550000_supplier_switch_power_of_attorney_send_gate.sql
// against the complete GEN export (every table, constraint, trigger and function). The migration text
// runs verbatim. Before it, the send-time Z03 gate (gridex_assert_supplier_switch_ready) relied on
// customer_contract_lifecycle_readiness_v.valid_power_of_attorney, which ignores the signed scope,
// valid_from, expires_at and the metering point. After it, the gate requires the governing fullmakt.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type { PowerOfAttorneyRow } from '@/lib/operations/types'

const MIGRATION = readFileSync('supabase/migrations/20261208550000_supplier_switch_power_of_attorney_send_gate.sql', 'utf8')
const HELPER = 'public.gridex_supplier_switch_power_of_attorney_v1(uuid,uuid,timestamptz)'
const ASSERT = 'public.gridex_assert_supplier_switch_ready(uuid,uuid)'

const id = (n: number) => `5e000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const COMPANY = id(1), OTHER_COMPANY = id(2), CUSTOMER = id(3), OTHER_CUSTOMER = id(4)
const SITE = id(5), OTHER_SITE = id(6), POINT_A = id(7), POINT_B = id(8), FOREIGN_POINT = id(9), CONTRACT = id(10)
// A point at the site without a customer, and one linked to the site only by customer_site_id.
const CUSTOMERLESS_POINT = id(11), CUSTOMER_SITE_POINT = id(12)
const AT = '2026-12-07T10:00:00Z'

let seq = 1000
const uuid = () => id(++seq)

async function seed(db: PGlite, table: string, values: Record<string, unknown>) {
  const [schema, name] = table.split('.')
  const cols = new Map((await db.query<{ attname: string; type: string; required: boolean }>(`
    select a.attname, format_type(a.atttypid, a.atttypmod) as type,
      a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = '' as required
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped`, [schema, name])).rows
    .map((row) => [row.attname, row]))
  const row: Record<string, unknown> = {}
  for (const [col, meta] of cols) {
    if (!meta.required) continue
    const t = meta.type
    row[col] = t.endsWith('[]') ? '{}' : t === 'uuid' ? uuid() : /^(integer|bigint|smallint|numeric)/.test(t) ? 0
      : t === 'boolean' ? false : t.startsWith('timestamp') ? '2026-11-01T00:00:00Z' : t === 'date' ? '2026-11-01'
        : t === 'jsonb' ? {} : 'fixture'
  }
  Object.assign(row, values)
  const names = Object.keys(row)
  for (const n of names) if (!cols.has(n)) throw new Error(`${table}.${n} missing`)
  await db.query(`insert into ${table} (${names.map((n) => `"${n}"`).join(', ')}) values (${names
    .map((n, i) => `$${i + 1}::${cols.get(n)!.type}`).join(', ')})`,
  names.map((n) => (row[n] !== null && typeof row[n] === 'object' ? JSON.stringify(row[n]) : row[n])))
}

// A complete website/admin fullmakt for the contract, site and point; each case changes one fact.
const fullmakt = (extra: Record<string, unknown> = {}) => ({
  id: uuid(), company_id: COMPANY, customer_id: CUSTOMER, contract_id: CONTRACT, customer_contract_id: CONTRACT,
  site_id: SITE, customer_site_id: SITE, metering_point_id: POINT_A, scope: 'supplier_switch',
  signed_scope_snapshot: ['supplier_switch'], status: 'signed', accepted_at: '2026-12-01T10:00:00Z',
  signed_at: '2026-12-01T10:00:00Z', valid_from: '2026-12-01', valid_to: null, valid_until: null, expires_at: null,
  revoked_at: null, created_at: '2026-12-01T10:00:00Z', ...extra,
})

const INVALID: Array<[string, Record<string, unknown>]> = [
  ['awaiting verification (website claim)', { status: 'pending_verification', signed_at: null }],
  ['active instead of signed', { status: 'active' }],
  ['revoked_at set', { revoked_at: '2026-12-05T10:00:00Z' }],
  ['not accepted', { accepted_at: null, signed_at: null }],
  ['accepted after the send time', { accepted_at: '2026-12-08T10:00:00Z', signed_at: '2026-12-08T10:00:00Z' }],
  ['valid_from after the send date', { valid_from: '2026-12-08' }],
  ['valid_to before the send date', { valid_to: '2026-12-06' }],
  ['valid_until before the send date', { valid_until: '2026-12-06' }],
  ['expires_at before the send time', { expires_at: '2026-12-07T09:59:59Z' }],
  ['signed scope without supplier_switch', { signed_scope_snapshot: ['facility_information_lookup'] }],
  ['signed scope that is an object, not an array', { signed_scope_snapshot: { supplier_switch: true } }],
  ['signed scope that is a string, not an array', { signed_scope_snapshot: '"supplier_switch"' }],
  ['signed scope that is JSON null', { signed_scope_snapshot: 'null' }],
  ['another metering point', { metering_point_id: POINT_B }],
  ['a metering point of another company', { metering_point_id: FOREIGN_POINT }],
  ['another site', { site_id: OTHER_SITE, customer_site_id: OTHER_SITE }],
  ['another customer', { customer_id: OTHER_CUSTOMER }],
  ['another company', { company_id: OTHER_COMPANY }],
  ['another contract', { contract_id: id(99), customer_contract_id: id(99) }],
]

// The legacy view compares valid_to/valid_until with CURRENT_DATE and never reads valid_from or expires_at.
const LEGACY_CASES: Record<string, Record<string, unknown>> = {
  valid: {},
  'active instead of signed': { status: 'active' },
  'valid_from in the future': { valid_from: '2099-01-01' },
  'expires_at passed': { expires_at: '2000-01-01T00:00:00Z' },
  'signed scope without supplier_switch': { signed_scope_snapshot: ['facility_information_lookup'] },
  'another metering point': { metering_point_id: POINT_B },
  'a metering point of another company': { metering_point_id: FOREIGN_POINT },
}

describe('20261208550000 supplier switch fullmakt send gate', () => {
  let db: PGlite
  const legacyView: Record<string, boolean> = {}
  let before: Record<string, unknown>

  async function inCase<T>(rows: Array<Record<string, unknown>>, run: () => Promise<T>): Promise<T> {
    await db.exec('begin')
    try {
      await db.exec('set local session_replication_role = replica')
      for (const row of rows) await seed(db, 'public.powers_of_attorney', row)
      await db.exec('set local session_replication_role = origin')
      return await run()
    } finally {
      await db.exec('rollback')
    }
  }
  const governing = async (at = AT) => (await db.query<{ v: string | null }>(
    `select public.gridex_supplier_switch_power_of_attorney_v1($1, $2, $3) as v`, [COMPANY, CONTRACT, at])).rows[0].v
  const viewSaysValid = async () => (await db.query<{ v: boolean }>(
    `select valid_power_of_attorney as v from public.customer_contract_lifecycle_readiness_v where customer_contract_id = $1`, [CONTRACT])).rows[0].v
  const security = async (fn: string) => (await db.query(`select p.prosecdef, p.proconfig, p.provolatile,
      has_function_privilege('anon', p.oid, 'execute') as anon,
      has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
      has_function_privilege('service_role', p.oid, 'execute') as service_role
    from pg_proc p where p.oid = '${fn}'::regprocedure`)).rows[0] as Record<string, unknown>

  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    // Provet visar att grinden själv avvisar statusen 'active', som värdespärren (20261222050000) numera stoppar redan vid skrivning.
    await db.exec('alter table public.powers_of_attorney drop constraint if exists powers_of_attorney_status_check')
    // Production registers every correction-process producer table; the ALWAYS capture trigger requires it.
    await db.exec(`insert into gridex_correction_process.epochs(table_name)
      select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
      where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
    await db.exec(`insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture')`)
    await db.exec(`set session_replication_role = replica`)
    await seed(db, 'public.companies', { id: COMPANY, name: 'S1-E A' })
    await seed(db, 'public.companies', { id: OTHER_COMPANY, name: 'S1-E B' })
    for (const [customer, personalNumber] of [[CUSTOMER, '198112189876'], [OTHER_CUSTOMER, '196408233234']]) {
      await seed(db, 'public.customers', { id: customer, company_id: COMPANY, customer_type: 'private', personal_number: personalNumber })
    }
    for (const site of [SITE, OTHER_SITE]) await seed(db, 'public.customer_sites', { id: site, company_id: COMPANY, customer_id: CUSTOMER })
    // Varje mätpunkt har sitt eget mätpunkts-id och en anläggning (NOT NULL i prod). Punkten som bara
    // länkas via customer_site_id ligger med site_id på kundens andra anläggning.
    await seed(db, 'public.metering_points', { id: POINT_A, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, metering_point_id: '735999000000001101' })
    await seed(db, 'public.metering_points', { id: POINT_B, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, metering_point_id: '735999000000001102' })
    await seed(db, 'public.metering_points', { id: FOREIGN_POINT, company_id: OTHER_COMPANY, customer_id: OTHER_CUSTOMER, site_id: SITE, customer_site_id: SITE, metering_point_id: '735999000000001103' })
    await seed(db, 'public.metering_points', { id: CUSTOMERLESS_POINT, company_id: COMPANY, customer_id: null, site_id: SITE, customer_site_id: SITE, metering_point_id: '735999000000001111' })
    await seed(db, 'public.metering_points', { id: CUSTOMER_SITE_POINT, company_id: COMPANY, customer_id: CUSTOMER, site_id: OTHER_SITE, customer_site_id: SITE, metering_point_id: '735999000000001112' })
    await seed(db, 'public.customer_contracts', { id: CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE,
      customer_site_id: SITE, metering_point_id: POINT_A, status: 'signed' })
    await db.exec(`set session_replication_role = origin`)

    // The defect before the migration: the readiness view accepts these as a valid fullmakt.
    for (const [name, extra] of Object.entries(LEGACY_CASES)) legacyView[name] = await inCase([fullmakt(extra)], viewSaysValid)
    before = await security(ASSERT)
    await db.exec(MIGRATION)
  }, 600_000)

  it('reproduces the lenient legacy predicate the send gate relied on', () => {
    expect(legacyView).toEqual(Object.fromEntries(Object.keys(LEGACY_CASES).map((name) => [name, true])))
  })

  it('returns the fullmakt that is signed, current and bound to the contract, site and point', async () => {
    const valid = fullmakt()
    expect(await inCase([valid], () => governing())).toBe(valid.id)
    const pointless = fullmakt({ metering_point_id: null, signed_scope_snapshot: [] })
    expect(await inCase([pointless], () => governing())).toBe(pointless.id)
    const lastDay = fullmakt({ valid_to: '2026-12-07', valid_until: '2026-12-07' })
    expect(await inCase([lastDay], () => governing('2026-12-07T22:59:59Z'))).toBe(lastDay.id)
    expect(await inCase([lastDay], () => governing('2026-12-07T23:00:00Z'))).toBeNull()
  })

  it.each(INVALID)('rejects a fullmakt that is %s', async (_name, extra) => {
    expect(await inCase([fullmakt(extra)], () => governing())).toBeNull()
  })

  it('chooses the same governing fullmakt as the TypeScript readiness (exact scope, contract point)', async () => {
    const site = { id: SITE, company_id: COMPANY, customer_id: CUSTOMER } as unknown as CustomerSiteRow
    const points = [
      { id: POINT_A, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, status: 'active', meter_point_id: '735999000000000071' },
      { id: POINT_B, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, status: 'active', meter_point_id: '735999000000000072' },
      { id: FOREIGN_POINT, company_id: OTHER_COMPANY, customer_id: OTHER_CUSTOMER, site_id: SITE, status: 'active', meter_point_id: '735999000000000073' },
    ] as unknown as MeteringPointRow[]
    const tsGoverning = (rows: Array<Record<string, unknown>>) => {
      const readiness = evaluateSiteSwitchReadiness({ site, meteringPoints: points, powersOfAttorney: rows as unknown as PowerOfAttorneyRow[],
        // The contract's metering point, as the SQL gate reads customer_contracts.metering_point_id.
        meteringPointId: POINT_A, contractId: CONTRACT, now: new Date(AT) })
      return readiness.issues.some((issue) => issue.code.startsWith('power_of_attorney')) ? null : readiness.latestPowerOfAttorneyId
    }
    const cases: Array<Record<string, unknown>> = [
      {}, { signed_scope_snapshot: [] }, { signed_scope_snapshot: ['Supplier_Switch'] }, { signed_scope_snapshot: [' supplier_switch'] },
      { signed_scope_snapshot: ['SUPPLIER_SWITCH', 'facility_information_lookup'] }, { metering_point_id: null },
      { metering_point_id: POINT_B }, { metering_point_id: FOREIGN_POINT }, { status: 'pending_verification', signed_at: null },
    ]
    const results = []
    for (const extra of cases) {
      const row = fullmakt(extra)
      const sql = await inCase([row], () => governing())
      results.push({ extra, sql, ts: tsGoverning([row]) })
    }
    for (const result of results) expect(result.ts, JSON.stringify(result.extra)).toBe(result.sql)
    // Supplier_Switch is not supplier_switch in either.
    expect(results.find((result) => JSON.stringify(result.extra).includes('Supplier_Switch'))).toMatchObject({ sql: null, ts: null })
  })

  it("applies the same metering point rule as TypeScript: the customer's point, linked by site_id or customer_site_id", async () => {
    const site = { id: SITE, company_id: COMPANY, customer_id: CUSTOMER } as unknown as CustomerSiteRow
    const point = (pointId: string, customerId: string | null, siteId: string | null, customerSiteId: string | null, companyId = COMPANY) =>
      ({ id: pointId, company_id: companyId, customer_id: customerId, site_id: siteId, customer_site_id: customerSiteId, status: 'active' })
    // As switchReadiness loads them: the site's points by site_id, and the points linked by either column.
    const listed = [point(POINT_A, CUSTOMER, SITE, SITE), point(POINT_B, CUSTOMER, SITE, SITE), point(CUSTOMERLESS_POINT, null, SITE, SITE),
      point(FOREIGN_POINT, OTHER_CUSTOMER, SITE, SITE, OTHER_COMPANY)] as unknown as MeteringPointRow[]
    const linked = [...listed, point(CUSTOMER_SITE_POINT, CUSTOMER, OTHER_SITE, SITE)] as unknown as MeteringPointRow[]
    const results = []
    for (const pointId of [POINT_A, CUSTOMERLESS_POINT, CUSTOMER_SITE_POINT, FOREIGN_POINT]) {
      const row = fullmakt({ metering_point_id: pointId })
      // A contract without a point: the point rule alone decides.
      const sql = await inCase([row], async () => {
        await db.exec('set local session_replication_role = replica')
        await db.query(`update public.customer_contracts set metering_point_id = null where id = $1`, [CONTRACT])
        await db.exec('set local session_replication_role = origin')
        return governing()
      })
      const readiness = evaluateSiteSwitchReadiness({ site, meteringPoints: listed, poaMeteringPoints: linked,
        powersOfAttorney: [row as unknown as PowerOfAttorneyRow], meteringPointId: null, contractId: CONTRACT, now: new Date(AT) })
      const ts = readiness.issues.some((issue) => issue.code.startsWith('power_of_attorney')) ? null : readiness.latestPowerOfAttorneyId
      results.push({ pointId, sql: sql === row.id, ts: ts === row.id })
    }
    expect(results).toEqual([
      { pointId: POINT_A, sql: true, ts: true },
      { pointId: CUSTOMERLESS_POINT, sql: false, ts: false },
      { pointId: CUSTOMER_SITE_POINT, sql: true, ts: true },
      { pointId: FOREIGN_POINT, sql: false, ts: false },
    ])
  })

  it('lets the newest matching fullmakt govern so a later revocation or pending claim is not bypassed', async () => {
    const older = fullmakt({ created_at: '2026-11-01T10:00:00Z' })
    expect(await inCase([older, fullmakt({ status: 'revoked', revoked_at: '2026-12-05T10:00:00Z', created_at: '2026-12-02T10:00:00Z' })],
      () => governing())).toBeNull()
    expect(await inCase([older, fullmakt({ status: 'pending_verification', signed_at: null, created_at: '2026-12-02T10:00:00Z' })],
      () => governing())).toBeNull()
    // A newer fullmakt for another point does not shadow the exact one.
    expect(await inCase([older, fullmakt({ metering_point_id: POINT_B, created_at: '2026-12-02T10:00:00Z' })], () => governing())).toBe(older.id)
  })

  describe('gridex_assert_supplier_switch_ready (send-time gate)', () => {
    // Isolate the fullmakt requirement: the readiness view's other gates (agreement, PDF, facility, ...)
    // are replaced by a projection that reports the contract switch-ready.
    async function withOtherGatesReady<T>(rows: Array<Record<string, unknown>>, run: () => Promise<T>): Promise<T> {
      return inCase(rows, async () => {
        await db.exec(`alter view public.customer_contract_lifecycle_readiness_v rename to s1e_readiness_original_v;
          create view public.customer_contract_lifecycle_readiness_v as
            select c.company_id, c.customer_id, c.id as customer_contract_id, true as switch_ready,
              '{}'::text[] as blockers, 'signed'::text as lifecycle_stage from public.customer_contracts c`)
        return run()
      })
    }
    const assertReady = () => db.query<{ r: Record<string, unknown> }>(`select public.gridex_assert_supplier_switch_ready($1, $2) as r`, [COMPANY, CONTRACT])
    const current = (extra: Record<string, unknown> = {}) => fullmakt({ accepted_at: '2020-01-01T00:00:00Z', signed_at: '2020-01-01T00:00:00Z',
      valid_from: '2020-01-01', ...extra })

    it('refuses a Z03 without a valid fullmakt even when every other gate is ready', async () => {
      await withOtherGatesReady([current({ status: 'pending_verification', signed_at: null })], async () => {
        await expect(assertReady()).rejects.toMatchObject({ message: 'supplier_switch_not_ready', detail: 'valid_power_of_attorney_missing' })
      })
      await withOtherGatesReady([current({ metering_point_id: POINT_B })], async () => {
        await expect(assertReady()).rejects.toMatchObject({ detail: 'valid_power_of_attorney_missing' })
      })
    })

    it('passes and records the governing fullmakt when it is valid', async () => {
      const valid = current()
      const result = await withOtherGatesReady([valid], async () => (await assertReady()).rows[0].r)
      expect(result).toMatchObject({ ready: true, contract_id: CONTRACT, power_of_attorney_id: valid.id })
    })

    it('stops the switch request from being queued without a valid fullmakt', async () => {
      const request = uuid()
      await withOtherGatesReady([current({ status: 'pending_verification', signed_at: null })], async () => {
        await db.exec('set local session_replication_role = replica')
        await seed(db, 'public.supplier_switch_requests', { id: request, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE,
          customer_site_id: SITE, metering_point_id: POINT_A, contract_id: CONTRACT, customer_contract_id: CONTRACT, status: 'draft' })
        await db.exec('set local session_replication_role = origin')
        await expect(db.query(`update public.supplier_switch_requests set status = 'queued' where id = $1`, [request]))
          .rejects.toMatchObject({ message: 'supplier_switch_not_ready', detail: 'valid_power_of_attorney_missing' })
      })
    })
  })

  it('keeps the gate SECURITY DEFINER with a locked search_path and service-role-only execute', async () => {
    const after = await security(ASSERT)
    expect(after).toEqual(before)
    expect(after).toMatchObject({ prosecdef: true, proconfig: ['search_path=public, pg_temp'], anon: false, authenticated: false, service_role: true })
    expect(await security(HELPER)).toMatchObject({ prosecdef: false, proconfig: ['search_path=pg_catalog, pg_temp'], provolatile: 's',
      anon: false, authenticated: false, service_role: true })
  })
})
