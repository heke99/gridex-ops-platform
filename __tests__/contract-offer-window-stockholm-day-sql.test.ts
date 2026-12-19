// Same bug class as 20261219540000, in the contract catalog: in a UTC session
// current_date is the UTC date and a date cast to timestamptz is UTC midnight,
// so between 00:00 and 01:00/02:00 Stockholm time an offer's first Stockholm
// day was not sellable and its last day was still sellable the day after.
// Runs the production bodies from supabase/schema.sql of
// gridex_enforce_contract_availability_and_capacity (trigger
// customer_contracts_contract_availability) and
// gridex_sync_internal_offer_to_canonical in PGlite with the session in UTC
// and the database clock pinned to each instant (PGlite reads Date.now), then
// applies the forward migration 20261219550000. Two companies. Legal module
// and legal bundle materialization are finite ports. Not hosted RLS or
// production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { stockholmDateForInstant, stockholmLocalToUtc } from '@/lib/time/stockholm'

type Row = Record<string, unknown>
const root = process.cwd()
const schema = fs.readFileSync(path.join(root, 'supabase', 'schema.sql'), 'utf8')
const MIGRATION = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20261219550000_contract_offer_window_stockholm_day.sql'), 'utf8')
const RESERVATIONS = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20261010230000_one_off_offer_contract_binding.sql'), 'utf8')

const A = '00000000-0000-4000-8000-0000000009a1', B = '00000000-0000-4000-8000-0000000009b1'
const CA = '00000000-0000-4000-8000-0000000009a2', CB = '00000000-0000-4000-8000-0000000009b2'
const ACTOR = '00000000-0000-4000-8000-0000000009e1'
let db: PGlite
let serial = 0

function schemaFunction(name: string): string {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  expect(start).toBeGreaterThanOrEqual(0)
  return schema.slice(start, schema.indexOf('\n--\n-- Name:', start))
}
function table(name: string): string {
  const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
  const columns = ddl.split('\n').slice(1, -1).filter(line => /^    [a-z_][a-z0-9_]* /.test(line)).map(line => {
    let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
    if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
    if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
    return column.startsWith('id uuid') ? 'id uuid default gen_random_uuid() primary key' : column
  })
  return `create table public.${name}(${columns.join(',')});`
}

/** Runs one statement with the database clock (now(), current_date) at the given instant. */
async function at<T>(instant: string, run: () => Promise<T>): Promise<T> {
  const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(instant))
  try {
    return await run()
  } finally {
    spy.mockRestore()
  }
}
async function failure(promise: Promise<unknown>): Promise<string | null> {
  return promise.then(() => null, (error: { message?: string }) => error.message ?? 'unknown')
}

/** A published internal offer in the given company, valid on the given Stockholm days. */
async function offer(company: string, validFrom: string | null, validTo: string | null): Promise<string> {
  serial += 1
  const id = `00000000-0000-4000-8000-${String(700000 + serial).padStart(12, '0')}`
  await db.query(`insert into public.contract_offers(id, company_id, name, slug, contract_type, customer_type, energy_direction,
      lifecycle_status, status, is_active, valid_from, valid_to, version_series_id, version_number, commercial_snapshot, created_by, updated_by)
    values ($1, $2, 'Synthetic spot', $3, 'variable_monthly', 'private', 'consumption', 'published', 'active', true, $4, $5,
      gen_random_uuid(), 1, '{}', $6, $6)`, [id, company, `synthetic-${serial}`, validFrom, validTo, ACTOR])
  return id
}
/** Staff publish (sync) the offer at the instant; returns the internal assignment and channel. */
async function publish(offerId: string, instant: string): Promise<Row> {
  await at(instant, () => db.query('select public.gridex_sync_internal_offer_to_canonical($1)', [offerId]))
  return (await db.query<Row>(`select ta.status as assignment, ch.status as channel,
      to_char(ch.valid_from at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as opens,
      to_char(ch.valid_to at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as closes
    from public.contract_offers o
    join public.tenant_contract_assignments ta on ta.company_id = o.company_id and ta.contract_product_version_id = o.contract_product_version_id
    join public.tenant_contract_channels ch on ch.assignment_id = ta.id and ch.channel = 'internal'
    where o.id = $1`, [offerId])).rows[0]
}
/** Staff create an internal contract on the offer at the instant (the trigger decides). */
function sell(company: string, customer: string, offerId: string, instant: string): Promise<string | null> {
  return failure(at(instant, () => db.query(`insert into public.customer_contracts(company_id, customer_id, contract_offer_id, status, contract_name)
    values ($1, $2, $3, 'draft', 'Synthetic contract')`, [company, customer, offerId])))
}
const midnight = (day: string) => {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day: dayOfMonth }).toISOString().replace('.000Z', 'Z')
}
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

