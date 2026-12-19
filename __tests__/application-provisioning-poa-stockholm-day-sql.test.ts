// Plan 13 row 18v (search for the rest of the class): the website application
// commit gridex_commit_customer_application_provisioning accepts the
// application's fullmakt only while it is valid today, and compared
// powers_of_attorney.valid_from/valid_to (Stockholm calendar days, see
// 20261219540000) with current_date, the UTC date in a Supabase session.
// Between 00:00 and 01:00 (winter) or 02:00 (summer) Stockholm time a fullmakt
// valid from today was refused with power_of_attorney_not_active, and one
// whose last day was yesterday was still accepted.
//
// Runs the production body from supabase/schema.sql in PGlite with the session
// in UTC and the database clock pinned to each instant (PGlite reads
// Date.now), then the forward migration 20261219581000. The test stops at the
// fullmakt gate: the workflow tables after it are deliberately absent, so a
// call that passes the gate fails on customer_application_workflows. Two
// companies. Not hosted RLS or production qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { stockholmDateForInstant, stockholmLocalToUtc } from '@/lib/time/stockholm'

type Row = Record<string, unknown>
const root = process.cwd()
const schema = fs.readFileSync(path.join(root, 'supabase', 'schema.sql'), 'utf8')
const MIGRATION_PATH = path.join(root, 'supabase', 'migrations', '20261219581000_application_provisioning_poa_stockholm_day.sql')

const A = '00000000-0000-4000-8000-0000000019a1', B = '00000000-0000-4000-8000-0000000019b1'
const CA = '00000000-0000-4000-8000-0000000019a2', CB = '00000000-0000-4000-8000-0000000019b2'
const APP_A = '00000000-0000-4000-8000-0000000019a3', APP_B = '00000000-0000-4000-8000-0000000019b3'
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
    if (/DEFAULT (public|private|gridex_[a-z_]+)\.|DEFAULT nextval/.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
    return column.startsWith('id uuid') ? 'id uuid default gen_random_uuid() primary key' : column
  })
  return `create table public.${name}(${columns.join(',')});`
}

async function at<T>(instant: string, run: () => Promise<T>): Promise<T> {
  const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(instant))
  try {
    return await run()
  } finally {
    spy.mockRestore()
  }
}
/** A signed fullmakt for the customer in the company, valid on the given Stockholm days. */
async function poa(company: string, customer: string, validFrom: string | null, validTo: string | null): Promise<string> {
  serial += 1
  const id = `00000000-0000-4000-8000-${String(190000 + serial).padStart(12, '0')}`
  await db.query(`insert into public.powers_of_attorney(id, company_id, customer_id, status, valid_from, valid_to)
    values ($1, $2, $3, 'signed', $4, $5)`, [id, company, customer, validFrom, validTo])
  return id
}
/** Commits the application at the instant; 'passed' when the call got past the fullmakt gate. */
async function commit(company: string, application: string, customer: string, poaId: string, instant: string): Promise<string> {
  const message = await at(instant, () => db.query(`select * from public.gridex_commit_customer_application_provisioning(
      $1, $2, $3, null, null, null, $4, gen_random_uuid(), 'pending_review', '{}'::jsonb)`, [company, application, customer, poaId]))
    .then(() => 'committed', (error: { message?: string }) => error.message ?? 'unknown')
  return /customer_application_workflows/.test(message) ? 'passed' : message
}
const midnight = (day: string) => {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day: dayOfMonth }).toISOString()
}
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
const minus1s = (instant: string) => new Date(Date.parse(instant) - 1000).toISOString()

const firstHour: Array<[string, string]> = [
  ['a winter night', '2026-12-18T23:30:00Z'],
  ['the night summer time starts (00:30 CET)', '2026-03-28T23:30:00Z'],
  ['the first summer-time night (00:30 CEST)', '2026-03-29T22:30:00Z'],
  ['the night summer time ends (00:30 CEST)', '2026-10-24T22:30:00Z'],
  ['the first winter-time night (00:30 CET)', '2026-10-25T23:30:00Z'],
]

