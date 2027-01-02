// Två körningar kan hämta samma månad. Ett dygn som den andra körningen håller är inte ett saknat pris.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { applyForwardMigration } from './helpers/forwardMigration'
import { cron } from './helpers/cronHarness'

const clock = vi.hoisted(() => ({ waits: 0, tick: async () => {} }))
vi.mock('node:timers/promises', () => ({
  setTimeout: async () => { clock.waits += 1; await clock.tick() },
}))
const DAY = '2026-11-17'
let missing = ''

beforeAll(async () => {
  await cron.start(new Date('2026-12-02T03:35:00Z'))
  // Schemat private följer inte med i fångsten. Återställ den senaste tidsvägda beräkningen.
  await cron.db().exec(readFileSync('supabase/migrations/20270120679402_spot_month_contiguous_weighted.sql', 'utf8'))
  await applyForwardMigration(cron.db(), '20270120680710_spot_month_atomic_lock')
  const local = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    return missing && url.includes(missing) ? Response.json({ error: 'missing' }, { status: 404 }) : local(input, init)
  }
}, 180000)
afterAll(cron.stop)
beforeEach(() => {
  clock.waits = 0
  clock.tick = async () => {}
  missing = ''
  cron.reset()
})

// Den andra körningen har sin månadskörning och ett påbörjat dygn.
async function otherRun(area: string) {
  await cron.db().query(`insert into spot_price_import_runs(billing_month,price_areas,status,started_at)
    values ('2026-11',array[$1],'running',$2)`, [area, new Date().toISOString()])
  await cron.db().query(`insert into spot_price_import_jobs(provider,price_area,calendar_date,status,attempt_count,started_at)
    values ('elprisetjustnu',$1,$2,'running',1,now())`, [area, DAY])
}
const settle = (area: string) => cron.run('/api/cron/pricing/spot-settlement?billing_month=2026-11&price_areas=' + area)
const month = async (area: string) => (await cron.db().query<{ status: string; interval_count: number }>(
  "select status,interval_count from spot_price_monthly_summaries where billing_month='2026-11' and price_area=$1", [area])).rows

it('väntar på den andra körningens dygn och låser sedan hela månaden', async () => {
  await otherRun('SE1')
  clock.tick = async () => {
    if (clock.waits === 1) {
      // Mellan två dygn finns inget påbörjat jobb, men körningen pågår.
      await cron.db().query("update spot_price_import_jobs set status='queued',started_at=null where price_area='SE1' and calendar_date=$1", [DAY])
      return
    }
    const { importSpotPricesForDayArea } = await import('@/lib/pricing/spot/spotPriceImporter')
    expect(await importSpotPricesForDayArea({ calendarDate: DAY, priceArea: 'SE1' })).toMatchObject({ status: 'verified' })
    await cron.db().query("update spot_price_import_runs set status='completed',finished_at=now() where status='running'")
  }
  const { status, body } = await settle('SE1')
  expect(status).toBe(200)
  expect(body).toMatchObject({ ok: true, settlement_locked: true, failed_areas: [], busy_areas: [] })
  expect(clock.waits).toBe(2)
  expect(await month('SE1')).toEqual([{ status: 'locked', interval_count: 2880 }])
  expect(cron.errors).toEqual([])
}, 100000)

it('redovisar upptaget när den andra körningen inte blir klar i tid', async () => {
  await otherRun('SE2')
  const { status, body } = await settle('SE2')
  expect(status).toBe(207)
  expect(body).toMatchObject({ ok: false, settlement_locked: false, settlements: [], failed_areas: [], busy_areas: ['SE2'] })
  expect(clock.waits).toBe(60)
  expect((await month('SE2')).every(row => row.status !== 'locked')).toBe(true)
  expect(cron.errors).toEqual([])
  await cron.db().query("update spot_price_import_runs set status='failed',finished_at=now() where status='running'")
}, 100000)

it('ger fel direkt när priser saknas och ingen annan hämtar', async () => {
  missing = '11-17_SE3'
  const { status, body } = await settle('SE3')
  expect(status).toBe(500)
  expect(body).toMatchObject({ ok: false, settlement_locked: false,
    failed_areas: [{ price_area: 'SE3', error: 'spot_settlement_area_lock_failed' }], busy_areas: [] })
  expect(clock.waits).toBe(0)
  expect((await month('SE3')).every(row => row.status !== 'locked')).toBe(true)
}, 100000)

