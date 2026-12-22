// A new customer at a facility where the company has had a previous customer
// (20261224990100–20261224990400), on the complete database schema and with every
// call made as service_role, as the application does. Synthetic data only.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATIONS = ['20261224990100_facility_takeover_after_previous_customer.sql', '20261224990200_facility_takeover_registration_paths.sql',
  '20261224990300_facility_takeover_before_confirmed_end.sql', '20261224990400_stored_values_follow_new_supply.sql']
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), OLD = id(11), OTHER = id(12), OLD_SITE = id(21), POINT = id(31), PERIOD = id(41), OLD_CONTRACT = id(51), OWNER = id(61), ACTOR = id(71)
const FACILITY = '735999100000000010'
type Row = Record<string, unknown>
let db: PGlite

const rows = async <T = Row>(sql: string, values: unknown[] = []) => (await db.query<T>(sql, values)).rows
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
const stockholmStart = `($1::date)::timestamp at time zone 'Europe/Stockholm'`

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
  await db.exec(`begin;
    select set_config('request.jwt.claims', '{"role":"service_role"}', true);
    set local session_replication_role = replica;
    insert into public.companies(id, name, status) values ('${A}', 'Synt A', 'active'), ('${B}', 'Synt B', 'active');
    insert into public.customers(id, company_id, customer_type, full_name, status) values ('${OLD}', '${A}', 'private', 'Tidigare Kund', 'active'), ('${OTHER}', '${A}', 'private', 'Tredje Kund', 'active');
    insert into public.customer_sites(id, company_id, customer_id, site_name, facility_id, status, grid_owner_id, grid_area_code) values ('${OLD_SITE}', '${A}', '${OLD}', 'Gamla', '${FACILITY}', 'active', null, 'STH');
    insert into public.metering_points(id, company_id, customer_id, site_id, customer_site_id, meter_point_id, metering_point_id, site_facility_id, status, estimated_annual_consumption_kwh, customer_number, metadata)
      values ('${POINT}', '${A}', '${OLD}', '${OLD_SITE}', '${OLD_SITE}', '${FACILITY}', '${FACILITY}', '${FACILITY}', 'active', 9999, 'K-GAMMAL', '{"note":"tidigare kundens"}');
    insert into public.customer_contracts(id, company_id, customer_id, site_id, customer_site_id, metering_point_id, contract_name, contract_type, status, starts_at)
      values ('${OLD_CONTRACT}', '${A}', '${OLD}', '${OLD_SITE}', '${OLD_SITE}', '${POINT}', 'Rörligt', 'variable_monthly', 'active', '${day(-90)}');
    insert into public.customer_supply_periods(id, company_id, customer_id, metering_point_id, contract_id, customer_contract_id, start_date, actual_start_date, market_start_at, status)
      values ('${PERIOD}', '${A}', '${OLD}', '${POINT}', '${OLD_CONTRACT}', '${OLD_CONTRACT}', '${day(-90)}', '${day(-90)}', '${day(-90)}'::timestamp at time zone 'Europe/Stockholm', 'active');
    set local session_replication_role = origin;
    set local role service_role;`)
})
afterEach(async () => { await db.exec('rollback; reset role') })

const endSupply = (last = day(-2)) => rows(`update public.customer_supply_periods set status = 'ended', end_date = $1::date, actual_end_date = $1::date,
  market_end_at = ($1::date + 1)::timestamp at time zone 'Europe/Stockholm' where id = $2`, [last, PERIOD])

