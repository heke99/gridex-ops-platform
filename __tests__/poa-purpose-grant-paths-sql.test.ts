// masterplan: AVT-026, AVT-067 (owner decision 2026-12-19)
// Every path that grants a fullmakt sets the same purpose flags for the same
// signed scopes: a supplier-switch fullmakt gives grid-owner data and the
// current supplier's contract; facility lookup adds metering data; nothing
// more. The SQL paths' own flag expressions are read from their migrations and
// evaluated in PostgreSQL (PGlite); the TS paths run the shared rule and the
// real authorization-scope writer. Each resulting row is inserted for two
// companies under the forward insert check 20261219520000, which refuses a
// row whose flags differ from its signed scopes. Not hosted RLS or production.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const captured: Array<Record<string, unknown>> = []
vi.mock('@/lib/supabase/service', () => {
  const query = () => {
    const chain: Record<string, unknown> = {}
    for (const name of ['select', 'eq', 'in', 'is', 'order', 'limit']) chain[name] = () => chain
    chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null })
    chain.insert = (row: Record<string, unknown>) => {
      captured.push(row)
      return { select: () => ({ single: async () => ({ data: { id: 'scope-1' }, error: null }) }) }
    }
    return chain
  }
  return { supabaseService: { from: () => query() } }
})

const { ensureAuthorizationScopeFromPowerOfAttorney, powerOfAttorneyCoverageFromScopes } = await import('@/lib/operations/powerOfAttorneyWorkflow')

type Flags = { grid: boolean; contract: boolean; metering: boolean }
const A = 'a0000000-0000-4000-8000-000000000001'
const B = 'b0000000-0000-4000-8000-000000000001'
const read = (file: string) => fs.readFileSync(file, 'utf8')
const schema = read('supabase/schema.sql')
const insertCheck = read('supabase/migrations/20261219520000_authorization_scope_insert_matches_signed_scopes.sql')
const SWITCH = ['supplier_switch']
const BOTH = ['supplier_switch', 'facility_information_lookup']

let db: PGlite

/** Split on commas outside parentheses and quotes. */
function topLevel(list: string): string[] {
  const out: string[] = []
  let depth = 0, quoted = false, current = ''
  for (const character of list) {
    if (character === "'") quoted = !quoted
    if (!quoted && character === '(') depth += 1
    if (!quoted && character === ')') depth -= 1
    if (!quoted && depth === 0 && character === ',') { out.push(current.trim()); current = ''; continue }
    current += character
  }
  if (current.trim()) out.push(current.trim())
  return out
}

/** The flag expressions of the one authorization_scopes insert in a migration's function. */
function archiveFlagExpressions(file: string, functionName: string): string[] {
  const source = read(file)
  const start = source.search(new RegExp(`function public\\.${functionName}\\(`, 'i'))
  expect(start).toBeGreaterThan(-1)
  const insert = source.slice(start).match(/insert into public\.authorization_scopes\s*\(([^)]*)\)\s*values\s*\(([\s\S]*?)\);/i)!
  const columns = insert[1].split(',').map((column) => column.trim())
  const values = topLevel(insert[2])
  expect(values).toHaveLength(columns.length)
  return ['covers_grid_owner_data', 'covers_current_supplier_contract', 'covers_metering_data'].map((column) => values[columns.indexOf(column)])
}

async function evaluateArchive(expressions: string[], scopes: string[]): Promise<Flags> {
  const [grid, contract, metering] = expressions
  const row = (await db.query<{ grid: boolean; contract: boolean; metering: boolean }>(
    `select (${grid}) as grid, (${contract}) as contract, (${metering}) as metering from (select $1::jsonb as signed_scope_snapshot) p`,
    [JSON.stringify(scopes)])).rows[0]
  return { grid: row.grid, contract: row.contract, metering: row.metering }
}

/** The canonical onboarding / Ediel graph writers build the row with jsonb_build_object. */
function jsonbFlagExpressions(file: string): string[] {
  const source = read(file)
  return ['covers_grid_owner_data', 'covers_current_supplier_contract', 'covers_metering_data'].map((column) => {
    const match = source.match(new RegExp(`'${column}', (\\(.*?\\)),\\n`))
    expect(match, `${file} ${column}`).toBeTruthy()
    return match![1]
  })
}

