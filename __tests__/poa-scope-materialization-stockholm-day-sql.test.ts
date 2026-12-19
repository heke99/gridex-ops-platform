// Plan 2026-12-19 section 13 rows 15v/16v, the same bug class in the database:
// gridex_materialize_poa_scopes (20260902100045) gave the relational scopes of a
// signed website fullmakt the first day coalesce(accepted_at, ...)::date, the
// UTC date in a UTC session, and ignored a chosen later start. Runs the
// captured production definitions of powers_of_attorney, power_of_attorney_scopes,
// their validity triggers and the materialization trigger in PGlite with the
// session in UTC (as on Supabase), applies the earlier validity migrations, then
// the forward migration 20261219540000, and proves that the relational scopes
// carry the fullmakt's own period around midnight and both summer-time changes,
// for two companies. Not hosted RLS or production qualification.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { defaultPowerOfAttorneyLastValidDay } from '@/lib/customers/poaReadiness'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

type Row = Record<string, unknown>
const migrations = path.join(process.cwd(), 'supabase', 'migrations')
const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
const MIGRATION = '20261219540000_poa_scope_materialization_stockholm_day.sql'

function fixtureSql(): string {
  const statements: string[] = []
  const take = (pattern: RegExp, label: string) => {
    const found = schema.match(pattern)
    assert.ok(found, `Missing captured ${label}`)
    statements.push(found[0])
  }
  for (const name of ['gridex_new_external_tenant_reference', 'gridex_new_public_resource_reference', 'gridex_normalize_org_number',
    'gridex_normalize_personal_number', 'gridex_normalize_email', 'gridex_normalize_phone', 'gridex_normalize_facility_id',
    'gridex_normalize_metering_point_id', 'gridex_normalize_audit_context_v1', 'gridex_poa_validity_end_v1']) {
    take(new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n(\$[^\n]*?\$);`, 's'), `function ${name}`)
  }
  for (const name of ['companies', 'customers', 'customer_sites', 'metering_points', 'powers_of_attorney', 'power_of_attorney_events', 'audit_logs',
    'power_of_attorney_scopes']) {
    take(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'), `table ${name}`)
  }
  for (const name of ['gridex_sync_poa_expires_at', 'gridex_power_of_attorney_revocation_stamp_v1', 'gridex_power_of_attorney_verified_before_signed_v1',
    'gridex_protect_online_signature_poa_capture_v1', 'gridex_materialize_poa_scopes']) {
    take(new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n\$\$;`, 's'), `function ${name}`)
  }
  for (const name of ['powers_of_attorney_sync_expires_at_tg', 'powers_of_attorney_revocation_stamp_tg', 'powers_of_attorney_verified_before_signed_tg',
    'powers_of_attorney_online_capture_guard_tg', 'audit_logs_normalize_context_v1', 'powers_of_attorney_materialize_scopes_tg']) {
    take(new RegExp(String.raw`CREATE TRIGGER ${name} .*?;`), `trigger ${name}`)
  }
  take(/CREATE UNIQUE INDEX power_of_attorney_scopes_poa_scope_uidx .*?;/, 'index power_of_attorney_scopes_poa_scope_uidx')
  return statements.join('\n\n')
}

const A = '00000000-0000-4000-8000-0000000008a1', B = '00000000-0000-4000-8000-0000000008b1'
const CA = '00000000-0000-4000-8000-0000000008a2', CB = '00000000-0000-4000-8000-0000000008b2'
let db: PGlite

async function insertPoa(values: Row): Promise<string> {
  const row: Row = { company_id: A, customer_id: CA, scope: 'supplier_switch', status: 'signed', source: 'website_api',
    signer_name: 'Synthetic Signer', method: 'website_acceptance', signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'],
    evidence_payload: { verification_reference: 'poa_verification_sql-8' }, ...values }
  const columns = Object.keys(row)
  const json = new Set(['evidence_payload', 'fullmakt_snapshot', 'metadata', 'signed_scope_snapshot'])
  const result = await db.query<{ id: string }>(
    `insert into public.powers_of_attorney (${columns.join(',')}) values (${columns.map((column, index) => json.has(column) ? `$${index + 1}::jsonb` : `$${index + 1}`).join(',')}) returning id`,
    columns.map((column) => json.has(column) && row[column] !== null ? JSON.stringify(row[column]) : row[column]))
  return result.rows[0].id
}
async function scopes(id: string): Promise<Row[]> {
  return (await db.query<Row>(`select company_id, customer_id, scope_type, is_active, valid_from::text as valid_from, valid_to::text as valid_to
    from public.power_of_attorney_scopes where power_of_attorney_id = $1 order by scope_type`, [id])).rows
}
async function poaPeriod(id: string): Promise<Row> {
  return (await db.query<Row>('select valid_from::text as valid_from, valid_to::text as valid_to from public.powers_of_attorney where id = $1', [id])).rows[0]
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  await db.exec(`create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('test.role', true), ''), 'anon') $$;`)
  await db.exec(fixtureSql())
  await db.query(`insert into public.companies(id, name, legal_name, org_number) values ($1, 'Synthetic El AB', 'Synthetic El AB', '5599999984'), ($2, 'Other Tenant AB', 'Other Tenant AB', '5599999976')`, [A, B])
  await db.query(`insert into public.customers(id, company_id, full_name, personal_number) values ($1, $2, 'Synthetic Alpha', '199001010000'), ($3, $4, 'Synthetic Beta', '199002020000')`, [CA, A, CB, B])
  await db.query("select set_config('test.role', 'service_role', false)")
  for (const file of ['20261219110000_poa_ended_state_and_signed_evidence_guard.sql', '20261219130000_freeze_poa_acceptance_parties.sql',
    '20261219180000_poa_default_validity_twelve_months.sql', '20261219310000_poa_default_validity_inclusive_end.sql']) {
    await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8'))
  }
  // Supabase sessions run in UTC: a timestamptz cast to date is the UTC date.
  await db.exec("set timezone = 'UTC'")
}, 30000)
afterAll(async () => { await db?.close() })

