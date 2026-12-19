// finding: ägarbeslut 2026-12-19 punkt 10 — leveransslut i databasen
// Underlagsskrivaren och debiteringsgrinden godtar förbrukning efter leveransperiodens och avtalets
// kalenderslut endast fram till det Ediel-bekräftade marknadsslutet, och aldrig efter en lagrad utflyttning.
// Skrivarens och grindens kroppar läses ur supabase/schema.sql och migreringen körs oförändrad. Den
// kvalificerade avslutskontrollen (ordinary_ended_supply_v1) ersätts av en stubbe som bara jämför
// marknadsgränserna; den har egna tester.
// Detta testar migreringen 20261219341000 för sig. Taket vid avtalets slut (20261219390000) testas i
// supply-end-market-contract-cap-sql.test.ts.
import { PGlite } from '@electric-sql/pglite'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { functionBody, functionDdl, readMigration } from './helpers/canonicalPgliteSchema'

const MIGRATION = '20261219341000_bill_supply_to_market_end.sql'
const id = (value: number) => `35000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), customer = id(10), supply = id(12), contract = id(13), site = id(14)
// Civil end 10 November 2026 (to 10 Nov 23:00Z); market end 16 November 00:00 local (15 Nov 23:00Z).
const START = '2026-10-31T23:00:00Z', CIVIL_END = '2026-11-10T23:00:00Z', MARKET_END = '2026-11-15T23:00:00Z'

let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema gridex_billing_source; create schema extensions;
    create table public.customer_supply_periods(id uuid primary key, company_id uuid not null, customer_id uuid not null,
      contract_id uuid, metering_point_id uuid, status text, end_date date, market_start_at timestamptz, market_end_at timestamptz,
      metadata jsonb not null default '{}');
    create table public.customer_contracts(id uuid primary key, company_id uuid not null, customer_id uuid, site_id uuid,
      customer_site_id uuid, status text, termination_reason text, ends_at date);
    create table public.customer_sites(id uuid primary key, company_id uuid, move_out_date date);
    create table public.customers(id uuid primary key, company_id uuid, moved_out_at date);
    create function gridex_billing_source.ordinary_ended_supply_v1(period public.customer_supply_periods,
      contract public.customer_contracts, start_at timestamptz, end_at timestamptz) returns boolean
    language sql stable as $$
      select coalesce(period.status='ended' and contract.status='terminated' and contract.termination_reason='supply_end'
        and period.contract_id=contract.id and period.company_id=contract.company_id
        and period.market_start_at<=start_at and start_at<end_at and end_at<=period.market_end_at, false)
    $$;
    set check_function_bodies = off;
  `)
  await db.exec(functionDdl('public.gridex_store_billing_underlay'))
  await db.exec(functionDdl('public.gridex_set_metering_billing_gate'))
  // The plpgsql bodies reference the whole schema; they are compared as text below.
  await db.exec(readMigration(MIGRATION))
  await db.exec('set check_function_bodies = on;')
  await db.exec(`
    insert into public.customer_supply_periods(id, company_id, customer_id, contract_id, status, end_date, market_start_at, market_end_at)
      values ('${supply}', '${company}', '${customer}', '${contract}', 'ended', '2026-11-10', '2025-12-31T23:00:00Z', '${MARKET_END}');
    insert into public.customer_contracts(id, company_id, customer_id, site_id, customer_site_id, status, termination_reason, ends_at)
      values ('${contract}', '${company}', '${customer}', '${site}', '${site}', 'terminated', 'supply_end', '2026-11-10');
    insert into public.customer_sites(id, company_id, move_out_date) values ('${site}', '${company}', null);
    insert into public.customers(id, company_id, moved_out_at) values ('${customer}', '${company}', null);
  `)
})

afterEach(async () => { await db.close() })

async function extension(end: string, start = START): Promise<boolean> {
  const result = await db.query<{ ok: boolean }>(`
    select gridex_billing_source.market_end_extension_v1(sp, ct, $1::timestamptz, $2::timestamptz) as ok
    from public.customer_supply_periods sp join public.customer_contracts ct on ct.id = sp.contract_id`, [start, end])
  return result.rows[0].ok
}

const prosrc = async (name: string) =>
  (await db.query<{ src: string }>(`select prosrc src from pg_proc where proname = $1`, [name])).rows[0].src
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

