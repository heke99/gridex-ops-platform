// Owner decision 2026-12-19 (combined plan section 8.1); not an Ediel masterplan ID.
// The database refuses a fullmakt period that has already ended through the
// website, partner and customer-portal sync APIs: the last valid day is before
// (now() at time zone 'Europe/Stockholm')::date. Runs the actual forward
// migrations 20261219420000, 20261219510000 and 20261219560000 in PostgreSQL
// (PGlite) over the powers_of_attorney columns from supabase/schema.sql, with
// the real validity functions of 20261219260000 and gridex_poa_validity_end_v1.
// Rows stored before 20261219560000 and rows of other writers are not
// re-judged. Two companies. The trigger compares with the real now(), so the
// trigger cases use dates relative to today's Stockholm date; the midnight
// boundary is proved on gridex_poa_validity_ended_v1, which takes the instant.
// Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { normalizePoaValidityChoice } from '@/lib/customers/poaValidity'
import { addCalendarDays, currentStockholmCalendarDate } from '@/lib/time/stockholm'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const CHOICE_MIGRATION = read('supabase/migrations/20261219260000_poa_validity_choice.sql')
const API_MIGRATION = read('supabase/migrations/20261219420000_poa_api_validity_choice.sql')
const SYNC_MIGRATION = read('supabase/migrations/20261219510000_poa_portal_sync_validity_choice.sql')
const MIGRATION = read('supabase/migrations/20261219560000_poa_api_validity_elapsed_today.sql')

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

/** A database with the predecessors of 20261219560000; the caller applies it. */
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

beforeAll(async () => {
  db = await databaseBefore()
  await db.exec(`select set_config('test.role', 'service_role', false)`)
  // Stored before 20261219560000: periods that have ended since are kept as they are.
  existing.syncChoice = (await insertPoa(A, CUSTOMER_A, { evidence_payload: { ...SYNC, validity_choice: endingOn(YESTERDAY) } })).id
  existing.syncDates = (await insertPoa(B, CUSTOMER_B, { status: 'draft', signed_at: null, valid_from: ACCEPTED_ON, valid_to: YESTERDAY })).id
  existing.website = (await insertPoa(A, CUSTOMER_A, { source: 'website_api', evidence_payload: { validity_choice: endingOn(YESTERDAY) } })).id
  await db.exec(MIGRATION)
})
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec(`select set_config('test.role', 'service_role', false); select set_config('gridex.poa_api_validity', '', false);`)
})

describe('gridex_poa_validity_ended_v1: the Stockholm date of the instant decides', () => {
  it.each<[string, string, string, boolean]>([
    ['23:59:59 in winter: the last day is today', '2026-12-19', '2026-12-19T22:59:59Z', false],
    ['midnight in winter: the last day was yesterday, although the UTC date is the same', '2026-12-19', '2026-12-19T23:00:00Z', true],
    ['23:59:59 in summer', '2026-06-30', '2026-06-30T21:59:59Z', false],
    ['midnight in summer', '2026-06-30', '2026-06-30T22:00:00Z', true],
    ['a last day in the future', '2027-01-31', '2026-12-19T23:00:00Z', false],
  ])('%s', async (_label, lastDay, instant, ended) => {
    expect((await q<{ ended: boolean }>('select public.gridex_poa_validity_ended_v1($1::date, $2::timestamptz) as ended', [lastDay, instant]))[0].ended)
      .toBe(ended)
  })

  it('is null without a last day', async () => {
    expect((await q('select public.gridex_poa_validity_ended_v1(null, now()) as ended'))[0].ended).toBeNull()
  })
})

describe('website and partner API rows (gridex_poa_api_validity_v1)', () => {
  it('a website choice that ended yesterday is refused and nothing is stored; ending today is stored', async () => {
    const before = await count(A)
    expect(await failure(insertPoa(A, CUSTOMER_A, { source: 'website_api', evidence_payload: { validity_choice: endingOn(YESTERDAY) } })))
      .toBe('poa_validity_elapsed')
    expect(await count(A)).toBe(before)
    expect(await insertPoa(B, CUSTOMER_B, { source: 'website_api', evidence_payload: { validity_choice: endingOn(TODAY) } }))
      .toMatchObject({ company_id: B, valid_from: ACCEPTED_ON, valid_to: TODAY, valid_until: TODAY })
  })

  it('months counted from an old acceptance that have run out are refused', async () => {
    expect(await failure(insertPoa(A, CUSTOMER_A, { source: 'partner_api', evidence_payload: { validity_choice: threeMonths } })))
      .toBe('poa_validity_elapsed')
  })

  it('the partner contract registration with an ended choice registers nothing', async () => {
    const before = await count(B)
    expect(await failure(q(`select public.gridex_create_partner_contract_with_poa_validity_v1($1, gen_random_uuid(), $2::jsonb, $3::jsonb)`,
      [B, JSON.stringify({ customer_id: CUSTOMER_B, accepted_at: ACCEPTED }), JSON.stringify(endingOn(YESTERDAY))]))).toBe('poa_validity_elapsed')
    expect(await count(B)).toBe(before)
    const stored = (await q<{ result: Row }>(`select public.gridex_create_partner_contract_with_poa_validity_v1($1, gen_random_uuid(), $2::jsonb, $3::jsonb) as result`,
      [B, JSON.stringify({ customer_id: CUSTOMER_B, accepted_at: ACCEPTED }), JSON.stringify(endingOn(TODAY))]))[0].result
    expect(stored).toMatchObject({ power_of_attorney: { valid_from: ACCEPTED_ON, valid_until: TODAY } })
  })

  it('without a choice, and for other sources, nothing changes', async () => {
    expect(await insertPoa(A, CUSTOMER_A, { source: 'website_api', evidence_payload: {} })).toMatchObject({ valid_to: null })
    // A staff row with a last day in the past is not an API row.
    expect(await insertPoa(A, CUSTOMER_A, { source: 'ops_manual', evidence_payload: { validity_choice: endingOn(YESTERDAY) }, valid_to: YESTERDAY }))
      .toMatchObject({ valid_to: YESTERDAY })
  })
})

