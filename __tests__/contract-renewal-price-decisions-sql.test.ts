// QB23 renewal pricing (owner decision 2026-12-20): an expired fixed price must not continue.
// Runs the real forward migrations 20261222790000 and 20261222820000 in PostgreSQL (PGlite) over
// table columns from supabase/schema.sql, the real gridex_can_read_company and the binding-end
// functions of 20261222620000/20261222670000. gridex_actor_has_company_permission is a stub
// (active owner or admin membership = pricing.write); the hosted permission catalogue is not
// exercised. The production insert triggers of contract_price_snapshots other than this
// migration's origin guard are not installed here. Two companies.
// Proves: the reminder, choice and lock days; (a) new prices and (b) the area product; the
// explicit default (configured product, else the only area product) and the blocked case; the
// successor price version from the binding end with a full audit; idempotency; never after an
// invoiced period; only the lock function writes a renewal successor; tenant isolation; no price is
// chosen, locked or billed unless the customer is told exactly that price 60 days before the binding end.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const noticesMigration = read('supabase/migrations/20261222790000_contract_renewal_notices.sql')
const migration = read('supabase/migrations/20261222820000_contract_renewal_price_decisions.sql')
const termSource = read('supabase/migrations/20261222620000_contract_term_single_source.sql')
const bindingStart = read('supabase/migrations/20261222670000_contract_binding_from_supply_start.sql')
const tables = ['companies', 'company_memberships', 'audit_logs', 'customers', 'customer_contracts', 'contract_price_snapshots',
  'customer_legal_records', 'platform_table_classification', 'contract_price_options', 'contract_price_option_area_prices',
  'billing_underlays', 'customer_invoices']

const uid = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(901), B = uid(902)
const OWNER_A = uid(1), MEMBER_A = uid(2), OWNER_B = uid(3)
const CUSTOMER_A = uid(101), CUSTOMER_B = uid(102)
const C1 = uid(201), C2 = uid(202), C3 = uid(203), C4 = uid(204), C5 = uid(205), CB = uid(206), VAR_A = uid(207)
const P1 = uid(401), P2 = uid(402), P3 = uid(403), P4 = uid(404), PB = uid(405)
const ORIGINAL_C1 = uid(501)
const TASK = uid(601)
/** Supply start 2026-03-01 + 12 months: the binding ends (the first day after it) 2027-03-01. */
const E = '2027-03-01'
const LOCK_ON = '2026-12-16' // E - 75 (default notice lead days)
const REMINDER_ON = '2026-11-16' // lock day - 30 (default choice lead days)

let db: PGlite

