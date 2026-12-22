// Contract review 2026-12-17, AVT-061: runs the actual forward migration in
// PostgreSQL (PGlite) over the real table DDL from supabase/schema.sql. Proves the
// database freezes holder, executor, customer, facility and validity at
// acceptance, keeps them immutable, ignores caller-supplied values and never
// backfills an earlier capture. Not hosted RLS or production qualification.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
const migration = fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', '20261224130000_freeze_poa_acceptance_parties.sql'), 'utf8')

function fixtureSql(): string {
  const statements = ['create role anon; create role authenticated; create role service_role;']
  for (const name of ['gridex_new_external_tenant_reference', 'gridex_new_public_resource_reference', 'gridex_normalize_org_number',
    'gridex_normalize_personal_number', 'gridex_normalize_email', 'gridex_normalize_phone', 'gridex_normalize_facility_id', 'gridex_normalize_metering_point_id']) {
    const found = schema.match(new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n(\$[^\n]*?\$);`, 's'))
    assert.ok(found, `Missing real SQL helper ${name}`)
    statements.push(found[0])
  }
  for (const name of ['companies', 'customers', 'customer_sites', 'metering_points', 'powers_of_attorney']) {
    const found = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'))
    assert.ok(found, `Missing real table DDL ${name}`)
    statements.push(found[0])
  }
  return statements.join('\n\n')
}

const A = '00000000-0000-4000-8000-0000000000a1', OWNER = '00000000-0000-4000-8000-0000000000a0', B = '00000000-0000-4000-8000-0000000000b1'
const C = '00000000-0000-4000-8000-0000000000c1', SITE = '00000000-0000-4000-8000-0000000000d1', METER = '00000000-0000-4000-8000-0000000000e1'
let db: PGlite
let n = 0
const poaId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`

async function parties(id: string): Promise<Row | null> {
  const result = await db.query<{ parties: Row | null }>(`select evidence_payload->'acceptance_parties' as parties from public.powers_of_attorney where id = $1`, [id])
  return result.rows[0]?.parties ?? null
}
async function insertPoa(id: string, values: { company?: string; accepted?: boolean; site?: string | null; payload?: Row } = {}) {
  await db.query(`insert into public.powers_of_attorney(id, company_id, customer_id, customer_site_id, metering_point_id, scope, status,
      accepted_at, valid_from, valid_to, evidence_payload, fullmakt_snapshot, metadata, signed_scope_snapshot, scope_summary)
    values ($1, $2, $3, $4, $5, 'supplier_switch', $6, $7, '2026-10-01', '2027-09-30', $8::jsonb, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, '{}'::jsonb)`,
  [id, values.company ?? A, C, values.site === undefined ? SITE : values.site, values.site === null ? null : METER, values.accepted === false ? 'draft' : 'signed',
    values.accepted === false ? null : '2026-10-01T10:00:00Z', JSON.stringify(values.payload ?? { verification_reference: 'poa_verification_sql-1' })])
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(fixtureSql())
  await db.query(`insert into public.companies(id, name, legal_name, org_number) values ($1, 'Legal Owner AB', 'Legal Owner AB', '5599999984')`, [OWNER])
  await db.query(`insert into public.companies(id, name, legal_name, org_number, legal_company_id) values ($1, 'Owner Workspace Nord', 'Legal Owner AB', '5599999984', $2)`, [A, OWNER])
  await db.query(`insert into public.companies(id, name, org_number) values ($1, 'Other Tenant AB', '5599999976')`, [B])
  await db.query(`insert into public.customers(id, company_id, full_name, personal_number) values ($1, $2, 'Synthetic Alpha', '199001010000')`, [C, A])
  await db.query(`insert into public.customer_sites(id, company_id, customer_id, street, postal_code, city, facility_id) values ($1, $2, $3, 'Approved Street 1', '11122', 'Stockholm', '735999000000000017')`, [SITE, A, C])
  await db.query(`insert into public.metering_points(id, company_id, customer_id, site_id, customer_site_id, meter_point_id, metering_point_id) values ($1, $2, $3, $4, $4, '735999000000000017', '735999000000000017')`, [METER, A, C, SITE])
  // A capture accepted before the migration is installed.
  await insertPoa('00000000-0000-4000-8000-0000000000f1')
  await db.exec(migration)
})
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.query(`update public.companies set name = 'Owner Workspace Nord', legal_name = 'Legal Owner AB' where id = $1`, [A])
  await db.query(`update public.companies set name = 'Legal Owner AB', legal_name = 'Legal Owner AB' where id = $1`, [OWNER])
  await db.query(`update public.customer_sites set street = 'Approved Street 1' where id = $1`, [SITE])
})

