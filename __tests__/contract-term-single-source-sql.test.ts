// masterplan-free: plan 20261219 AVT-015, AVT-016, AVT-037.
// The real migration 20261219620000 is applied on top of the real predecessor guard
// (20261028091248) and the live add-months helper (20261203090000). Two companies.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  contractBindingEnd,
  contractNoticePeriod,
  noticePeriodEnd,
  storedContractEndsAt,
} from '@/lib/customer-contracts/contractTerm'

const MIGRATION = readFileSync('supabase/migrations/20261219620000_contract_term_single_source.sql', 'utf8')
const companyA = 'a6200000-0000-4000-8000-00000000000a'
const companyB = 'b6200000-0000-4000-8000-00000000000b'

function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  if (from < 0 || to < 0) throw new Error(`fixture_extract_failed:${start}`)
  return source.slice(from, to + end.length)
}

const predecessorGuard = between(
  readFileSync('supabase/migrations/20261028091248_allow_contract_signature_before_supply_start.sql', 'utf8'),
  'create or replace function public.gridex_customer_contracts_auto_renew_guard()',
  '$function$;',
)
const helperSource = between(
  readFileSync('supabase/migrations/20261203090000_capture_live_contract_auto_renew_guard.sql', 'utf8'),
  'v_helper_src constant text := $helper_src$',
  '$helper_src$;',
).replace('v_helper_src constant text := $helper_src$', '').replace(/\$helper_src\$;$/, '')

const base = `
  do $roles$ begin
    if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $roles$;
  create schema if not exists auth;
  create schema if not exists extensions;
  set timezone to 'UTC';
  create function public.gridex_add_months_timestamptz(base_value timestamp with time zone, months_int integer)
    returns timestamp with time zone language sql stable set search_path to 'public', 'auth', 'extensions'
    as $helper$${helperSource}$helper$;
  create table public.customer_contracts (
    id uuid primary key default gen_random_uuid(),
    company_id uuid not null,
    status text not null default 'draft',
    binding_months integer,
    notice_months integer,
    starts_at date,
    ends_at date,
    signed_at timestamptz,
    locked_at timestamptz,
    termination_notice_date date,
    termination_reason text,
    auto_renew_enabled boolean not null default false,
    auto_renew_term_months integer,
    actual_start_date date,
    green_fee_mode text default 'none',
    green_fee_value numeric
  );
  ${predecessorGuard}
  create trigger trg_gridex_customer_contracts_auto_renew_guard before insert or update on public.customer_contracts
    for each row execute function public.gridex_customer_contracts_auto_renew_guard();
`

let db: PGlite

async function insert(values: Record<string, unknown>): Promise<Record<string, unknown>> {
  const columns = Object.keys(values)
  const result = await db.query<Record<string, unknown>>(
    `insert into public.customer_contracts(${columns.join(',')}) values(${columns.map((_, i) => `$${i + 1}`).join(',')})
     returning id, company_id, ends_at::text as ends_at`,
    columns.map((column) => values[column]),
  )
  return result.rows[0]
}

async function endsAt(id: unknown): Promise<string | null> {
  const result = await db.query<{ ends_at: string | null }>('select ends_at::text as ends_at from public.customer_contracts where id = $1', [id])
  return result.rows[0]?.ends_at ?? null
}

let legacyRenewingA: Record<string, unknown>
let legacyRenewingB: Record<string, unknown>

beforeAll(async () => {
  db = new PGlite()
  await db.exec(base)
  // Before the migration: a renewing contract with a binding gets the binding end as its end date.
  legacyRenewingA = await insert({ company_id: companyA, starts_at: '2027-01-31', binding_months: 1, auto_renew_enabled: true })
  legacyRenewingB = await insert({ company_id: companyB, starts_at: '2027-03-15', binding_months: 12, auto_renew_enabled: true })
  await db.exec(MIGRATION)
}, 30_000)

afterAll(async () => { await db?.close() })