describe('customer-portal sync rows (gridex_poa_portal_sync_validity_v1)', () => {
  it('a chosen period that ended yesterday is refused; ending today is stored', async () => {
    const before = await count(A)
    expect(await failure(insertPoa(A, CUSTOMER_A, { evidence_payload: { ...SYNC, validity_choice: endingOn(YESTERDAY) } }))).toBe('poa_validity_elapsed')
    expect(await count(A)).toBe(before)
    expect(await insertPoa(B, CUSTOMER_B, { evidence_payload: { ...SYNC, validity_choice: endingOn(TODAY) } }))
      .toMatchObject({ company_id: B, valid_to: TODAY })
  })

  it('the older valid_to (or valid_until) before today is refused on a new row; today is stored as sent', async () => {
    const before = await count(A)
    expect(await failure(insertPoa(A, CUSTOMER_A, { valid_from: ACCEPTED_ON, valid_to: YESTERDAY }))).toBe('poa_validity_elapsed')
    expect(await failure(insertPoa(A, CUSTOMER_A, { status: 'draft', signed_at: null, valid_until: YESTERDAY }))).toBe('poa_validity_elapsed')
    expect(await count(A)).toBe(before)
    expect(await insertPoa(B, CUSTOMER_B, { valid_from: ACCEPTED_ON, valid_to: TODAY })).toMatchObject({ valid_from: ACCEPTED_ON, valid_to: TODAY })
    // Without any last day the default rule applies later, as before.
    expect(await insertPoa(B, CUSTOMER_B, {})).toMatchObject({ valid_to: null })
  })

  it('setting an ended choice on an open sync draft is refused', async () => {
    const draft = await insertPoa(A, CUSTOMER_A, { status: 'draft', signed_at: null })
    expect(await failure(updatePoa(draft.id, { evidence_payload: { ...SYNC, validity_choice: endingOn(YESTERDAY) } }))).toBe('poa_validity_elapsed')
  })
})

describe('rows stored before 20261219560000 are not re-judged', () => {
  it('later writes that keep the choice, status changes and evidence completion still work, in both companies', async () => {
    expect(await updatePoa(existing.syncChoice, { status: 'expired' })).toMatchObject({ status: 'expired', valid_to: YESTERDAY })
    expect(await updatePoa(existing.syncChoice, { evidence_payload: { ...SYNC, validity_choice: endingOn(YESTERDAY), verification_reference: 'poa_verification_x' } }))
      .toMatchObject({ valid_to: YESTERDAY })
    expect(await updatePoa(existing.syncDates, { evidence_payload: { ...SYNC, verification_reference: 'poa_verification_y' }, status: 'expired' }))
      .toMatchObject({ status: 'expired', valid_to: YESTERDAY })
    expect(await updatePoa(existing.website, { status: 'expired' })).toMatchObject({ status: 'expired', valid_to: YESTERDAY })
  })
})

describe('the migration replaces only the exact predecessor bodies', () => {
  it('refuses when a trigger function was changed, and changes nothing', async () => {
    const other = await databaseBefore()
    try {
      await other.exec(`create or replace function public.gridex_poa_portal_sync_validity_v1() returns trigger language plpgsql
        set search_path = pg_catalog, public, pg_temp as $$ begin return new; end $$;`)
      expect(await failure(other.exec(MIGRATION))).toBe('poa_portal_sync_validity_exact_predecessor_required')
      await other.exec('rollback')
      expect((await other.query(`select to_regprocedure('public.gridex_poa_validity_ended_v1(date, timestamptz)') as helper`)).rows[0])
        .toEqual({ helper: null })
    } finally {
      await other.close()
    }
  })

  it('applied, both functions carry the new check and keep their triggers', async () => {
    const triggers = await q(`select tgname from pg_trigger where tgrelid = 'public.powers_of_attorney'::regclass and not tgisinternal order by tgname`)
    expect(triggers.map((row) => row.tgname)).toEqual(['powers_of_attorney_api_validity_choice_tg', 'powers_of_attorney_api_validity_portal_sync_tg'])
    for (const name of ['gridex_poa_api_validity_v1', 'gridex_poa_portal_sync_validity_v1']) {
      const [row] = await q<{ src: string }>(`select prosrc as src from pg_proc where oid = $1::regprocedure`, [`public.${name}()`])
      expect(row.src).toContain('public.gridex_poa_validity_ended_v1(')
    }
  })
})