beforeAll(async () => {
  db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  for (const name of ['companies', 'customers', 'customer_sites', 'metering_points', 'customer_contracts', 'website_customer_applications', 'powers_of_attorney']) {
    await db.exec(table(name))
  }
  await db.exec(schemaFunction('gridex_commit_customer_application_provisioning'))
  await db.query(`insert into public.companies(id, name) values ($1, 'Synthetic El AB'), ($2, 'Other Tenant AB')`, [A, B])
  await db.query(`insert into public.customers(id, company_id, full_name) values ($1, $2, 'Synthetic Alpha'), ($3, $4, 'Synthetic Beta')`, [CA, A, CB, B])
  await db.query(`insert into public.website_customer_applications(id, company_id, customer_id) values ($1, $2, $3), ($4, $5, $6)`, [APP_A, A, CA, APP_B, B, CB])
  // Supabase sessions run in UTC.
  await db.exec("set timezone = 'UTC'")
}, 30000)
afterAll(async () => { await db?.close() })

describe('before 20261219581000 the fullmakt gate followed the UTC date', () => {
  it.each(firstHour)('%s: a fullmakt valid from today was refused', async (_label, instant) => {
    const id = await poa(A, CA, stockholmDateForInstant(instant), null)
    expect(await commit(A, APP_A, CA, id, instant)).toBe('power_of_attorney_not_active')
  })

  it.each(firstHour)('%s: a fullmakt whose last day was yesterday was accepted', async (_label, instant) => {
    const day = stockholmDateForInstant(instant)
    const id = await poa(A, CA, addDays(day, -30), addDays(day, -1))
    expect(await commit(A, APP_A, CA, id, instant)).toBe('passed')
  })
})

describe('after 20261219581000 the fullmakt gate follows the Stockholm day', () => {
  beforeAll(async () => {
    await db.exec(fs.readFileSync(MIGRATION_PATH, 'utf8'))
  })

  it.each(firstHour)('%s: a fullmakt valid from today passes from Stockholm midnight, not a second before', async (_label, instant) => {
    const day = stockholmDateForInstant(instant)
    const id = await poa(A, CA, day, null)

    expect(await commit(A, APP_A, CA, id, minus1s(midnight(day)))).toBe('power_of_attorney_not_active')
    expect(await commit(A, APP_A, CA, id, midnight(day))).toBe('passed')
    expect(await commit(A, APP_A, CA, id, instant)).toBe('passed')
  })

  it.each(firstHour)('%s: a fullmakt passes through the last second of its last day and not after', async (_label, instant) => {
    const day = stockholmDateForInstant(instant)
    const id = await poa(A, CA, addDays(day, -30), addDays(day, -1))

    expect(await commit(A, APP_A, CA, id, minus1s(midnight(day)))).toBe('passed')
    expect(await commit(A, APP_A, CA, id, midnight(day))).toBe('power_of_attorney_not_active')
    expect(await commit(A, APP_A, CA, id, instant)).toBe('power_of_attorney_not_active')
  })

  it('a fullmakt of another company is refused, and each company passes with its own', async () => {
    const instant = '2026-03-29T22:30:00Z' // 00:30 CEST on 2026-03-30
    const poaA = await poa(A, CA, '2026-03-30', null)
    const poaB = await poa(B, CB, '2026-03-30', null)

    expect(await commit(A, APP_A, CA, poaB, instant)).toBe('power_of_attorney_not_active')
    expect(await commit(B, APP_B, CB, poaA, instant)).toBe('power_of_attorney_not_active')
    expect(await commit(A, APP_A, CA, poaA, instant)).toBe('passed')
    expect(await commit(B, APP_B, CB, poaB, instant)).toBe('passed')
  })

  it('keeps SECURITY DEFINER and search_path', async () => {
    const { rows } = await db.query<Row>(`select p.prosecdef, p.proconfig from pg_proc p
      where p.oid = 'public.gridex_commit_customer_application_provisioning(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure`)
    expect(rows).toEqual([{ prosecdef: true, proconfig: ['search_path=public'] }])
  })

  it('stops instead of overwriting a function that was changed elsewhere', async () => {
    const message = await db.exec(fs.readFileSync(MIGRATION_PATH, 'utf8')).then(() => null, (error: { message?: string }) => error.message)
    expect(message).toContain('application_provisioning_stockholm_day_preimage_changed:public.gridex_commit_customer_application_provisioning')
    await db.exec('rollback')
  })
})