describe('before 20261219540000 the relational scopes took the UTC date', () => {
  it('an acceptance at 23:30 UTC got the day before the Stockholm day', async () => {
    const id = await insertPoa({ accepted_at: '2026-12-18T23:30:00Z', valid_from: '2026-12-19' })
    expect((await scopes(id)).map(scope => scope.valid_from)).toEqual(['2026-12-18', '2026-12-18'])
  })
})

describe('after 20261219540000 the relational scopes carry the fullmakt period', () => {
  beforeAll(async () => {
    await db.exec(fs.readFileSync(path.join(migrations, MIGRATION), 'utf8'))
  })

  it.each<[string, string]>([
    ['23:30 UTC in winter', '2026-12-18T23:30:00Z'],
    ['22:59:59 UTC in winter', '2026-12-18T22:59:59Z'],
    ['the first summer-time evening', '2026-03-29T22:30:00Z'],
    ['the night summer time starts', '2026-03-28T23:30:00Z'],
    ['the last summer-time evening', '2026-10-24T22:30:00Z'],
    ['after summer time ends', '2026-10-25T22:30:00Z'],
  ])('%s: the Stockholm day through the default last day, as the app computes it', async (_label, acceptedAt) => {
    const day = stockholmDateForInstant(acceptedAt)
    const lastDay = defaultPowerOfAttorneyLastValidDay(acceptedAt)
    const id = await insertPoa({ accepted_at: acceptedAt, valid_from: day })

    expect(await poaPeriod(id)).toEqual({ valid_from: day, valid_to: lastDay })
    expect(await scopes(id)).toEqual(['facility_information_lookup', 'supplier_switch'].map(scope_type => ({
      company_id: A, customer_id: CA, scope_type, is_active: true, valid_from: day, valid_to: lastDay })))
  })

  it('a fullmakt stored without valid_from falls back to the Stockholm acceptance day', async () => {
    const id = await insertPoa({ accepted_at: '2026-03-29T22:30:00Z', valid_from: null })
    expect((await scopes(id)).map(scope => [scope.valid_from, scope.valid_to])).toEqual([['2026-03-30', '2027-03-29'], ['2026-03-30', '2027-03-29']])
  })

  it('a chosen later start and last day are kept', async () => {
    const id = await insertPoa({ accepted_at: '2026-12-18T23:30:00Z', valid_from: '2027-01-10', valid_to: '2027-07-09', valid_until: '2027-07-09' })
    expect((await scopes(id)).map(scope => [scope.valid_from, scope.valid_to])).toEqual([['2027-01-10', '2027-07-09'], ['2027-01-10', '2027-07-09']])
  })

  it('company B gets its own scopes only, and a revocation in B leaves A untouched', async () => {
    const idA = await insertPoa({ accepted_at: '2026-12-18T23:30:00Z', valid_from: '2026-12-19' })
    const idB = await insertPoa({ company_id: B, customer_id: CB, accepted_at: '2026-12-18T23:30:00Z', valid_from: '2026-12-19' })

    expect((await scopes(idB)).map(scope => [scope.company_id, scope.customer_id, scope.valid_from])).toEqual([[B, CB, '2026-12-19'], [B, CB, '2026-12-19']])
    await db.query("update public.powers_of_attorney set status = 'revoked', revoked_at = now() where id = $1", [idB])
    expect((await scopes(idB)).map(scope => [scope.is_active, scope.valid_to])).toEqual([[false, '2027-12-18'], [false, '2027-12-18']])
    expect((await scopes(idA)).map(scope => [scope.company_id, scope.is_active, scope.valid_from])).toEqual([[A, true, '2026-12-19'], [A, true, '2026-12-19']])
  })

  it('stops instead of overwriting a function that was changed elsewhere', async () => {
    const error = await db.exec(fs.readFileSync(path.join(migrations, MIGRATION), 'utf8')).then(() => null, (caught: { message?: string }) => caught.message)
    expect(error).toContain('poa_scope_materialization_preimage_changed')
    await db.exec('rollback')
  })
})
