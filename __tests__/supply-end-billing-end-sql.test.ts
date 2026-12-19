// finding: ägarbeslut 2026-12-19 — tidsbestämt avtal faktureras till marknadsslut, högst avtalets slut (ends_at);
// tillsvidare enligt uppsägningstid eller bekräftelse på upphört; slutfakturauppgiften anger sista faktureringsdag.
// 20261219411000: a fixed-term contract terminated with supply_end is capped at ends_at, not at the ended_at that the
// supply-end follow-up stamps with the civil end. supply_billing_end_v1 and gridex_read_contract_billing_ends_v1 give the
// application the database's own values. 20261219412000: the Slutfaktura task states the last billing day and basis.
// Two companies throughout. Migrations 341000, 390000, 410000, 411000 and 412000 run unchanged.
import { PGlite } from '@electric-sql/pglite'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { functionDdl, readMigration } from './helpers/canonicalPgliteSchema'

const CHAIN = [
  '20261219341000_bill_supply_to_market_end.sql',
  '20261219390000_cap_market_end_billing_at_contract_end.sql',
  '20261219410000_bill_open_ended_contract_to_notice_end.sql',
]
const M411 = '20261219411000_fixed_term_supply_end_bills_to_agreed_end.sql'
const M412 = '20261219412000_final_invoice_task_states_last_billing_day.sql'
const id = (value: number) => `41100000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
// Civil end 10 Nov 2026; market end 16 Nov 00:00 local (15 Nov 23:00Z). Both contracts are fixed-term (ends_at
// 20 November for A, 13 November for B), terminated with supply_end, ended_at stamped with the civil end.
const A = { company: id(1), customer: id(10), supply: id(11), contract: id(12), site: id(13), meter: id(14), ends: '2026-11-20' }
const B = { company: id(2), customer: id(20), supply: id(21), contract: id(22), site: id(23), meter: id(24), ends: '2026-11-13' }
const START = '2026-10-31T23:00:00Z', MARKET_END = '2026-11-15T23:00:00Z'
const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}T23:00:00Z`

const schema = `
  create role anon; create role authenticated; create role service_role;
  create schema gridex_billing_source; create schema extensions; create schema gridex_contract_notice_receipts;
  create schema gridex_received_sources;
  create table public.customer_supply_periods(id uuid primary key, company_id uuid not null, customer_id uuid not null,
    contract_id uuid, customer_contract_id uuid, metering_point_id uuid, status text, start_date date, end_date date,
    actual_end_date date, market_start_at timestamptz, market_end_at timestamptz, source_message_id uuid,
    source_end_message_id uuid, market_state_version integer, metadata jsonb not null default '{}');
  create table public.customer_contracts(id uuid primary key, company_id uuid not null, customer_id uuid, site_id uuid,
    customer_site_id uuid, status text, termination_reason text, ends_at date, ended_at timestamptz, starts_at date,
    binding_months integer);
  create table public.customer_sites(id uuid primary key, company_id uuid, move_out_date date);
  create table public.customers(id uuid primary key, company_id uuid, moved_out_at date);
  create table public.customer_contract_events(id uuid primary key, company_id uuid not null, customer_id uuid not null,
    customer_contract_id uuid not null, event_type text not null, happened_at timestamptz not null);
  create table gridex_contract_notice_receipts.receipts(event_id uuid primary key references public.customer_contract_events(id),
    recorded_order bigint generated always as identity unique, company_id uuid not null, customer_id uuid not null,
    contract_id uuid not null, notice_received_on date not null, planned_contract_end_on date, stored_ended_at timestamptz);
  create table public.customer_operation_tasks(id uuid primary key default gen_random_uuid(), company_id uuid, customer_id uuid,
    metering_point_id uuid, task_type text not null, status text, priority text, title text, description text,
    metadata jsonb not null default '{}');
  create function gridex_billing_source.ordinary_ended_supply_v1(period public.customer_supply_periods,
    contract public.customer_contracts, start_at timestamptz, end_at timestamptz) returns boolean
  language sql stable as $$
    select coalesce(period.status='ended' and contract.status='terminated' and contract.termination_reason='supply_end'
      and period.contract_id=contract.id and period.company_id=contract.company_id
      and period.market_start_at<=start_at and start_at<end_at and end_at<=period.market_end_at, false)
  $$;
  -- Stand-in for the contract event command: terminates the contract as the supply-end follow-up asks.
  create function public.gridex_record_customer_contract_event_v1(p_company_id uuid, p_contract_id uuid, p_customer_id uuid,
    p_event_type text, p_happened_at timestamptz, p_note text, p_metadata jsonb, p_actor uuid, p_derived timestamptz, p_key text)
  returns jsonb language sql as $$
    update public.customer_contracts set status='terminated', termination_reason=p_metadata->>'termination_reason',
      ended_at=(p_metadata->>'ends_at')::timestamptz
    where id=p_contract_id and company_id=p_company_id and customer_id=p_customer_id;
    select '{}'::jsonb
  $$;
  create function gridex_received_sources.supply_end_retracted_v1(uuid, uuid, uuid, uuid, uuid, text, text)
    returns boolean language sql as $$ select false $$;
  set check_function_bodies = off;`

