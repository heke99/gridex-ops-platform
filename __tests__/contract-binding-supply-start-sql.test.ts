// masterplan-free: QB22 (owner decision 2026-12-20): the binding starts at the supply start.
// The real migration 20261231670000 runs on top of the real 20261231620000 guard and term
// functions (which run on the real predecessor guard 20261028091248 and add-months helper
// 20261203090000). Two companies.
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  BINDING_START_BASIS_SUPPLY_START,
  contractBindingEnd,
  contractBindingEndsOn,
  contractBindingStartOn,
  contractHasFixedShare,
  storedContractEndsAt,
} from '@/lib/customer-contracts/contractTerm'
import { resolveContractStartDate, type ContractDateFields } from '@/lib/customer-contracts/operationalDates'
import { lastDayAfterMonths } from '@/lib/customers/poaValidity'

const TERM_MIGRATION = readFileSync('supabase/migrations/20261231620000_contract_term_single_source.sql', 'utf8')
const MIGRATION = readFileSync('supabase/migrations/20261231670000_contract_binding_from_supply_start.sql', 'utf8')
const RULES = readFileSync('supabase/migrations/20261231880000_contract_renewal_notice_deadline_and_reason.sql', 'utf8')
const RUNS_ON = readFileSync('supabase/migrations/20261231882000_fixed_price_contract_runs_on_after_binding.sql', 'utf8')
const companyA = 'a6700000-0000-4000-8000-00000000000a'
const companyB = 'b6700000-0000-4000-8000-00000000000b'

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
    expected_start_at date,
    requested_start_date date,
    confirmed_start_date date,
    confirmed_start_at date,
    grid_owner_confirmed_start_at date,
    ediel_confirmed_start_at date,
    actual_start_date date,
    actual_start_at date,
    ends_at date,
    signed_at timestamptz,
    locked_at timestamptz,
    termination_notice_date date,
    termination_reason text,
    auto_renew_enabled boolean not null default false,
    auto_renew_term_months integer,
    green_fee_mode text default 'none',
    green_fee_value numeric
  );
  ${predecessorGuard}
  create trigger trg_gridex_customer_contracts_auto_renew_guard before insert or update on public.customer_contracts
    for each row execute function public.gridex_customer_contracts_auto_renew_guard();