describe('market end extension: which windows after the civil end may be billed', () => {
  it('accepts a window up to the confirmed market end', async () => {
    expect(await extension(MARKET_END)).toBe(true)
    expect(await extension('2026-11-12T23:00:00Z')).toBe(true)
  })

  it('refuses a window after the market end', async () => {
    expect(await extension('2026-11-16T23:00:00Z')).toBe(false)
  })

  it('is not needed (false) for a window inside the civil end', async () => {
    expect(await extension(CIVIL_END)).toBe(false)
  })

  it('refuses any window after the move-out day stored on the site', async () => {
    await db.exec(`update public.customer_sites set move_out_date = '2026-11-12'`)
    expect(await extension('2026-11-12T23:00:00Z')).toBe(true)
    expect(await extension('2026-11-13T23:00:00Z')).toBe(false)
    expect(await extension(MARKET_END)).toBe(false)
  })

  it('refuses any window after the move-out day stored on the customer', async () => {
    await db.exec(`update public.customers set moved_out_at = '2026-11-11'`)
    expect(await extension('2026-11-11T23:00:00Z')).toBe(true)
    expect(await extension('2026-11-12T23:00:00Z')).toBe(false)
  })

  it('refuses the extension for a planned move-out end or a move-out termination', async () => {
    await db.exec(`update public.customer_supply_periods set metadata = '{"planned_end_reason":"move_out"}'`)
    expect(await extension(MARKET_END)).toBe(false)
    await db.exec(`update public.customer_supply_periods set metadata = '{}'; update public.customer_contracts set termination_reason = 'move_out'`)
    expect(await extension(MARKET_END)).toBe(false)
  })

  it('ignores another company\'s move-out rows', async () => {
    await db.exec(`update public.customer_sites set company_id = '${otherCompany}', move_out_date = '2026-11-11';
      update public.customers set company_id = '${otherCompany}', moved_out_at = '2026-11-11'`)
    expect(await extension(MARKET_END)).toBe(true)
  })

  it('is not executable by API roles', async () => {
    const grants = await db.query<{ grantee: string }>(`
      select grantee from information_schema.routine_privileges
      where routine_schema = 'gridex_billing_source' and routine_name = 'market_end_extension_v1' and privilege_type = 'EXECUTE'`)
    expect(grants.rows.map(row => row.grantee)).not.toEqual(expect.arrayContaining(['anon', 'authenticated', 'service_role', 'PUBLIC']))
  })
})

describe('the store and the billing gate relax only the civil end clauses', () => {
  it('lets the store accept a consumption window past sp.end_date and ct.ends_at only through the extension', async () => {
    const before = functionBody('public.gridex_store_billing_underlay')
    const after = await prosrc('gridex_store_billing_underlay')
    expect(after).not.toBe(before)
    expect(after.match(/gridex_billing_source\.market_end_extension_v1\(sp,ct,start_at,end_at\)/g)).toHaveLength(2)
    // The price snapshot's validity is still enforced unchanged.
    expect(after).toContain(`OR (price.valid_to IS NOT NULL AND ((price.valid_to+1)::timestamp AT TIME ZONE 'Europe/Stockholm')<end_at)\n`)
    const reverted = after.replace(/\n {3}AND NOT coalesce\(p_underlay->>'energy_direction'='consumption' AND gridex_billing_source\.market_end_extension_v1\(sp,ct,start_at,end_at\),false\)\)/g, ')')
    expect(reverted).toBe(before)
  })

  it('lets the gate accept a consumption value past the civil end only through the extension', async () => {
    const before = functionBody('public.gridex_set_metering_billing_gate')
    const after = await prosrc('gridex_set_metering_billing_gate')
    expect(after.match(/market_end_extension_v1\(sp,ct,n\.period_start,n\.period_end\)/g)).toHaveLength(2)
    const reverted = after.replace(/\n {4}AND NOT coalesce\(n\.direction='consumption' AND n\.quantity_kwh>=0 AND gridex_billing_source\.market_end_extension_v1\(sp,ct,n\.period_start,n\.period_end\),false\)\)/g, ')')
    expect(reverted).toBe(before)
  })

  it('is a no-op when re-applied and refuses an unknown pre-image', async () => {
    const forwarded = sha(await prosrc('gridex_store_billing_underlay'))
    await db.exec(readMigration(MIGRATION))
    expect(sha(await prosrc('gridex_store_billing_underlay'))).toBe(forwarded)

    const fresh = new PGlite()
    try {
      await fresh.exec(`create role anon; create role authenticated; create role service_role;
        create schema gridex_billing_source; create schema extensions;
        create table public.customer_supply_periods(id uuid, company_id uuid, customer_id uuid, end_date date, metadata jsonb);
        create table public.customer_contracts(id uuid, customer_site_id uuid, site_id uuid);
        create table public.customer_sites(id uuid, company_id uuid, move_out_date date);
        create table public.customers(id uuid, company_id uuid, moved_out_at date);
        set check_function_bodies = off;`)
      await fresh.exec(functionDdl('public.gridex_store_billing_underlay').replace('IF coalesce(current_setting', 'IF  coalesce(current_setting'))
      await fresh.exec(functionDdl('public.gridex_set_metering_billing_gate'))
      await expect(fresh.exec(readMigration(MIGRATION))).rejects.toThrow(/market_end_billing_preimage_changed:public\.gridex_store_billing_underlay/)
    } finally {
      await fresh.close()
    }
  })
})