let serial = 0
/** The command of staff, import, partner and the public contract page. The website adds only its quote before the same core function. */
async function register(channel = 'admin', extra: { facility?: string | null; point?: string | null; company?: string; moveIn?: string | null } = {}): Promise<{ customer: string; site: string }> {
  serial += 1
  const facility = extra.facility === undefined ? FACILITY : extra.facility
  const point = extra.point === undefined ? facility : extra.point
  const [{ r }] = await rows<{ r: Row }>('select public.canonical_onboard_customer_graph($1::jsonb) as r', [JSON.stringify({
    company_id: extra.company ?? A, channel, idempotency_key: `${channel}:${serial}`, matching_policy: 'create_only', actor_type: 'system',
    customer: { customer_type: 'private', status: 'draft', first_name: 'Ny', last_name: `Boende ${serial}`, full_name: `Ny Boende ${serial}`, email: `ny${serial}@example.test`, source: 'test' },
    site: { site_name: 'Nya', facility_id: facility, site_type: 'consumption', status: 'draft', move_in_date: extra.moveIn === undefined ? day(10) : extra.moveIn },
    metering_point: point ? { meter_point_id: point, metering_point_id: point, status: 'draft' } : null,
  })])
  expect(r.ok).toBe(true)
  return { customer: String(r.customer_id), site: String(r.site_id) }
}
const site = async (siteId: string) => (await rows('select * from public.customer_sites where id = $1', [siteId]))[0]
const reviews = (siteId: string) => rows(`select * from public.customer_operation_tasks where site_id = $1 and task_type = 'facility_takeover_review'`, [siteId])
const move = async (to: { customer: string; site: string }, from = day(10)) => (await rows<{ r: Row }>(
  'select public.gridex_transfer_metering_point_customer_v1($1, $2, $3, $4, $5) as r', [A, POINT, to.customer, to.site, from]))[0].r

describe('the previous supply has ended', () => {
  it.each(['admin', 'import', 'api', 'external_contract'])('%s: the new customer is registered with the anläggnings-ID', async (channel) => {
    await endSupply()
    const created = await register(channel)
    expect(await site(created.site)).toMatchObject({ facility_id: FACILITY, claimed_facility_id: null })
    expect(await site(OLD_SITE)).toMatchObject({ facility_id: null, former_facility_id: FACILITY, customer_id: OLD })
    expect(await reviews(created.site)).toEqual([])
    // A single live row per anläggnings-ID: lookups that expect one row keep finding the right customer.
    expect(await rows('select customer_id from public.customer_sites where company_id = $1 and normalized_facility_id = $2', [A, FACILITY])).toEqual([{ customer_id: created.customer }])
    expect(await move(created)).toMatchObject({ transferred: true, previousCustomerId: OLD })
  })

  it('nothing of the previous customer follows the metering point', async () => {
    await endSupply()
    const created = await register()
    await move(created)
    expect((await rows('select * from public.metering_points where id = $1', [POINT]))[0]).toMatchObject({
      customer_id: created.customer, site_id: created.site, customer_site_id: created.site, estimated_annual_consumption_kwh: null, customer_number: null, metadata: {},
    })
  })

  it('a former customer without supply or contract does not block', async () => {
    await db.exec(`reset role; set local session_replication_role = replica; delete from public.customer_supply_periods where id = '${PERIOD}'; delete from public.customer_contracts where id = '${OLD_CONTRACT}';
      update public.customers set status = 'inactive' where id = '${OLD}'; set local session_replication_role = origin; set local role service_role`)
    expect(await site((await register()).site)).toMatchObject({ facility_id: FACILITY })
  })

  it('an anläggnings-ID that arrives later from the grid owner is taken over with its metering point', async () => {
    await endSupply()
    const created = await register('external_contract', { facility: null })
    const request = await askGridOwner(created)
    expect(await answer(request)).toMatchObject({ ok: true, facilityId: FACILITY })
    expect(await site(created.site)).toMatchObject({ facility_id: FACILITY, claimed_facility_id: null })
    expect((await rows('select customer_id, customer_site_id from public.metering_points where id = $1', [POINT]))[0]).toEqual({ customer_id: created.customer, customer_site_id: created.site })
  })
})

