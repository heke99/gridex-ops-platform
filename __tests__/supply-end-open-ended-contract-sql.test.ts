// finding: ägarbeslut 2026-12-19 — tillsvidareavtal faktureras enligt uppsägningstid eller bekräftelse på upphört
// Efter 20261219410000 är ett tillsvidareavtal (utan ends_at) inte längre "okänt slut, ingen förlängning":
//  * med registrerad uppsägning: sista dag = uppsägningstidens slut (senaste notiskvittots planned_contract_end_on);
//    kvitto utan planerat slut (avtalet var redan avslutat) ger ingen förlängning;
//  * utan uppsägning: inget avtalstak, fakturering till bekräftat marknadsslut.
// ended_at läses inte för tillsvidareavtal. Tidsbestämda avtal behåller regeln från 390000. Aldrig efter
// marknadsslutet, aldrig efter utflyttning. Två bolag. Migreringarna 341000, 390000 och 410000 körs oförändrade.
import { PGlite } from '@electric-sql/pglite'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { functionDdl, readMigration } from './helpers/canonicalPgliteSchema'

const M341 = '20261219341000_bill_supply_to_market_end.sql'
const M390 = '20261219390000_cap_market_end_billing_at_contract_end.sql'
const MIGRATION = '20261219410000_bill_open_ended_contract_to_notice_end.sql'
const id = (value: number) => `41000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
// Civil end 10 Nov 2026 (10 Nov 23:00Z); market end 16 Nov 00:00 local (15 Nov 23:00Z). Both contracts are
// tillsvidare (ends_at null) terminated with supply_end; ended_at stamps the civil end, as the supply-end follow-up does.
const A = { company: id(1), customer: id(10), supply: id(11), contract: id(12), site: id(13), event: id(14) }
const B = { company: id(2), customer: id(20), supply: id(21), contract: id(22), site: id(23), event: id(24) }
const START = '2026-10-31T23:00:00Z', MARKET_END = '2026-11-15T23:00:00Z'
const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}T23:00:00Z` // exclusive end after 1..30 November d

let db: PGlite

const schema = `
  create role anon; create role authenticated; create role service_role;
  create schema gridex_billing_source; create schema extensions; create schema gridex_contract_notice_receipts;
  create table public.customer_supply_periods(id uuid primary key, company_id uuid not null, customer_id uuid not null,
    contract_id uuid, metering_point_id uuid, status text, end_date date, market_start_at timestamptz, market_end_at timestamptz,
    metadata jsonb not null default '{}');
  create table public.customer_contracts(id uuid primary key, company_id uuid not null, customer_id uuid, site_id uuid,
    customer_site_id uuid, status text, termination_reason text, ends_at date, ended_at timestamptz);
  create table public.customer_sites(id uuid primary key, company_id uuid, move_out_date date);
  create table public.customers(id uuid primary key, company_id uuid, moved_out_at date);
  create table public.customer_contract_events(id uuid primary key, company_id uuid not null, customer_id uuid not null,
    customer_contract_id uuid not null, event_type text not null, happened_at timestamptz not null);
  create table gridex_contract_notice_receipts.receipts(event_id uuid primary key references public.customer_contract_events(id),
    recorded_order bigint generated always as identity unique, company_id uuid not null, customer_id uuid not null,
    contract_id uuid not null, notice_received_on date not null, planned_contract_end_on date, stored_ended_at timestamptz);
  create function gridex_billing_source.ordinary_ended_supply_v1(period public.customer_supply_periods,
    contract public.customer_contracts, start_at timestamptz, end_at timestamptz) returns boolean
  language sql stable as $$
    select coalesce(period.status='ended' and contract.status='terminated' and contract.termination_reason='supply_end'
      and period.contract_id=contract.id and period.company_id=contract.company_id
      and period.market_start_at<=start_at and start_at<end_at and end_at<=period.market_end_at, false)
  $$;
  set check_function_bodies = off;`

async function migrate(target: PGlite, through: string[]) {
  await target.exec(schema)
  await target.exec(functionDdl('public.gridex_store_billing_underlay'))
  await target.exec(functionDdl('public.gridex_set_metering_billing_gate'))
  for (const file of through) await target.exec(readMigration(file))
  await target.exec('set check_function_bodies = on;')
}

