// EX-06 och EX-07: databasens månadspris. En lucka får inte döljas av ett lika långt överlapp, dygn med olika
// upplösning räknas tidsvägt som i appen, och kontrollsumman beror inte på sessionens tidszon.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { aggregateMonthlySpotPrices } from '@/lib/pricing/spot/monthlySpotAggregator'
import type { SpotPriceInterval } from '@/lib/pricing/types'

let db: PGlite
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema private; create schema extensions; 
    create function extensions.digest(value text, kind text) returns bytea language sql immutable as $$ select sha256(convert_to(value, 'UTF8')) $$;
    create table public.spot_price_intervals(source text, price_area text, time_start timestamptz, time_end timestamptz, sek_per_kwh numeric, resolution text);
    create table public.spot_price_daily_summaries(source text, price_area text, price_date date, expected_interval_count int, status text);`)
  await db.exec(readFileSync('supabase/migrations/20270120679402_spot_month_contiguous_weighted.sql', 'utf8'))
}, 60_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('truncate spot_price_intervals; truncate spot_price_daily_summaries; reset timezone') })

/** Dygn före `quarterFrom` är timmar och resten kvartar. */
async function month(value: string, quarterFrom: string, price: string) {
  await db.query(`with day as (
      select d::date as d, (d::date::timestamp at time zone 'Europe/Stockholm') s, ((d::date + 1)::timestamp at time zone 'Europe/Stockholm') e,
        case when d::date < $2::date then interval '1 hour' else interval '15 minutes' end step
      from generate_series(($1 || '-01')::date, (($1 || '-01')::date + interval '1 month - 1 day')::date, interval '1 day') d
    ), rows as (
      insert into spot_price_intervals select 'x', 'SE3', t, t + step, ${price}, case step when interval '1 hour' then 'hourly' else 'quarter_hour' end
        from day cross join lateral generate_series(s, e - step, step) t returning 1
    ) insert into spot_price_daily_summaries select 'x', 'SE3', d, extract(epoch from e - s) / extract(epoch from step), 'verified' from day`, [value, quarterFrom])
}
const calculate = async (value: string) => (await db.query<{ status: string; average: number; covered: number; expected: number; checksum: string }>(
  `select status, average_sek_per_kwh::float8 average, covered_duration_minutes::int covered, expected_duration_minutes::int expected, source_checksum checksum from private.gridex_calculate_spot_price_month_v1('x', 'SE3', $1)`, [value])).rows[0]
async function app(value: string) {
  const { rows } = await db.query<Record<string, unknown>>(`select time_start, time_end, sek_per_kwh::float8 p, resolution from spot_price_intervals`)
  return aggregateMonthlySpotPrices({ priceArea: 'SE3', billingMonth: value, intervals: rows.map((row) => ({ source: 'x', priceArea: 'SE3', timeStart: (row.time_start as Date).toISOString(), timeEnd: (row.time_end as Date).toISOString(), sekPerKwh: row.p, eurPerKwh: null, exchangeRate: null, resolution: row.resolution } as SpotPriceInterval)) })
}

it('en lucka på fem minuter och ett överlapp på fem minuter stoppar månaden, i både databas och app', async () => {
  await month('2026-12', '2026-12-01', '0.5')
  expect(await calculate('2026-12')).toMatchObject({ status: 'verified', average: 0.5, covered: 44_640, expected: 44_640 })
  expect((await app('2026-12')).status).toBe('complete')
  await db.exec(`update spot_price_intervals set time_start = time_start + interval '5 minutes', time_end = time_end + interval '5 minutes' where time_start = '2026-12-10T10:00:00Z'`)
  expect(await calculate('2026-12')).toMatchObject({ status: 'incomplete', covered: 44_640 })
  expect((await app('2026-12')).status).toBe('incomplete')
}, 60_000)

it('dygn med olika upplösning räknas tidsvägt, lika i databas och app', async () => {
  await month('2026-12', '2026-12-16', `case when d < '2026-12-16' then 1 else 0 end`)
  const result = await calculate('2026-12')
  expect(result.status).toBe('verified')
  expect(result.average).toBeCloseTo(15 / 31, 9)
  expect((await app('2026-12')).averageSekPerKwh).toBeCloseTo(15 / 31, 6)
}, 60_000)

it.each(['2026-03', '2026-10', '2026-12'])('%s ger samma kontrollsumma i UTC och svensk tid, och en ny vid ändrat pris', async (value) => {
  await month(value, `${value}-01`, '0.5')
  await db.exec(`set timezone = 'UTC'`)
  const utc = await calculate(value)
  await db.exec(`set timezone = 'Europe/Stockholm'`)
  expect(await calculate(value)).toEqual(utc)
  expect(utc.status).toBe('verified')
  await db.exec(`update spot_price_intervals set sek_per_kwh = 0.6 where time_start = (select min(time_start) from spot_price_intervals)`)
  expect((await calculate(value)).checksum).not.toBe(utc.checksum)
}, 60_000)
