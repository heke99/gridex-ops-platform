// Fullmakt validity chosen through the customer-portal sync API (owner decision
// 2026-12-19). Runs the actual forward migrations 20261219420000 and
// 20261219510000 in PostgreSQL (PGlite) over the powers_of_attorney columns from
// supabase/schema.sql, with the real validity functions of 20261219260000 and
// gridex_poa_validity_end_v1. Two companies. Not hosted RLS or production
// qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { normalizePoaValidityChoice, resolvePoaValidity } from '@/lib/customers/poaValidity'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const CHOICE_MIGRATION = read('supabase/migrations/20261219260000_poa_validity_choice.sql')
const API_MIGRATION = read('supabase/migrations/20261219420000_poa_api_validity_choice.sql')
const MIGRATION = read('supabase/migrations/20261219510000_poa_portal_sync_validity_choice.sql')

const A = 'a0000000-0000-4000-8000-000000000001'
const B = 'b0000000-0000-4000-8000-000000000001'
const CUSTOMER_A = 'c0000000-0000-4000-8000-000000000001'
const CUSTOMER_B = 'c0000000-0000-4000-8000-000000000002'
const ACCEPTED = '2027-01-15T10:00:00Z'
const SYNC = { source: 'customer_portal_api' }

let db: PGlite
let counter = 0

async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}
async function failure(promise: Promise<unknown>): Promise<string> {
  try { await promise } catch (error) { return (error as Error).message }
  throw new Error('expected the database call to fail')
}
const sliceBetween = (text: string, start: string, end: string) => {
  const from = text.indexOf(start)
  return text.slice(from, text.indexOf(end, from) + end.length)
}
const RETURNING = 'id, company_id, valid_from::text, valid_to::text, valid_until::text, expires_at, evidence_payload'

