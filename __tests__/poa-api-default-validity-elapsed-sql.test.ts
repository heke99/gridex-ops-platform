// Owner decision 2026-12-19 (combined plan section 8.1); not an Ediel masterplan ID.
// The database refuses a fullmakt without a validity choice whose default
// period has already ended, through the website, partner and customer-portal
// sync APIs: the acceptance day and 12 months from the Stockholm acceptance day
// (or a last day sent with the row) ends before
// (now() at time zone 'Europe/Stockholm')::date. Runs the actual forward
// migrations 20261219420000, 20261219510000, 20261219560000 and
// 20261219561000 in PostgreSQL (PGlite) over the powers_of_attorney columns
// from supabase/schema.sql, with the real validity functions of 20261219260000
// and gridex_poa_validity_end_v1. New rows only: rows stored before
// 20261219561000, updates and other writers are not judged. Two companies. The
// trigger compares with the real now(), so dates are relative to today's
// Stockholm date; the Stockholm acceptance-day boundary is proved with
// acceptance times on either side of Stockholm midnight. Not hosted RLS or
// production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { normalizePoaValidityChoice } from '@/lib/customers/poaValidity'
import { addCalendarDays, currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { defaultPowerOfAttorneyLastValidDay } from '@/lib/customers/poaReadiness'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const CHOICE_MIGRATION = read('supabase/migrations/20261219260000_poa_validity_choice.sql')
const API_MIGRATION = read('supabase/migrations/20261219420000_poa_api_validity_choice.sql')
const SYNC_MIGRATION = read('supabase/migrations/20261219510000_poa_portal_sync_validity_choice.sql')
const ELAPSED_MIGRATION = read('supabase/migrations/20261219560000_poa_api_validity_elapsed_today.sql')
const MIGRATION = read('supabase/migrations/20261219561000_poa_api_default_validity_elapsed.sql')

const A = 'a0000000-0000-4000-8000-000000000001'
const B = 'b0000000-0000-4000-8000-000000000001'
const CUSTOMER_A = 'c0000000-0000-4000-8000-000000000001'
const CUSTOMER_B = 'c0000000-0000-4000-8000-000000000002'
const SYNC = { source: 'customer_portal_api' }

const TODAY = currentStockholmCalendarDate()
const YESTERDAY = addCalendarDays(TODAY, -1)
// Accepted 200 days ago, at noon Stockholm time (10:00 UTC is 11:00 or 12:00 there).
const ACCEPTED_ON = addCalendarDays(TODAY, -200)
const ACCEPTED = `${ACCEPTED_ON}T10:00:00Z`
const endingOn = (day: string) => normalizePoaValidityChoice({ starts: 'on_signing', ends: 'end_date', end_date: day }, ACCEPTED_ON)
const threeMonths = normalizePoaValidityChoice({ starts: 'on_signing', ends: 'months', months: 3 }, ACCEPTED_ON)

let counter = 0
const sliceBetween = (text: string, start: string, end: string) => {
  const from = text.indexOf(start)
  return text.slice(from, text.indexOf(end, from) + end.length)
}
async function failure(promise: Promise<unknown>): Promise<string> {
  try { await promise } catch (error) { return (error as Error).message }
  throw new Error('expected the database call to fail')
}

/** A database with the predecessors of 20261219561000; the caller applies it. */
async function databaseBefore(): Promise<PGlite> {
  const db = new PGlite()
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
  // The partner contract registration builds its fullmakt row itself (source partner_api, no dates).
  await db.exec(`create function public.gridex_create_partner_contract_v1(p_company_id uuid, p_api_client_id uuid, p_payload jsonb)
    returns jsonb language plpgsql as $$
    declare v_reference text := 'poa_partner_' || md5(random()::text);
    begin
      insert into public.powers_of_attorney (company_id, customer_id, source, status, accepted_at, signed_at, power_of_attorney_reference, evidence_payload)
      values (p_company_id, (p_payload->>'customer_id')::uuid, 'partner_api', 'signed', (p_payload->>'accepted_at')::timestamptz,
        (p_payload->>'accepted_at')::timestamptz, v_reference, '{}'::jsonb);
      return jsonb_build_object('power_of_attorney', jsonb_build_object('power_of_attorney_reference', v_reference));
    end $$;`)
  await db.exec(API_MIGRATION)
  await db.exec(SYNC_MIGRATION)
  await db.exec(ELAPSED_MIGRATION)
  return db
}

let db: PGlite
const existing: Record<string, unknown> = {}

async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}
async function insertPoa(companyId: string, customerId: string, extra: Row = {}): Promise<Row> {
  counter += 1
  const columns = { company_id: companyId, customer_id: customerId, status: 'signed', accepted_at: ACCEPTED, signed_at: ACCEPTED,
    power_of_attorney_reference: `poa_ref_${counter}`, evidence_payload: SYNC, ...extra }
  const names = Object.keys(columns)
  const values = Object.values(columns).map((value) => value !== null && typeof value === 'object' ? JSON.stringify(value) : value)
  return (await q(`insert into public.powers_of_attorney (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')})
    returning id, company_id, status, valid_from::text, valid_to::text, valid_until::text, evidence_payload`, values))[0]
}
async function updatePoa(id: unknown, patch: Row): Promise<Row> {
  const names = Object.keys(patch)
  const values = Object.values(patch).map((value) => value !== null && typeof value === 'object' ? JSON.stringify(value) : value)
  return (await q(`update public.powers_of_attorney set ${names.map((name, i) => `${name} = $${i + 2}`).join(', ')} where id = $1
    returning id, status, valid_from::text, valid_to::text`, [id, ...values]))[0]
}
const count = async (companyId: string) => Number((await q<{ n: number }>(
  'select count(*)::int as n from public.powers_of_attorney where company_id = $1', [companyId]))[0].n)


