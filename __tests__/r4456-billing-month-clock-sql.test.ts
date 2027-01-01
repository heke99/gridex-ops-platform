// r4456: PM.10, NY.63
// Databasen och körningen ska räkna samma del av månaden, och aldrig flytta en gräns som redan är sparad.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { captureBefore } from './helpers/forwardMigration'
import { segmentBounds, type JsonRecord } from '@/lib/billing/underlayIntervals'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Record<string, unknown>) => {
  const keys = Object.keys(args)
  try {
    await io.db.exec('set local role service_role')
    const { rows } = await io.db.query('select * from public.' + name + '(' + keys.map((key, i) => key + '=>$' + (i + 1)).join(',') + ')', keys.map(key => args[key]))
    await io.db.exec('reset role')
    return { data: JSON.parse(JSON.stringify(rows)), error: null }
  } catch (error) { return { data: null, error } }
} } }))
import { loadBillingMonthFrames } from '@/lib/billing/civilMonthAuthority'

const migration = '20270120680500_billing_month_same_clock_after_end.sql'
const [A, B, customer, point] = Array.from({ length: 4 }, () => randomUUID())
let db: PGlite
const rows = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows

type Supply = { status?: string; end?: string | null; planned?: string; source?: string }
async function supply({ status = 'ended', end = '2027-07-10 00:00+01', planned, source = 'ediel_qualified_source' }: Supply) {
  const id = randomUUID()
  const metadata = planned ? { planned_end_source: 'customer_lifecycle_close', planned_end_reason: 'move_out', planned_end_recorded_at: '2027-05-02' } : {}
  await db.query(`insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,status,source,source_process,source_message_id,
      source_end_message_id,start_date,market_start_at,end_date,market_end_at,metadata)
    values($1,$2,$3,$4,$5,$6,'supplier_switch_confirmation',gen_random_uuid(),$7,'2027-05-01','2027-05-01 00:00+01',$8,$9,$10)`,
  [id, A, customer, point, status, source, end ? randomUUID() : null, planned ?? end?.slice(0, 10) ?? null, end, metadata])
  return id
}
const read = async (id: string) =>
  JSON.parse(JSON.stringify((await rows<{ p: JsonRecord }>('select to_jsonb(p) p from customer_supply_periods p where id=$1', [id]))[0].p)) as JsonRecord
async function stored(period: string, month: string, from: string, until: string, change: Record<string, unknown> = {}) {
  const row = { company_id: A, status: 'validated', energy_direction: 'consumption', billing_block_reason: null, ...change }
  const [year, number] = month.split('-').map(Number)
  await db.query(`insert into billing_underlays(id,company_id,customer_id,metering_point_id,supply_period_id,underlay_year,underlay_month,
      billing_period_start,billing_period_end,status,energy_direction,billing_block_reason,payload)
    values(gen_random_uuid(),$1,$2,$3,$4,$5,$6,($7::timestamptz at time zone 'Europe/Stockholm')::date,($8::timestamptz at time zone 'Europe/Stockholm')::date,$9,$10,$11,
      jsonb_build_object('billing_period_start_instant',$7::timestamptz,'billing_period_end_instant',$8::timestamptz))`,
  [row.company_id, customer, point, period, year, number, from, until, row.status, row.energy_direction, row.billing_block_reason])
}
async function segment(id: string, month: string) {
  const period = await read(id), bounds = stockholmMonthBounds(month)
  const frames = await loadBillingMonthFrames(A, month, [period])
  const { start, end } = segmentBounds(period, bounds.start, bounds.end, frames.frameOf(period))
  return Date.parse(end) > Date.parse(start) ? [new Date(start).toISOString(), new Date(end).toISOString()] : null
}
/** Databasens kontroll av historikbehovet, som ska godta just körningens gränser. */
async function accepts(id: string, month: string, [start, end]: string[]) {
  const need = { state: 'awaiting_qualification', customerId: customer, meteringPointId: point, supplyPeriodId: id, start, end }
  await db.exec('savepoint need; set local role service_role')
  try {
    await db.query('select public.prov_need($1,$2,$3)',
      [A, { billingMonth: month }, JSON.stringify([{ status: 'needs_review', underlayId: null, historyNeed: need }])])
    await db.exec('reset role')
    return true
  } catch (error) {
    expect(String(error)).toContain('billing_underlay_history_need_period_changed')
    await db.exec('rollback to savepoint need')
    return false
  }
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase(captureBefore(migration))
  io.db = db
  await db.exec(readFileSync(`supabase/migrations/${migration}`, 'utf8'))
  await db.exec(`alter role service_role with bypassrls;
    insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing;
    -- Kontrollen körs som i drift: ägarens rättigheter, anropad av systemet.
    create function public.prov_need(c uuid,s jsonb,r jsonb) returns void language sql security definer
      as 'select gridex_underlay_generation.require_history_needs_v1(c,s,r)';
    grant execute on function public.prov_need(uuid,jsonb,jsonb) to service_role`)
}, 120000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin; set local session_replication_role=replica') })
afterEach(async () => { await db.exec('rollback') })