describe('the other customer still has a supply', () => {
  it('registers the new customer, opens one review task and changes nothing for the other customer', async () => {
    const created = await register('external_contract')
    expect(await site(created.site)).toMatchObject({ facility_id: null, claimed_facility_id: FACILITY })
    const [task, ...more] = await reviews(created.site)
    expect(more).toEqual([])
    expect(task).toMatchObject({ status: 'open', priority: 'high', customer_id: created.customer, metadata: { reason: 'supply', previous_customer_id: OLD, previous_site_id: OLD_SITE, facility_id: FACILITY } })
    expect(task.description).toMatch(/flyttar in eller tar över.*registrera utflytt eller avslut på den andra kunden/)
    expect(await site(OLD_SITE)).toMatchObject({ facility_id: FACILITY, status: 'active' })
    expect((await rows('select customer_id from public.metering_points where id = $1', [POINT]))[0]).toEqual({ customer_id: OLD })
    expect((await rows('select status, end_date from public.customer_supply_periods where id = $1', [PERIOD]))[0]).toEqual({ status: 'active', end_date: null })
    await expect(move(created)).rejects.toThrow('previous_supply_period_not_ended')
  })

  it('the registration continues by itself when that supply ends', async () => {
    const created = await register('api')
    const job = (await rows<{ id: string }>(`insert into public.customer_operation_jobs(company_id, customer_id, customer_site_id, job_type, status, idempotency_key, result, attempts, run_after)
      values ($1, $2, $3, 'start_supplier_switch', 'queued', 'k', '{"reason_code":"facility_waiting_for_previous_customer"}', 0, now() + interval '6 hours') returning id`, [A, created.customer, created.site]))[0].id
    await endSupply()
    expect(await site(created.site)).toMatchObject({ facility_id: FACILITY, claimed_facility_id: null })
    expect(await site(OLD_SITE)).toMatchObject({ facility_id: null, former_facility_id: FACILITY })
    expect(await reviews(created.site)).toMatchObject([{ status: 'done' }])
    expect((await rows('select status, run_after <= clock_timestamp() as due from public.customer_operation_jobs where id = $1', [job]))[0]).toEqual({ status: 'queued', due: true })
  })

  it('two waiting registrations: the first one gets the facility, the second one keeps waiting', async () => {
    const first = await register(), second = await register()
    await db.query(`update public.customer_sites set created_at = now() - interval '1 day' where id = $1`, [first.site])
    await endSupply()
    expect(await site(first.site)).toMatchObject({ facility_id: FACILITY })
    expect(await site(second.site)).toMatchObject({ facility_id: null, claimed_facility_id: FACILITY })
  })

  it('a grid owner answer is stored and waits', async () => {
    const created = await register('external_contract', { facility: null })
    expect(await answer(await askGridOwner(created))).toMatchObject({ ok: true })
    expect(await site(created.site)).toMatchObject({ facility_id: null, claimed_facility_id: FACILITY })
    expect(await reviews(created.site)).toHaveLength(1)
    expect((await rows('select customer_id from public.metering_points where id = $1', [POINT]))[0]).toEqual({ customer_id: OLD })
  })

  it('an unfinished registration is not taken over', async () => {
    await endSupply()
    await db.exec(`reset role; set local session_replication_role = replica;
      insert into public.customer_contracts(id, company_id, customer_id, site_id, customer_site_id, contract_name, contract_type, status, starts_at)
        values ('${id(52)}', '${A}', '${OLD}', '${OLD_SITE}', '${OLD_SITE}', 'Nytt', 'variable_monthly', 'pending_signature', '${day(3)}');
      set local session_replication_role = origin; set local role service_role`)
    const created = await register()
    expect(await site(created.site)).toMatchObject({ claimed_facility_id: FACILITY })
    expect(await reviews(created.site)).toMatchObject([{ metadata: { reason: 'registration' } }])
  })

  it('correcting a wrong anläggnings-ID closes the review task', async () => {
    const created = await register()
    await db.query('update public.customer_sites set facility_id = $1 where id = $2', ['735999100000000027', created.site])
    expect(await site(created.site)).toMatchObject({ facility_id: '735999100000000027', claimed_facility_id: null })
    expect(await reviews(created.site)).toMatchObject([{ status: 'done' }])
  })

  it('another company with the same anläggnings-ID is never affected', async () => {
    const created = await register('external_contract', { company: B })
    expect(await site(created.site)).toMatchObject({ company_id: B, facility_id: FACILITY })
    expect(await site(OLD_SITE)).toMatchObject({ facility_id: FACILITY })
  })
})

