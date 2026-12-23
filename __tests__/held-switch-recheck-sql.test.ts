// Held switches that shall be checked again, and the review task when the grid
// owner withdraws the previous customer's supply end after the new customer's
// start is confirmed (20261231990500). Complete database schema, every call made
// as service_role. Synthetic data only.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CLOSURE_OBJECT, closureFixture } from './helpers/closureWireFixtures'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATIONS = ['20261231990100_facility_takeover_after_previous_customer.sql', '20261231990200_facility_takeover_registration_paths.sql',
  '20261231990300_facility_takeover_before_confirmed_end.sql', '20261231990400_stored_values_follow_new_supply.sql',
  '20261231990500_held_switch_recheck_and_withdrawn_supply_end.sql']
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), OLD = id(11), NEW = id(12), SITE = id(21), POINT = id(31), OLD_PERIOD = id(41), NEW_PERIOD = id(42), MESSAGE = id(51), REQUEST = id(61)
const FACILITY = '735999100000000010'
type Row = Record<string, unknown>
let db: PGlite

const rows = async <T = Row>(sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
/** Seeds rows that other parts of the system have stored earlier. */
const stored = (sql: string) => db.exec(`reset role; set local session_replication_role = replica; ${sql}; set local session_replication_role = origin; set local role service_role`)

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`set check_function_bodies = on;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'e035_process_after_write' on conflict do nothing;
    -- As on the platform; the retention guards need catalogues that the schema export does not hold.
    set row_security = on; alter role service_role bypassrls;
    do $$ declare t record; begin
      for t in select g.tgrelid::regclass as tab, g.tgname from pg_trigger g join pg_proc p on p.oid = g.tgfoid join pg_class c on c.oid = g.tgrelid
        where not g.tgisinternal and c.relkind = 'r' and p.pronamespace = 'gridex_ediel_retention'::regnamespace
      loop execute format('alter table %s disable trigger %I', t.tab, t.tgname); end loop; end $$;`)
  for (const file of MIGRATIONS) await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
}, 300_000)
beforeEach(async () => {
  await db.exec('begin')
  await stored(`insert into public.companies(id, name, status) values ('${A}', 'Synt A', 'active'), ('${B}', 'Synt B', 'active');
    insert into public.customers(id, company_id, customer_type, full_name, status, personal_number) values ('${OLD}', '${A}', 'private', 'Tidigare Kund', 'active', 'CUSTOMER-1'), ('${NEW}', '${A}', 'private', 'Ny Kund', 'active', 'CUSTOMER-2');
    insert into public.customer_sites(id, company_id, customer_id, site_name, facility_id, status) values ('${SITE}', '${A}', '${NEW}', 'Nya', '${FACILITY}', 'active');
    insert into public.metering_points(id, company_id, customer_id, site_id, customer_site_id, meter_point_id, metering_point_id, site_facility_id, status) values ('${POINT}', '${A}', '${NEW}', '${SITE}', '${SITE}', '${FACILITY}', '${FACILITY}', '${FACILITY}', 'active');
    insert into public.customer_supply_periods(id, company_id, customer_id, metering_point_id, start_date, end_date, actual_end_date, status) values
      ('${OLD_PERIOD}', '${A}', '${OLD}', '${POINT}', '${day(-90)}', '${day(9)}', '${day(9)}', 'ending'), ('${NEW_PERIOD}', '${A}', '${NEW}', '${POINT}', '${day(10)}', null, null, 'confirmed_by_grid_owner')`)
})
afterEach(async () => { await db.exec('rollback; reset role') })

it('only the service may call the functions', async () => {
  expect(await rows(`select r.rolname as role, p.proname as name from pg_proc p cross join pg_roles r
    where p.proname in ('gridex_list_held_supplier_switches_v1', 'gridex_open_withdrawn_supply_end_reviews_v1') and r.rolname in ('anon', 'authenticated', 'service_role')
      and has_function_privilege(r.rolname, p.oid, 'execute') order by 2`)).toEqual([
    { role: 'service_role', name: 'gridex_list_held_supplier_switches_v1' }, { role: 'service_role', name: 'gridex_open_withdrawn_supply_end_reviews_v1' }])
})