async function evaluateJsonb(expressions: string[], scopes: string[]): Promise<Flags> {
  const [grid, contract, metering] = expressions.map((expression) => expression.replaceAll('v_scope_values', 'x.v_scope_values'))
  const row = (await db.query<{ grid: boolean; contract: boolean; metering: boolean }>(
    `select ${grid} as grid, ${contract} as contract, ${metering} as metering from (select $1::text[] as v_scope_values) x`, [scopes])).rows[0]
  return { grid: row.grid, contract: row.contract, metering: row.metering }
}

const fromCoverage = (coverage: { coversGridOwnerData: boolean; coversCurrentSupplierContract: boolean; coversMeteringData: boolean }): Flags =>
  ({ grid: coverage.coversGridOwnerData, contract: coverage.coversCurrentSupplierContract, metering: coverage.coversMeteringData })

/** The real TS writer behind manual upload, staff verification and portal sync. */
async function writerFlags(scopes: string[]): Promise<Flags> {
  captured.length = 0
  await ensureAuthorizationScopeFromPowerOfAttorney({ companyId: A, customerId: 'c', powerOfAttorneyId: 'p', authorizationDocumentId: 'd',
    coverage: powerOfAttorneyCoverageFromScopes(scopes), signedScopes: scopes })
  expect(captured).toHaveLength(1)
  const row = captured[0]
  expect(row.signed_scope_snapshot).toEqual([...scopes].sort())
  return { grid: row.covers_grid_owner_data as boolean, contract: row.covers_current_supplier_contract as boolean, metering: row.covers_metering_data as boolean }
}

async function insertScope(company: string, scopes: string[], flags: Flags) {
  await db.query(`insert into public.authorization_scopes(company_id, customer_id, scope_type, status, covers_grid_owner_data,
    covers_current_supplier_contract, covers_metering_data, signed_scope_snapshot) values ($1, gen_random_uuid(), 'supplier_switch_data', 'active', $2, $3, $4, $5::jsonb)`,
  [company, flags.grid, flags.contract, flags.metering, JSON.stringify(scopes)])
}
async function failure(promise: Promise<unknown>): Promise<string> {
  try { await promise } catch (error) { return (error as Error).message }
  throw new Error('expected the insert to fail')
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  const ddl = schema.match(/CREATE TABLE public\.authorization_scopes \([\s\S]*?\n\);/)![0]
  const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
    const column = line.trim().replace(/,$/, '')
    return column.startsWith('id uuid') ? 'id uuid primary key default gen_random_uuid()' : column
  })
  await db.exec(`create table public.authorization_scopes (${columns.join(', ')})`)
  // The existing update rule (20260720110000), exactly as in the schema, whose body the migration pins.
  await db.exec(schema.match(/CREATE FUNCTION public\.gridex_protect_authorization_scope_coverage\(\)[\s\S]*?\n\$\$;/)![0])
  await db.exec(`create trigger authorization_scopes_no_widen_tg before update of covers_grid_owner_data, covers_current_supplier_contract,
    covers_metering_data, signed_scope_snapshot on public.authorization_scopes for each row execute function public.gridex_protect_authorization_scope_coverage()`)
  await db.exec(insertCheck)
})
afterAll(async () => { await db.close() })