async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}
async function one<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T> {
  const rows = await q<T>(sql, params)
  expect(rows).toHaveLength(1)
  return rows[0]
}
async function asService<T>(work: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('test.role', 'service_role', false)`)
  try {
    return await work()
  } finally {
    await db.query(`select set_config('test.role', '', false)`)
  }
}
async function rpc<T = Row>(name: string, args: unknown[]): Promise<T> {
  const placeholders = args.map((_, index) => `$${index + 1}`).join(', ')
  return (await one<{ result: T }>(`select public.${name}(${placeholders}) as result`, args)).result
}
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the database call to fail')
}
async function asUser<T>(userId: string, work: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('test.uid', $1, false)`, [userId])
  await db.exec('set role authenticated')
  try {
    return await work()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('test.uid', '', false)`)
  }
}

type WorkRow = { company_id: string; contract_id: string; effective_on: string; reminder_on: string; choice_due_by: string;
  lock_on: string; price_area: string | null; decision_status: string | null }
type Decision = { id: string; status: string; choice: string | null; decided_by: string | null; fixed_price_ore_per_kwh: string | null;
  monthly_fee_sek: string | null; price_option_id: string | null; product_name: string | null; blocked_reason: string | null;
  blocking_task_id: string | null; successor_snapshot_id: string | null; locked_on: string | null; unchanged?: boolean; created?: boolean }

const work = (today: string, company: string | null = null, settled = false) =>
  rpc<WorkRow[]>('gridex_list_contract_renewal_price_work_v1', [today, 100, company, settled])
const open = (contract: string, today: string, company = A, task: string | null = null) =>
  rpc<Decision>('gridex_open_contract_renewal_price_decision_v1', [company, contract, today, task, null])
const choose = (args: { contract: string; choice: string; price?: number | null; fee?: number | null; option?: string | null;
  company?: string; actor?: string; effectiveOn?: string; today?: string }) =>
  rpc<Decision>('gridex_choose_contract_renewal_price_v1', [args.company ?? A, args.actor ?? OWNER_A, args.contract,
    args.effectiveOn ?? E, args.choice, args.price ?? null, args.fee ?? null, args.option ?? null, args.today ?? REMINDER_ON])
const lock = (contract: string, today: string, company = A, task: string | null = TASK) =>
  rpc<Decision>('gridex_lock_contract_renewal_price_v1', [company, contract, E, today, task, null])
/** Records the customer notice as sent: by letter (posted_on) or e-mail (sent_at), with the price it stated. */
const notice = async (contract: string, day: string, stated: { price: number; fee?: number } | null,
  args: { channel?: 'post' | 'email'; company?: string; customer?: string } = {}) => {
  const company = args.company ?? A
  const channel = args.channel ?? 'post'
  const id = uid(9000 + Number(contract.slice(-3)))
  await db.query(`insert into public.contract_renewal_notices(id, company_id, customer_id, contract_id, kind, term_end_on, due_by, status, channel, communication_log_id, sent_at, details)
    values ($1, $2, $3, $4, 'binding_end_notice', $5, '2026-12-31', 'sent', $6, case when $6 = 'email' then gen_random_uuid() end, $7, $8)`,
  [id, company, args.customer ?? CUSTOMER_A, contract, E, channel,
    // A letter is judged by the day it was posted, not the day it was registered.
    channel === 'post' ? '2027-01-08T09:00:00Z' : `${day}T09:00:00Z`,
    JSON.stringify({ ...(channel === 'post' ? { posted_on: day } : {}),
      ...(stated ? { renewal_price: { fixed_price_ore_per_kwh: stated.price, monthly_fee_sek: stated.fee ?? 0 } } : {}) })])
}
const billingCheck = (snapshot: string | null, company = A) =>
  rpc<Row | null>('gridex_check_contract_renewal_price_notice_v1', [company, snapshot])
const successors = (contract: string) => q<{ id: string }>(
  `select id from public.contract_price_snapshots where contract_id = $1 and source = 'contract_renewal_price_v1'`, [contract])
const audits = (action: string) => q<{ company_id: string; entity_id: string; old_values: Row | null; new_values: Row; actor_user_id: string | null }>(
  `select * from public.audit_logs where action = $1 order by created_at, id`, [action])

async function createDb(): Promise<PGlite> {
  const pg = new PGlite()
  await pg.exec(`create schema auth;
    create role anon; create role authenticated; create role service_role;
    grant usage on schema auth to anon, authenticated, service_role;
    create function auth.role() returns text language sql stable as $$select current_setting('test.role', true)$$;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid', true), '')::uuid$$;
    create function public.gridex_is_current_session_allowed() returns boolean language sql stable as $$select auth.uid() is not null$$;
    create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$select false$$;
    set timezone = 'UTC';`)
  for (const name of tables) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
    const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT (public|private|gridex[a-z_]*)\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
      return column
    })
    await pg.exec(`create table public.${name} (${columns.join(', ')})`)
  }
  await pg.exec(`alter table public.platform_table_classification add primary key (table_name);
    alter table public.customer_contracts add column notice_days integer, add column binding_start_basis text;
    create unique index customers_company_id_id_uidx on public.customers (company_id, id);
    create unique index customer_contracts_company_id_id_uidx on public.customer_contracts (company_id, id);
    alter table public.contract_price_options add constraint contract_price_options_company_id_id_key unique (company_id, id);
    create unique index contract_price_snapshots_contract_valid_from_uidx on public.contract_price_snapshots (company_id, contract_id, valid_from);
    alter table public.audit_logs alter column entity_type set not null, alter column entity_id set not null,
      alter column action set not null, alter column actor_type set not null, alter column request_id set not null,
      alter column correlation_id set not null, alter column resource_type set not null, alter column resource_id set not null,
      add constraint audit_logs_actor_type_check check (actor_type in ('user', 'system')),
      add constraint audit_logs_system_actor_check check (actor_user_id is not null or nullif(system_actor, '') is not null);
    create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
      returns boolean language sql stable as $$
        select p_permission = 'pricing.write' and exists (select 1 from public.company_memberships m
          where m.user_id = p_actor_user_id and m.company_id = p_company_id and m.status = 'active'
            and m.membership_role in ('owner', 'admin'))$$;
    grant usage on schema public to anon, authenticated, service_role;`)
  await pg.exec(schema.match(/CREATE FUNCTION public\.gridex_can_read_company\(p_company_id uuid\)[\s\S]*?\n\$\$;/)![0])
  await pg.exec(termSource.match(/CREATE OR REPLACE FUNCTION public\.gridex_contract_binding_end_v1[\s\S]*?\n\$body\$;/)![0])
  await pg.exec(bindingStart.match(/CREATE OR REPLACE FUNCTION public\.gridex_contract_binding_start_v1[\s\S]*?\n\$body\$;/)![0])
  await pg.exec(bindingStart.match(/CREATE OR REPLACE FUNCTION public\.gridex_contract_binding_ends_on_v1[\s\S]*?\n\$body\$;/)![0])
  await pg.exec(noticesMigration)
  await pg.exec(migration)

  await pg.query(`insert into public.companies(id, name, status) values ($1, 'Bolag A AB', 'active'), ($2, 'Bolag B AB', 'active')`, [A, B])
  await pg.query(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active)
    values ($1, $3, 'owner', 'active', true), ($1, $4, 'member', 'active', true), ($2, $5, 'owner', 'active', true)`,
  [A, B, OWNER_A, MEMBER_A, OWNER_B])
  await pg.query(`insert into public.customers(id, company_id, customer_type, full_name)
    values ($1, $3, 'private', 'Kund A'), ($2, $4, 'private', 'Kund B')`, [CUSTOMER_A, CUSTOMER_B, A, B])
  const contract = `insert into public.customer_contracts(id, company_id, customer_id, status, contract_name, contract_number,
      contract_type, binding_months, auto_renew_enabled, starts_at, actual_start_date, binding_start_basis, price_area_used,
      fixed_price_ore_per_kwh, vat_rate, energy_direction)
    values ($1, $2, $3, 'active', 'Fastpris 12 mån', $4, $5, 12, true, '2026-02-15', '2026-03-01', 'supply_start', $6, 89.5, 0.25, 'consumption')`
  for (const [id, company, customer, number, type, area] of [
    [C1, A, CUSTOMER_A, 'AV-1', 'fixed', 'SE3'], [C2, A, CUSTOMER_A, 'AV-2', 'fixed', 'SE4'], [C3, A, CUSTOMER_A, 'AV-3', 'fixed', 'SE1'],
    [C4, A, CUSTOMER_A, 'AV-4', 'fixed', 'SE3'], [C5, A, CUSTOMER_A, 'AV-5', 'fixed', 'SE3'], [CB, B, CUSTOMER_B, 'BV-1', 'fixed', 'SE3'],
    [VAR_A, A, CUSTOMER_A, 'AV-6', 'variable_monthly', 'SE3'],
  ]) await pg.query(contract, [id, company, customer, number, type, area])
  await pg.query(`insert into public.contract_price_snapshots(id, company_id, contract_id, customer_id, pricing_model, snapshot_json,
      valid_from, source, snapshot_hash, invoice_delivery_method)
    values ($1, $2, $3, $4, 'fixed', '{"fixed_price_ore_per_kwh": 89.5, "vat_rate": 0.25, "energy_direction": "consumption", "price_area": "SE3"}',
      '2026-03-01', 'signature_prepare', repeat('a', 64), 'email')`, [ORIGINAL_C1, A, C1, CUSTOMER_A])
  await pg.query(`update public.customer_contracts set contract_price_snapshot_id = $1 where id = $2`, [ORIGINAL_C1, C1])
  const option = `insert into public.contract_price_options(id, company_id, contract_product_version_id, price_plan_version_id,
      option_reference, option_code, customer_name, contract_type, binding_months, notice_months, auto_renew_enabled,
      renewal_term_months, status, is_default, contract_publication_version_id, customer_type)
    values ($1, $2, gen_random_uuid(), gen_random_uuid(), $3, $3, $4, $5, 0, 1, false, null, $6, false, $7, 'both')`
  await pg.query(option, [P1, A, 'fast-se', 'Fast pris tills vidare', 'fixed', 'active', uid(701)])
  await pg.query(option, [P2, A, 'fast-plus', 'Fast pris Plus', 'fixed', 'active', uid(702)])
  await pg.query(option, [P3, A, 'rorligt', 'Rörligt', 'variable_monthly', 'active', uid(703)])
  await pg.query(option, [P4, A, 'fast-utkast', 'Utkast', 'fixed', 'active', null])
  await pg.query(option, [PB, B, 'fast-b', 'Fast pris B', 'fixed', 'active', uid(704)])
  const area = `insert into public.contract_price_option_area_prices(company_id, contract_price_option_id, price_plan_version_id,
      price_row_reference, price_area, amount, unit, status, valid_from, valid_to)
    values ($1, $2, gen_random_uuid(), $3, $4, $5, $6, 'active', $7, $8)`
  await pg.query(area, [A, P1, 'p1-se3', 'SE3', 95, 'ore_per_kwh', '2026-01-01', null])
  await pg.query(area, [A, P1, 'p1-se4', 'SE4', 99, 'ore_per_kwh', '2026-01-01', null])
  await pg.query(area, [A, P1, 'p1-se3-old', 'SE3', 70, 'ore_per_kwh', '2025-01-01', '2025-12-31'])
  await pg.query(area, [A, P2, 'p2-se4', 'SE4', 1.1, 'sek_per_kwh', null, null])
  await pg.query(area, [A, P3, 'p3-se1', 'SE1', 50, 'ore_per_kwh', null, null])
  await pg.query(area, [A, P4, 'p4-se1', 'SE1', 60, 'ore_per_kwh', null, null])
  await pg.query(area, [B, PB, 'pb-se3', 'SE3', 80, 'ore_per_kwh', null, null])
  return pg
}