beforeEach(async () => {
  db = new PGlite()
  await migrate(db, [M341, M390, MIGRATION])
  for (const t of [A, B]) {
    await db.exec(`
      insert into public.customer_supply_periods(id, company_id, customer_id, contract_id, status, end_date, market_start_at, market_end_at)
        values ('${t.supply}', '${t.company}', '${t.customer}', '${t.contract}', 'ended', '2026-11-10', '2025-12-31T23:00:00Z', '${MARKET_END}');
      insert into public.customer_contracts(id, company_id, customer_id, site_id, customer_site_id, status, termination_reason, ends_at, ended_at)
        values ('${t.contract}', '${t.company}', '${t.customer}', '${t.site}', '${t.site}', 'terminated', 'supply_end', null, '2026-11-10T00:00:00Z');
      insert into public.customer_sites(id, company_id, move_out_date) values ('${t.site}', '${t.company}', null);
      insert into public.customers(id, company_id, moved_out_at) values ('${t.customer}', '${t.company}', null);`)
  }
})

afterEach(async () => { await db.close() })

async function notice(t: typeof A, plannedEnd: string | null, eventId = t.event) {
  await db.exec(`
    insert into public.customer_contract_events(id, company_id, customer_id, customer_contract_id, event_type, happened_at)
      values ('${eventId}', '${t.company}', '${t.customer}', '${t.contract}', 'termination_notice_received', '2026-10-12T08:00:00Z');
    insert into gridex_contract_notice_receipts.receipts(event_id, company_id, customer_id, contract_id, notice_received_on,
      planned_contract_end_on, stored_ended_at)
      values ('${eventId}', '${t.company}', '${t.customer}', '${t.contract}', '2026-10-12', ${plannedEnd ? `'${plannedEnd}'` : 'null'},
        ${plannedEnd ? `'${plannedEnd}T00:00:00Z'` : 'null'});`)
}

async function extension(t: typeof A, end: string, contractId = t.contract): Promise<boolean> {
  const result = await db.query<{ ok: boolean }>(`
    select gridex_billing_source.market_end_extension_v1(sp, ct, $1::timestamptz, $2::timestamptz) as ok
    from public.customer_supply_periods sp, public.customer_contracts ct where sp.id = $3 and ct.id = $4`,
  [START, end, t.supply, contractId])
  return result.rows[0].ok
}

async function lastDay(t: typeof A): Promise<string | null> {
  const result = await db.query<{ d: string | null }>(`
    select gridex_billing_source.contract_last_billing_day_v1(ct)::text as d from public.customer_contracts ct where ct.id = $1`, [t.contract])
  return result.rows[0].d
}

const prosrc = async (target: PGlite, name: string) =>
  (await target.query<{ src: string }>(`select prosrc src from pg_proc where proname = $1`, [name])).rows[0].src
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

