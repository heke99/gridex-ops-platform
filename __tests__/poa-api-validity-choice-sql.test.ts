// Fullmakt validity chosen through the website and partner APIs (owner decision
// 2026-12-19). Runs the actual forward migration 20261219420000 in PostgreSQL
// (PGlite) over the powers_of_attorney columns from supabase/schema.sql, with
// the real validity functions of 20261219260000 and gridex_poa_validity_end_v1.
// gridex_create_partner_contract_v1 is a bounded fixture that inserts the
// fullmakt row the way the real function does (source partner_api, no dates).
// Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { normalizePoaValidityChoice, resolvePoaValidity } from '@/lib/customers/poaValidity'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const CHOICE_MIGRATION = read('supabase/migrations/20261219260000_poa_validity_choice.sql')
const MIGRATION = read('supabase/migrations/20261219420000_poa_api_validity_choice.sql')

const A = 'a0000000-0000-4000-8000-000000000001'
const B = 'b0000000-0000-4000-8000-000000000001'
const CUSTOMER_A = 'c0000000-0000-4000-8000-000000000001'
const CUSTOMER_B = 'c0000000-0000-4000-8000-000000000002'
const CLIENT = 'e0000000-0000-4000-8000-000000000001'
const ACCEPTED = '2027-01-15T10:00:00Z'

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

async function insertPoa(companyId: string, customerId: string, source: string, extra: Row = {}): Promise<Row> {
  counter += 1
  const columns = { company_id: companyId, customer_id: customerId, source, status: 'signed', accepted_at: ACCEPTED, signed_at: ACCEPTED,
    power_of_attorney_reference: `poa_ref_${counter}`, evidence_payload: {}, ...extra }
  const names = Object.keys(columns)
  const values = Object.values(columns).map((value) => value !== null && typeof value === 'object' ? JSON.stringify(value) : value)
  return (await q(`insert into public.powers_of_attorney (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')})
    returning valid_from::text, valid_to::text, valid_until::text, expires_at, evidence_payload, company_id`, values))[0]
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
  // Bounded fixture of the partner contract registration: creates its fullmakt row without dates.
  await db.exec(`create function public.gridex_create_partner_contract_v1(p_company_id uuid, p_api_client_id uuid, p_payload jsonb)
    returns jsonb language plpgsql as $$
    declare v_reference text := 'poa_partner_' || gen_random_uuid()::text;
    begin
      if p_payload ? 'power_of_attorney' then
        insert into public.powers_of_attorney (company_id, customer_id, source, status, accepted_at, signed_at, power_of_attorney_reference, evidence_payload)
        values (p_company_id, (p_payload->>'customer_id')::uuid, 'partner_api', 'signed', (p_payload #>> '{power_of_attorney,accepted_at}')::timestamptz,
          (p_payload #>> '{power_of_attorney,accepted_at}')::timestamptz, v_reference, '{}'::jsonb);
        return jsonb_build_object('contract_reference', 'contract_x', 'power_of_attorney', jsonb_build_object('power_of_attorney_reference', v_reference));
      end if;
      return jsonb_build_object('contract_reference', 'contract_x');
    end $$;`)
  await db.exec(MIGRATION)
})
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec(`select set_config('test.role', 'service_role', false); delete from public.powers_of_attorney;`)
})

const sixMonths = normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-02-01', ends: 'months', months: 6 }, '2027-01-15')