describe('held switches', () => {
  const list = async () => (await rows('select * from public.gridex_list_held_supplier_switches_v1()'))
  const request = async (columns: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = { id: REQUEST, company_id: A, customer_id: NEW, site_id: SITE, metering_point_id: POINT, incoming_supplier_name: 'Bolag A', request_type: 'switch', status: 'manual_followup_required', lifecycle_blocked: true,
      lifecycle_block_source: 'power_of_attorney_missing', paused_at: day(-1), updated_at: day(-1), ...columns }
    const value = (v: unknown) => v === null ? 'null' : `'${String(v)}'`
    await stored(`insert into public.supplier_switch_requests(${Object.keys(row).join(', ')}) values (${Object.values(row).map(value).join(', ')})`)
  }
  const job = (status: string) => stored(`insert into public.customer_operation_jobs(company_id, customer_id, customer_site_id, job_type, status, idempotency_key) values ('${A}', '${NEW}', '${SITE}', 'start_supplier_switch', '${status}', 'k-${status}')`)
  const free = { lifecycle_blocked: false, lifecycle_block_source: null, paused_at: null, status: 'queued' }

  it('lists a switch that an automatic reason holds, within its company', async () => {
    await request()
    expect(await list()).toEqual([{ request_id: REQUEST, company_id: A, customer_id: NEW, site_id: SITE }])
  })
  it('lists an unsent switch whose job was left for review', async () => {
    await request(free); await job('needs_review')
    expect(await list()).toHaveLength(1)
  })
  it.each<[string, Record<string, unknown>, string | null]>([
    ['held by a customer case', { lifecycle_block_source: 'customer_case', lifecycle_block_id: id(99) }, null],
    ['held by a withdrawal decision', { lifecycle_block_source: 'customer_lifecycle_decision' }, null],
    ['already sent', { submitted_at: day(-1) }, null],
    ['refused by the grid owner', { status: 'failed' }, null],
    ['checked within the last hours', { updated_at: new Date().toISOString() }, null],
    ['queued by staff without a job', free, null],
    ['in the queue', free, 'queued'],
    ['being worked on', {}, 'running'],
  ])('does not list a switch %s', async (_name, columns, status) => {
    await request(columns)
    if (status) await job(status)
    expect(await list()).toEqual([])
  })
  it('does not list a switch of an inactive company', async () => {
    await request(); await stored(`update public.companies set status = 'suspended' where id = '${A}'`)
    expect(await list()).toEqual([])
  })
})

describe('the previous end is withdrawn after the new start is confirmed', () => {
  const sweep = async () => (await rows<{ r: Row }>('select public.gridex_open_withdrawn_supply_end_reviews_v1() as r'))[0].r
  const tasks = () => rows(`select * from public.customer_operation_tasks where task_type = 'facility_takeover_review'`)
  const receive = async (options: { reason?: string; minute?: string; company?: string; identity?: string; message?: string } = {}) => {
    const wire = closureFixture({ reason: options.reason ?? 'Z24', minute: options.minute ?? `${day(10).replaceAll('-', '')}0000` }).wire
      .replaceAll(CLOSURE_OBJECT, FACILITY).replace('CUSTOMER-1', options.identity ?? 'CUSTOMER-1')
    await stored(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, raw_payload) values ('${options.message ?? MESSAGE}', '${options.company ?? A}', 'inbound', 'PRODAT', 'Z05', '${wire.replaceAll("'", "''")}')`)
  }
  const periods = () => rows('select id, status, start_date, end_date from public.customer_supply_periods order by id')

  it('opens one task on the new customer and leaves both supplies as they are', async () => {
    const before = await periods()
    await receive()
    expect(await sweep()).toEqual({ opened: 1, closed: 0 })
    expect(await sweep()).toEqual({ opened: 0, closed: 0 })
    expect(await tasks()).toMatchObject([{ company_id: A, customer_id: NEW, site_id: SITE, status: 'open', priority: 'high',
      metadata: { reason: 'previous_end_withdrawn', source_message_id: MESSAGE, supply_period_id: NEW_PERIOD, previous_customer_id: OLD } }])
    expect(String((await tasks())[0].description)).toMatch(/Kontakta nätägaren/)
    expect(await periods()).toEqual(before)
  })
  it('opens a task when the end is moved into the new supply', async () => {
    await receive({ reason: 'Z22', minute: `${day(20).replaceAll('-', '')}0000` })
    expect(await sweep()).toMatchObject({ opened: 1 })
  })
  it.each<[string, Parameters<typeof receive>[0]]>([
    ['an end before the new start', { reason: 'Z22' }],
    ['the new customer\'s own supply', { identity: 'CUSTOMER-2' }],
    ['another company', { company: B }],
  ])('opens nothing for a message about %s', async (_name, options) => {
    await receive(options)
    expect(await sweep()).toEqual({ opened: 0, closed: 0 })
    expect(await tasks()).toEqual([])
  })
  it('opens nothing when the message is registered or the new start is not confirmed', async () => {
    await receive()
    await stored(`update public.customer_supply_periods set source_end_message_id = '${MESSAGE}' where id = '${OLD_PERIOD}'`)
    expect(await sweep()).toMatchObject({ opened: 0 })
    await stored(`update public.customer_supply_periods set source_end_message_id = null where id = '${OLD_PERIOD}'; update public.customer_supply_periods set status = 'cancelled' where id = '${NEW_PERIOD}'`)
    expect(await sweep()).toMatchObject({ opened: 0 })
  })
  it('closes the task by itself when the new supply no longer applies', async () => {
    await receive(); await sweep()
    await stored(`update public.customer_supply_periods set status = 'cancelled' where id = '${NEW_PERIOD}'`)
    expect(await sweep()).toEqual({ opened: 0, closed: 1 })
    expect(await tasks()).toMatchObject([{ status: 'done' }])
  })
})