async function migrate(target: PGlite, files: string[]) {
  await target.exec(schema)
  await target.exec(functionDdl('public.gridex_store_billing_underlay'))
  await target.exec(functionDdl('public.gridex_set_metering_billing_gate'))
  await target.exec(functionDdl('public.gridex_supply_end_followup_v1'))
  await target.exec(`create trigger trg_supply_end_followup after update of end_date, actual_end_date, status
    on public.customer_supply_periods for each row execute function public.gridex_supply_end_followup_v1();`)
  for (const file of files) await target.exec(readMigration(file))
  await target.exec('set check_function_bodies = on;')
}

let db: PGlite
beforeEach(async () => {
  db = new PGlite()
  await migrate(db, [...CHAIN, M411, M412])
  for (const t of [A, B]) {
    await db.exec(`
      insert into public.customer_supply_periods(id, company_id, customer_id, contract_id, metering_point_id, status, start_date,
        end_date, market_start_at, market_end_at)
        values ('${t.supply}', '${t.company}', '${t.customer}', '${t.contract}', '${t.meter}', 'ended', '2026-01-01', '2026-11-10',
          '2025-12-31T23:00:00Z', '${MARKET_END}');
      insert into public.customer_contracts(id, company_id, customer_id, site_id, customer_site_id, status, termination_reason, ends_at, ended_at)
        values ('${t.contract}', '${t.company}', '${t.customer}', '${t.site}', '${t.site}', 'terminated', 'supply_end', '${t.ends}',
          '2026-11-10T00:00:00Z');
      insert into public.customer_sites(id, company_id, move_out_date) values ('${t.site}', '${t.company}', null);
      insert into public.customers(id, company_id, moved_out_at) values ('${t.customer}', '${t.company}', null);`)
  }
})
afterEach(async () => { await db.close() })

async function extension(t: typeof A, end: string): Promise<boolean> {
  return (await db.query<{ ok: boolean }>(`
    select gridex_billing_source.market_end_extension_v1(sp, ct, $1::timestamptz, $2::timestamptz) as ok
    from public.customer_supply_periods sp, public.customer_contracts ct where sp.id = $3 and ct.id = $4`,
  [START, end, t.supply, t.contract])).rows[0].ok
}
async function billingEnd(t: typeof A) {
  return (await db.query<{ e: { last_day: string | null; basis: string | null } }>(`
    select gridex_billing_source.supply_billing_end_v1(sp, ct) as e
    from public.customer_supply_periods sp, public.customer_contracts ct where sp.id = $1 and ct.id = $2`,
  [t.supply, t.contract])).rows[0].e
}
async function read(company: string, contracts: string[]) {
  return (await db.query<Record<string, unknown>>(`select * from public.gridex_read_contract_billing_ends_v1($1, $2::uuid[])`,
    [company, contracts])).rows
}
const prosrc = async (target: PGlite, name: string) =>
  (await target.query<{ src: string }>(`select prosrc src from pg_proc where proname = $1`, [name])).rows[0].src
const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