describe('after the takeover', () => {
  let created: { customer: string; site: string }
  beforeEach(async () => {
    await endSupply()
    created = await register()
    await move(created)
    await db.query(`insert into public.customer_supply_periods(company_id, customer_id, metering_point_id, start_date, actual_start_date, market_start_at, status)
      values ($2, $3, $4, $1::date, $1::date, ${stockholmStart}, 'active')`, [day(-1), A, created.customer, POINT])
  })

  const value = async (offset: number, key: string) => rows(`select public.gridex_ingest_metering_value_atomic(jsonb_build_object('company_id', $2::uuid, 'customer_id', $3::uuid, 'site_id', $4::uuid,
      'customer_site_id', $4::uuid, 'metering_point_id', $5::uuid, 'canonical_dedupe_key', $6::text, 'value_kwh', 1, 'read_at', now(), 'facility_id', $7::text,
      'period_start', ${stockholmStart} + interval '1 hour', 'period_end', ${stockholmStart} + interval '2 hours'))`, [day(offset), A, created.customer, created.site, POINT, key, FACILITY])

  it('late values of the ended supply belong to the previous customer and its site, new values to the new one', async () => {
    await value(-5, 'late')
    await value(-1, 'new')
    expect(await rows('select customer_id, site_id, canonical_dedupe_key as key from public.metering_values where company_id = $1 order by canonical_dedupe_key', [A])).toEqual([
      { customer_id: OLD, site_id: OLD_SITE, key: 'late' }, { customer_id: created.customer, site_id: created.site, key: 'new' }])
  })

  it('the final invoice of the previous customer can still be made, and not one on the point for a third customer', async () => {
    const underlay = (customer: string, siteId: string | null) => db.query(`insert into public.billing_underlays(company_id, customer_id, site_id, customer_site_id, metering_point_id, underlay_year, underlay_month, status)
      values ($1, $2, $3, $3, $4, 2026, 11, 'pending')`, [A, customer, siteId, POINT])
    await underlay(OLD, OLD_SITE)
    await expect(underlay(OTHER, null)).rejects.toThrow('customer_chain_metering_point_mismatch')
  })

  it('each customer reads only the own supply in the portal', async () => {
    const authority = async (customer: string, siteId: string) => (await rows<{ r: { points: Row[]; periods: Row[] } }>(
      'select public.gridex_portal_consumption_authority_v1($1, $2, array[$3]::uuid[]) as r', [A, customer, siteId]))[0].r
    const former = await authority(OLD, OLD_SITE), current = await authority(created.customer, created.site)
    expect(former.periods.map((row) => row.customer_id)).toEqual([OLD])
    expect(former.points).toMatchObject([{ id: POINT, customer_id: OLD, customer_site_id: OLD_SITE }])
    expect(current.periods.map((row) => row.customer_id)).toEqual([created.customer])
    expect(current.points).toMatchObject([{ id: POINT, customer_id: created.customer, customer_site_id: created.site }])
  })

  it('the previous supply can never be opened again beside the new one', async () => {
    await expect(db.query(`update public.customer_supply_periods set status = 'active', end_date = null, actual_end_date = null, market_end_at = null where id = $1`, [PERIOD]))
      .rejects.toThrow('supply_period_overlaps_other_customer')
  })
})

