// Plan 13 row 18v, same bug class as 20261219550000/551000: in a UTC session
// gridex_portal_relationship_state_v1 compared the date column
// customer_contracts.ends_at (the contract's last day, inclusive, as in
// lib/metering/contractMeteringResolution and the dashboard's
// ends_at >= current_date) with now(), so the date became UTC midnight and a
// contract counted as ended from 01:00/02:00 Stockholm time on its own last
// day; supply periods and move-out dates used current_date, the UTC date, so a
// supply period whose last day was yesterday was still open until 01:00/02:00.
// The relationship state feeds the ceased-portal-access closure (90-day grace,
// notice, close) and the retention classification.
//
// Runs the body of 20261207110000 in PGlite with the session in UTC and the
// database clock pinned to each instant (PGlite reads Date.now), then the
// forward migration 20261219580000. Two companies. Not hosted RLS or
// production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'

type Row = Record<string, unknown>
const root = process.cwd()
const schema = fs.readFileSync(path.join(root, 'supabase', 'schema.sql'), 'utf8')
const MODEL = fs.readFileSync(path.join(root, 'supabase', 'migrations', '20261207110000_portal_application_retention_model.sql'), 'utf8')
const MIGRATION_PATH = path.join(root, 'supabase', 'migrations', '20261219580000_portal_relationship_last_day_stockholm.sql')

const A = '00000000-0000-4000-8000-0000000018a1', B = '00000000-0000-4000-8000-0000000018b1'
const CA = '00000000-0000-4000-8000-0000000018a2', CB = '00000000-0000-4000-8000-0000000018b2'
let db: PGlite

function table(name: string): string {
  const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
  const columns = ddl.split('\n').slice(1, -1).filter(line => /^    [a-z_][a-z0-9_]* /.test(line)).map(line => {
    let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
    if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
    if (/DEFAULT (public|private|gridex_[a-z_]+)\.|DEFAULT nextval/.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
    return column.startsWith('id uuid') ? 'id uuid default gen_random_uuid() primary key' : column
  })
  return `create table public.${name}(${columns.join(',')});`
}
/** The function exactly as 20261207110000 creates it, with its REVOKE. */
function modelFunction(): string {
  const start = MODEL.indexOf('CREATE FUNCTION public.gridex_portal_relationship_state_v1(')
  expect(start).toBeGreaterThanOrEqual(0)
  const end = MODEL.indexOf('$fn$;', MODEL.indexOf('AS $fn$', start) + 7) + 5
  const revoke = MODEL.match(/REVOKE ALL ON FUNCTION public\.gridex_portal_relationship_state_v1\(uuid\)[^;]*;/)![0]
  return `${MODEL.slice(start, end)}\n${revoke}`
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
async function state(company: string, instant: string): Promise<Row> {
  const { rows } = await at(instant, () => db.query<Row>(`select customer_id, ceased, reason_codes,
      to_char(grace_anchor_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as anchor
    from public.gridex_portal_relationship_state_v1($1)`, [company]))
  expect(rows).toHaveLength(1)
  return rows[0]
}
const midnight = (day: string) => {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day: dayOfMonth }).toISOString().replace('.000Z', 'Z')
}
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const minus = (instant: string, seconds: number) => new Date(Date.parse(instant) - seconds * 1000).toISOString().replace('.000Z', 'Z')

// Last Stockholm days around both 2026 summer-time changes and in winter.
const lastDays: Array<[string, string]> = [
  ['a winter day', '2026-12-18'],
  ['the day summer time starts', '2026-03-29'],
  ['the day before summer time starts', '2026-03-28'],
  ['the day summer time ends', '2026-10-25'],
  ['the day before summer time ends', '2026-10-24'],
]

async function contractEnding(company: string, customer: string, lastDay: string) {
  await db.query(`insert into public.customer_contracts(company_id, customer_id, status, contract_name, starts_at, ends_at)
    values ($1, $2, 'active', 'Synthetic fixed term', $3, $4)`, [company, customer, addDays(lastDay, -365), lastDay])
}
async function supplyEnding(company: string, customer: string, lastDay: string) {
  await db.query(`insert into public.customer_supply_periods(company_id, customer_id, start_date, end_date, status)
    values ($1, $2, $3, $4, 'active')`, [company, customer, addDays(lastDay, -365), lastDay])
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  for (const name of ['companies', 'customers', 'customer_contracts', 'customer_supply_periods', 'website_customer_applications',
    'customer_onboarding_applications', 'customer_invoices', 'customer_cases']) {
    await db.exec(table(name))
  }
  await db.exec(modelFunction())
  await db.query(`insert into public.companies(id, name) values ($1, 'Synthetic El AB'), ($2, 'Other Tenant AB')`, [A, B])
  await db.query(`insert into public.customers(id, company_id, full_name, status) values ($1, $2, 'Synthetic Alpha', 'active'), ($3, $4, 'Synthetic Beta', 'active')`, [CA, A, CB, B])
  // Supabase sessions run in UTC.
  await db.exec("set timezone = 'UTC'")
}, 30000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec('delete from public.customer_contracts; delete from public.customer_supply_periods;')
})