beforeAll(async () => { db = await createDb() })
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`delete from public.contract_renewal_price_decisions; delete from public.audit_logs;
    delete from public.contract_price_snapshots where source = 'contract_renewal_price_v1';
    delete from public.contract_renewal_notices; delete from public.billing_underlays; delete from public.customer_invoices;
    delete from public.company_contract_renewal_settings;
    update public.customer_contracts set status = 'active', termination_notice_date = null;`)
})

describe('timing', () => {
  it('lists a renewing fixed-price contract from its reminder day: lock day = binding end - lead days, reminder 30 days before', async () => {
    await asService(async () => {
      expect((await work('2026-11-15', A)).map((row) => row.contract_id)).toEqual([])
      const rows = await work(REMINDER_ON, A)
      expect(rows.map((row) => row.contract_id).sort()).toEqual([C1, C2, C3, C4, C5].sort())
      expect(rows.find((row) => row.contract_id === C1)).toMatchObject({ effective_on: E, reminder_on: REMINDER_ON,
        choice_due_by: '2026-12-15', lock_on: LOCK_ON, price_area: 'SE3', decision_status: null })
      // Variable-price contracts keep their own terms; the other company's contracts are not listed.
      expect(rows.some((row) => row.contract_id === VAR_A || row.contract_id === CB)).toBe(false)
      expect((await work(REMINDER_ON, B)).map((row) => row.contract_id)).toEqual([CB])
    })
  })

  it('follows the company lead days and choice lead days', async () => {
    await asService(async () => {
      await rpc('gridex_update_contract_renewal_price_settings_v1', [A, OWNER_A, null, 14])
      await db.query(`update public.company_contract_renewal_settings set notice_lead_days = 90 where company_id = $1`, [A])
      const [row] = (await work('2026-12-31', A)).filter((r) => r.contract_id === C1)
      expect(row).toMatchObject({ lock_on: '2026-12-01', reminder_on: '2026-11-17', choice_due_by: '2026-11-30' })
      expect((await work('2026-11-16', A)).length).toBe(0)
    })
  })

  it('opens the decision once, audited once, not before the reminder day', async () => {
    await asService(async () => {
      expect(await failure(open(C1, '2026-11-15'))).toContain('contract_renewal_price_not_due')
      const first = await open(C1, REMINDER_ON, A, TASK)
      expect(first).toMatchObject({ status: 'awaiting_company', created: true, lock_on: LOCK_ON })
      const again = await open(C1, '2026-11-20', A, uid(602))
      expect(again).toMatchObject({ id: first.id, created: false, reminder_task_id: TASK })
      expect(await audits('contract_renewal_price.opened')).toHaveLength(1)
      // A contract of another company cannot be opened under this company.
      expect(await failure(open(CB, REMINDER_ON, A))).toContain('contract_renewal_price_contract_not_eligible')
      expect(await failure(open(VAR_A, REMINDER_ON, A))).toContain('contract_renewal_price_contract_not_eligible')
    })
  })
})