describe('the other customer has a confirmed end that has not come yet', () => {
  /** The grid owner has confirmed the end: the supply runs until then. */
  const confirmEnd = (last: string) => rows(`update public.customer_supply_periods set status = 'ending', end_date = $1::date, market_end_at = ($1::date + 1)::timestamp at time zone 'Europe/Stockholm' where id = $2`, [last, PERIOD])
  const endFallsAway = () => rows(`update public.customer_supply_periods set status = 'active', end_date = null, actual_end_date = null, market_end_at = null where id = $1`, [PERIOD])
  const pointRow = async () => (await rows('select * from public.metering_points where id = $1', [POINT]))[0]
  const value = async (offset: number, key: string) => rows(`select public.gridex_ingest_metering_value_atomic(jsonb_build_object('company_id', $2::uuid, 'customer_id', $3::uuid, 'metering_point_id', $4::uuid,
      'canonical_dedupe_key', $5::text, 'value_kwh', 1, 'read_at', now(), 'facility_id', $6::text, 'period_start', ${stockholmStart} + interval '1 hour', 'period_end', ${stockholmStart} + interval '2 hours'))`, [day(offset), A, String((await pointRow()).customer_id), POINT, key, FACILITY])
  const floor = async (customer: string) => (await rows<{ r: Row }>('select public.gridex_supply_start_after_other_customer_v1($1, $2, $3) as r', [A, customer, POINT]))[0].r
  /** A switch that is created for the new customer, before or after it was sent. */
  const createSwitch = async (to: { customer: string; site: string }, start: string, sent = false) => {
    await db.exec(`reset role; set local session_replication_role = replica;
      insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, customer_site_id, metering_point_id, request_type, status, requested_start_date, submitted_at, lifecycle_blocked, incoming_supplier_name)
        values ('${id(91)}', '${A}', '${to.customer}', '${to.site}', '${to.site}', '${POINT}', 'move_in', '${sent ? 'submitted' : 'queued'}', '${start}', ${sent ? 'now()' : 'null'}, false, 'Synt A');
      set local session_replication_role = origin; set local role service_role`)
  }
  const switchRow = async () => (await rows('select * from public.supplier_switch_requests where id = $1', [id(91)]))[0]

  it('the new customer that moves in after the end gets the facility at once, so that the notice can be sent in advance', async () => {
    await confirmEnd(day(5))
    const created = await register()
    expect(await site(created.site)).toMatchObject({ facility_id: FACILITY, claimed_facility_id: null })
    expect(await reviews(created.site)).toEqual([])
    expect(await move(created)).toMatchObject({ transferred: true, previousCustomerId: OLD, effectiveDate: day(6) })
    expect(await floor(created.customer)).toEqual({ open: false, earliestStartDate: day(6) })
  })

  it('the end can also be recorded as ended on a coming day', async () => {
    await endSupply(day(5))
    expect(await site((await register()).site)).toMatchObject({ facility_id: FACILITY })
  })

  it('without a move-in day the facility is given and the earliest start is the day after the end', async () => {
    await confirmEnd(day(5))
    const created = await register('external_contract', { moveIn: null })
    expect(await site(created.site)).toMatchObject({ facility_id: FACILITY })
    expect(await floor(created.customer)).toMatchObject({ earliestStartDate: day(6) })
  })

  it('a waiting registration continues as soon as the end is confirmed', async () => {
    const created = await register()
    expect(await site(created.site)).toMatchObject({ claimed_facility_id: FACILITY })
    await confirmEnd(day(5))
    expect(await site(created.site)).toMatchObject({ facility_id: FACILITY, claimed_facility_id: null })
    expect(await reviews(created.site)).toMatchObject([{ status: 'done' }])
  })

  it('a move-in on or before the last day waits and says which days collide', async () => {
    await confirmEnd(day(10))
    const created = await register()
    expect(await site(created.site)).toMatchObject({ facility_id: null, claimed_facility_id: FACILITY })
    const [task] = await reviews(created.site)
    expect(task.description).toContain(`till och med ${day(10)}`)
    expect(task.description).toContain(`inflyttning ${day(10)}`)
    await expect(move(created)).rejects.toThrow('previous_supply_period_not_ended')
  })

  it('a planned end that the grid owner has not confirmed is still a supply', async () => {
    await db.query(`update public.customer_supply_periods set end_date = $1::date where id = $2`, [day(5), PERIOD])
    expect(await site((await register()).site)).toMatchObject({ facility_id: null, claimed_facility_id: FACILITY })
  })

  it('the supply that is still running keeps its values, its portal and its contract', async () => {
    await confirmEnd(day(5))
    const created = await register()
    await move(created)
    await value(-1, 'still-old')
    await db.query(`insert into public.customer_supply_periods(company_id, customer_id, metering_point_id, start_date, status) values ($1, $2, $3, $4, 'confirmed_by_grid_owner')`, [A, created.customer, POINT, day(10)])
    await value(4, 'still-old-later')
    await value(10, 'new')
    expect(await rows('select customer_id, site_id, canonical_dedupe_key as key from public.metering_values where company_id = $1 order by canonical_dedupe_key', [A])).toEqual([
      { customer_id: created.customer, site_id: created.site, key: 'new' }, { customer_id: OLD, site_id: OLD_SITE, key: 'still-old' }, { customer_id: OLD, site_id: OLD_SITE, key: 'still-old-later' }])
    const former = (await rows<{ r: { points: Row[]; periods: Row[] } }>('select public.gridex_portal_consumption_authority_v1($1, $2, array[$3]::uuid[]) as r', [A, OLD, OLD_SITE]))[0].r
    expect(former.periods).toMatchObject([{ customer_id: OLD }])
    expect(former.points).toMatchObject([{ id: POINT, customer_id: OLD, customer_site_id: OLD_SITE }])
    // The day comes: nothing changes for either customer.
    await endSupply(day(5))
    expect(await site(created.site)).toMatchObject({ facility_id: FACILITY })
    expect(await pointRow()).toMatchObject({ customer_id: created.customer })
  })

  it('the new supply can never start before the end', async () => {
    await confirmEnd(day(5))
    const created = await register()
    await move(created)
    await expect(db.query(`insert into public.customer_supply_periods(company_id, customer_id, metering_point_id, start_date, status) values ($1, $2, $3, $4, 'confirmed_by_grid_owner')`, [A, created.customer, POINT, day(5)]))
      .rejects.toThrow('supply_period_overlaps_other_customer')
  })

  it.each([['falls away', null], ['is moved to the move-in day', 10]] as const)('when the end %s the facility goes back, the switch stops and a review task opens', async (_name, last) => {
    await confirmEnd(day(5))
    const created = await register()
    await move(created)
    await createSwitch(created, day(10))
    const job = (await rows<{ id: string }>(`insert into public.customer_operation_jobs(company_id, customer_id, customer_site_id, job_type, status, idempotency_key, completed_at)
      values ($1, $2, $3, 'start_supplier_switch', 'completed', 'k', now()) returning id`, [A, created.customer, created.site]))[0].id
    await (last === null ? endFallsAway() : confirmEnd(day(last)))

    expect(await site(OLD_SITE)).toMatchObject({ facility_id: FACILITY, former_facility_id: null, claimed_facility_id: null })
    expect(await pointRow()).toMatchObject({ customer_id: OLD, site_id: OLD_SITE, customer_site_id: OLD_SITE, status: 'active', estimated_annual_consumption_kwh: '9999', customer_number: 'K-GAMMAL', metadata: { note: 'tidigare kundens' } })
    expect(await site(created.site)).toMatchObject({ facility_id: null, claimed_facility_id: FACILITY })
    const open = (await reviews(created.site)).filter((task) => task.status === 'open')
    expect(open).toHaveLength(1)
    expect(open[0].description).not.toMatch(/redan skickad/)
    expect(await switchRow()).toMatchObject({ lifecycle_blocked: true, lifecycle_block_source: 'facility_waiting_for_previous_customer', pause_reason: expect.not.stringMatching(/kund/) })
    expect((await rows('select status, result from public.customer_operation_jobs where id = $1', [job]))[0]).toMatchObject({ status: 'queued', result: { reason_code: 'facility_waiting_for_previous_customer' } })
    await db.exec('savepoint start')
    await expect(db.query(`insert into public.customer_supply_periods(company_id, customer_id, metering_point_id, start_date, status) values ($1, $2, $3, $4, 'confirmed_by_grid_owner')`, [A, created.customer, POINT, day(10)])).rejects.toThrow()
    await db.exec('rollback to savepoint start')

    // A new confirmed end before the move-in: the registration continues by itself.
    await confirmEnd(day(7))
    expect(await site(created.site)).toMatchObject({ facility_id: FACILITY, claimed_facility_id: null })
    expect((await rows('select run_after <= clock_timestamp() as due from public.customer_operation_jobs where id = $1', [job]))[0]).toEqual({ due: true })
    expect(await switchRow()).toMatchObject({ lifecycle_blocked: false, lifecycle_block_source: null, paused_at: null })
  })

  it('a notice that is already sent is stopped here and staff are told to withdraw it', async () => {
    await confirmEnd(day(5))
    const created = await register()
    await move(created)
    await createSwitch(created, day(10), true)
    await endFallsAway()
    expect(await switchRow()).toMatchObject({ status: 'submitted', lifecycle_blocked: true })
    expect((await reviews(created.site)).at(-1)).toMatchObject({ status: 'open', description: expect.stringMatching(/redan skickad/) })
  })

  it('a later correction of a supply that has already ended never takes the facility back', async () => {
    const created = await register('admin', { moveIn: day(-20) })
    await endSupply()
    await move(created)
    await db.query(`update public.customer_supply_periods set status = 'ended', actual_end_date = $1::date, end_date = $1::date where id = $2`, [day(-3), PERIOD])
    expect(await site(created.site)).toMatchObject({ facility_id: FACILITY })
    expect(await pointRow()).toMatchObject({ customer_id: created.customer })
  })

  it('an end that is moved but still lies before the new start changes nothing', async () => {
    await confirmEnd(day(5))
    const created = await register()
    await move(created)
    await createSwitch(created, day(10))
    await confirmEnd(day(8))
    expect(await site(created.site)).toMatchObject({ facility_id: FACILITY })
    expect(await switchRow()).toMatchObject({ lifecycle_blocked: false })
    expect(await reviews(created.site)).toEqual([])
  })
})