`

type Row = Record<string, unknown> & { id: string; ends_at: string | null; binding_start_basis?: string | null }

let db: PGlite

async function insert(values: Record<string, unknown>): Promise<Row> {
  const columns = Object.keys(values)
  const result = await db.query<{ id: string }>(
    `insert into public.customer_contracts(${columns.join(',')}) values(${columns.map((_, i) => `$${i + 1}`).join(',')}) returning id`,
    columns.map((column) => values[column]),
  )
  return row(result.rows[0].id)
}

/** The stored row as the application reads it (dates as YYYY-MM-DD strings). */
async function row(id: string): Promise<Row> {
  const result = await db.query<{ row: Row }>('select to_jsonb(c) as row from public.customer_contracts c where id = $1', [id])
  return result.rows[0].row
}

async function sqlBindingEnd(id: string): Promise<string | null> {
  const result = await db.query<{ day: string | null }>(
    'select public.gridex_contract_binding_ends_on_v1(c)::text as day from public.customer_contracts c where id = $1', [id])
  return result.rows[0].day
}

async function sqlBindingStart(id: string): Promise<string | null> {
  const result = await db.query<{ day: string | null }>(
    'select public.gridex_contract_binding_start_v1(c)::text as day from public.customer_contracts c where id = $1', [id])
  return result.rows[0].day
}

const legacy: Record<string, Row> = {}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(base)
  await db.exec(TERM_MIGRATION)
  // Existing contracts, written before this migration.
  legacy.renewingA = await insert({ company_id: companyA, starts_at: '2027-01-15', binding_months: 12, auto_renew_enabled: true })
  legacy.fixedB = await insert({ company_id: companyB, starts_at: '2027-02-01', binding_months: 24, auto_renew_enabled: false })
  legacy.signedFixedA = await insert({ company_id: companyA, starts_at: '2027-03-01', binding_months: 12, auto_renew_enabled: false })
  await db.query(`update public.customer_contracts set status = 'signed', signed_at = '2027-02-01T10:00:00Z' where id = $1`, [legacy.signedFixedA.id])
  legacy.signedFixedA = await row(legacy.signedFixedA.id)
  await db.exec(MIGRATION)
}, 30_000)

afterAll(async () => { await db?.close() })

describe('20261231670000: existing contracts are not corrected', () => {
  it('existing rows in both companies keep a NULL marker and every stored value', async () => {
    for (const before of Object.values(legacy)) {
      const after = await row(before.id)
      expect(after.binding_start_basis).toBeNull()
      expect({ ...after, binding_start_basis: undefined }).toEqual({ ...before, binding_start_basis: undefined })
    }
    expect(legacy.fixedB.ends_at).toBe('2029-02-01')
    expect(legacy.signedFixedA.ends_at).toBe('2028-03-01')
  })

  it('an existing contract keeps its signed start as the binding start when its supply starts later', async () => {
    await db.query(
      `update public.customer_contracts set status = 'active', confirmed_start_date = '2027-04-20', actual_start_date = '2027-04-20' where id = $1`,
      [legacy.signedFixedA.id])
    const after = await row(legacy.signedFixedA.id)
    expect(after.binding_start_basis).toBeNull()
    expect(after.ends_at).toBe('2028-03-01')
    expect(await sqlBindingStart(after.id)).toBe('2027-03-01')
    expect(await sqlBindingEnd(after.id)).toBe('2028-03-01')
    expect(contractBindingEndsOn(after, 'commercial')).toBe('2028-03-01')
    // Readers of existing contracts keep the start they used before QB22.
    for (const policy of ['planning', 'delivered', 'confirmed', 'pricing'] as const) {
      expect(contractBindingStartOn(after, policy)).toBe(resolveContractStartDate(after as ContractDateFields, policy))
    }
  })

  it('an existing unsigned fixed-term contract keeps its stored end when its start is edited', async () => {
    await db.query(`update public.customer_contracts set starts_at = '2027-05-01' where id = $1`, [legacy.fixedB.id])
    expect((await row(legacy.fixedB.id)).ends_at).toBe('2029-02-01')
  })
})

describe('20261231670000: a new contract binds from its supply start', () => {
  it('every new contract is marked, whatever the writer sends, and the marker never changes', async () => {
    const a = await insert({ company_id: companyA, starts_at: '2027-03-01', binding_months: 12, auto_renew_enabled: true })
    const b = await insert({ company_id: companyB, starts_at: '2027-03-01', binding_months: 12, auto_renew_enabled: true, binding_start_basis: null })
    expect(a.binding_start_basis).toBe(BINDING_START_BASIS_SUPPLY_START)
    expect(b.binding_start_basis).toBe(BINDING_START_BASIS_SUPPLY_START)
    await expect(db.query('update public.customer_contracts set binding_start_basis = null where id = $1', [a.id]))
      .rejects.toThrow(/customer_contract_binding_start_basis_immutable/)
    await expect(db.query(`update public.customer_contracts set binding_start_basis = 'supply_start' where id = $1`, [legacy.renewingA.id]))
      .rejects.toThrow(/customer_contract_binding_start_basis_immutable/)
    expect((await insert({ company_id: companyB, binding_start_basis: 'contract_start' })).binding_start_basis).toBe(BINDING_START_BASIS_SUPPLY_START)
    const check = await db.query<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'customer_contracts_binding_start_basis_check'`)
    expect(check.rows[0].def).toMatch(/binding_start_basis IS NULL\) OR \(binding_start_basis = 'supply_start'/)
  })

  it('the binding end moves when the confirmed supply start arrives later than planned (both companies)', async () => {
    for (const [company, months, planned, confirmed, before, after] of [
      [companyA, 12, '2027-03-01', '2027-04-15', '2028-03-01', '2028-04-15'],
      [companyB, 24, '2027-03-01', '2027-05-31', '2029-03-01', '2029-05-31'],
    ] as const) {
      const contract = await insert({ company_id: company, starts_at: planned, binding_months: months, auto_renew_enabled: true })
      expect(contract.ends_at).toBeNull()
      expect(await sqlBindingEnd(contract.id)).toBe(before)
      expect(contractBindingEndsOn(contract, 'planning')).toBe(before)
      await db.query(`update public.customer_contracts set status = 'signed', signed_at = '2027-02-01T10:00:00Z' where id = $1`, [contract.id])
      // The supply-start confirmation, as activate_customer_supply_v1 records it.
      await db.query(
        `update public.customer_contracts set status = 'active', confirmed_start_date = $2, actual_start_date = $2 where id = $1`,
        [contract.id, confirmed])
      const started = await row(contract.id)
      expect(started.starts_at).toBe(planned)
      expect(await sqlBindingStart(contract.id)).toBe(confirmed)
      expect(await sqlBindingEnd(contract.id)).toBe(after)
      // Every reader policy gives the same binding end for a new contract.
      for (const policy of ['commercial', 'planning', 'delivered', 'confirmed_then_planning'] as const) {
        expect(contractBindingEndsOn(started, policy)).toBe(after)
      }
      expect(started.ends_at).toBeNull()
    }
  })

  it('a confirmed start before the actual start is used, and a planned or requested start until then', async () => {
    const requested = await insert({ company_id: companyA, requested_start_date: '2027-06-10', binding_months: 6, auto_renew_enabled: true })
    expect(await sqlBindingEnd(requested.id)).toBe('2027-12-10')
    expect(contractBindingEndsOn(requested, 'commercial')).toBe('2027-12-10')
    const expected = await insert({ company_id: companyB, expected_start_at: '2027-06-01', requested_start_date: '2027-06-10', binding_months: 6, auto_renew_enabled: true })
    expect(await sqlBindingEnd(expected.id)).toBe('2027-12-01')
    await db.query(`update public.customer_contracts set ediel_confirmed_start_at = '2027-07-01' where id = $1`, [expected.id])
    expect(await sqlBindingEnd(expected.id)).toBe('2028-01-01')
    expect(contractBindingEndsOn(await row(expected.id), 'planning')).toBe('2028-01-01')
  })

  it('an unsigned fixed-term contract ends with its binding and follows a moved start; an explicit end is kept', async () => {
    const fixed = await insert({ company_id: companyB, starts_at: '2027-03-01', binding_months: 12, auto_renew_enabled: false })
    expect(fixed.ends_at).toBe('2028-03-01')
    await db.query(`update public.customer_contracts set starts_at = '2027-05-01' where id = $1`, [fixed.id])
    expect((await row(fixed.id)).ends_at).toBe('2028-05-01')
    await db.query(`update public.customer_contracts set binding_months = 6 where id = $1`, [fixed.id])
    expect((await row(fixed.id)).ends_at).toBe('2027-11-01')
    const explicit = await insert({ company_id: companyA, starts_at: '2027-03-01', ends_at: '2027-12-31', binding_months: 6, auto_renew_enabled: false })
    await db.query(`update public.customer_contracts set starts_at = '2027-04-01' where id = $1`, [explicit.id])
    expect((await row(explicit.id)).ends_at).toBe('2027-12-31')
  })

  it('a signed fixed-term contract keeps its stored end (frozen at signing); only the binding end moves', async () => {
    const fixed = await insert({ company_id: companyA, starts_at: '2027-03-01', binding_months: 12, auto_renew_enabled: false })
    await db.query(`update public.customer_contracts set status = 'signed', signed_at = '2027-02-01T10:00:00Z' where id = $1`, [fixed.id])
    await db.query(`update public.customer_contracts set status = 'active', actual_start_date = '2027-04-01' where id = $1`, [fixed.id])
    expect((await row(fixed.id)).ends_at).toBe('2028-03-01')
    expect(await sqlBindingEnd(fixed.id)).toBe('2028-04-01')
  })
})