describe('the company choice', () => {
  it('(a) new prices: pricing permission in the company, validated, audited, changeable until locked', async () => {
    await asService(async () => {
      expect(await failure(choose({ contract: C1, choice: 'new_prices', price: 99, actor: MEMBER_A }))).toContain('contract_renewal_price_permission_required')
      expect(await failure(choose({ contract: C1, choice: 'new_prices', price: 99, actor: OWNER_B }))).toContain('contract_renewal_price_permission_required')
      expect(await failure(choose({ contract: CB, choice: 'new_prices', price: 99 }))).toContain('contract_renewal_price_contract_not_eligible')
      expect(await failure(choose({ contract: C1, choice: 'new_prices', price: 0 }))).toContain('contract_renewal_price_fixed_price_invalid')
      expect(await failure(choose({ contract: C1, choice: 'new_prices', price: 1001 }))).toContain('contract_renewal_price_fixed_price_invalid')
      expect(await failure(choose({ contract: C1, choice: 'new_prices', price: 99, fee: -1 }))).toContain('contract_renewal_price_monthly_fee_invalid')
      expect(await failure(choose({ contract: C1, choice: 'new_prices', price: 99, effectiveOn: '2027-04-01' }))).toContain('effective_date_mismatch')
      const first = await choose({ contract: C1, choice: 'new_prices', price: 99.25, fee: 39 })
      expect(first).toMatchObject({ status: 'decided', choice: 'new_prices', decided_by: 'company', price_option_id: null })
      expect(Number(first.fixed_price_ore_per_kwh)).toBe(99.25)
      expect(Number(first.monthly_fee_sek)).toBe(39)
      const second = await choose({ contract: C1, choice: 'new_prices', price: 101 })
      expect(Number(second.fixed_price_ore_per_kwh)).toBe(101)
      expect(second.monthly_fee_sek).toBeNull()
      const chosen = await audits('contract_renewal_price.chosen')
      expect(chosen).toHaveLength(2)
      expect(chosen[1]).toMatchObject({ company_id: A, actor_user_id: OWNER_A })
      expect(Number(chosen[1].old_values?.fixed_price_ore_per_kwh)).toBe(99.25)
    })
  })

  it('(b) the area product: the company product with an active price row for the contract area on the binding end', async () => {
    await asService(async () => {
      const decided = await choose({ contract: C2, choice: 'area_product', option: P2 })
      expect(decided).toMatchObject({ status: 'decided', choice: 'area_product', price_option_id: P2, product_name: 'Fast pris Plus' })
      expect(Number(decided.fixed_price_ore_per_kwh)).toBe(110) // 1.10 kr/kWh
      // A variable product, a draft product, a product without a price in the area and another company's product are refused.
      for (const option of [P3, P4, PB]) {
        expect(await failure(choose({ contract: C3, choice: 'area_product', option }))).toContain('contract_renewal_price_area_product_unavailable')
      }
      expect(await failure(choose({ contract: C1, choice: 'area_product', option: P2 }))).toContain('contract_renewal_price_area_product_unavailable')
      expect(await failure(choose({ contract: C1, choice: 'area_product', option: P1, price: 10 }))).toContain('contract_renewal_price_choice_invalid')
    })
  })
})