describe('20261219620000: binding separate from the end date (AVT-016)', () => {
  it('the predecessor stored the binding end as ends_at for renewing contracts in both companies, and the migration leaves those rows unchanged', async () => {
    expect(legacyRenewingA.ends_at).toBe('2027-02-28')
    expect(legacyRenewingB.ends_at).toBe('2028-03-15')
    expect(await endsAt(legacyRenewingA.id)).toBe('2027-02-28')
    expect(await endsAt(legacyRenewingB.id)).toBe('2028-03-15')
  })

  it('a renewing contract with a binding gets no end date', async () => {
    const a = await insert({ company_id: companyA, starts_at: '2027-01-15', binding_months: 12, auto_renew_enabled: true })
    const b = await insert({ company_id: companyB, starts_at: '2027-01-15', binding_months: 24, auto_renew_enabled: true, auto_renew_term_months: 12 })
    expect(a.ends_at).toBeNull()
    expect(b.ends_at).toBeNull()
  })

  it('a fixed-term contract (binding without renewal) still ends when the binding ends', async () => {
    const a = await insert({ company_id: companyA, starts_at: '2027-01-31', binding_months: 1, auto_renew_enabled: false })
    const b = await insert({ company_id: companyB, starts_at: '2028-02-29', binding_months: 12, auto_renew_enabled: false })
    expect(a.ends_at).toBe('2027-02-28')
    expect(b.ends_at).toBe('2029-02-28')
  })

  it('an explicit end date is kept, and a registered notice moves it to the latest of end, binding and notice', async () => {
    const kept = await insert({ company_id: companyA, starts_at: '2027-01-01', ends_at: '2027-06-30', binding_months: 3, auto_renew_enabled: true })
    expect(kept.ends_at).toBe('2027-06-30')
    const noticed = await insert({
      company_id: companyB, starts_at: '2027-01-01', ends_at: '2027-02-01', binding_months: 3, auto_renew_enabled: true,
      notice_months: 1, termination_notice_date: '2027-03-20', termination_reason: 'customer_notice',
    })
    expect(noticed.ends_at).toBe('2027-04-20')
  })

  it('a renewing contract keeps no end date when edited unsigned, and a signed row is never re-derived', async () => {
    const draft = await insert({ company_id: companyA, starts_at: '2027-05-01', binding_months: 6, auto_renew_enabled: true })
    await db.query('update public.customer_contracts set binding_months = 12 where id = $1', [draft.id])
    expect(await endsAt(draft.id)).toBeNull()
    await db.query(`update public.customer_contracts set status = 'signed', signed_at = '2027-04-01T10:00:00Z' where id = $1`, [legacyRenewingB.id])
    await db.query('update public.customer_contracts set binding_months = 36 where id = $1', [legacyRenewingB.id])
    expect(await endsAt(legacyRenewingB.id)).toBe('2028-03-15')
  })
})

describe('20261219620000: notice period in days (AVT-015)', () => {
  it('a notice on a renewing contract ends it at the later of the binding end and notice day + notice_days', async () => {
    const insideBinding = await insert({
      company_id: companyA, starts_at: '2027-01-15', binding_months: 12, auto_renew_enabled: true,
      notice_days: 30, termination_notice_date: '2027-03-01', termination_reason: 'customer_notice',
    })
    expect(insideBinding.ends_at).toBe('2028-01-15')
    const afterBinding = await insert({
      company_id: companyB, starts_at: '2025-01-15', binding_months: 12, auto_renew_enabled: true,
      notice_days: 30, termination_notice_date: '2027-03-01', termination_reason: 'customer_notice',
    })
    expect(afterBinding.ends_at).toBe('2027-03-31')
  })

  it('a notice without a positive notice period derives no end, as before', async () => {
    const zeroDays = await insert({ company_id: companyA, notice_days: 0, termination_notice_date: '2027-03-01', termination_reason: 'customer_notice' })
    const zeroMonths = await insert({ company_id: companyB, notice_months: 0, termination_notice_date: '2027-03-01', termination_reason: 'customer_notice' })
    expect(zeroDays.ends_at).toBeNull()
    expect(zeroMonths.ends_at).toBeNull()
  })

  it('stores at most one unit and a bounded number of days', async () => {
    await expect(insert({ company_id: companyA, notice_days: 30, notice_months: 1 })).rejects.toThrow(/customer_contracts_notice_one_unit_check/)
    await expect(insert({ company_id: companyB, notice_days: 3651 })).rejects.toThrow(/customer_contracts_notice_days_range_check/)
    await expect(insert({ company_id: companyB, notice_days: -1 })).rejects.toThrow(/customer_contracts_notice_days_range_check/)
    expect((await insert({ company_id: companyA, notice_days: 3650 })).company_id).toBe(companyA)
  })
})