/** A row as the sync writes it: no source column, evidence_payload.source customer_portal_api. */
async function insertPoa(companyId: string, customerId: string, extra: Row = {}): Promise<Row> {
  counter += 1
  const columns = { company_id: companyId, customer_id: customerId, status: 'signed', accepted_at: ACCEPTED, signed_at: ACCEPTED,
    power_of_attorney_reference: `poa_ref_${counter}`, evidence_payload: SYNC, ...extra }
  const names = Object.keys(columns)
  const values = Object.values(columns).map((value) => value !== null && typeof value === 'object' ? JSON.stringify(value) : value)
  return (await q(`insert into public.powers_of_attorney (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')})
    returning ${RETURNING}`, values))[0]
}
async function updatePoa(id: unknown, patch: Row): Promise<Row> {
  const names = Object.keys(patch)
  const values = Object.values(patch).map((value) => value !== null && typeof value === 'object' ? JSON.stringify(value) : value)
  return (await q(`update public.powers_of_attorney set ${names.map((name, i) => `${name} = $${i + 2}`).join(', ')} where id = $1
    returning ${RETURNING}`, [id, ...values]))[0]
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select current_setting('test.role', true)$$;`)
  const ddl = schema.match(/CREATE TABLE public\.powers_of_attorney \([\s\S]*?\n\);/)![0]
  const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
    let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
    if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
    if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
    if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
    return column
  })
  await db.exec(`create table public.powers_of_attorney (${columns.join(', ')})`)
  await db.exec(sliceBetween(schema, 'CREATE FUNCTION public.gridex_poa_validity_end_v1(', '\n$$;'))
  await db.exec(sliceBetween(CHOICE_MIGRATION, 'create function public.gridex_poa_validity_choice_v1(', 'end $$;'))
  await db.exec(sliceBetween(CHOICE_MIGRATION, 'create function public.gridex_poa_validity_resolve_v1(', 'end $$;'))
  // 20261219420000 needs this function to exist; the sync never calls it.
  await db.exec(`create function public.gridex_create_partner_contract_v1(p_company_id uuid, p_api_client_id uuid, p_payload jsonb)
    returns jsonb language sql as $$ select '{}'::jsonb $$;`)
  await db.exec(API_MIGRATION)
  await db.exec(MIGRATION)
})
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec(`select set_config('test.role', 'service_role', false); delete from public.powers_of_attorney;`)
})

const sixMonths = normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-02-01', ends: 'months', months: 6 }, '2027-01-15')
const withChoice = (choice: unknown) => ({ ...SYNC, validity_choice: choice })

describe('customer-portal sync fullmakt validity in the database', () => {
  it('accepts the resolved period the sync sends and fills it when no end was sent, in each company', async () => {
    const expected = resolvePoaValidity(sixMonths, '2027-01-15')
    const sent = await insertPoa(A, CUSTOMER_A, { evidence_payload: withChoice(sixMonths),
      valid_from: expected.validFrom, valid_to: expected.validTo, valid_until: expected.validTo })
    expect(sent).toMatchObject({ company_id: A, valid_from: '2027-02-01', valid_to: '2027-07-31', valid_until: '2027-07-31' })
    const filled = await insertPoa(B, CUSTOMER_B, { evidence_payload: withChoice(sixMonths) })
    expect(filled).toMatchObject({ company_id: B, valid_from: '2027-02-01', valid_to: '2027-07-31', valid_until: '2027-07-31' })
    expect(new Date(filled.expires_at as string).toISOString()).toBe('2027-07-31T22:00:00.000Z')
  })

  it('refuses dates that differ from the resolved period', async () => {
    expect(await failure(insertPoa(A, CUSTOMER_A, { evidence_payload: withChoice(sixMonths),
      valid_from: '2027-02-01', valid_to: '2027-12-31' }))).toBe('poa_validity_mismatch')
    expect(await failure(insertPoa(A, CUSTOMER_A, { evidence_payload: withChoice(sixMonths),
      valid_from: '2027-01-15', valid_to: '2027-07-31' }))).toBe('poa_validity_mismatch')
    expect(await q('select 1 from public.powers_of_attorney')).toEqual([])
  })

  it('refuses a start before the acceptance day, a choice not in frozen form and a malformed choice', async () => {
    const early = normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-01-10', ends: 'months', months: 6 }, '2027-01-10')
    expect(await failure(insertPoa(A, CUSTOMER_A, { evidence_payload: withChoice(early) }))).toBe('poa_validity_start_in_past')
    expect(await failure(insertPoa(A, CUSTOMER_A, { evidence_payload: withChoice({ ends: 'months', months: 6 }) }))).toBe('poa_validity_invalid')
    expect(await failure(insertPoa(A, CUSTOMER_A, { evidence_payload: withChoice('twelve') }))).toBe('poa_validity_invalid')
  })

  it('refuses a chosen last day on or before the acceptance day', async () => {
    // Frozen on an earlier day, accepted after its last day: the choice no longer holds.
    const passed = normalizePoaValidityChoice({ starts: 'on_signing', ends: 'end_date', end_date: '2026-12-31' }, '2026-12-01')
    expect(await failure(insertPoa(A, CUSTOMER_A, { evidence_payload: withChoice(passed) }))).toBe('poa_validity_end_before_start')
  })

  it('checks the update that sets the choice, and leaves later writes keeping it alone', async () => {
    const draft = await insertPoa(A, CUSTOMER_A, { status: 'draft', signed_at: null, valid_from: '2027-01-15', valid_to: '2027-03-31' })
    expect(await failure(updatePoa(draft.id, { evidence_payload: withChoice(sixMonths) }))).toBe('poa_validity_mismatch')
    const completed = await updatePoa(draft.id, { evidence_payload: withChoice(sixMonths), valid_from: '2027-02-01', valid_to: '2027-07-31' })
    expect(completed).toMatchObject({ valid_from: '2027-02-01', valid_to: '2027-07-31' })
    // Evidence completion merges the payload and keeps the choice: not re-judged.
    const evidence = { ...(completed.evidence_payload as Row), verification_reference: 'poa_verification_x' }
    expect(await updatePoa(draft.id, { evidence_payload: evidence })).toMatchObject({ valid_to: '2027-07-31' })
  })

  it('leaves other writers and sync rows without a choice to the existing rules', async () => {
    expect(await insertPoa(A, CUSTOMER_A, { evidence_payload: { source: 'ops_online_signature', validity_choice: 'ignored' } }))
      .toMatchObject({ valid_from: null, valid_to: null })
    expect(await insertPoa(B, CUSTOMER_B, { valid_from: '2027-01-15', valid_to: '2027-03-31' }))
      .toMatchObject({ valid_from: '2027-01-15', valid_to: '2027-03-31' })
    expect(await insertPoa(B, CUSTOMER_B, { evidence_payload: withChoice(null) })).toMatchObject({ valid_from: null, valid_to: null })
    // A website row stays with 20261219420000, which reads the same evidence key.
    expect(await insertPoa(A, CUSTOMER_A, { source: 'website_api', evidence_payload: { validity_choice: sixMonths } }))
      .toMatchObject({ valid_from: '2027-02-01', valid_to: '2027-07-31' })
  })
})