describe('20261231670000: binding lengths per contract', () => {
  const lengths: Array<[string, number, string]> = [
    ['2027-01-31', 1, '2027-02-28'], ['2027-01-31', 3, '2027-04-30'], ['2027-01-15', 6, '2027-07-15'],
    ['2027-01-15', 12, '2028-01-15'], ['2028-02-29', 12, '2029-02-28'], ['2027-01-15', 24, '2029-01-15'],
    ['2027-08-31', 36, '2030-08-31'],
  ]
  it.each(lengths)('confirmed start %s with %s months binds until %s in SQL and TypeScript', async (start, months, end) => {
    for (const company of [companyA, companyB]) {
      const contract = await insert({ company_id: company, starts_at: '2026-12-01', confirmed_start_date: start, binding_months: months, auto_renew_enabled: true })
      expect(await sqlBindingEnd(contract.id)).toBe(end)
      expect(contractBindingEndsOn(contract, 'commercial')).toBe(end)
    }
  })

  it('no binding without a positive length or a known start', async () => {
    const none = await insert({ company_id: companyA, starts_at: '2027-01-15', binding_months: 0 })
    const unknown = await insert({ company_id: companyB, binding_months: 12, auto_renew_enabled: true })
    expect(await sqlBindingEnd(none.id)).toBeNull()
    expect(await sqlBindingEnd(unknown.id)).toBeNull()
    expect(contractBindingEndsOn(none, 'planning')).toBeNull()
    expect(contractBindingEndsOn(unknown, 'planning')).toBeNull()
  })

  const rowVectors: Array<Record<string, unknown>> = [
    { starts_at: '2027-01-31', binding_months: 1, auto_renew_enabled: false },
    { starts_at: '2027-01-31', confirmed_start_at: '2027-02-10', binding_months: 12, auto_renew_enabled: false },
    { expected_start_at: '2027-05-31', binding_months: 3, auto_renew_enabled: false },
    { starts_at: '2027-01-15', actual_start_at: '2027-02-01', binding_months: 12, auto_renew_enabled: true, notice_days: 45, termination_notice_date: '2027-12-20', termination_reason: 'customer_notice' },
  ]
  it.each(rowVectors)('the store writes the same ends_at as the trigger derives for a new contract: %j', async (values) => {
    for (const company of [companyA, companyB]) {
      const stored = await insert({ company_id: company, ...values })
      expect(storedContractEndsAt({
        startsAt: contractBindingStartOn({ ...values, binding_start_basis: BINDING_START_BASIS_SUPPLY_START }, 'commercial'),
        endsAt: values.ends_at as string | undefined,
        bindingMonths: values.binding_months as number | undefined,
        noticeDays: values.notice_days as number | undefined,
        noticeMonths: values.notice_months as number | undefined,
        terminationNoticeDate: values.termination_notice_date as string | undefined,
        autoRenewEnabled: values.auto_renew_enabled as boolean,
      })).toBe(stored.ends_at)
    }
  })
})