const MAY = ['2027-04-30T23:00:00.000Z', '2027-05-31T23:00:00.000Z']
const JUNE = [MAY[1], '2027-06-30T23:00:00.000Z']
const JULY = [JUNE[1], '2027-07-09T23:00:00.000Z']
const scenarios: Array<[string, Supply, Array<string[] | null>]> = [
  ['slut 1 juli', { end: '2027-07-01 00:00+01' }, [MAY, JUNE, null]],
  ['slut 10 juli', {}, [MAY, JUNE, JULY]],
  ['aviserat slut 10 juli', { status: 'ending' }, [MAY, JUNE, JULY]],
  ['pågående', { status: 'active', end: null }, [MAY, JUNE, [JUNE[1], '2027-07-31T23:00:00.000Z']]],
  ['planerad utflytt 30 juni', { status: 'active', planned: '2027-06-30', end: null }, [MAY, JUNE, null]],
]
it.each(scenarios)('%s: databasen godtar exakt körningens del av varje månad', async (_, change, expected) => {
  const id = await supply(change)
  for (const [index, month] of ['2027-05', '2027-06', '2027-07'].entries()) {
    const own = await segment(id, month)
    expect(own).toEqual(expected[index])
    if (own) {
      expect(await accepts(id, month, own)).toBe(true)
      expect(await accepts(id, month, [new Date(Date.parse(own[0]) - 7200_000).toISOString(), own[1]])).toBe(false)
    } else expect(await accepts(id, month, ['2027-06-30T22:00:00.000Z', '2027-06-30T23:00:00.000Z'])).toBe(false)
  }
})

it('en sparad gräns ligger kvar: ingen timme tappas eller räknas igen', async () => {
  const id = await supply({})
  await stored(id, '2027-05', '2027-04-30 22:00Z', '2027-05-31 22:00Z')
  const june = await segment(id, '2027-06')
  expect(june).toEqual(['2027-05-31T22:00:00.000Z', JUNE[1]])
  expect(await accepts(id, '2027-06', june!)).toBe(true)
  await stored(id, '2027-07', '2027-06-30 22:00Z', '2027-07-09 23:00Z')
  expect(await segment(id, '2027-06')).toEqual(['2027-05-31T22:00:00.000Z', '2027-06-30T22:00:00.000Z'])
})

it('en färdig månad behåller sina gränser, en ofärdig följer månaden före', async () => {
  const id = await supply({})
  await stored(id, '2027-05', '2027-04-30 23:00Z', '2027-05-31 23:00Z')
  await stored(id, '2027-06', '2027-05-31 22:00Z', '2027-06-30 22:00Z', { status: 'pending' })
  expect(await segment(id, '2027-06')).toEqual(JUNE)
  await db.query("update billing_underlays set status='validated' where supply_period_id=$1 and underlay_month=6", [id])
  expect(await segment(id, '2027-06')).toEqual(['2027-05-31T22:00:00.000Z', '2027-06-30T22:00:00.000Z'])
})

it.each([
  ['ett annat bolag', { company_id: B }], ['ett ersatt underlag', { billing_block_reason: 'billing_underlay_replaced' }],
  ['ett misslyckat underlag', { status: 'failed' }], ['en rättelse', { energy_direction: 'consumption_correction' }],
])('%s flyttar aldrig gränsen', async (_, change) => {
  const id = await supply({})
  await stored(id, '2027-05', '2027-04-30 22:00Z', '2027-05-31 22:00Z', change)
  expect(await segment(id, '2027-06')).toEqual(JUNE)
})

it('en manuell period följer svensk kalender som förut', async () => {
  const id = await supply({ source: 'manual', end: '2027-07-10 00:00+02' })
  const own = await segment(id, '2027-06')
  expect(own).toEqual(['2027-05-31T22:00:00.000Z', '2027-06-30T22:00:00.000Z'])
  expect(await accepts(id, '2027-06', own!)).toBe(true)
  expect(await accepts(id, '2027-06', JUNE)).toBe(false)
})

it('en timme som blev över efter en sparad kalendermånad syns som en rest att granska', async () => {
  const id = await supply({ end: '2027-07-01 00:00+01' })
  await stored(id, '2027-06', '2027-05-31 22:00Z', '2027-06-30 22:00Z')
  expect(await segment(id, '2027-07')).toEqual(['2027-06-30T22:00:00.000Z', '2027-06-30T23:00:00.000Z'])
})

it('gränserna läses bara av systemet', async () => {
  for (const role of ['anon', 'authenticated']) {
    for (const name of ['public.gridex_read_billing_month_edges_v1(uuid,date,uuid[])', 'gridex_underlay_generation.month_edges_v1(uuid,date,uuid[])']) {
      expect(await rows('select has_function_privilege($1,$2,$3) ok', [role, name, 'execute'])).toEqual([{ ok: false }])
    }
  }
})