describe('the lock day and the successor price version', () => {
  it('locks a company choice and writes the successor from the binding end, once, with a full audit', async () => {
    await asService(async () => {
      await choose({ contract: C1, choice: 'new_prices', price: 99.5, fee: 39 })
      expect(await failure(lock(C1, '2026-11-30'))).toContain('contract_renewal_price_not_due')
      const locked = await lock(C1, '2026-12-01') // E - 90: staff may send the notice early
      expect(locked).toMatchObject({ status: 'locked', locked_on: '2026-12-01', unchanged: false })
      const successor = await one<{ id: string; valid_from: string; valid_to: string | null; source: string; pricing_model: string;
        snapshot_json: Row; price_components_snapshot: Row[]; base_price_components_snapshot: Row[]; customer_id: string }>(
        `select id, valid_from::text, valid_to::text, source, pricing_model, snapshot_json, price_components_snapshot,
           base_price_components_snapshot, customer_id from public.contract_price_snapshots where contract_id = $1 and source = 'contract_renewal_price_v1'`, [C1])
      expect(successor).toMatchObject({ id: locked.successor_snapshot_id, valid_from: E, valid_to: null, pricing_model: 'fixed', customer_id: CUSTOMER_A })
      expect(successor.snapshot_json).toMatchObject({ fixed_price_ore_per_kwh: 99.5, monthly_fee_sek: 39, price_area: 'SE3', vat_rate: 0.25,
        energy_direction: 'consumption', invoice_delivery_method: 'email', renewal_decision_id: locked.id,
        previous_price_snapshot_id: ORIGINAL_C1, effective_on: E })
      expect(successor.base_price_components_snapshot).toEqual([{ source_type: 'fixed', label: 'Fast pris', weight_percent: 100,
        fixed_price_sek_per_kwh: 0.995, price_area: 'SE3' }])
      expect(successor.price_components_snapshot[0]).toMatchObject({ component_code: 'monthly_fee', amount: 39, unit: 'sek_month' })
      const applied = await audits('customer_contract.renewal_price_applied')
      expect(applied).toHaveLength(1)
      expect(applied[0]).toMatchObject({ company_id: A, entity_id: C1 })
      expect(applied[0].old_values).toMatchObject({ price_snapshot_id: ORIGINAL_C1, fixed_price_ore_per_kwh: 89.5 })
      expect(applied[0].new_values).toMatchObject({ price_snapshot_id: locked.successor_snapshot_id, fixed_price_ore_per_kwh: 99.5, effective_on: E })
      // Idempotent: a second lock changes nothing; a locked price cannot be changed.
      expect(await lock(C1, LOCK_ON)).toMatchObject({ id: locked.id, unchanged: true, successor_snapshot_id: locked.successor_snapshot_id })
      expect(await failure(choose({ contract: C1, choice: 'new_prices', price: 120 }))).toContain('contract_renewal_price_locked')
      expect((await q(`select 1 from public.contract_price_snapshots where contract_id = $1 and source = 'contract_renewal_price_v1'`, [C1]))).toHaveLength(1)
      expect(await audits('contract_renewal_price.locked')).toHaveLength(1)
      // The original price version is untouched (valid_to stays open; billing reads the successor from E).
      expect(await one(`select valid_to from public.contract_price_snapshots where id = $1`, [ORIGINAL_C1])).toEqual({ valid_to: null })
    })
  })

  it('without a choice: nothing before the lock day; then the only area product (default_area_product)', async () => {
    await asService(async () => {
      await open(C1, REMINDER_ON)
      expect(await failure(lock(C1, '2026-12-15'))).toContain('contract_renewal_price_not_due')
      const locked = await lock(C1, LOCK_ON)
      expect(locked).toMatchObject({ status: 'locked', choice: 'area_product', decided_by: 'default_area_product', price_option_id: P1,
        product_name: 'Fast pris tills vidare' })
      expect(Number(locked.fixed_price_ore_per_kwh)).toBe(95)
      const snapshot = await one<{ price_components_snapshot: Row[] }>(`select price_components_snapshot from public.contract_price_snapshots where id = $1`,
        [locked.successor_snapshot_id])
      // No monthly fee: the canonical zero invoice fee, so no earlier fee is copied into the successor.
      expect(snapshot.price_components_snapshot).toEqual([{ name: 'Fakturaavgift', component_code: 'invoice_fee', component_type: 'invoice_fee',
        calculation_type: 'per_invoice', unit: 'sek_invoice', status: 'active', amount: 0, metadata: { lifecycle: 'per_invoice' } }])
    })
  })

  it('several area products: blocked (ambiguous) with the blocking task; the configured product is then the default', async () => {
    await asService(async () => {
      const blocked = await lock(C2, LOCK_ON)
      expect(blocked).toMatchObject({ status: 'blocked', blocked_reason: 'area_product_ambiguous', blocking_task_id: TASK, successor_snapshot_id: null })
      expect(await audits('contract_renewal_price.blocked')).toHaveLength(1)
      await lock(C2, '2026-12-17')
      expect(await audits('contract_renewal_price.blocked')).toHaveLength(1) // same reason: not audited again
      await rpc('gridex_update_contract_renewal_price_settings_v1', [A, OWNER_A, P2, 30])
      const locked = await lock(C2, '2026-12-18')
      expect(locked).toMatchObject({ status: 'locked', decided_by: 'default_settings', price_option_id: P2, blocked_reason: null })
      expect(Number(locked.fixed_price_ore_per_kwh)).toBe(110)
    })
  })

  it('no product for the area: blocked (no_default_price) until the company chooses new prices', async () => {
    await asService(async () => {
      expect(await lock(C3, LOCK_ON)).toMatchObject({ status: 'blocked', blocked_reason: 'no_default_price' })
      expect(await work('2026-12-31', A)).toEqual(expect.arrayContaining([expect.objectContaining({ contract_id: C3, decision_status: 'blocked' })]))
      expect(await choose({ contract: C3, choice: 'new_prices', price: 105 })).toMatchObject({ status: 'decided', blocked_reason: null })
      expect(await lock(C3, '2026-12-31')).toMatchObject({ status: 'locked', decided_by: 'company' })
      expect((await work('2027-01-10', A)).some((row) => row.contract_id === C3)).toBe(false)
      expect((await work('2027-01-10', A, true)).find((row) => row.contract_id === C3)).toMatchObject({ decision_status: 'locked' })
    })
  })

  it('never applies a default when the customer notice was already sent without the price', async () => {
    await asService(async () => {
      await notice(C4, '2026-12-05', null)
      expect(await lock(C4, LOCK_ON)).toMatchObject({ status: 'blocked', blocked_reason: 'notice_sent_without_price' })
    })
  })

  it('never changes an invoiced period: an exported underlay or an invoice after the binding end blocks the lock', async () => {
    await asService(async () => {
      await choose({ contract: C5, choice: 'new_prices', price: 99 })
      // Ends are exclusive: an exported underlay ending on the binding end covers only earlier days.
      await db.query(`insert into public.billing_underlays(company_id, contract_id, billing_period_start, billing_period_end, exported_at)
        values ($1, $2, '2027-02-01', $3, now())`, [A, C5, E])
      // A held (never exported) underlay after the binding end does not block: it is billed on the successor.
      await db.query(`insert into public.billing_underlays(company_id, contract_id, billing_period_start, billing_period_end)
        values ($1, $2, $3, '2027-04-01')`, [A, C5, E])
      // Another company's exported underlay for an unrelated contract is not read.
      await db.query(`insert into public.billing_underlays(company_id, contract_id, billing_period_start, billing_period_end, exported_at)
        values ($1, $2, $3, '2027-04-01', now())`, [B, CB, E])
      expect(await lock(C5, LOCK_ON)).toMatchObject({ status: 'locked' })
    })
  })

  it('blocks the lock when an exported underlay or an invoice covers a day on or after the binding end', async () => {
    await asService(async () => {
      await choose({ contract: C5, choice: 'new_prices', price: 99 })
      await db.query(`insert into public.billing_underlays(company_id, contract_id, billing_period_start, billing_period_end, invoice_export_locked_at)
        values ($1, $2, '2027-02-15', '2027-03-15', now())`, [A, C5])
      expect(await lock(C5, LOCK_ON)).toMatchObject({ status: 'blocked', blocked_reason: 'invoiced_after_effective_date', choice: 'new_prices' })
      await db.exec(`delete from public.billing_underlays`)
      await db.query(`insert into public.customer_invoices(company_id, contract_id, period_start, period_end, status)
        values ($1, $2, '2027-03-01', '2027-03-31', 'sent')`, [A, C5])
      expect(await lock(C5, '2026-12-17')).toMatchObject({ status: 'blocked', blocked_reason: 'invoiced_after_effective_date' })
      await db.exec(`update public.customer_invoices set status = 'cancelled'`)
      expect(await lock(C5, '2026-12-18')).toMatchObject({ status: 'locked', choice: 'new_prices' })
    })
  })
})