describe('20261231670000: grants, fail closed, re-apply', () => {
  it('the binding functions are not callable by anon', async () => {
    const acl = await db.query<{ proname: string; acl: string }>(
      `select proname, proacl::text as acl from pg_proc where proname in ('gridex_contract_binding_start_v1','gridex_contract_binding_ends_on_v1') order by proname`)
    expect(acl.rows).toHaveLength(2)
    for (const fn of acl.rows) {
      expect(fn.acl).not.toMatch(/(^|[{,])anon=/)
      expect(fn.acl).not.toMatch(/(^|[{,])=X/)
      expect(fn.acl).toMatch(/service_role=X/)
    }
  })

  it('re-applying the migration is a no-op and keeps existing rows unmarked', async () => {
    await db.exec(MIGRATION)
    expect((await row(legacy.renewingA.id)).binding_start_basis).toBeNull()
    expect((await insert({ company_id: companyA, starts_at: '2027-01-15' })).binding_start_basis).toBe(BINDING_START_BASIS_SUPPLY_START)
  })

  it('stops, writing nothing, when the guard or a term function is not the 20261231620000 body', async () => {
    for (const change of [
      (sql: string) => sql.replace("raise exception 'ends_at cannot be earlier than starts_at';", "raise exception 'changed';"),
      (sql: string) => sql.replace('ELSE (p_start + make_interval(months => p_binding_months))::date', 'ELSE (p_start + make_interval(months => p_binding_months))::date - 1'),
    ]) {
      const other = new PGlite()
      try {
        await other.exec(base)
        await other.exec(change(TERM_MIGRATION).replace(/DO \$contract_term_post\$[\s\S]*?\$contract_term_post\$;/, ''))
        await expect(other.exec(MIGRATION)).rejects.toThrow(/binding_start_(guard_preimage|binding_end)_changed/)
        await other.exec('rollback')
        const columns = await other.query(`select 1 from information_schema.columns where table_name='customer_contracts' and column_name='binding_start_basis'`)
        expect(columns.rows).toHaveLength(0)
      } finally {
        await other.close()
      }
    }
  }, 60_000)
})

describe('QB22: the fullmakt end-day rule and the binding are independent', () => {
  const vectors: Array<[string, number]> = [['2027-01-15', 12], ['2027-01-31', 1], ['2028-02-29', 12], ['2027-03-01', 24], ['2027-12-31', 6]]

  it.each(vectors)('binding from %s for %s months ends on the same date N months later, never the day before', async (start, months) => {
    const binding = contractBindingEnd(start, months)
    const fullmakt = lastDayAfterMonths(start, months)
    expect(binding).not.toBe(fullmakt)
    const sql = await db.query<{ binding: string; dayBefore: string }>(
      `select public.gridex_contract_binding_end_v1($1::date, $2::integer)::text as binding,
              (public.gridex_contract_binding_end_v1($1::date, $2::integer) - 1)::text as "dayBefore"`, [start, months])
    expect(sql.rows[0].binding).toBe(binding)
    // The fullmakt's last day is the day before the binding end's date, so the two never coincide.
    expect(sql.rows[0].dayBefore).toBe(fullmakt)
    const contract = await insert({ company_id: companyA, confirmed_start_date: start, binding_months: months, auto_renew_enabled: true })
    expect(await sqlBindingEnd(contract.id)).toBe(binding)
    expect(contractBindingEndsOn(contract, 'planning')).toBe(binding)
  })

  it('the fullmakt code does not use the binding function, and the binding code does not use the fullmakt rule', () => {
    const poaFiles = readdirSync('lib/customers').filter((name) => /^poa.*\.tsx?$/.test(name))
    expect(poaFiles.length).toBeGreaterThan(5)
    for (const name of poaFiles) {
      const source = readFileSync(`lib/customers/${name}`, 'utf8')
      expect(source, name).not.toMatch(/customer-contracts\/contractTerm|contractBindingEnd|contractBindingStartOn|gridex_contract_binding_/)
    }
    const term = readFileSync('lib/customer-contracts/contractTerm.ts', 'utf8')
    expect(term).not.toMatch(/from ['"][^'"]*poa|lastDayAfterMonths|addCalendarDays\([^)]*-1\)/)
    const poaMigrations = readdirSync('supabase/migrations').filter((name) => /poa|power_of_attorney|fullmakt/.test(name))
    expect(poaMigrations.length).toBeGreaterThan(5)
    for (const name of poaMigrations) {
      expect(readFileSync(`supabase/migrations/${name}`, 'utf8'), name).not.toMatch(/gridex_contract_binding_/)
    }
    expect(MIGRATION).not.toMatch(/power_of_attorney|poa_|fullmakt_/i)
  })
})

describe('F2 (20261231882000): a new contract with a fixed price or share gets no end date from its binding', () => {
  let legacy: Row
  const mix = (fixed: unknown) => JSON.stringify({ base_price_components: [{ source_type: 'fixed', weight_percent: fixed }, { source_type: 'spot', weight_percent: 40 }] })
  const fresh = (values: Record<string, unknown> = {}) => insert({ company_id: companyA, contract_type: 'fixed', binding_months: 12, starts_at: '2027-03-01', ...values })

  beforeAll(async () => {
    await db.exec(`alter table public.customer_contracts add column if not exists contract_type text, add column if not exists price_snapshot jsonb;`)
    legacy = await fresh()
    // The helper the later statements of the migration name; its own behaviour is proven in contract-renewal-price-decisions-sql.
    expect(RULES).toContain('create function public.gridex_contract_runs_on_after_binding_v1(')
    const guard = RUNS_ON.slice(0, RUNS_ON.indexOf('create or replace function public.gridex_cancel_stale_contract_renewal_notices_v1'))
    await db.exec(`${guard}\ncommit;`)
  }, 60_000)

  it('stores fixed price and mix with a fixed share without an end date, also after signing and start', async () => {
    for (const values of [{}, { contract_type: 'mixed', price_snapshot: mix(60) }, { contract_type: 'mixed', price_snapshot: mix('60') }, { company_id: companyB }]) {
      const created = await fresh(values)
      expect(created.ends_at).toBeNull()
      await db.query(`update public.customer_contracts set status = 'signed', signed_at = now() where id = $1`, [created.id])
      await db.query(`update public.customer_contracts set status = 'active', actual_start_date = '2027-03-05' where id = $1`, [created.id])
      expect((await row(created.id)).ends_at).toBeNull()
    }
  })

  it('keeps the end date for other products, a row stored signed, an explicit end and a registered notice', async () => {
    expect((await fresh({ contract_type: 'variable_monthly' })).ends_at).toBe('2028-03-01')
    expect((await fresh({ contract_type: 'mixed', price_snapshot: mix(0) })).ends_at).toBe('2028-03-01')
    expect((await fresh({ contract_type: 'mixed' })).ends_at).toBe('2028-03-01')
    expect((await fresh({ status: 'signed', signed_at: '2027-01-01' })).ends_at).toBe('2028-03-01')
    expect((await fresh({ ends_at: '2027-12-31' })).ends_at).toBe('2027-12-31')
    expect((await fresh({ termination_notice_date: '2027-06-01', notice_months: 1 })).ends_at).toBe('2028-03-01')
  })

  it('an unsigned contract from before keeps an end date that follows its binding', async () => {
    expect(legacy.ends_at).toBe('2028-03-01')
    await db.query(`update public.customer_contracts set starts_at = '2027-04-01' where id = $1`, [legacy.id])
    expect((await row(legacy.id)).ends_at).toBe('2028-04-01')
  })

  it('TypeScript stores the same', async () => {
    for (const [type, snapshot] of [['fixed', null], ['mixed', mix(60)], ['mixed', mix(0)], ['mixed', null], ['variable_monthly', null], ['portfolio', null]] as const) {
      const stored = await fresh({ contract_type: type, price_snapshot: snapshot })
      expect(storedContractEndsAt({ startsAt: '2027-03-01', bindingMonths: 12, autoRenewEnabled: false,
        runsOnAfterBinding: contractHasFixedShare(type, snapshot ? JSON.parse(snapshot) : null) })).toBe(stored.ends_at)
    }
  })
})