describe('20261219620000: one source for the term (AVT-037)', () => {
  const bindingVectors: Array<[string | null, number | null]> = [
    ['2027-01-31', 1], ['2027-01-31', 13], ['2028-02-29', 12], ['2028-02-29', 48], ['2027-12-31', 2],
    ['2027-03-15', 0], ['2027-03-15', null], [null, 12], ['2027-08-31', 6],
  ]
  it.each(bindingVectors)('binding end of %s + %s months is the same in SQL and TypeScript', async (start, months) => {
    const sql = await db.query<{ day: string | null }>('select public.gridex_contract_binding_end_v1($1::date, $2::integer)::text as day', [start, months])
    expect(contractBindingEnd(start, months)).toBe(sql.rows[0].day)
  })

  const noticeVectors: Array<[string | null, number | null, number | null]> = [
    ['2027-01-31', null, 1], ['2027-01-31', 30, null], ['2027-12-15', 31, null], ['2028-02-28', 1, null],
    ['2027-03-01', 0, null], ['2027-03-01', null, 0], ['2027-03-01', null, null], [null, 30, null], ['2027-08-31', null, 6],
  ]
  it.each(noticeVectors)('notice-period end of %s with %s days / %s months is the same in SQL and TypeScript', async (on, days, months) => {
    const sql = await db.query<{ day: string | null }>(
      'select public.gridex_contract_notice_period_end_v1($1::date, $2::integer, $3::integer)::text as day', [on, days, months])
    expect(noticePeriodEnd(on, contractNoticePeriod({ noticeDays: days, noticeMonths: months }))).toBe(sql.rows[0].day)
  })

  const rowVectors: Array<Record<string, unknown>> = [
    { starts_at: '2027-01-31', binding_months: 1, auto_renew_enabled: true },
    { starts_at: '2027-01-31', binding_months: 1, auto_renew_enabled: false },
    { starts_at: '2027-01-15', binding_months: 12, auto_renew_enabled: true, notice_days: 45, termination_notice_date: '2027-12-20', termination_reason: 'customer_notice' },
    { starts_at: '2027-01-15', ends_at: '2027-03-01', binding_months: 1, auto_renew_enabled: false, notice_months: 2, termination_notice_date: '2027-02-10', termination_reason: 'customer_notice' },
    { ends_at: '2027-09-30', auto_renew_enabled: false },
    { auto_renew_enabled: false },
  ]
  it.each(rowVectors)('the store writes the same ends_at as the trigger derives: %j', async (row) => {
    for (const company of [companyA, companyB]) {
      const stored = await insert({ company_id: company, ...row })
      expect(storedContractEndsAt({
        startsAt: row.starts_at as string | undefined,
        endsAt: row.ends_at as string | undefined,
        bindingMonths: row.binding_months as number | undefined,
        noticeDays: row.notice_days as number | undefined,
        noticeMonths: row.notice_months as number | undefined,
        terminationNoticeDate: row.termination_notice_date as string | undefined,
        autoRenewEnabled: row.auto_renew_enabled as boolean,
      })).toBe(stored.ends_at)
    }
  })

  it('functions are not callable by anon', async () => {
    const acl = await db.query<{ proname: string; acl: string }>(
      `select proname, proacl::text as acl from pg_proc where proname in ('gridex_contract_binding_end_v1','gridex_contract_notice_period_end_v1') order by proname`)
    expect(acl.rows).toHaveLength(2)
    for (const row of acl.rows) {
      expect(row.acl).not.toMatch(/(^|[{,])anon=/)
      expect(row.acl).not.toMatch(/(^|[{,])=X/)
      expect(row.acl).toMatch(/service_role=X/)
    }
  })
})

describe('20261219620000: fail closed and re-apply', () => {
  it('re-applying the migration is a no-op', async () => {
    await db.exec(MIGRATION)
    const renewing = await insert({ company_id: companyA, starts_at: '2027-01-15', binding_months: 12, auto_renew_enabled: true })
    expect(renewing.ends_at).toBeNull()
  })

  it('stops when the guard body is neither the predecessor nor the post-image', async () => {
    const other = new PGlite()
    try {
      await other.exec(base)
      await other.exec(predecessorGuard.replace("raise exception 'ends_at cannot be earlier than starts_at';", "raise exception 'changed';"))
      await expect(other.exec(MIGRATION)).rejects.toThrow(/contract_term_guard_preimage_changed/)
      await other.exec('rollback')
      const columns = await other.query(`select 1 from information_schema.columns where table_name='customer_contracts' and column_name='notice_days'`)
      expect(columns.rows).toHaveLength(0)
    } finally {
      await other.close()
    }
  }, 30_000)
})
