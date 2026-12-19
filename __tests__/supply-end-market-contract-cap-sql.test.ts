// finding: ägarbeslut 2026-12-19 — fakturering till marknadsslut, aldrig efter avtalsslut
// Efter 20261219390000 godtar underlagsskrivaren och debiteringsgrinden förbrukning efter leveransperiodens
// kalenderslut bara fram till det tidigaste av marknadsslutet, avtalets slut och en lagrad utflyttning.
// Förbrukning efter avtalets slut avvisas även när marknadsslutet ligger senare. Migreringarna 341000 och
// 390000 körs oförändrade; ordinary_ended_supply_v1 ersätts av en stubbe som bara jämför marknadsgränserna.
import { PGlite } from '@electric-sql/pglite'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { functionDdl, readMigration } from './helpers/canonicalPgliteSchema'

const PREVIOUS = '20261219341000_bill_supply_to_market_end.sql'
const MIGRATION = '20261219390000_cap_market_end_billing_at_contract_end.sql'
const id = (value: number) => `39000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
// Two companies with the same supply shape: civil end 10 November 2026 (10 Nov 23:00Z), market end
// 16 November 00:00 local (15 Nov 23:00Z). Company A's contract runs to 20 November (after the market end);
// company B's contract ends 13 November (between the civil end and the market end).
const A = { company: id(1), customer: id(10), supply: id(11), contract: id(12), site: id(13), contractEnd: '2026-11-20' }
const B = { company: id(2), customer: id(20), supply: id(21), contract: id(22), site: id(23), contractEnd: '2026-11-13' }
const START = '2026-10-31T23:00:00Z', CIVIL_END = '2026-11-10T23:00:00Z', MARKET_END = '2026-11-15T23:00:00Z'
const B_CONTRACT_END = '2026-11-13T23:00:00Z'

let db: PGlite

const schema = `
  create role anon; create role authenticated; create role service_role;
  create schema gridex_billing_source; create schema extensions;
  create table public.customer_supply_periods(id uuid primary key, company_id uuid not null, customer_id uuid not null,
    contract_id uuid, metering_point_id uuid, status text, end_date date, market_start_at timestamptz, market_end_at timestamptz,
    metadata jsonb not null default '{}');
  create table public.customer_contracts(id uuid primary key, company_id uuid not null, customer_id uuid, site_id uuid,
    customer_site_id uuid, status text, termination_reason text, ends_at date, ended_at timestamptz);
  create table public.customer_sites(id uuid primary key, company_id uuid, move_out_date date);
  create table public.customers(id uuid primary key, company_id uuid, moved_out_at date);
  create function gridex_billing_source.ordinary_ended_supply_v1(period public.customer_supply_periods,
    contract public.customer_contracts, start_at timestamptz, end_at timestamptz) returns boolean
  language sql stable as $$
    select coalesce(period.status='ended' and contract.status='terminated' and contract.termination_reason='supply_end'
      and period.contract_id=contract.id and period.company_id=contract.company_id
      and period.market_start_at<=start_at and start_at<end_at and end_at<=period.market_end_at, false)
  $$;
  set check_function_bodies = off;`

beforeEach(async () => {
  db = new PGlite()
  await db.exec(schema)
  await db.exec(functionDdl('public.gridex_store_billing_underlay'))
  await db.exec(functionDdl('public.gridex_set_metering_billing_gate'))
  await db.exec(readMigration(PREVIOUS))
  await db.exec(readMigration(MIGRATION))
  await db.exec('set check_function_bodies = on;')
  for (const t of [A, B]) {
    await db.exec(`
      insert into public.customer_supply_periods(id, company_id, customer_id, contract_id, status, end_date, market_start_at, market_end_at)
        values ('${t.supply}', '${t.company}', '${t.customer}', '${t.contract}', 'ended', '2026-11-10', '2025-12-31T23:00:00Z', '${MARKET_END}');
      insert into public.customer_contracts(id, company_id, customer_id, site_id, customer_site_id, status, termination_reason, ends_at)
        values ('${t.contract}', '${t.company}', '${t.customer}', '${t.site}', '${t.site}', 'terminated', 'supply_end', '${t.contractEnd}');
      insert into public.customer_sites(id, company_id, move_out_date) values ('${t.site}', '${t.company}', null);
      insert into public.customers(id, company_id, moved_out_at) values ('${t.customer}', '${t.company}', null);`)
  }
})

afterEach(async () => { await db.close() })

async function extension(tenant: typeof A, end: string, contractId = tenant.contract): Promise<boolean> {
  const result = await db.query<{ ok: boolean }>(`
    select gridex_billing_source.market_end_extension_v1(sp, ct, $1::timestamptz, $2::timestamptz) as ok
    from public.customer_supply_periods sp, public.customer_contracts ct where sp.id = $3 and ct.id = $4`,
  [START, end, tenant.supply, contractId])
  return result.rows[0].ok
}

const prosrc = async (target: PGlite, name: string) =>
  (await target.query<{ src: string }>(`select prosrc src from pg_proc where proname = $1`, [name])).rows[0].src
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

describe('market end extension capped at the contract end (two companies)', () => {
  it('market end before the contract end: bills to the market end, never after it', async () => {
    expect(await extension(A, MARKET_END)).toBe(true)
    expect(await extension(A, '2026-11-12T23:00:00Z')).toBe(true)
    expect(await extension(A, '2026-11-16T23:00:00Z')).toBe(false)
  })

  it('market end after the contract end: stops at the contract end', async () => {
    expect(await extension(B, B_CONTRACT_END)).toBe(true)
    expect(await extension(B, '2026-11-14T00:00:00Z')).toBe(false)
    expect(await extension(B, MARKET_END)).toBe(false)
  })

  it('a terminated contract with an earlier ended_at stops at that Stockholm day', async () => {
    // 12 November 10:00 local; the last contract day is 12 November.
    await db.exec(`update public.customer_contracts set ended_at = '2026-11-12T09:00:00Z' where id = '${A.contract}'`)
    expect(await extension(A, '2026-11-12T23:00:00Z')).toBe(true)
    expect(await extension(A, '2026-11-13T23:00:00Z')).toBe(false)
    expect(await extension(A, MARKET_END)).toBe(false)
  })

  it('refuses the extension when the contract end is unknown', async () => {
    await db.exec(`update public.customer_contracts set ends_at = null, ended_at = null where id = '${A.contract}'`)
    expect(await extension(A, '2026-11-12T23:00:00Z')).toBe(false)
  })

  it('refuses the extension when the contract ends on or before the civil end', async () => {
    await db.exec(`update public.customer_contracts set ends_at = '2026-11-10' where id = '${A.contract}'`)
    expect(await extension(A, '2026-11-11T23:00:00Z')).toBe(false)
    expect(await extension(A, CIVIL_END)).toBe(false)
  })

  it('a move-out before the market end still caps inside the contract', async () => {
    await db.exec(`update public.customer_sites set move_out_date = '2026-11-12' where id = '${A.site}'`)
    expect(await extension(A, '2026-11-12T23:00:00Z')).toBe(true)
    expect(await extension(A, '2026-11-13T23:00:00Z')).toBe(false)
    await db.exec(`update public.customers set moved_out_at = '2026-11-11' where id = '${B.customer}'`)
    expect(await extension(B, '2026-11-11T23:00:00Z')).toBe(true)
    expect(await extension(B, '2026-11-12T23:00:00Z')).toBe(false)
  })

  it('never takes another company\'s contract end or move-out', async () => {
    // Company B's supply evaluated with company A's later contract: refused (different company).
    expect(await extension(B, MARKET_END, A.contract)).toBe(false)
    await db.exec(`update public.customer_sites set move_out_date = '2026-11-11' where id = '${B.site}'`)
    expect(await extension(A, MARKET_END)).toBe(true)
  })

  it('is not executable by API roles', async () => {
    const grants = await db.query<{ grantee: string }>(`
      select grantee from information_schema.routine_privileges
      where routine_schema = 'gridex_billing_source' and routine_name = 'market_end_extension_v1' and privilege_type = 'EXECUTE'`)
    expect(grants.rows.map(row => row.grantee)).not.toEqual(expect.arrayContaining(['anon', 'authenticated', 'service_role', 'PUBLIC']))
  })
})

describe('20261219390000 replaces only the helper', () => {
  it('leaves the store and gate bodies of 20261219341000 unchanged', async () => {
    const reference = new PGlite()
    try {
      await reference.exec(schema)
      await reference.exec(functionDdl('public.gridex_store_billing_underlay'))
      await reference.exec(functionDdl('public.gridex_set_metering_billing_gate'))
      await reference.exec(readMigration(PREVIOUS))
      for (const name of ['gridex_store_billing_underlay', 'gridex_set_metering_billing_gate']) {
        expect(await prosrc(db, name)).toBe(await prosrc(reference, name))
      }
      expect(await prosrc(db, 'market_end_extension_v1')).not.toBe(await prosrc(reference, 'market_end_extension_v1'))
      expect(sha(await prosrc(reference, 'market_end_extension_v1')))
        .toBe('4bce5ab9371bc275699aacd87651e617b4c8ce22d0e01ab2025a2a8060035e5b')
      expect(sha(await prosrc(db, 'market_end_extension_v1')))
        .toBe('77e8e7709cf8e315962d5e96e221ef2e1e92cce9dedcde993ea42e2b85e551e8')
    } finally {
      await reference.close()
    }
  })

  it('is a no-op when re-applied and refuses an unknown helper pre-image', async () => {
    const forwarded = await prosrc(db, 'market_end_extension_v1')
    await db.exec(readMigration(MIGRATION))
    expect(await prosrc(db, 'market_end_extension_v1')).toBe(forwarded)

    const fresh = new PGlite()
    try {
      await fresh.exec(schema)
      await fresh.exec(`create function gridex_billing_source.market_end_extension_v1(period public.customer_supply_periods,
        contract public.customer_contracts, start_at timestamptz, end_at timestamptz) returns boolean
        language sql stable as $$ select true $$;`)
      await expect(fresh.exec(readMigration(MIGRATION)))
        .rejects.toThrow(/market_end_cap_preimage_changed:gridex_billing_source\.market_end_extension_v1/)
      await fresh.exec('rollback')
      expect(await prosrc(fresh, 'market_end_extension_v1')).toContain('select true')
    } finally {
      await fresh.close()
    }
  })
})
