// API01.03: expires_at-projektionen och utgångssvepet använder samma gräns som läsvägen.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { powerOfAttorneyValidityEnd } from '@/lib/customers/poaReadiness'

const MIGRATION = 'supabase/migrations/20261203060000_poa_validity_boundary_single_rule.sql'
const CO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema extensions;
    create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('test.role', true), ''), 'authenticated') $$;
    -- Styrd klocka för svepet.
    create function public.now() returns timestamptz language sql stable as $$ select current_setting('test.now')::timestamptz $$;
    create table public.powers_of_attorney(id text primary key, company_id uuid, status text, valid_to date, valid_until date,
      expires_at timestamptz, updated_at timestamptz);
    create table public.power_of_attorney_events(id serial primary key, company_id uuid, power_of_attorney_id text, event_type text, payload jsonb);
    grant usage on schema auth to authenticated, service_role; grant all on all tables in schema public to authenticated, service_role;
    grant usage, select on all sequences in schema public to authenticated, service_role;
    set timezone = 'UTC';
  `)
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'))
})

afterAll(async () => { await db.close() })

beforeEach(async () => {
  await db.exec('truncate public.powers_of_attorney, public.power_of_attorney_events')
})

async function expiresAt(id: string): Promise<string | null> {
  const result = await db.query<{ e: string | null }>(`select to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as e from public.powers_of_attorney where id = $1`, [id])
  return result.rows[0]?.e ?? null
}

async function sweepAt(now: string) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role service_role; select set_config('test.role','service_role',true), set_config('test.now','${now}',true);`)
    const result = await tx.query<{ r: { expired: number } }>('select public.gridex_expire_overdue_powers_of_attorney_v1(100) as r')
    return result.rows[0].r.expired
  })
}

describe('expires_at följer den inkluderande Stockholmsdagen', () => {
  it.each([
    ['2026-07-15', '2026-07-15T22:00:00.000Z'],
    ['2026-12-31', '2026-12-31T23:00:00.000Z'],
    ['2026-10-24', '2026-10-24T22:00:00.000Z'],
    ['2026-10-25', '2026-10-25T23:00:00.000Z'],
    ['2027-03-27', '2027-03-27T23:00:00.000Z'],
  ])('valid_to %s ger samma gräns i SQL och i applikationsregeln', async (validTo, boundary) => {
    await db.query(`insert into public.powers_of_attorney(id, company_id, status, valid_to) values ('p', $1, 'signed', $2)`, [CO, validTo])
    expect(await expiresAt('p')).toBe(boundary)
    expect(powerOfAttorneyValidityEnd({ valid_to: validTo })?.toISOString()).toBe(boundary)
  })

  it('tidigaste av valid_to och valid_until vinner, och direktskrivning av expires_at kan inte avvika', async () => {
    await db.query(`insert into public.powers_of_attorney(id, company_id, status, valid_to, valid_until) values ('p', $1, 'signed', '2026-12-31', '2026-12-30')`, [CO])
    expect(await expiresAt('p')).toBe('2026-12-30T23:00:00.000Z')
    await db.exec(`update public.powers_of_attorney set expires_at = '2030-01-01T00:00:00Z' where id = 'p'`)
    expect(await expiresAt('p')).toBe('2026-12-30T23:00:00.000Z')
    await db.exec(`insert into public.powers_of_attorney(id, company_id, status) values ('open', '${CO}', 'signed')`)
    expect(await expiresAt('open')).toBeNull()
  })
})

describe('svepet utgår från samma ögonblick', () => {
  it.each([
    ['1 s före', '2027-03-27T22:59:59Z', 0],
    ['exakt vid', '2027-03-27T23:00:00Z', 1],
    ['1 s efter', '2027-03-27T23:00:01Z', 1],
  ])('%s gränsen (DST-vår)', async (_label, now, expected) => {
    await db.query(`insert into public.powers_of_attorney(id, company_id, status, valid_to) values ('p', $1, 'signed', '2027-03-27')`, [CO])
    expect(await sweepAt(now)).toBe(expected)
    const row = await db.query<{ status: string }>(`select status from public.powers_of_attorney where id = 'p'`)
    expect(row.rows[0].status).toBe(expected ? 'expired' : 'signed')
  })

  it('valid_until räknas, återkallad/ersatt rörs inte och händelsen bär gränsen', async () => {
    await db.query(`insert into public.powers_of_attorney(id, company_id, status, valid_to, valid_until) values
      ('until', $1, 'signed', '2099-01-01', '2026-12-30'), ('revoked', $1, 'revoked', '2026-01-01', null), ('replaced', $1, 'replaced', '2026-01-01', null)`, [CO])
    expect(await sweepAt('2026-12-30T23:00:00Z')).toBe(1)
    const rows = await db.query<{ id: string; status: string }>('select id, status from public.powers_of_attorney order by id')
    expect(rows.rows).toEqual([{ id: 'replaced', status: 'replaced' }, { id: 'revoked', status: 'revoked' }, { id: 'until', status: 'expired' }])
    const events = await db.query<{ company_id: string; payload: { boundary: string; calendar: string } }>('select company_id, payload from public.power_of_attorney_events')
    expect(events.rows).toHaveLength(1)
    expect(events.rows[0].company_id).toBe(CO)
    expect(events.rows[0].payload.calendar).toBe('Europe/Stockholm')
    expect(Date.parse(events.rows[0].payload.boundary)).toBe(Date.parse('2026-12-30T23:00:00Z'))
  })

  it('kräver fortfarande service_role', async () => {
    await expect(db.transaction(async (tx) => {
      await tx.exec(`set local role authenticated; select set_config('test.role','authenticated',true), set_config('test.now','2027-01-01T00:00:00Z',true);`)
      await tx.query('select public.gridex_expire_overdue_powers_of_attorney_v1(100)')
    })).rejects.toThrow(/permission denied|poa_expiry_service_role_required/)
  })
})