describe('before 20261219580000 the relationship followed UTC', () => {
  it.each(lastDays)('%s: a contract counted as ended at noon on its own last Stockholm day', async (_label, lastDay) => {
    await contractEnding(A, CA, lastDay)
    const noon = new Date(Date.parse(midnight(lastDay)) + 12 * 3_600_000).toISOString().replace('.000Z', 'Z')

    expect(await state(A, noon)).toMatchObject({ ceased: true, reason_codes: [] })
  })

  it.each(lastDays)('%s: a supply period was still open at 00:30 the day after its last Stockholm day', async (_label, lastDay) => {
    await supplyEnding(A, CA, lastDay)
    const after = new Date(Date.parse(midnight(addDays(lastDay, 1))) + 30 * 60_000).toISOString().replace('.000Z', 'Z')

    expect(await state(A, after)).toMatchObject({ ceased: false, reason_codes: ['supply_period_open', 'no_relationship_end_signal'] })
  })
})

describe('after 20261219580000 the last day counts through the end of the Stockholm day', () => {
  beforeAll(async () => {
    await db.exec(fs.readFileSync(MIGRATION_PATH, 'utf8'))
  })

  it.each(lastDays)('%s: the contract is open from Stockholm midnight to the last second of its last day', async (_label, lastDay) => {
    await contractEnding(A, CA, lastDay)
    const open = { ceased: false, reason_codes: ['contract_open', 'no_relationship_end_signal'], anchor: null }

    expect(await state(A, midnight(lastDay))).toEqual({ customer_id: CA, ...open })
    expect(await state(A, new Date(Date.parse(midnight(lastDay)) + 12 * 3_600_000).toISOString())).toEqual({ customer_id: CA, ...open })
    expect(await state(A, minus(midnight(addDays(lastDay, 1)), 1))).toEqual({ customer_id: CA, ...open })
  })

  it.each(lastDays)('%s: the contract has ended at Stockholm midnight after its last day', async (_label, lastDay) => {
    await contractEnding(A, CA, lastDay)

    // The grace anchor keeps its stored representation (the date at UTC midnight),
    // so notices already recorded for an anchor keep matching it.
    expect(await state(A, midnight(addDays(lastDay, 1)))).toEqual({ customer_id: CA, ceased: true, reason_codes: [], anchor: `${lastDay}T00:00:00Z` })
  })

  it.each(lastDays)('%s: the supply period is open through its last Stockholm day and ended at midnight', async (_label, lastDay) => {
    await supplyEnding(A, CA, lastDay)
    const end = midnight(addDays(lastDay, 1))

    expect(await state(A, minus(end, 1))).toMatchObject({ ceased: false, reason_codes: ['supply_period_open', 'no_relationship_end_signal'] })
    expect(await state(A, end)).toMatchObject({ ceased: true, reason_codes: [], anchor: `${lastDay}T00:00:00Z` })
    expect(await state(A, new Date(Date.parse(end) + 30 * 60_000).toISOString())).toMatchObject({ ceased: true, reason_codes: [] })
  })

  it('a move-out date ends the customer from Stockholm midnight of that day', async () => {
    await db.query(`update public.customers set moved_out_at = '2026-10-26' where id = $1`, [CA])
    try {
      expect(await state(A, minus(midnight('2026-10-26'), 1))).toMatchObject({ ceased: false, reason_codes: ['no_relationship_end_signal'] })
      expect(await state(A, midnight('2026-10-26'))).toMatchObject({ ceased: true, reason_codes: [] })
    } finally {
      await db.query('update public.customers set moved_out_at = null where id = $1', [CA])
    }
  })

  it('each company is decided on its own contracts', async () => {
    await contractEnding(A, CA, '2026-03-29')
    await contractEnding(B, CB, '2026-03-28')
    const instant = '2026-03-29T10:00:00Z' // 12:00 CEST on 2026-03-29

    expect(await state(A, instant)).toMatchObject({ customer_id: CA, ceased: false, reason_codes: ['contract_open', 'no_relationship_end_signal'] })
    expect(await state(B, instant)).toMatchObject({ customer_id: CB, ceased: true, reason_codes: [] })
  })

  it('keeps SECURITY DEFINER, the empty search_path, STABLE and the revoked ACL', async () => {
    const { rows } = await db.query<Row>(`select p.prosecdef, p.proconfig, p.provolatile, p.proacl::text[] as acl
      from pg_proc p where p.oid = 'public.gridex_portal_relationship_state_v1(uuid)'::regprocedure`)
    expect(rows).toEqual([{ prosecdef: true, proconfig: ['search_path=""'], provolatile: 's', acl: expect.not.arrayContaining([expect.stringMatching(/^(anon|authenticated|service_role|)=/)]) }])
  })

  it('stops instead of overwriting a function that was changed elsewhere', async () => {
    expect(await failure(db.exec(fs.readFileSync(MIGRATION_PATH, 'utf8')))).toContain('portal_relationship_stockholm_day_preimage_changed:public.gridex_portal_relationship_state_v1(uuid)')
    await db.exec('rollback')
  })
})