describe('20261219411000: fixed-term supply end billed to min(market end, ends_at)', () => {
  it('ignores the stamped ended_at: A (ends after the market end) to the market end, B to its ends_at', async () => {
    expect(await extension(A, MARKET_END)).toBe(true)
    expect(await extension(A, day(16))).toBe(false)
    expect(await extension(B, day(13))).toBe(true)
    expect(await extension(B, day(14))).toBe(false)
    expect(await billingEnd(A)).toEqual({ last_day: '2026-11-15', basis: 'market_end' })
    expect(await billingEnd(B)).toEqual({ last_day: '2026-11-13', basis: 'contract_end' })
  })

  it('other terminations keep the earlier of ends_at and ended_at and get no extension', async () => {
    await db.exec(`update public.customer_contracts set termination_reason = 'move_out' where id = '${A.contract}'`)
    expect(await extension(A, day(11))).toBe(false)
    // The move-out termination day is the civil end: billing stops there.
    expect(await billingEnd(A)).toEqual({ last_day: '2026-11-10', basis: 'supply_end' })
    await db.exec(`update public.customer_contracts set termination_reason = 'other' where id = '${B.contract}'`)
    expect(await extension(B, day(11))).toBe(false)
    expect(await billingEnd(B)).toEqual({ last_day: '2026-11-10', basis: 'supply_end' })
  })

  it('a move-out caps a fixed-term extension', async () => {
    await db.exec(`update public.customer_sites set move_out_date = '2026-11-12' where id = '${A.site}'`)
    expect(await extension(A, day(12))).toBe(true)
    expect(await extension(A, day(13))).toBe(false)
    expect(await billingEnd(A)).toEqual({ last_day: '2026-11-12', basis: 'move_out' })
    expect(await billingEnd(B)).toEqual({ last_day: '2026-11-13', basis: 'contract_end' })
  })

  it('tillsvidare keeps 410000: market end without notice, notice-period end with one', async () => {
    await db.exec(`update public.customer_contracts set ends_at = null where id in ('${A.contract}', '${B.contract}');
      insert into public.customer_contract_events values ('${id(90)}', '${B.company}', '${B.customer}', '${B.contract}',
        'termination_notice_received', '2026-10-12T08:00:00Z');
      insert into gridex_contract_notice_receipts.receipts(event_id, company_id, customer_id, contract_id, notice_received_on,
        planned_contract_end_on, stored_ended_at)
        values ('${id(90)}', '${B.company}', '${B.customer}', '${B.contract}', '2026-10-12', '2026-11-12', '2026-11-12T00:00:00Z');`)
    expect(await billingEnd(A)).toEqual({ last_day: '2026-11-15', basis: 'market_end' })
    expect(await billingEnd(B)).toEqual({ last_day: '2026-11-12', basis: 'notice_period_end' })
    expect(await extension(B, day(12))).toBe(true)
    expect(await extension(B, day(13))).toBe(false)
  })

  it('a supply still running ends at the contract\'s last billable day; open without notice has no end', async () => {
    await db.exec(`update public.customer_supply_periods set status = 'active', end_date = null, market_end_at = null;
      update public.customer_contracts set status = 'active', termination_reason = null, ended_at = null;
      update public.customer_contracts set ends_at = null where id = '${B.contract}'`)
    expect(await billingEnd(A)).toEqual({ last_day: '2026-11-20', basis: 'contract_end' })
    expect(await billingEnd(B)).toEqual({ last_day: null, basis: null })
  })
})

describe('gridex_read_contract_billing_ends_v1', () => {
  it('returns the database\'s values only for the given company', async () => {
    expect(await read(A.company, [A.contract, B.contract])).toEqual([{
      contract_id: A.contract, customer_id: A.customer, contract_last_day: '2026-11-20',
      billing_last_day: new Date('2026-11-15T00:00:00Z'), billing_end_basis: 'market_end',
    }])
    const b = await read(B.company, [B.contract])
    expect(b.map(row => [row.contract_last_day, row.billing_end_basis])).toEqual([['2026-11-13', 'contract_end']])
    await db.exec(`update public.customer_contracts set ends_at = null where id = '${A.contract}'`)
    expect((await read(A.company, [A.contract]))[0].contract_last_day).toBe('infinity')
  })

  it('refuses empty and oversized requests and is executable by service_role only', async () => {
    expect(await read(A.company, [])).toEqual([])
    expect(await read(A.company, Array.from({ length: 101 }, (_, n) => id(1000 + n)))).toEqual([])
    const grants = await db.query<{ grantee: string; routine_name: string }>(`
      select grantee, routine_name from information_schema.routine_privileges
      where routine_name in ('gridex_read_contract_billing_ends_v1', 'supply_billing_end_v1', 'contract_last_billing_day_v1')
        and privilege_type = 'EXECUTE' and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')`)
    expect(grants.rows).toEqual([{ grantee: 'service_role', routine_name: 'gridex_read_contract_billing_ends_v1' }])
  })
})