// The acceptance day whose default period ends today: the day after today, 12 months earlier.
const TOMORROW = addCalendarDays(TODAY, 1)
const LAST_DAY_TODAY_ON = `${Number(TOMORROW.slice(0, 4)) - 1}${TOMORROW.slice(4)}`
const LAST_DAY_YESTERDAY_ON = addCalendarDays(LAST_DAY_TODAY_ON, -1)
// 23:30 UTC is the next day in Stockholm in winter and summer; 21:30 UTC is still the same day.
const STOCKHOLM_START_OF = (day: string) => `${addCalendarDays(day, -1)}T23:30:00Z`
const STOCKHOLM_END_OF = (day: string) => `${day}T21:30:00Z`
const LONG_AGO = `${addCalendarDays(TODAY, -500)}T10:00:00Z`

beforeAll(async () => {
  expect(defaultPowerOfAttorneyLastValidDay(`${LAST_DAY_TODAY_ON}T10:00:00Z`)).toBe(TODAY)
  expect(defaultPowerOfAttorneyLastValidDay(`${LAST_DAY_YESTERDAY_ON}T10:00:00Z`)).toBe(YESTERDAY)
  db = await databaseBefore()
  await db.exec(`select set_config('test.role', 'service_role', false)`)
  // Stored before 20261219561000: a default period that has ended since is kept as it is.
  existing.website = (await insertPoa(A, CUSTOMER_A, { source: 'website_api', accepted_at: LONG_AGO, signed_at: LONG_AGO, evidence_payload: {} })).id
  existing.sync = (await insertPoa(B, CUSTOMER_B, { status: 'draft', signed_at: null, accepted_at: LONG_AGO })).id
  await db.exec(MIGRATION)
})
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec(`select set_config('test.role', 'service_role', false); select set_config('gridex.poa_api_validity', '', false);`)
})

const at = (acceptedAt: string): Row => ({ accepted_at: acceptedAt, signed_at: acceptedAt })

describe('website and partner API rows without a choice (gridex_poa_api_validity_v1)', () => {
  it('a default period that ended yesterday is refused and nothing is stored; one ending today is stored', async () => {
    const before = await count(A)
    expect(await failure(insertPoa(A, CUSTOMER_A, { source: 'website_api', evidence_payload: {}, ...at(`${LAST_DAY_YESTERDAY_ON}T10:00:00Z`) })))
      .toBe('poa_validity_elapsed')
    expect(await count(A)).toBe(before)
    expect(await insertPoa(B, CUSTOMER_B, { source: 'website_api', evidence_payload: {}, ...at(`${LAST_DAY_TODAY_ON}T10:00:00Z`) }))
      .toMatchObject({ company_id: B, valid_to: null })
  })

  it('the acceptance day is the Stockholm day', async () => {
    expect(await insertPoa(A, CUSTOMER_A, { source: 'partner_api', evidence_payload: {}, ...at(STOCKHOLM_START_OF(LAST_DAY_TODAY_ON)) }))
      .toMatchObject({ company_id: A })
    expect(await failure(insertPoa(B, CUSTOMER_B, { source: 'partner_api', evidence_payload: {}, ...at(STOCKHOLM_END_OF(LAST_DAY_YESTERDAY_ON)) })))
      .toBe('poa_validity_elapsed')
  })

  it('the partner contract registration without a choice registers nothing for an ended default period', async () => {
    const before = await count(B)
    expect(await failure(q(`select public.gridex_create_partner_contract_with_poa_validity_v1($1, gen_random_uuid(), $2::jsonb, null)`,
      [B, JSON.stringify({ customer_id: CUSTOMER_B, accepted_at: LONG_AGO })]))).toBe('poa_validity_elapsed')
    expect(await count(B)).toBe(before)
  })

  it('a last day sent with the row wins over the default; a chosen period keeps its own check', async () => {
    expect(await insertPoa(A, CUSTOMER_A, { source: 'website_api', evidence_payload: {}, ...at(LONG_AGO), valid_from: LONG_AGO.slice(0, 10), valid_to: TODAY }))
      .toMatchObject({ valid_to: TODAY })
    expect(await failure(insertPoa(A, CUSTOMER_A, { source: 'website_api', evidence_payload: {}, ...at(`${LAST_DAY_TODAY_ON}T10:00:00Z`), valid_to: YESTERDAY })))
      .toBe('poa_validity_elapsed')
    const running = normalizePoaValidityChoice({ starts: 'on_signing', ends: 'months', months: 36 }, LONG_AGO.slice(0, 10))
    expect(await insertPoa(B, CUSTOMER_B, { source: 'website_api', evidence_payload: { validity_choice: running }, ...at(LONG_AGO) }))
      .toMatchObject({ company_id: B })
  })

  it('other writers are untouched: a staff row accepted long ago is stored', async () => {
    expect(await insertPoa(A, CUSTOMER_A, { source: 'ops_manual', evidence_payload: {}, ...at(LONG_AGO) })).toMatchObject({ company_id: A })
  })
})