it('behåller en månad som redan är låst', async () => {
  const { refreshSpotPriceMonth } = await import('@/lib/pricing/spot/spotPriceImporter')
  const { lockSpotSettlementMonth } = await import('@/lib/pricing/spot/settlementLocker')
  const stored = async () => (await cron.db().query(
    "select * from spot_price_monthly_summaries where billing_month='2026-11' and price_area='SE1'")).rows
  const before = await stored()
  // Även om ett sparat pris ändras efteråt står det låsta underlaget kvar.
  await cron.db().query("update spot_price_intervals set sek_per_kwh=9 where price_area='SE1' and time_start>=$1", ['2026-11-29T23:00:00Z'])
  expect(await refreshSpotPriceMonth('SE1', '2026-11')).toEqual({ imported: 0, status: 'locked' })
  expect(await lockSpotSettlementMonth({ priceArea: 'SE1', billingMonth: '2026-11' })).toMatchObject({ average_sek_per_kwh: 0.75 })
  expect(await stored()).toEqual(before)
  expect(cron.errors).toEqual([])
})

it('låser rätt snitt när sista dygnet rättas efter sammanställningen', async () => {
  const { ensureSpotPricesForBillingMonth } = await import('@/lib/pricing/spot/spotImportScheduler')
  const { importSpotPricesForDayArea } = await import('@/lib/pricing/spot/spotPriceImporter')
  const average = async () => Number((await cron.db().query<{ average: string }>(
    "select average_sek_per_kwh as average from spot_price_monthly_summaries where billing_month='2026-11' and price_area='SE4'")).rows[0].average)
  await ensureSpotPricesForBillingMonth({ billingMonth: '2026-11', priceAreas: ['SE4'], reason: 'cron' })
  expect(await average()).toBe(0.75)

  const start = Date.parse('2026-11-30T00:00:00+01:00')
  const at = (i: number) => new Date(start + i * 900000).toISOString()
  expect(await importSpotPricesForDayArea({ calendarDate: '2026-11-30', priceArea: 'SE4', force: true,
    fetchImpl: async () => Response.json(Array.from({ length: 96 }, (_, i) => ({ SEK_per_kWh: 3.75, time_start: at(i), time_end: at(i + 1) }))),
  })).toMatchObject({ status: 'verified' })
  expect(await average()).toBe(0.75)

  // Prova RPC direkt efter rättningen, utan en ny sammanställning i appen.
  const sql = "select gridex_lock_spot_price_month('elprisetjustnu','SE4','2026-11') as receipt"
  const begin = async () => cron.db().exec(`begin; set local request.jwt.claims='{"role":"service_role"}';`)
  await begin()
  try {
    expect((await cron.db().query(sql)).rows).toMatchObject([{ receipt: {
      status: 'locked', average_sek_per_kwh: 0.85, min_sek_per_kwh: 0.75, max_sek_per_kwh: 3.75,
    } }])
  } finally { await cron.db().exec('rollback') }
  for (const change of [
    "delete from spot_price_intervals where price_area='SE4' and time_start='2026-11-29T23:00:00Z'",
    "update spot_price_daily_summaries set status='incomplete' where price_area='SE4' and price_date='2026-11-30'",
  ]) {
    await begin()
    try {
      expect((await cron.db().query(change)).affectedRows).toBe(1)
      await expect(cron.db().query(sql)).rejects.toMatchObject({ code: '23514', message: 'market_price_incomplete' })
    } finally { await cron.db().exec('rollback') }
  }
  expect(await average()).toBe(0.75)
  const { status, body } = await settle('SE4')
  expect(status).toBe(200)
  expect(body).toMatchObject({ result: { status: 'already_available' }, failed_areas: [], busy_areas: [] })
  // 29 dygn à 0,75 och ett dygn à 3,75.
  expect(await average()).toBeCloseTo(0.85, 6)
  expect(await month('SE4')).toEqual([{ status: 'locked', interval_count: 2880 }])
}, 100000)