describe('20261219412000: the Slutfaktura task states the last billing day', () => {
  async function endSupply(t: typeof A) {
    await db.exec(`update public.customer_supply_periods set status = 'active', end_date = null where id = '${t.supply}';
      update public.customer_contracts set status = 'active', termination_reason = null, ended_at = null where id = '${t.contract}';
      update public.customer_supply_periods set status = 'ended', end_date = '2026-11-10' where id = '${t.supply}';`)
    return (await db.query<{ description: string; metadata: Record<string, unknown> }>(`
      select description, metadata from public.customer_operation_tasks
      where company_id = $1 and task_type = 'final_invoice_pending'`, [t.company])).rows
  }

  it('fixed term: the contract end before the market end (B) and the market end (A), per company', async () => {
    const [b] = await endSupply(B)
    expect(b.description).toBe('Leveransen upphör 2026-11-10. Sista faktureringsdag är 2026-11-13 (avtalets slutdatum). '
      + 'Invänta slutavläsningen och fakturera perioden till och med den dagen.')
    expect(b.metadata).toMatchObject({ supply_end_date: '2026-11-10', last_billing_day: '2026-11-13', billing_end_basis: 'contract_end' })
    const [a] = await endSupply(A)
    expect(a.description).toContain('Sista faktureringsdag är 2026-11-15 (bekräftat leveransslut)')
  })

  it('tillsvidare with a notice: the notice-period end; a move-out: the move-out day', async () => {
    await db.exec(`update public.customer_contracts set ends_at = null where id = '${A.contract}';
      insert into public.customer_contract_events values ('${id(91)}', '${A.company}', '${A.customer}', '${A.contract}',
        'termination_notice_received', '2026-10-12T08:00:00Z');
      insert into gridex_contract_notice_receipts.receipts(event_id, company_id, customer_id, contract_id, notice_received_on,
        planned_contract_end_on, stored_ended_at)
        values ('${id(91)}', '${A.company}', '${A.customer}', '${A.contract}', '2026-10-12', '2026-11-12', '2026-11-12T00:00:00Z');
      update public.customer_sites set move_out_date = '2026-11-11' where id = '${B.site}';`)
    expect((await endSupply(A))[0].description).toContain('Sista faktureringsdag är 2026-11-12 (uppsägningstidens slut)')
    const [b] = await endSupply(B)
    expect(b.description).toContain('Sista faktureringsdag är 2026-11-11 (utflyttning)')
    expect(b.metadata).toMatchObject({ billing_end_basis: 'move_out' })
  })

  it('pins the follow-up pre-image, is a no-op on re-apply and refuses another body', async () => {
    const reference = new PGlite()
    try {
      await migrate(reference, [...CHAIN, M411])
      expect(sha(await prosrc(reference, 'gridex_supply_end_followup_v1')))
        .toBe('9fbe140c5ca26265215cdbf765167a66495995c647672f758e7811963a6b96dc')
      expect(sha(await prosrc(db, 'gridex_supply_end_followup_v1')))
        .toBe('b69bfba2971b52191b13b5ef0872b03b2498ec966a5e4b74419d220140397632')
      const forwarded = await prosrc(db, 'gridex_supply_end_followup_v1')
      await db.exec(readMigration(M412))
      expect(await prosrc(db, 'gridex_supply_end_followup_v1')).toBe(forwarded)
      await reference.exec(`create or replace function public.gridex_supply_end_followup_v1() returns trigger
        language plpgsql security definer as $$ begin return new; end $$;`)
      await expect(reference.exec(readMigration(M412))).rejects.toThrow(/final_invoice_text_preimage_changed/)
    } finally {
      await reference.close()
    }
  })
})

describe('20261219411000 pins', () => {
  it('replaces the 410000 helper body, is a no-op on re-apply and refuses another pre-image', async () => {
    const reference = new PGlite()
    try {
      await migrate(reference, CHAIN)
      expect(sha(await prosrc(reference, 'contract_last_billing_day_v1')))
        .toBe('4a5d8764a90775b6c7130051c57d5f34485c2692069bb1de51ff49c7929b6500')
      expect(sha(await prosrc(db, 'contract_last_billing_day_v1')))
        .toBe('c6719ce3112a04358c45d0929733dcc6afdae38a35e0e1efe2070370ae8b553c')
      expect(await prosrc(db, 'market_end_extension_v1')).toBe(await prosrc(reference, 'market_end_extension_v1'))
      const forwarded = await prosrc(db, 'contract_last_billing_day_v1')
      await db.exec(readMigration(M411))
      expect(await prosrc(db, 'contract_last_billing_day_v1')).toBe(forwarded)
      await reference.exec(`create or replace function gridex_billing_source.contract_last_billing_day_v1(contract public.customer_contracts)
        returns date language sql stable as $$ select null::date $$;`)
      await expect(reference.exec(readMigration(M411))).rejects.toThrow(/fixed_term_billing_preimage_changed/)
    } finally {
      await reference.close()
    }
  })
})