describe('customer-portal sync rows without a choice (gridex_poa_portal_sync_validity_v1)', () => {
  it('a default period that ended yesterday is refused; one ending today is stored', async () => {
    const before = await count(A)
    expect(await failure(insertPoa(A, CUSTOMER_A, at(`${LAST_DAY_YESTERDAY_ON}T10:00:00Z`)))).toBe('poa_validity_elapsed')
    expect(await count(A)).toBe(before)
    expect(await insertPoa(B, CUSTOMER_B, at(`${LAST_DAY_TODAY_ON}T10:00:00Z`))).toMatchObject({ company_id: B, valid_to: null })
  })

  it('the acceptance day is the Stockholm day', async () => {
    expect(await insertPoa(A, CUSTOMER_A, at(STOCKHOLM_START_OF(LAST_DAY_TODAY_ON)))).toMatchObject({ company_id: A })
    expect(await failure(insertPoa(B, CUSTOMER_B, at(STOCKHOLM_END_OF(LAST_DAY_YESTERDAY_ON))))).toBe('poa_validity_elapsed')
  })

  it('valid_to sent with the row wins over the default, as before', async () => {
    expect(await insertPoa(A, CUSTOMER_A, { ...at(LONG_AGO), valid_from: LONG_AGO.slice(0, 10), valid_to: TODAY })).toMatchObject({ valid_to: TODAY })
    expect(await failure(insertPoa(B, CUSTOMER_B, { ...at(`${LAST_DAY_TODAY_ON}T10:00:00Z`), valid_to: YESTERDAY }))).toBe('poa_validity_elapsed')
  })

  it('an update of a sync row is not judged', async () => {
    const row = await insertPoa(A, CUSTOMER_A, { status: 'draft', signed_at: null, ...at(`${LAST_DAY_TODAY_ON}T10:00:00Z`) })
    expect(await updatePoa(row.id, { accepted_at: LONG_AGO, evidence_payload: { ...SYNC, verification_reference: 'x' } })).toMatchObject({ id: row.id })
  })
})

describe('rows stored before 20261219561000 are not re-judged', () => {
  it('status changes and evidence completion still work, in both companies', async () => {
    expect(await updatePoa(existing.website, { status: 'expired' })).toMatchObject({ status: 'expired' })
    expect(await updatePoa(existing.sync, { evidence_payload: { ...SYNC, verification_reference: 'poa_verification_y' }, status: 'expired' }))
      .toMatchObject({ status: 'expired' })
  })
})

describe('the migration replaces only the exact bodies 20261219560000 left', () => {
  it('refuses when a trigger function was changed, and changes nothing', async () => {
    const other = await databaseBefore()
    try {
      await other.exec(`create or replace function public.gridex_poa_api_validity_v1() returns trigger language plpgsql
        set search_path = pg_catalog, public, pg_temp as $$ begin return new; end $$;`)
      const before = (await other.query<{ src: string }>(`select prosrc as src from pg_proc where oid = 'public.gridex_poa_portal_sync_validity_v1()'::regprocedure`)).rows[0].src
      expect(await failure(other.exec(MIGRATION))).toBe('poa_api_validity_exact_predecessor_required')
      await other.exec('rollback')
      expect((await other.query<{ src: string }>(`select prosrc as src from pg_proc where oid = 'public.gridex_poa_portal_sync_validity_v1()'::regprocedure`)).rows[0].src)
        .toBe(before)
    } finally {
      await other.close()
    }
  })

  it('applied, both functions carry the default check and keep their triggers', async () => {
    const triggers = await q(`select tgname from pg_trigger where tgrelid = 'public.powers_of_attorney'::regclass and not tgisinternal order by tgname`)
    expect(triggers.map((row) => row.tgname)).toEqual(['powers_of_attorney_api_validity_choice_tg', 'powers_of_attorney_api_validity_portal_sync_tg'])
    for (const name of ['gridex_poa_api_validity_v1', 'gridex_poa_portal_sync_validity_v1']) {
      const [row] = await q<{ src: string }>(`select prosrc as src from pg_proc where oid = $1::regprocedure`, [`public.${name}()`])
      expect(row.src).toContain('v_default_to := coalesce(new.valid_to, new.valid_until, (public.gridex_poa_validity_resolve_v1(null,')
    }
  })
})