describe('every grant path sets the same flags for the same signed scopes', () => {
  it('online signing, fullmakt link, website, canonical onboarding, Ediel graph, upload, verification and portal sync agree', async () => {
    const online = archiveFlagExpressions('supabase/migrations/20261028091248_allow_contract_signature_before_supply_start.sql',
      'gridex_complete_online_signature_poa_archive_v1')
    const link = archiveFlagExpressions('supabase/migrations/20261219190000_poa_signing_links.sql', 'gridex_complete_poa_signing_link_archive_v1')
    const canonical = jsonbFlagExpressions('supabase/migrations/20260720110000_canonical_customer_onboarding_transaction.sql')
    const ediel = jsonbFlagExpressions('supabase/migrations/20261023232109_ediel_inbound_existing_graph_cas.sql')

    // The scopes each fixed-text path freezes.
    expect(read('lib/customer-contracts/onlineSigning.ts')).toContain("export const ONLINE_POA_SCOPES = ['supplier_switch', 'facility_information_lookup'];")
    for (const file of ['supabase/migrations/20261219190000_poa_signing_links.sql', 'supabase/migrations/20261219260000_poa_validity_choice.sql']) {
      expect(read(file)).toContain("v_scopes text[] := array['supplier_switch', 'facility_information_lookup'];")
    }

    const expected: Record<string, Flags> = {
      switch: { grid: true, contract: true, metering: false },
      both: { grid: true, contract: true, metering: true },
    }
    for (const [name, scopes] of [['switch', SWITCH], ['both', BOTH]] as const) {
      const paths: Record<string, Flags> = {
        online_signing_archive: await evaluateArchive(online, scopes),
        poa_signing_link_archive: await evaluateArchive(link, scopes),
        website_and_partner_application: fromCoverage(powerOfAttorneyCoverageFromScopes(scopes)),
        canonical_onboarding_sql: await evaluateJsonb(canonical, scopes),
        ediel_inbound_graph_sql: await evaluateJsonb(ediel, scopes),
        upload_verification_portal_sync: await writerFlags(scopes),
      }
      for (const [path, flags] of Object.entries(paths)) expect({ path, ...flags }).toEqual({ path, ...expected[name] })
      // Each row is accepted for both companies under the insert check.
      for (const company of [A, B]) for (const flags of Object.values(paths)) await insertScope(company, scopes, flags)
    }
    const counts = (await db.query<{ company_id: string; n: number }>(
      'select company_id, count(*)::int as n from public.authorization_scopes group by company_id order by company_id')).rows
    expect(counts).toEqual([{ company_id: A, n: 12 }, { company_id: B, n: 12 }])
  })

  it('never names a purpose the scopes do not give: facility lookup alone gives no switch contract', async () => {
    expect(await writerFlags(['facility_information_lookup'])).toEqual({ grid: true, contract: false, metering: true })
  })
})

describe('forward insert check 20261219520000', () => {
  it('refuses a new row with more or fewer flags than its signed scopes, in either company', async () => {
    for (const company of [A, B]) {
      expect(await failure(insertScope(company, SWITCH, { grid: true, contract: true, metering: true })))
        .toBe('authorization_scope_coverage_must_match_signed_scopes')
      expect(await failure(insertScope(company, SWITCH, { grid: true, contract: false, metering: false })))
        .toBe('authorization_scope_coverage_must_match_signed_scopes')
      expect(await failure(insertScope(company, ['facility_information_lookup'], { grid: true, contract: true, metering: true })))
        .toBe('authorization_scope_coverage_must_match_signed_scopes')
    }
  })

  it('leaves rows without a signed snapshot to the existing rules', async () => {
    await db.query(`insert into public.authorization_scopes(company_id, customer_id, scope_type, status, covers_grid_owner_data)
      values ($1, gen_random_uuid(), 'customer_onboarding', 'active', true)`, [B])
    expect((await db.query(`select count(*)::int as n from public.authorization_scopes where company_id = $1 and signed_scope_snapshot = '[]'::jsonb`, [B])).rows)
      .toEqual([{ n: 1 }])
  })

  it('stops when the update rule it mirrors has changed, and is idempotent', async () => {
    await db.exec(insertCheck)
    await db.exec(`create or replace function public.gridex_protect_authorization_scope_coverage() returns trigger language plpgsql as $$begin return new; end$$`)
    expect(await failure(db.exec(insertCheck))).toBe('authorization_scope_coverage_rule_preimage_changed')
    await db.exec('rollback')
  })

  it('is not executable by anon or authenticated', async () => {
    for (const role of ['anon', 'authenticated']) {
      expect((await db.query(`select has_function_privilege($1, 'public.gridex_authorization_scope_insert_coverage_v1()', 'execute') as allowed`, [role])).rows)
        .toEqual([{ allowed: false }])
    }
  })
})
