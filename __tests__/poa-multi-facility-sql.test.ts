// Owner decision 2026-12-19 (multi-facility fullmakt), database preflight.
// Runs the real forward migrations in PostgreSQL (PGlite) over the real table
// DDL from supabase/schema.sql: 20261224110000 (terminal guard),
// 20261224130000 (frozen acceptance parties), 20261224150000 (reservation
// guard) and 20261224210000 (customer-wide fullmakt). Proves that a
// customer-wide fullmakt reserves a send for facility A and for facility B of
// the same customer, each bound to its own facility, and that everything else
// stays refused. Not hosted RLS or production qualification.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
const migration = (name: string) => fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', name), 'utf8')

const CO = '11111111-1111-4111-8111-111111111111'
const OTHER_CO = '99999999-9999-4999-8999-999999999999'
const CU = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const CU2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const SA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
const SB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
const S_OTHER_CUSTOMER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3'
const S_OTHER_COMPANY = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4'
const METER = 'ffffffff-ffff-4fff-8fff-fffffffffff1'
const POA = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
const SHA = 'a'.repeat(64)
const PATH = `companies/${CO}/customers/${CU}/powers-of-attorney/${POA}/fullmakt-${SHA}.pdf`

function fixtureSql(): string {
  const statements = ['create role anon; create role authenticated; create role service_role;']
  for (const name of ['gridex_new_external_tenant_reference', 'gridex_new_public_resource_reference', 'gridex_normalize_org_number',
    'gridex_normalize_personal_number', 'gridex_normalize_email', 'gridex_normalize_phone', 'gridex_normalize_facility_id', 'gridex_normalize_metering_point_id']) {
    const found = schema.match(new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n(\$[^\n]*?\$);`, 's'))
    assert.ok(found, `Missing real SQL helper ${name}`)
    statements.push(found[0])
  }
  for (const name of ['companies', 'customers', 'customer_sites', 'metering_points', 'powers_of_attorney', 'grid_owner_information_requests', 'manual_email_outbox']) {
    const found = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'))
    assert.ok(found, `Missing real table DDL ${name}`)
    // Reference defaults that call unrelated helpers get a random text value.
    statements.push(['grid_owner_information_requests', 'manual_email_outbox'].includes(name)
      ? found[0].replace(/ DEFAULT public\.gridex_[a-z_]+\([^)]*\)\)?/g, ' DEFAULT gen_random_uuid()::text') : found[0])
  }
  return statements.join('\n\n')
}

let db: PGlite
let seq = 0
beforeAll(async () => {
  db = new PGlite()
  await db.exec(fixtureSql())
  for (const name of ['20261224110000_poa_ended_state_and_signed_evidence_guard.sql', '20261224130000_freeze_poa_acceptance_parties.sql',
    '20261224150000_manual_outbox_fullmakt_binding_guard.sql', '20261224210000_manual_outbox_customer_wide_fullmakt.sql']) {
    await db.exec(migration(name))
  }
  await db.query(`insert into public.companies(id, name, legal_name, org_number) values ($1, 'Elbolaget AB', 'Elbolaget AB', '5599999984'), ($2, 'Annat AB', 'Annat AB', '5599999976')`, [CO, OTHER_CO])
  await db.query(`insert into public.customers(id, company_id, full_name, personal_number) values ($1, $3, 'Synthetic Alpha', '199001010000'), ($2, $3, 'Synthetic Beta', '198001010000')`, [CU, CU2, CO])
  await db.query(`insert into public.customer_sites(id, company_id, customer_id, street, postal_code, city) values
    ($1, $5, $6, 'Gatan 1', '11122', 'Stockholm'), ($2, $5, $6, 'Gatan 2', '11122', 'Stockholm'),
    ($3, $5, $7, 'Gatan 3', '11122', 'Stockholm'), ($4, $8, $6, 'Gatan 4', '11122', 'Stockholm')`, [SA, SB, S_OTHER_CUSTOMER, S_OTHER_COMPANY, CO, CU, CU2, OTHER_CO])
  await db.query(`insert into public.metering_points(id, company_id, customer_id, site_id, customer_site_id, meter_point_id, metering_point_id) values ($1, $2, $3, $4, $4, '735999000000000017', '735999000000000017')`, [METER, CO, CU, SA])
}, 60_000)
afterAll(async () => { await db?.close() })

async function insertPoa(values: { site?: string | null; customerSite?: string | null; meter?: string | null; customer?: string } = {}) {
  await db.query(`insert into public.powers_of_attorney(id, company_id, customer_id, site_id, customer_site_id, metering_point_id, scope, status,
      accepted_at, valid_from, valid_to, evidence_payload, fullmakt_snapshot, metadata, signed_scope_snapshot, scope_summary)
    values ($1, $2, $3, $4, $5, $6, 'supplier_switch', 'signed', '2026-10-01T10:00:00Z', '2026-10-01', '2027-09-30',
      '{"verification_reference":"poa_verification_sql-1"}'::jsonb, '{}'::jsonb, $7::jsonb, '["facility_information_lookup"]'::jsonb, '{}'::jsonb)`,
  [POA, CO, values.customer ?? CU, values.site ?? null, values.customerSite ?? null, values.meter ?? null,
    JSON.stringify({ document_archive: { path: PATH, sha256: SHA } })])
}

const extract = JSON.stringify([{ filename: 'fullmakt.pdf', kind: 'power_of_attorney_archived_pdf', poa_id: POA, expected_sha256: SHA,
  poa_document_path: PATH, content: 'JVBERi0=', contentType: 'application/pdf' }])

/** Queues one case + outbox row for the facility and tries to reserve it. */
async function reserveFor(siteId: string, input: { customer?: string; company?: string; use?: Record<string, unknown> | null } = {}): Promise<string | null> {
  seq += 1
  const requestId = `dddddddd-dddd-4ddd-8ddd-${String(seq).padStart(12, '0')}`
  const outboxId = `eeeeeeee-eeee-4eee-8eee-${String(seq).padStart(12, '0')}`
  const company = input.company ?? CO
  await db.query(`insert into public.grid_owner_information_requests(id,company_id,customer_id,customer_site_id,request_type,channel,status,poa_id)
    values ($1,$2,$3,$4,'facility_identifier_lookup','manual_email','manual_email_queued',$5)`, [requestId, company, input.customer ?? CU, siteId, POA])
  const use = input.use === undefined
    ? { schema: 'gridex_poa_facility_use_v1', poa_id: POA, coverage: 'customer_wide', customer_site_id: siteId, metering_point_id: null }
    : input.use
  await db.query(`insert into public.manual_email_outbox(id,company_id,request_id,to_email,actual_recipient_email,subject,attachments,status,idempotency_key,external_delivery,recipient_resolution)
    values ($1,$2,$3,'go@owner.example','go@owner.example','S',$4::jsonb,'queued',$5,true,$6::jsonb)`,
  [outboxId, company, requestId, extract, `k-${seq}`, JSON.stringify(use === null ? {} : { poa_facility_use: use })])
  try {
    await db.query(`update public.manual_email_outbox set status='sending', locked_by='w' where id=$1`, [outboxId])
    return null
  } catch (error) {
    const err = error as { code?: string; message?: string }
    expect(err.code).toBe('23514')
    return String(err.message)
  }
}

beforeEach(async () => {
  await db.exec('delete from public.manual_email_outbox; delete from public.grid_owner_information_requests; delete from public.powers_of_attorney;')
})

describe('customer-wide fullmakt in the reservation guard', () => {
  it('reserves facility A and facility B of the same customer, each row bound to its own facility', async () => {
    await insertPoa()
    // The real acceptance trigger froze "no facility" for the customer-wide row.
    const frozen = await db.query<{ site: string | null }>(`select evidence_payload#>>'{acceptance_parties,facility,site_id}' as site from public.powers_of_attorney where id=$1`, [POA])
    expect(frozen.rows[0].site).toBeNull()
    expect(await reserveFor(SA)).toBeNull()
    expect(await reserveFor(SB)).toBeNull()
    const rows = await db.query<{ site: string; use_site: string; status: string }>(`select r.customer_site_id::text as site, o.recipient_resolution#>>'{poa_facility_use,customer_site_id}' as use_site, o.status
      from public.manual_email_outbox o join public.grid_owner_information_requests r on r.id=o.request_id order by r.customer_site_id`)
    expect(rows.rows).toEqual([{ site: SA, use_site: SA, status: 'sending' }, { site: SB, use_site: SB, status: 'sending' }])
  })

  it('reserves a legacy row without recorded use', async () => {
    await insertPoa()
    expect(await reserveFor(SA, { use: null })).toBeNull()
  })

  it('refuses a facility of another customer or another company', async () => {
    await insertPoa()
    expect(await reserveFor(S_OTHER_CUSTOMER)).toBe('manual_outbox_requires_fullmakt_for_case_facility')
    // A case of the same customer pointing at a facility owned by another company.
    expect(await reserveFor(S_OTHER_COMPANY)).toBe('manual_outbox_requires_fullmakt_for_case_facility')
    // A case in another company never finds this company's fullmakt.
    expect(await reserveFor(S_OTHER_COMPANY, { company: OTHER_CO })).toBe('manual_outbox_requires_fullmakt_for_case_facility')
  })

  it('refuses a customer-wide fullmakt of another customer', async () => {
    await insertPoa({ customer: CU2 })
    expect(await reserveFor(SA)).toBe('manual_outbox_requires_fullmakt_for_case_facility')
  })

  it('refuses a fullmakt bound to facility S2 for a case on facility S, and accepts it on S2', async () => {
    await insertPoa({ site: SB, customerSite: SB })
    expect(await reserveFor(SA)).toBe('manual_outbox_requires_fullmakt_for_case_facility')
    expect(await reserveFor(SB)).toBeNull()
  })

  it('refuses contradictory facility fields and a frozen facility that contradicts the row', async () => {
    await insertPoa({ site: SA, customerSite: SB })
    expect(await reserveFor(SA)).toBe('manual_outbox_requires_fullmakt_for_case_facility')
    await db.exec('delete from public.manual_email_outbox; delete from public.grid_owner_information_requests; delete from public.powers_of_attorney;')
    await insertPoa()
    // Simulates a row whose facility link changed after acceptance (the frozen record names no facility).
    await db.query(`update public.powers_of_attorney set customer_site_id=$1 where id=$2`, [SA, POA])
    expect(await reserveFor(SA)).toBe('manual_outbox_requires_fullmakt_for_case_facility')
  })

  it('refuses a fullmakt bound only to a metering point (not customer-wide)', async () => {
    await insertPoa({ meter: METER })
    expect(await reserveFor(SA)).toBe('manual_outbox_requires_fullmakt_for_case_facility')
  })

  it('refuses a queued use that names another facility or fullmakt than the case', async () => {
    await insertPoa()
    expect(await reserveFor(SA, { use: { poa_id: POA, customer_site_id: SB } })).toBe('manual_outbox_facility_use_mismatch')
    expect(await reserveFor(SA, { use: { poa_id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc9', customer_site_id: SA } })).toBe('manual_outbox_facility_use_mismatch')
  })
})
