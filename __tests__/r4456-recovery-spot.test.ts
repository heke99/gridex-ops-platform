// 110. Den timvisa importens dygnsjobb, riktiga tabeller och lokal prisleverantör.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:pgliteServiceClient(() => db) }))
import { importSpotPricesForDay } from '@/lib/pricing/spot/spotPriceImporter'

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  for (const migration of ['20270120679402_spot_month_contiguous_weighted','20270120680710_spot_month_atomic_lock'])
    await applyForwardMigration(db, migration)
}, 180_000)
afterAll(async () => { await db?.close() })

it.each([5,120,1440])('spotpriser saknas i %i minuter. Samma jobb hämtar ikapp de två områdena', async duration => {
  const calendarDate = duration === 5 ? '2026-12-03' : duration === 120 ? '2026-12-08' : '2026-12-23'
  const first = Date.parse(calendarDate + 'T00:00:00+01:00')
  const at = (n: number) => new Date(first + n * 900_000).toISOString()
  const priceAreas = ['SE1','SE4'] as const
  const days = priceAreas.map((_,n) => Array.from({length:96}, (_,i) => ({
    time_start:at(i), time_end:at(i+1), SEK_per_kWh: (100*n + i - 10)/100,
  })))
  let elapsed = 0, calls = 0
  const fetchImpl: typeof fetch = async url => {
    const area = priceAreas.findIndex(value => String(url).endsWith(`_${value}.json`))
    if (area < 0) throw new Error('Fel elområde')
    calls++
    if (elapsed < duration) {
      // Först tjänstefel. Under ett längre avbrott begränsar källan dessutom anropsfrekvensen.
      if (!elapsed) return new Response(null, {status:503})
      return new Response(null, {status:429,headers:{'retry-after':'3600'}})
    }
    return Response.json(days[area])
  }
  // Cron utan datum hämtar D och D-1 med force och deferPreviews. Efter dygnsavbrottet
  // täcks dagens ursprungliga datum fortfarande av gårdagens omhämtning.
  const run = () => importSpotPricesForDay({ calendarDate, priceAreas:[...priceAreas], fetchImpl, force:true, deferPreviews:true })
  const jobs = () => db.query<{id:string;status:string;price_area:string}>(`select id,status,price_area
    from spot_price_import_jobs where calendar_date=$1 order by price_area`,[calendarDate]).then(r=>r.rows)
  const prices = () => db.query(`select price_area, time_start, time_end, sek_per_kwh::float8 as price
    from spot_price_intervals where time_start >= $1 and time_start < $2 order by price_area,time_start`,[at(0),at(96)]).then(r=>r.rows)
  let ids: string[] = []
  while (elapsed < duration) {
    const failed = await run()
    expect(failed.errors).toHaveLength(2)
    if (!elapsed) ids = (await jobs()).map(row=>row.id)
    expect(await prices()).toEqual([])
    expect((await jobs()).map(row=>row.id)).toEqual(ids)
    const beforeRetry = calls
    expect(await run()).toMatchObject({result:{SE1:{imported:0},SE4:{imported:0}}})
    expect(calls).toBe(beforeRetry)
    // Förflytta bara väntan. Hela dygn och datum är oförändrade, precis som vid nästa timkörning.
    await db.query("update spot_price_import_jobs set next_attempt_at=next_attempt_at-interval '60 minutes' where calendar_date=$1",[calendarDate])
    elapsed += 60
  }
  const recovered = await run()
  expect(recovered.errors).toEqual([])
  expect(await jobs()).toEqual(priceAreas.map((price_area,i)=>({price_area,status:'completed',id:ids[i]})))
  const expected = days.flatMap((rows,n) => rows.map(row=>({price_area:priceAreas[n],
    time_start:new Date(row.time_start), time_end:new Date(row.time_end), price:row.SEK_per_kWh})))
  expect(await prices()).toEqual(expected)
  expect((await run()).errors).toEqual([])
  expect(await prices()).toEqual(expected)
  expect((await db.query(`select price_area, interval_count,status from spot_price_daily_summaries
    where price_date=$1 order by price_area`,[calendarDate])).rows)
    .toEqual(priceAreas.map(price_area=>({price_area,interval_count:96,status:'verified'})))
  console.info('Spot',duration,'minuter, totalt antal anrop',calls,'kö tom efter',elapsed-duration,'minuter från återkomst')
}, 180_000)