describe('API fullmakt validity in the database', () => {
  it('fills the period of a website or partner fullmakt from its frozen choice and the acceptance day', async () => {
    const expected = resolvePoaValidity(sixMonths, '2027-01-15')
    for (const [company, customer, source] of [[A, CUSTOMER_A, 'website_api'], [B, CUSTOMER_B, 'partner_api']]) {
      const row = await insertPoa(company, customer, source, { evidence_payload: { validity_choice: sixMonths } })
      expect(row).toMatchObject({ company_id: company, valid_from: expected.validFrom, valid_to: expected.validTo, valid_until: expected.validTo })
      expect((row.evidence_payload as Row).validity_choice).toEqual(sixMonths)
      // Exclusive end: Stockholm midnight after the last day.
      expect(new Date(row.expires_at as string).toISOString()).toBe('2027-07-31T22:00:00.000Z')
    }
  })

  it('accepts dates sent by the API only when they are the resolved ones', async () => {
    expect(await insertPoa(A, CUSTOMER_A, 'website_api', { evidence_payload: { validity_choice: sixMonths },
      valid_from: '2027-02-01', valid_to: '2027-07-31', valid_until: '2027-07-31' })).toMatchObject({ valid_to: '2027-07-31' })
    expect(await failure(insertPoa(A, CUSTOMER_A, 'website_api', { evidence_payload: { validity_choice: sixMonths },
      valid_from: '2027-02-01', valid_to: '2027-12-31' }))).toContain('poa_validity_mismatch')
  })

  it('refuses a start before the acceptance day, a choice not in frozen form and a malformed choice', async () => {
    const early = normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-01-10', ends: 'months', months: 6 }, '2027-01-10')
    expect(await failure(insertPoa(A, CUSTOMER_A, 'website_api', { evidence_payload: { validity_choice: early } }))).toContain('poa_validity_start_in_past')
    expect(await failure(insertPoa(A, CUSTOMER_A, 'partner_api', { evidence_payload: { validity_choice: { ends: 'months', months: 6 } } })))
      .toContain('poa_validity_invalid')
    expect(await failure(insertPoa(A, CUSTOMER_A, 'partner_api', { evidence_payload: { validity_choice: 'twelve' } }))).toContain('poa_validity_invalid')
  })

  it('leaves rows of other sources and rows without a choice to the existing rules', async () => {
    expect(await insertPoa(A, CUSTOMER_A, 'admin_upload', { evidence_payload: { validity_choice: 'ignored' } }))
      .toMatchObject({ valid_from: null, valid_to: null })
    expect(await insertPoa(B, CUSTOMER_B, 'website_api')).toMatchObject({ valid_from: null, valid_to: null })
  })
})

describe('partner contract registration with a validity choice', () => {
  const payload = (customer: string) => JSON.stringify({ customer_id: customer, power_of_attorney: { accepted: true, accepted_at: ACCEPTED } })
  const register = (company: string, customer: string, choice: unknown) => q<{ result: Row }>(
    'select public.gridex_create_partner_contract_with_poa_validity_v1($1, $2, $3, $4) as result',
    [company, CLIENT, payload(customer), choice === null ? null : JSON.stringify(choice)]).then((rows) => rows[0].result)

  it('applies the choice to the fullmakt it creates, returns the period and clears the setting', async () => {
    const result = await register(A, CUSTOMER_A, { starts: 'fixed_date', start_date: '2027-02-01', ends: 'months', months: 6 })
    expect(result.power_of_attorney).toMatchObject({ valid_from: '2027-02-01', valid_until: '2027-07-31' })
    const stored = await q(`select company_id, valid_to::text, evidence_payload->'validity_choice' as choice from public.powers_of_attorney`)
    expect(stored).toEqual([{ company_id: A, valid_to: '2027-07-31', choice: sixMonths }])
    expect((await q<{ value: string | null }>(`select current_setting('gridex.poa_api_validity', true) as value`))[0].value || null).toBeNull()
    // A later partner fullmakt of another company in the same session gets no leftover choice.
    expect(await insertPoa(B, CUSTOMER_B, 'partner_api')).toMatchObject({ valid_from: null, valid_to: null })
  })

  it('without a choice it is the plain registration', async () => {
    const result = await register(B, CUSTOMER_B, null)
    expect(result.power_of_attorney).not.toHaveProperty('valid_from')
    expect(await q(`select valid_to from public.powers_of_attorney`)).toEqual([{ valid_to: null }])
  })

  it('refuses an invalid choice and anyone but the service role', async () => {
    expect(await failure(register(A, CUSTOMER_A, { ends: 'months', months: 99 }))).toContain('poa_validity')
    await db.exec(`select set_config('test.role', 'authenticated', false)`)
    expect(await failure(register(A, CUSTOMER_A, { ends: 'months', months: 6 }))).toContain('partner_api_service_role_required')
    expect(await q(`select 1 from public.powers_of_attorney`)).toEqual([])
  })
})