describe('acceptance parties are frozen by the database', () => {
  it('records the legal holder, the executing workspace, customer, facility and validity on acceptance', async () => {
    const id = poaId()
    await insertPoa(id)
    expect(await parties(id)).toMatchObject({
      schema: 'gridex_poa_acceptance_parties_v1', captured_by: 'database_trigger', accepted_at: expect.stringMatching(/^2026-10-01/),
      holder: { company_id: OWNER, name: 'Legal Owner AB', organization_number: '5599999984' },
      executor: { company_id: A, name: 'Owner Workspace Nord' },
      customer: { customer_id: C, found: true, name: 'Synthetic Alpha', identity: '199001010000' },
      facility: { site_id: SITE, found: true, facility_id: '735999000000000017', street: 'Approved Street 1', postal_code: '11122', city: 'Stockholm' },
      metering_point: { id: METER, found: true, metering_point_id: '735999000000000017' },
      validity: { valid_from: '2026-10-01', valid_to: '2027-09-30' },
    })
  })

  it('keeps the frozen record when the registry or the POA row changes later', async () => {
    const id = poaId()
    await insertPoa(id)
    const frozen = await parties(id)
    await db.query(`update public.companies set name = 'Renamed Holding AB', legal_name = 'Renamed Holding AB' where id in ($1, $2)`, [A, OWNER])
    await db.query(`update public.customer_sites set street = 'Changed Street 9' where id = $1`, [SITE])
    await db.query(`update public.powers_of_attorney set evidence_payload = '{"verification_reference":"poa_verification_sql-1","ip_address":"192.0.2.10"}'::jsonb, notes = 'later' where id = $1`, [id])
    await db.query(`update public.powers_of_attorney set evidence_payload = jsonb_set(evidence_payload, '{acceptance_parties,holder,name}', '"Forged AB"') where id = $1`, [id])
    expect(await parties(id)).toEqual(frozen)
    const evidence = await db.query<{ ip: string }>(`select evidence_payload->>'ip_address' as ip from public.powers_of_attorney where id = $1`, [id])
    expect(evidence.rows[0].ip).toBe('192.0.2.10')
  })

  it('ignores a caller-supplied record and freezes at the first transition to accepted', async () => {
    const id = poaId()
    await insertPoa(id, { accepted: false, payload: { acceptance_parties: { schema: 'gridex_poa_acceptance_parties_v1', captured_by: 'database_trigger', holder: { name: 'Forged AB' } } } })
    expect(await parties(id)).toBeNull()
    await db.query(`update public.companies set legal_name = 'Legal Owner AB (at acceptance)' where id = $1`, [OWNER])
    await db.query(`update public.powers_of_attorney set status = 'signed', accepted_at = '2026-10-05T10:00:00Z' where id = $1`, [id])
    expect(await parties(id)).toMatchObject({ holder: { name: 'Legal Owner AB (at acceptance)' } })
  })

  it('never backfills a capture accepted before the migration', async () => {
    const legacy = '00000000-0000-4000-8000-0000000000f1'
    await db.query(`update public.powers_of_attorney set notes = 'touched', evidence_payload = evidence_payload || '{"acceptance_parties":{"schema":"gridex_poa_acceptance_parties_v1","captured_by":"database_trigger"}}'::jsonb where id = $1`, [legacy])
    expect(await parties(legacy)).toBeNull()
  })

  it('only reads the facility of the row\'s own tenant and customer', async () => {
    const foreignSite = '00000000-0000-4000-8000-0000000000d9'
    await db.query(`insert into public.customer_sites(id, company_id, customer_id, street) values ($1, $2, $3, 'Foreign Street 5')`, [foreignSite, B, C])
    const id = poaId()
    await insertPoa(id, { site: foreignSite })
    expect(await parties(id)).toMatchObject({ facility: { site_id: foreignSite, found: false, street: null } })
  })
})