describe('the customer notice decides whether a price may start to apply', () => {
  it('60 days before the binding end is the last day to choose and lock; after it nothing changes', async () => {
    await asService(async () => {
      await choose({ contract: C1, choice: 'new_prices', price: 99, today: '2026-12-31' })
      expect(await lock(C1, '2026-12-31')).toMatchObject({ status: 'locked' })
      // Chosen in time but not locked in time (the cron did not run): blocked, also after the binding end.
      await choose({ contract: C5, choice: 'new_prices', price: 99 })
      for (const today of ['2027-01-01', '2027-02-09', '2027-03-10']) {
        expect(await lock(C5, today)).toMatchObject({ status: 'blocked', blocked_reason: 'notice_deadline_passed', successor_snapshot_id: null })
        expect(await failure(choose({ contract: C5, choice: 'new_prices', price: 120, today }))).toContain('contract_renewal_price_notice_deadline_passed')
        expect(await failure(choose({ contract: C4, choice: 'area_product', option: P1, today }))).toContain('contract_renewal_price_notice_deadline_passed')
      }
      // The default never applies after the last day either.
      expect(await lock(C4, '2027-01-01')).toMatchObject({ status: 'blocked', blocked_reason: 'notice_deadline_passed', choice: null })
      expect([...await successors(C4), ...await successors(C5)]).toEqual([])
      expect(await audits('customer_contract.renewal_price_applied')).toHaveLength(1)
    })
  })

  it('a notice already sent allows only the price it stated in time', async () => {
    await asService(async () => {
      await notice(C1, '2026-12-05', { price: 99, fee: 39 })
      for (const wrong of [{ price: 98, fee: 39 }, { price: 99 }, { price: 99, fee: 40 }]) {
        expect(await failure(choose({ contract: C1, choice: 'new_prices', ...wrong }))).toContain('contract_renewal_price_notice_sent_without_price')
      }
      await choose({ contract: C1, choice: 'new_prices', price: 99, fee: 39, today: '2027-01-20' })
      const locked = await lock(C1, '2027-01-20')
      expect(locked).toMatchObject({ status: 'locked' })
      expect(await billingCheck(locked.successor_snapshot_id)).toMatchObject({ company_id: A, contract_id: C1, notice_stated: true, notice_sent_on: '2026-12-05' })
      // Sent in time without a price: the default is not applied and nothing can be chosen.
      await notice(C4, '2026-12-05', null, { channel: 'email' })
      expect(await failure(choose({ contract: C4, choice: 'new_prices', price: 99 }))).toContain('contract_renewal_price_notice_sent_without_price')
      // Sent too late with the right price.
      await notice(C5, '2027-01-01', { price: 99 }, { channel: 'email' })
      expect(await failure(choose({ contract: C5, choice: 'new_prices', price: 99 }))).toContain('contract_renewal_price_notice_deadline_passed')
    })
  })

  it('billing: a locked price counts as told only after a notice in time with exactly that price', async () => {
    await asService(async () => {
      await choose({ contract: C1, choice: 'new_prices', price: 99 })
      const { successor_snapshot_id: snapshot } = await lock(C1, LOCK_ON)
      expect(await billingCheck(snapshot)).toMatchObject({ notice_stated: false, notice_status: null })
      for (const [day, price, stated] of [['2027-01-01', 99, false], ['2026-12-20', 98, false], ['2026-12-31', 99, true]] as const) {
        await db.exec('delete from public.contract_renewal_notices')
        await notice(C1, day, { price })
        expect(await billingCheck(snapshot)).toMatchObject({ notice_status: 'sent', notice_stated: stated })
      }
      // Another company gets no answer for this price version, and an unknown version has none.
      expect(await billingCheck(snapshot, B)).toBeNull()
      expect(await billingCheck(ORIGINAL_C1)).toBeNull()
    })
  })

  it("the work list shows the last day and the refusal; another company's notice never counts", async () => {
    await asService(async () => {
      await notice(CB, '2026-12-05', { price: 80 }, { company: B, customer: CUSTOMER_B })
      const row = async (today: string, contract: string, company = A) =>
        (await work(today, company)).find((entry) => entry.contract_id === contract)
      expect(await row('2026-12-31', C1)).toMatchObject({ last_choice_on: '2026-12-31', notice_status: null, notice_block: null })
      expect(await row('2027-01-01', C1)).toMatchObject({ notice_block: 'notice_deadline_passed' })
      expect(await row('2026-12-20', CB, B)).toMatchObject({ notice_status: 'sent', notice_sent_on: '2026-12-05', notice_block: 'notice_sent_without_price' })
      expect(await lock(C1, LOCK_ON)).toMatchObject({ status: 'locked' })
    })
  })
})