// 00:30 Stockholm on the Stockholm day, and the same calendar check one second before Stockholm midnight.
const firstHour: Array<[string, string]> = [
  ['a winter night', '2026-12-18T23:30:00Z'],
  ['the night summer time starts (00:30 CET)', '2026-03-28T23:30:00Z'],
  ['the first summer-time night (00:30 CEST)', '2026-03-29T22:30:00Z'],
  ['the night summer time ends (00:30 CEST)', '2026-10-24T22:30:00Z'],
  ['the first winter-time night (00:30 CET)', '2026-10-25T23:30:00Z'],
]

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema extensions;
    create function extensions.digest(text, text) returns bytea language sql immutable as $$ select sha256(convert_to($1, 'UTF8')) $$;
    create function extensions.digest(bytea, text) returns bytea language sql immutable as $$ select sha256($1) $$;`)
  for (const name of ['companies', 'customers', 'contract_offers', 'contract_products', 'contract_product_versions',
    'tenant_contract_assignments', 'tenant_contract_channels', 'legal_bundle_versions', 'customer_contracts']) {
    await db.exec(table(name))
  }
  await db.exec(`create unique index on public.tenant_contract_assignments(company_id, contract_product_version_id);
    create unique index on public.tenant_contract_channels(assignment_id, channel);
    create schema gridex_one_off_offer_binding;
    create table gridex_one_off_offer_binding.reservations(offer_id uuid primary key, company_id uuid not null,
      created_at timestamptz not null default now(), intended_contract_id uuid, consumed_contract_id uuid, consumed_at timestamptz);
    -- Finite legal ports: the module list and the materialized bundle are not what this test is about.
    create function public.gridex_required_legal_modules(text, text, text, boolean, boolean, boolean) returns text[]
      language sql immutable as $$ select array['supplier_terms'] $$;
    create function public.gridex_materialize_legal_bundle_version(p_company_id uuid, p_version uuid, p_legacy uuid, p_actor uuid default null)
      returns uuid language sql as $$
        insert into public.legal_bundle_versions(company_id, contract_product_version_id, status, unresolved_variables)
        values (p_company_id, p_version, 'draft', '{}') returning id $$;`)
  // The reservation table of 20261010230000 is only read here: the real columns, no foreign keys.
  expect(RESERVATIONS).toContain('create table gridex_one_off_offer_binding.reservations (')
  await db.exec(schemaFunction('gridex_enforce_contract_availability_and_capacity'))
  await db.exec(schemaFunction('gridex_sync_internal_offer_to_canonical'))
  await db.exec(`create trigger customer_contracts_contract_availability
    before insert or update of status, contract_offer_id, contract_product_id, contract_product_version_id
    on public.customer_contracts for each row execute function public.gridex_enforce_contract_availability_and_capacity();`)
  await db.query(`insert into public.companies(id, name) values ($1, 'Synthetic El AB'), ($2, 'Other Tenant AB')`, [A, B])
  await db.query(`insert into public.customers(id, company_id, full_name) values ($1, $2, 'Synthetic Alpha'), ($3, $4, 'Synthetic Beta')`, [CA, A, CB, B])
  // Supabase sessions run in UTC.
  await db.exec("set timezone = 'UTC'")
}, 30000)
afterAll(async () => { await db?.close() })

describe('before 20261219550000 the offer window followed the UTC date', () => {
  it.each(firstHour)('%s: an offer whose first Stockholm day has begun was paused and refused', async (_label, instant) => {
    const day = stockholmDateForInstant(instant)
    const id = await offer(A, day, null)

    expect(await publish(id, instant)).toEqual({ assignment: 'paused', channel: 'paused', opens: `${day}T00:00:00Z`, closes: null })
    expect(await sell(A, CA, id, instant)).toBe('contract_offer_not_available')
  })

  it('an offer whose last Stockholm day was yesterday was still sold at 00:30', async () => {
    const instant = '2026-12-18T23:30:00Z'
    const id = await offer(A, '2026-12-01', '2026-12-18')

    expect(await publish(id, instant)).toMatchObject({ assignment: 'active', channel: 'active' })
    expect(await sell(A, CA, id, instant)).toBeNull()
  })
})

describe('after 20261219550000 the offer window follows the Stockholm day', () => {
  beforeAll(async () => {
    await db.exec(MIGRATION)
  })
  beforeEach(async () => {
    await db.exec('delete from public.customer_contracts')
  })

  it.each(firstHour)('%s: the offer is sellable from Stockholm midnight of its first day', async (_label, instant) => {
    const day = stockholmDateForInstant(instant)
    const id = await offer(A, day, null)

    expect(await publish(id, instant)).toEqual({ assignment: 'active', channel: 'active', opens: midnight(day), closes: null })
    expect(await sell(A, CA, id, instant)).toBeNull()
  })

  it.each(firstHour)('%s: one second before Stockholm midnight the offer is not yet sellable', async (_label, instant) => {
    const day = stockholmDateForInstant(instant)
    const before = new Date(Date.parse(midnight(day)) - 1000).toISOString()
    const id = await offer(A, day, null)

    expect(await publish(id, before)).toMatchObject({ assignment: 'paused', channel: 'paused' })
    expect(await sell(A, CA, id, before)).toBe('contract_offer_not_available')
  })

  it.each(firstHour)('%s: the last Stockholm day ends at Stockholm midnight', async (_label, instant) => {
    const day = stockholmDateForInstant(instant)
    const lastDay = addDays(day, -1)
    const id = await offer(A, addDays(day, -30), lastDay)
    const lastSecond = new Date(Date.parse(midnight(day)) - 1000).toISOString()

    expect(await publish(id, lastSecond)).toEqual({ assignment: 'active', channel: 'active', opens: midnight(addDays(day, -30)), closes: midnight(day) })
    expect(await sell(A, CA, id, lastSecond)).toBeNull()
    await db.exec('delete from public.customer_contracts')
    expect(await sell(A, CA, id, instant)).toBe('contract_offer_not_available')
    expect(await publish(id, instant)).toMatchObject({ assignment: 'paused', channel: 'paused' })
  })

  it('each company is decided on its own offer, and a sale in B does not touch A', async () => {
    const instant = '2026-03-29T22:30:00Z'
    const offerA = await offer(A, '2026-03-30', null)
    const offerB = await offer(B, '2026-03-31', null)
    await publish(offerA, instant)
    await publish(offerB, instant)

    expect(await sell(B, CB, offerB, instant)).toBe('contract_offer_not_available')
    expect(await sell(B, CB, offerA, instant)).toBe('contract_offer_not_available')
    expect(await sell(A, CA, offerA, instant)).toBeNull()
    expect((await db.query<Row>('select company_id, customer_id from public.customer_contracts')).rows).toEqual([{ company_id: A, customer_id: CA }])
  })

  it('keeps the owner, SECURITY DEFINER, search_path and ACL of both functions', async () => {
    const { rows } = await db.query<Row>(`select p.proname, p.prosecdef, p.proconfig
      from pg_proc p where p.proname in ('gridex_enforce_contract_availability_and_capacity', 'gridex_sync_internal_offer_to_canonical') order by p.proname`)
    expect(rows).toEqual([
      { proname: 'gridex_enforce_contract_availability_and_capacity', prosecdef: true, proconfig: ['search_path=public, pg_temp'] },
      { proname: 'gridex_sync_internal_offer_to_canonical', prosecdef: true, proconfig: ['search_path=public, extensions, pg_catalog, pg_temp'] },
    ])
  })

  it('stops instead of overwriting a function that was changed elsewhere', async () => {
    expect(await failure(db.exec(MIGRATION))).toContain('contract_stockholm_day_preimage_changed:public.gridex_enforce_contract_availability_and_capacity()')
    await db.exec('rollback')
  })
})
