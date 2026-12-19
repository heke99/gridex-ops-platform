// Owner decision D5 (2026-12-19): a fullmakt without an end date is valid for 12
// months from the acceptance. Runs the captured production definitions of the
// powers_of_attorney table and its validity, revocation, verification and
// online-capture triggers plus the expiry sweep in PGlite, then the merged
// guards 20261219110000 (terminal state) and 20261219130000 (acceptance
// freeze), then the forward migration 20261219180000 and its inclusive-end
// replacement 20261219310000 (one standard for 12 months: through the day
// before the same date 12 months later), and proves they work together. Not hosted RLS or production qualification.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { defaultPowerOfAttorneyLastValidDay } from '@/lib/customers/poaReadiness'
import { lastDayAfterMonths } from '@/lib/customers/poaValidity'

type Row = Record<string, unknown>
const migrations = path.join(process.cwd(), 'supabase', 'migrations')
const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
const MIGRATION = '20261219180000_poa_default_validity_twelve_months.sql'
const INCLUSIVE_END = '20261219310000_poa_default_validity_inclusive_end.sql'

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
  for (const name of ['companies', 'customers', 'customer_sites', 'metering_points', 'powers_of_attorney', 'power_of_attorney_events', 'audit_logs']) {
    take(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'), `table ${name}`)
  }
  for (const name of ['gridex_sync_poa_expires_at', 'gridex_power_of_attorney_revocation_stamp_v1', 'gridex_power_of_attorney_verified_before_signed_v1',
    'gridex_protect_online_signature_poa_capture_v1', 'gridex_expire_overdue_powers_of_attorney_v1']) {
    take(new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n\$\$;`, 's'), `function ${name}`)
  }
  for (const name of ['powers_of_attorney_sync_expires_at_tg', 'powers_of_attorney_revocation_stamp_tg', 'powers_of_attorney_verified_before_signed_tg',
    'powers_of_attorney_online_capture_guard_tg', 'audit_logs_normalize_context_v1']) {
    take(new RegExp(String.raw`CREATE TRIGGER ${name} .*?;`), `trigger ${name}`)
  }
  return statements.join('\n\n')
}

const A = '00000000-0000-4000-8000-0000000007a1', B = '00000000-0000-4000-8000-0000000007b1'
const C = '00000000-0000-4000-8000-0000000007c1', CB = '00000000-0000-4000-8000-0000000007c2'
const LEGACY = '00000000-0000-4000-8000-0000000007f1', LEGACY_REVOKED = '00000000-0000-4000-8000-0000000007f2'
const LEGACY_ONLINE = '00000000-0000-4000-8000-0000000007f3', LEGACY_GIVEN = '00000000-0000-4000-8000-0000000007f4'
let db: PGlite

async function insertPoa(values: Row): Promise<string> {
  const row: Row = { company_id: A, customer_id: C, scope: 'supplier_switch', status: 'signed', accepted_at: '2026-10-01T10:00:00Z',
    signer_name: 'Synthetic Signer', method: 'website_acceptance', evidence_payload: { verification_reference: 'poa_verification_sql-7' }, ...values }
  const columns = Object.keys(row)
  const json = new Set(['evidence_payload', 'fullmakt_snapshot', 'metadata', 'signed_scope_snapshot'])
  const result = await db.query<{ id: string }>(
    `insert into public.powers_of_attorney (${columns.join(',')}) values (${columns.map((column, index) => json.has(column) ? `$${index + 1}::jsonb` : `$${index + 1}`).join(',')}) returning id`,
    columns.map((column) => json.has(column) && row[column] !== null ? JSON.stringify(row[column]) : row[column]))
  return result.rows[0].id
}
async function poa(id: string): Promise<Row> {
  return (await db.query<{ row: Row }>(`select jsonb_build_object('status', status, 'valid_from', valid_from::text, 'valid_to', valid_to::text,
    'valid_until', valid_until::text, 'expires_at', to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'revoked_at', revoked_at,
    'signer_name', signer_name, 'evidence_payload', evidence_payload) as row from public.powers_of_attorney where id = $1`, [id])).rows[0].row
}
const update = (id: string, set: string, params: unknown[] = []) =>
  db.query(`update public.powers_of_attorney set ${set} where id = $${params.length + 1}`, [...params, id])
const failure = (promise: Promise<unknown>) => promise.then(() => null, (error: { message?: string }) => error.message ?? 'error')
const asServiceRole = () => db.query("select set_config('test.role', 'service_role', false)")
const asUser = () => db.query("select set_config('test.role', 'authenticated', false)")

beforeAll(async () => {
  db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  await db.exec(`create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('test.role', true), ''), 'anon') $$;`)
  await db.exec(fixtureSql())
  await db.query(`insert into public.companies(id, name, legal_name, org_number) values ($1, 'Synthetic El AB', 'Synthetic El AB', '5599999984'), ($2, 'Other Tenant AB', 'Other Tenant AB', '5599999976')`, [A, B])
  await db.query(`insert into public.customers(id, company_id, full_name, personal_number) values ($1, $2, 'Synthetic Alpha', '199001010000'), ($3, $4, 'Synthetic Beta', '199002020000')`, [C, A, CB, B])
  // Captures stored before the migrations are installed.
  await asServiceRole()
  await insertPoa({ id: LEGACY, accepted_at: '2026-03-15T09:00:00Z' })
  await insertPoa({ id: LEGACY_REVOKED, status: 'revoked', revoked_at: '2026-05-01T08:00:00Z' })
  await insertPoa({ id: LEGACY_ONLINE, source: 'ops_online_signature' })
  await insertPoa({ id: LEGACY_GIVEN, valid_to: '2026-12-31' })
  for (const file of ['20261219110000_poa_ended_state_and_signed_evidence_guard.sql', '20261219130000_freeze_poa_acceptance_parties.sql', MIGRATION, INCLUSIVE_END]) {
    await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8'))
  }
}, 30000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await asServiceRole() })

describe('a fullmakt accepted without an end date is valid for 12 months', () => {
  it('stores the last valid day in valid_to and valid_until, the instant in expires_at, and records the rule', async () => {
    const id = await insertPoa({})
    const row = await poa(id)
    expect(row).toMatchObject({ valid_to: '2027-09-30', valid_until: '2027-09-30', expires_at: '2027-09-30T22:00:00Z' })
    expect((row.evidence_payload as Row).validity_default).toEqual({ schema: 'gridex_poa_default_validity_v1', rule: '12_months_from_acceptance_inclusive',
      calendar: 'Europe/Stockholm', accepted_at: '2026-10-01T10:00:00+00:00', valid_to: '2027-09-30' })
  })

  it('counts from the Stockholm calendar day and clamps to the last day of a shorter month', async () => {
    // 23:30 UTC on 31 December is already 1 January in Stockholm.
    expect(await poa(await insertPoa({ accepted_at: '2026-12-31T23:30:00Z' }))).toMatchObject({ valid_to: '2027-12-31', expires_at: '2027-12-31T23:00:00Z' })
    // Clamp first, then the day before: 2028-02-29 + 12 months = 2029-02-28.
    expect(await poa(await insertPoa({ accepted_at: '2028-02-29T10:00:00Z' }))).toMatchObject({ valid_to: '2029-02-27' })
    expect(await poa(await insertPoa({ accepted_at: '2026-03-31T10:00:00Z' }))).toMatchObject({ valid_to: '2027-03-30' })
    expect(await poa(await insertPoa({ accepted_at: '2027-01-15T10:00:00Z' }))).toMatchObject({ valid_to: '2028-01-14' })
  })

  it('uses signed_at when accepted_at is missing', async () => {
    expect(await poa(await insertPoa({ accepted_at: null, signed_at: '2026-06-10T08:00:00Z' }))).toMatchObject({ valid_to: '2027-06-09' })
  })

  it('keeps an end date given by the writer and records no rule', async () => {
    const id = await insertPoa({ valid_to: '2027-03-31' })
    const row = await poa(id)
    expect(row).toMatchObject({ valid_to: '2027-03-31', valid_until: null })
    expect((row.evidence_payload as Row).validity_default).toBeUndefined()
    expect(await poa(await insertPoa({ valid_until: '2027-01-31' }))).toMatchObject({ valid_to: null, valid_until: '2027-01-31' })
  })

  it('leaves a draft without acceptance open and applies the rule at the first acceptance', async () => {
    const id = await insertPoa({ status: 'draft', accepted_at: null })
    expect(await poa(id)).toMatchObject({ valid_to: null, valid_until: null, expires_at: null })
    await update(id, "status = 'signed', accepted_at = '2026-11-05T10:00:00Z'")
    expect(await poa(id)).toMatchObject({ status: 'signed', valid_to: '2027-11-04', valid_until: '2027-11-04' })
  })

  it('applies the rule again when the end date of an accepted fullmakt is cleared', async () => {
    const id = await insertPoa({ valid_to: '2027-03-31' })
    await update(id, 'valid_to = null')
    expect(await poa(id)).toMatchObject({ valid_to: '2027-09-30', valid_until: '2027-09-30' })
  })

  it('never keeps a caller-supplied rule record and never lets a later write change the recorded one', async () => {
    const forged = { schema: 'gridex_poa_default_validity_v1', rule: '12_months_from_acceptance_inclusive', valid_to: '2099-12-31' }
    const given = await insertPoa({ valid_to: '2027-03-31', evidence_payload: { verification_reference: 'x', validity_default: forged } })
    expect(((await poa(given)).evidence_payload as Row).validity_default).toBeUndefined()

    const id = await insertPoa({})
    const recorded = ((await poa(id)).evidence_payload as Row).validity_default
    await update(id, "evidence_payload = evidence_payload || jsonb_build_object('validity_default', $1::jsonb), notes = 'later'", [JSON.stringify(forged)])
    await update(id, "valid_to = '2027-06-30', valid_until = null")
    const row = await poa(id)
    expect((row.evidence_payload as Row).validity_default).toEqual(recorded)
    // A writer may still set an explicit end; the record shows what the rule gave at acceptance.
    expect(row).toMatchObject({ valid_to: '2027-06-30', valid_until: null })
  })

  it('never changes an ended fullmakt', async () => {
    for (const status of ['revoked', 'expired', 'rejected', 'replaced']) {
      const row = await poa(await insertPoa({ status }))
      expect(row, status).toMatchObject({ valid_to: null, valid_until: null })
      expect((row.evidence_payload as Row).validity_default, status).toBeUndefined()
    }
  })

  it('binds each row only to its own acceptance, whatever company it belongs to', async () => {
    const a = await insertPoa({ accepted_at: '2026-01-20T10:00:00Z' })
    const b = await insertPoa({ company_id: B, customer_id: CB, accepted_at: '2026-04-02T10:00:00Z' })
    expect(await poa(a)).toMatchObject({ valid_to: '2027-01-19' })
    expect(await poa(b)).toMatchObject({ valid_to: '2027-04-01' })
  })
})

describe('works together with the merged fullmakt guards', () => {
  it('the acceptance freeze records the computed validity', async () => {
    const id = await insertPoa({ valid_from: '2026-10-01' })
    const frozen = ((await poa(id)).evidence_payload as Row).acceptance_parties as Row
    expect(frozen).toMatchObject({ schema: 'gridex_poa_acceptance_parties_v1', validity: { valid_from: '2026-10-01', valid_to: '2027-09-30', valid_until: '2027-09-30' } })
  })

  it('the terminal guard still refuses to put a revoked fullmakt back and to replace signing evidence', async () => {
    const id = await insertPoa({})
    await update(id, "status = 'revoked'")
    expect(await failure(update(id, "status = 'signed'"))).toBe('power_of_attorney_ended')
    expect(await failure(update(id, "signer_name = 'Someone Else'"))).toBe('power_of_attorney_signed_evidence_immutable')
    const row = await poa(id)
    expect(row).toMatchObject({ status: 'revoked', valid_to: '2027-09-30', signer_name: 'Synthetic Signer' })
    expect((row.evidence_payload as Row).validity_default).toMatchObject({ valid_to: '2027-09-30' })
  })

  it('the expiry sweep ends a fullmakt when its 12 months have passed', async () => {
    const id = await insertPoa({ accepted_at: '2024-02-01T10:00:00Z' })
    expect(await poa(id)).toMatchObject({ valid_to: '2025-01-31', status: 'signed' })
    await db.query('select public.gridex_expire_overdue_powers_of_attorney_v1(500)')
    expect(await poa(id)).toMatchObject({ status: 'expired', valid_to: '2025-01-31' })
    const events = await db.query<{ n: number }>("select count(*)::int as n from public.power_of_attorney_events where power_of_attorney_id = $1 and event_type = 'expired'", [id])
    expect(events.rows[0].n).toBe(1)
  })

  it('an online-signature original gets the rule at capture and its capture stays immutable afterwards', async () => {
    const id = await insertPoa({ source: 'ops_online_signature' })
    expect(await poa(id)).toMatchObject({ valid_to: '2027-09-30' })
    expect(await failure(update(id, 'valid_to = null'))).toBe('poa_online_original_capture_immutable')
    await asUser()
    expect(await failure(insertPoa({ source: 'ops_online_signature' }))).toBe('poa_online_capture_service_role_required')
  })
})

describe('one standard for 12 months', () => {
  it('the default rule and an explicit 12-month choice give the same last day for the same start', async () => {
    for (const [acceptedAt, start] of [['2027-01-15T10:00:00Z', '2027-01-15'], ['2028-02-29T10:00:00Z', '2028-02-29'],
      ['2026-03-31T10:00:00Z', '2026-03-31'], ['2026-12-31T23:30:00Z', '2027-01-01']] as const) {
      const row = await poa(await insertPoa({ accepted_at: acceptedAt }))
      expect(row.valid_to, acceptedAt).toBe(lastDayAfterMonths(start, 12))
      expect(row.valid_to, acceptedAt).toBe(defaultPowerOfAttorneyLastValidDay(acceptedAt))
    }
  })

  it('keeps the marker recorded under the earlier rule on a later write', async () => {
    const id = await insertPoa({})
    const old = { schema: 'gridex_poa_default_validity_v1', rule: '12_months_from_acceptance', calendar: 'Europe/Stockholm',
      accepted_at: '2026-10-01T10:00:00+00:00', valid_to: '2027-10-01' }
    // Simulate a row written before 20261219310000: the trigger is bypassed for the setup only.
    await db.exec('alter table public.powers_of_attorney disable trigger user')
    await update(id, "evidence_payload = jsonb_set(evidence_payload, '{validity_default}', $1::jsonb), valid_to = '2027-10-01', valid_until = '2027-10-01'", [JSON.stringify(old)])
    await db.exec('alter table public.powers_of_attorney enable trigger user')
    await update(id, "notes = 'later'")
    const row = await poa(id)
    expect((row.evidence_payload as Row).validity_default).toEqual(old)
    expect(row).toMatchObject({ valid_to: '2027-10-01', valid_until: '2027-10-01' })
  })
})

describe('existing fullmakter', () => {
  it('keeps the end date and marker an accepted legacy fullmakt got from the earlier same-date rule', async () => {
    // 20261219180000 gave it the same-date end; 20261219310000 runs no backfill.
    const row = await poa(LEGACY)
    expect(row).toMatchObject({ status: 'signed', valid_to: '2027-03-15', valid_until: '2027-03-15', expires_at: '2027-03-15T23:00:00Z' })
    expect((row.evidence_payload as Row).validity_default).toMatchObject({ rule: '12_months_from_acceptance', valid_to: '2027-03-15' })
  })

  it('leaves ended rows, given end dates and immutable online-signature originals as they were', async () => {
    expect(await poa(LEGACY_REVOKED)).toMatchObject({ status: 'revoked', valid_to: null, valid_until: null })
    expect(await poa(LEGACY_GIVEN)).toMatchObject({ valid_to: '2026-12-31', valid_until: null })
    expect(await poa(LEGACY_ONLINE)).toMatchObject({ valid_to: null, valid_until: null })
    // A permitted lifecycle update of the online original does not change its capture.
    await update(LEGACY_ONLINE, "status = 'revoked'")
    expect(await poa(LEGACY_ONLINE)).toMatchObject({ status: 'revoked', valid_to: null, valid_until: null })
  })
})