describe('the control review', () => {
  it('an ended supply without its contract does not hide a contract that is still active', async () => {
    await db.query('update public.customer_supply_periods set contract_id = null, customer_contract_id = null where id = $1', [PERIOD])
    await endSupply()
    expect((await rows<{ r: Row }>('select public.gridex_facility_holder_v1($1, $2, $3) as r', [A, null, FACILITY]))[0].r).toMatchObject({ status: 'registration', customerId: OLD })
  })

  it('values stored before the takeover follow the new supply when it covers their day, never an invoiced one', async () => {
    const stored = (offset: number, key: string) => rows(`select public.gridex_ingest_metering_value_atomic(jsonb_build_object('company_id', $2::uuid, 'customer_id', $3::uuid, 'site_id', $4::uuid,
      'customer_site_id', $4::uuid, 'metering_point_id', $5::uuid, 'canonical_dedupe_key', $6::text, 'value_kwh', 1, 'read_at', now(), 'facility_id', $7::text,
      'period_start', ${stockholmStart} + interval '1 hour', 'period_end', ${stockholmStart} + interval '2 hours'))`, [day(offset), A, OLD, OLD_SITE, POINT, key, FACILITY])
    await endSupply(day(-10))
    await stored(-12, 'a-old'); await stored(-9, 'b-gap'); await stored(-5, 'c-covered'); await stored(-4, 'd-invoiced'); await stored(-3, 'e-underlay')
    const [underlay] = await rows<{ id: string }>(`insert into public.billing_underlays(company_id, customer_id, site_id, customer_site_id, metering_point_id, underlay_year, underlay_month, status) values ($1, $2, $3, $3, $4, 2026, 11, 'validated') returning id`, [A, OLD, OLD_SITE, POINT])
    await db.exec(`reset role; set local session_replication_role = replica;
      update public.normalized_metering_values set billing_status = 'invoiced' where canonical_dedupe_key = 'd-invoiced';
      insert into public.billing_underlay_items(company_id, billing_underlay_id, customer_id, metering_point_id, meter_value_id, source_normalized_metering_value_id, source_table, period_start, period_end, quantity, unit)
        select company_id, '${underlay.id}', customer_id, metering_point_id, source_metering_value_id, id, 'normalized_metering_values', period_start, period_end, 1, 'kWh' from public.normalized_metering_values where canonical_dedupe_key = 'e-underlay';
      set local session_replication_role = origin; set local role service_role`)
    const created = await register('admin', { moveIn: day(-8) })
    await move(created, day(-8))
    const [{ id: period }] = await rows<{ id: string }>(`insert into public.customer_supply_periods(company_id, customer_id, metering_point_id, start_date, actual_start_date, market_start_at, status)
      values ($2, $3, $4, $1::date, $1::date, ${stockholmStart}, 'active') returning id`, [day(-8), A, created.customer, POINT])
    const own = { customer_id: OLD, site_id: OLD_SITE, customer_site_id: OLD_SITE }, taken = { customer_id: created.customer, site_id: created.site, customer_site_id: created.site, supply_period_id: period }
    for (const table of ['metering_values', 'normalized_metering_values']) {
      expect(await rows(`select canonical_dedupe_key as key, customer_id, site_id, customer_site_id, supply_period_id from public.${table} where company_id = $1 order by 1`, [A])).toMatchObject([
        { key: 'a-old', ...own }, { key: 'b-gap', ...own }, { key: 'c-covered', ...taken }, { key: 'd-invoiced', ...own }, { key: 'e-underlay', ...own }])
    }
    // The invoiced ones are shown to staff instead.
    expect(await rows(`select details->>'reason' as reason from public.data_attribution_anomalies where company_id = $1 and anomaly_kind = 'metering_value_period_customer_mismatch' and source_table = 'metering_points' and resolved_at is null`, [A]))
      .toEqual([{ reason: 'already_invoiced_for_previous_customer' }])
  })
})