describe('tillsvidare contract billed by its notice period or to the confirmed market end (two companies)', () => {
  it('without a notice: no contract cap, bills to the confirmed market end and never after it', async () => {
    expect(await lastDay(A)).toBe('infinity')
    expect(await extension(A, '2026-11-12T23:00:00Z')).toBe(true)
    expect(await extension(A, MARKET_END)).toBe(true)
    expect(await extension(A, day(16))).toBe(false)
  })

  it('ignores ended_at (the civil-end stamp of the supply end) for a tillsvidare contract', async () => {
    await db.exec(`update public.customer_contracts set ended_at = '2026-11-11T09:00:00Z' where id = '${A.contract}'`)
    expect(await extension(A, MARKET_END)).toBe(true)
  })

  it('with a notice: notice-period end before the market end caps the billing; company B is unaffected', async () => {
    await notice(A, '2026-11-13')
    expect(await lastDay(A)).toBe('2026-11-13')
    expect(await extension(A, day(13))).toBe(true)
    expect(await extension(A, day(14))).toBe(false)
    expect(await extension(A, MARKET_END)).toBe(false)
    expect(await lastDay(B)).toBe('infinity')
    expect(await extension(B, MARKET_END)).toBe(true)
  })

  it('with a notice: notice-period end after the market end bills to the market end only', async () => {
    await notice(B, '2026-12-31')
    expect(await extension(B, MARKET_END)).toBe(true)
    expect(await extension(B, day(16))).toBe(false)
  })

  it('the latest notice receipt governs (an audited correction adds a newer receipt)', async () => {
    await notice(A, '2026-11-20')
    await notice(A, '2026-11-12', id(15))
    expect(await lastDay(A)).toBe('2026-11-12')
    expect(await extension(A, day(13))).toBe(false)
  })

  it('a latest notice without a planned end gives no extension (fail closed)', async () => {
    await notice(A, null)
    expect(await lastDay(A)).toBeNull()
    expect(await extension(A, day(11))).toBe(false)
  })

  it('a notice-period end on or before the civil end gives no extension', async () => {
    await notice(A, '2026-11-10')
    expect(await extension(A, day(11))).toBe(false)
  })

  it('never reads another company\'s notice receipt', async () => {
    // A receipt stored with company B's scope for contract A does not cap contract A.
    await db.exec(`
      insert into public.customer_contract_events(id, company_id, customer_id, customer_contract_id, event_type, happened_at)
        values ('${id(99)}', '${B.company}', '${B.customer}', '${A.contract}', 'termination_notice_received', '2026-10-12T08:00:00Z');
      insert into gridex_contract_notice_receipts.receipts(event_id, company_id, customer_id, contract_id, notice_received_on,
        planned_contract_end_on, stored_ended_at)
        values ('${id(99)}', '${B.company}', '${B.customer}', '${A.contract}', '2026-10-12', '2026-11-11', '2026-11-11T00:00:00Z');`)
    expect(await lastDay(A)).toBe('infinity')
    expect(await extension(A, MARKET_END)).toBe(true)
  })

  it('a move-out still caps billing of a tillsvidare contract', async () => {
    await db.exec(`update public.customer_sites set move_out_date = '2026-11-12' where id = '${A.site}'`)
    expect(await extension(A, day(12))).toBe(true)
    expect(await extension(A, day(13))).toBe(false)
    await db.exec(`update public.customers set moved_out_at = '2026-11-11' where id = '${B.customer}'`)
    expect(await extension(B, day(11))).toBe(true)
    expect(await extension(B, day(12))).toBe(false)
  })

  it('fixed-term contracts keep the 20261219390000 rule', async () => {
    await db.exec(`update public.customer_contracts set ends_at = '2026-11-13', ended_at = null where id = '${A.contract}'`)
    expect(await extension(A, day(13))).toBe(true)
    expect(await extension(A, day(14))).toBe(false)
    await db.exec(`update public.customer_contracts set ends_at = '2026-11-20', ended_at = '2026-11-12T09:00:00Z' where id = '${A.contract}'`)
    expect(await extension(A, day(12))).toBe(true)
    expect(await extension(A, day(13))).toBe(false)
  })

  it('is not executable by API roles', async () => {
    const grants = await db.query<{ grantee: string }>(`
      select grantee from information_schema.routine_privileges
      where routine_schema = 'gridex_billing_source' and routine_name in ('market_end_extension_v1', 'contract_last_billing_day_v1')
        and privilege_type = 'EXECUTE'`)
    expect(grants.rows.map(row => row.grantee)).not.toEqual(expect.arrayContaining(['anon']))
    expect(grants.rows.map(row => row.grantee)).not.toEqual(expect.arrayContaining(['authenticated']))
    expect(grants.rows.map(row => row.grantee)).not.toEqual(expect.arrayContaining(['service_role']))
    expect(grants.rows.map(row => row.grantee)).not.toEqual(expect.arrayContaining(['PUBLIC']))
  })
})

describe('20261219410000 replaces only the helper', () => {
  it('pins the 390000 pre-image and its own post-image; store and gate unchanged', async () => {
    const reference = new PGlite()
    try {
      await migrate(reference, [M341, M390])
      for (const name of ['gridex_store_billing_underlay', 'gridex_set_metering_billing_gate']) {
        expect(await prosrc(db, name)).toBe(await prosrc(reference, name))
      }
      expect(sha(await prosrc(reference, 'market_end_extension_v1')))
        .toBe('77e8e7709cf8e315962d5e96e221ef2e1e92cce9dedcde993ea42e2b85e551e8')
      expect(sha(await prosrc(db, 'market_end_extension_v1')))
        .toBe('c60aae7809131d300fd6bd7c2091471d214b4dca0b4455ce9988ebf9a5ee82ad')
      expect(sha(await prosrc(db, 'contract_last_billing_day_v1')))
        .toBe('4a5d8764a90775b6c7130051c57d5f34485c2692069bb1de51ff49c7929b6500')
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
        .rejects.toThrow(/open_ended_billing_preimage_changed:gridex_billing_source\.market_end_extension_v1/)
      await fresh.exec('rollback')
      expect(await prosrc(fresh, 'market_end_extension_v1')).toContain('select true')
    } finally {
      await fresh.close()
    }
  })
})