describe('integrity and isolation', () => {
  it('only the lock function writes a renewal successor price version', async () => {
    await asService(async () => {
      const message = await failure(db.query(`insert into public.contract_price_snapshots(company_id, contract_id, customer_id, pricing_model,
        snapshot_json, valid_from, source, snapshot_hash) values ($1, $2, $3, 'fixed', '{"fixed_price_ore_per_kwh": 1}', $4,
        'contract_renewal_price_v1', repeat('b', 64))`, [A, C2, CUSTOMER_A, E]))
      expect(message).toContain('contract_renewal_price_snapshot_origin_required')
      await choose({ contract: C2, choice: 'area_product', option: P1 })
      const decision = await one<{ id: string }>(`select id from public.contract_renewal_price_decisions where contract_id = $1`, [C2])
      // Even with a decision, an insert outside the lock transaction is refused.
      await db.query(`update public.contract_renewal_price_decisions set successor_snapshot_id = $1 where id = $2`, [uid(801), decision.id])
      expect(await failure(db.query(`insert into public.contract_price_snapshots(id, company_id, contract_id, customer_id, pricing_model,
        snapshot_json, valid_from, source, snapshot_hash) values ($1, $2, $3, $4, 'fixed', $5, $6, 'contract_renewal_price_v1', repeat('b', 64))`,
      [uid(801), A, C2, CUSTOMER_A, JSON.stringify({ fixed_price_ore_per_kwh: 99, renewal_decision_id: decision.id }), E])))
        .toContain('contract_renewal_price_snapshot_origin_required')
    })
  })

  it('the service role is required for every write; other roles cannot call the functions', async () => {
    expect(await failure(open(C1, REMINDER_ON))).toContain('contract_renewal_price_service_role_required')
    expect(await failure(lock(C1, LOCK_ON))).toContain('contract_renewal_price_service_role_required')
    expect(await failure(choose({ contract: C1, choice: 'new_prices', price: 99 }))).toContain('contract_renewal_price_service_role_required')
    await asUser(OWNER_A, async () => {
      expect(await failure(q(`select public.gridex_lock_contract_renewal_price_v1($1, $2, $3, $4, null, null)`, [A, C1, E, LOCK_ON])))
        .toMatch(/permission denied/)
    })
  })

  it('cancels open decisions whose contract no longer renews; a locked decision is final', async () => {
    await asService(async () => {
      await open(C2, REMINDER_ON)
      await choose({ contract: C1, choice: 'new_prices', price: 99 })
      await lock(C1, LOCK_ON)
      await db.query(`update public.customer_contracts set termination_notice_date = '2026-12-01' where id in ($1, $2)`, [C1, C2])
      expect(await rpc<number>('gridex_cancel_stale_contract_renewal_price_decisions_v1', [LOCK_ON, 100])).toBe(1)
      const statuses = await q<{ contract_id: string; status: string }>(`select contract_id, status from public.contract_renewal_price_decisions order by contract_id`)
      expect(statuses).toEqual([{ contract_id: C1, status: 'locked' }, { contract_id: C2, status: 'cancelled' }])
      expect(await audits('contract_renewal_price.cancelled')).toHaveLength(1)
    })
  })

  it('settings: owner only, a fixed published product of the same company, audited', async () => {
    await asService(async () => {
      expect(await failure(rpc('gridex_update_contract_renewal_price_settings_v1', [A, MEMBER_A, P1, 30]))).toContain('owner_required')
      expect(await failure(rpc('gridex_update_contract_renewal_price_settings_v1', [A, OWNER_B, P1, 30]))).toContain('owner_required')
      for (const option of [PB, P3, P4]) {
        expect(await failure(rpc('gridex_update_contract_renewal_price_settings_v1', [A, OWNER_A, option, 30]))).toContain('price_option_invalid')
      }
      expect(await failure(rpc('gridex_update_contract_renewal_price_settings_v1', [A, OWNER_A, P1, 13]))).toContain('choice_lead_days_invalid')
      expect(await rpc('gridex_update_contract_renewal_price_settings_v1', [A, OWNER_A, P1, 21]))
        .toMatchObject({ renewal_price_option_id: P1, renewal_choice_lead_days: 21, notice_lead_days: 75 })
      expect(await audits('contract_renewal_settings.price_updated')).toHaveLength(1)
    })
  })

  it('RLS: members read only their own company decisions', async () => {
    await asService(async () => {
      await open(C1, REMINDER_ON)
      await open(CB, REMINDER_ON, B)
    })
    await db.exec(`grant select on public.companies, public.company_memberships to authenticated`)
    expect((await asUser(OWNER_A, () => q<{ contract_id: string }>(`select contract_id from public.contract_renewal_price_decisions`)))
      .map((row) => row.contract_id)).toEqual([C1])
    expect((await asUser(OWNER_B, () => q<{ contract_id: string }>(`select contract_id from public.contract_renewal_price_decisions`)))
      .map((row) => row.contract_id)).toEqual([CB])
    expect(await failure(asUser(OWNER_A, () => q(`update public.contract_renewal_price_decisions set status = 'locked'`)))).toMatch(/permission denied/)
  })
})