it('the handover log is closed to other companies and to anonymous readers', async () => {
  const [row] = await rows(`select relrowsecurity, has_table_privilege('anon', oid, 'select') anon, has_table_privilege('service_role', oid, 'insert') writes,
    has_function_privilege('authenticated', 'public.gridex_apply_waiting_facility_claims_v1(uuid,text,uuid)', 'execute') staff from pg_class where oid = 'public.metering_point_handovers'::regclass`)
  expect(row).toEqual({ relrowsecurity: true, anon: false, writes: false, staff: false })
})

async function askGridOwner(created: { customer: string; site: string }): Promise<string> {
  await db.exec(`reset role; set local session_replication_role = replica;
    insert into public.platform_grid_owners(id, name, ops_grid_owner_id) values ('${id(62)}', 'Synt Nät', '${OWNER}');
    insert into public.platform_grid_areas(grid_area_code, grid_area_name, grid_owner_id, price_area, is_active) values ('SYN', 'Synt', '${id(62)}', 'SE3', true);
    update public.customer_sites set grid_owner_id = '${OWNER}', grid_area_code = 'SYN' where id = '${created.site}';
    insert into public.grid_owner_information_requests(id, company_id, customer_id, customer_site_id, grid_owner_id, request_type, status) values ('${id(81)}', '${A}', '${created.customer}', '${created.site}', '${OWNER}', 'facility_lookup', 'waiting_response');
    set local role service_role`)
  return id(81)
}
/** Rows that point at master data outside this test are written with the foreign keys off. */
async function answer(request: string): Promise<Row> {
  await db.exec(`reset role; set local session_replication_role = replica;
    insert into auth.users(id, email) values ('${ACTOR}', 'staff@example.test'); set local session_replication_role = origin; set local role service_role`)
  return (await rows<{ r: Row }>(`select public.gridex_complete_facility_response(p_company_id => $1, p_request_id => $2, p_facility_id => $3, p_metering_point_external_id => $3, p_grid_area_code => 'SYN', p_price_area_code => 'SE3') as r`, [A, request, FACILITY]))[0].r
}
