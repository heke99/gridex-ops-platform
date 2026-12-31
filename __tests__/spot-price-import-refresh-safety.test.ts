// spot-price review P3: interval upserts carry updated_at, a forced refresh
// never downgrades a verified day to incomplete, and the cron re-verifies D-1.
import fs from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({
  summary: null as Record<string, unknown> | null,
  stored: [] as Array<Record<string, unknown>>,
  previews: [] as string[],
  dayResult: {} as Record<string, unknown>,
  intervalUpserts: [] as Array<Array<Record<string, unknown>>>,
  summaryUpserts: [] as Array<Record<string, unknown>>,
  events: [] as Array<Record<string, unknown>>,
  failures: [] as Array<Record<string, unknown>>,
  completions: [] as Array<Record<string, unknown>>,
  routeCalls: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const b: Record<string, unknown> = {}
      for (const key of ['select', 'eq', 'neq', 'in', 'gte', 'lt', 'order', 'delete']) b[key] = () => b
      b.maybeSingle = async () => ({ data: table === 'spot_price_daily_summaries' ? m.summary : null, error: null })
      b.then = (f: (value: unknown) => unknown) => Promise.resolve({ data: table === 'spot_price_intervals' ? m.stored : [], error: null }).then(f)
      b.upsert = async (rows: unknown) => {
        if (table === 'spot_price_intervals') m.intervalUpserts.push(rows as Array<Record<string, unknown>>)
        if (table === 'spot_price_daily_summaries') m.summaryUpserts.push(rows as Record<string, unknown>)
        return { error: null }
      }
      b.update = () => b
      b.insert = async (row: Record<string, unknown>) => { m.events.push(row); return { error: null } }
      return b
    },
  },
}))
vi.mock('@/lib/pricing/spot/spotImportJobs', () => ({
  claimSpotImportJob: vi.fn(async () => ({ claimed: true, id: 'job_1', status: 'running', attemptCount: 1, correlationId: 'corr_1' })),
  completeSpotImportJob: vi.fn(async (input: Record<string, unknown>) => { m.completions.push(input) }),
  failSpotImportJob: vi.fn(async (input: Record<string, unknown>) => { m.failures.push(input); return 'retry_scheduled' }),
}))
vi.mock('@/lib/pricing/spot/marketPreviewBuilder', () => ({ rebuildMarketPreviews: vi.fn(async ({ priceArea }: { priceArea: string }) => { m.previews.push(priceArea); return [] }) }))
vi.mock('@/lib/pricing/spot/spotPriceImporter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/pricing/spot/spotPriceImporter')>()
  return {
    ...actual,
    importSpotPricesForDay: vi.fn(async (input: Record<string, unknown>) => {
      m.routeCalls.push(input)
      return { calendarDate: input.calendarDate, status: 'completed', result: (m.dayResult[String(input.calendarDate)] ?? m.dayResult.all ?? {}) as never, errors: [] }
    }),
  }
})

// Larmets egen räkning har egna prov i spot-price-cron-alarm.
vi.mock('@/lib/pricing/spot/spotImportAlarm', () => ({ claimSpotImportAlarm: async () => true }))

import { importSpotPricesForDayArea, rebuildSpotPreviews } from '@/lib/pricing/spot/spotPriceImporter'
import { rebuildMarketPreviews } from '@/lib/pricing/spot/marketPreviewBuilder'
import { POST } from '@/app/api/cron/pricing/spot-prices/route'

const raw = JSON.parse(fs.readFileSync('__tests__/fixtures/elprisetjustnu/2025-10-01_SE3.json', 'utf8')) as unknown[]
function payloadFetch(rows: unknown[]): typeof fetch {
  return (async () => new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
}

beforeEach(() => {
  m.summary = null
  m.stored = []
  m.previews = []
  m.dayResult = {}
  m.intervalUpserts = []
  m.summaryUpserts = []
  m.events = []
  m.failures = []
  m.completions = []
  m.routeCalls = []
})

describe('spot price importer refresh safety', () => {
  it('sets updated_at on every upserted interval row', async () => {
    const result = await importSpotPricesForDayArea({ calendarDate: '2025-10-01', priceArea: 'SE3', fetchImpl: payloadFetch(raw), force: true })
    expect(result.status).toBe('verified')
    expect(m.intervalUpserts).toHaveLength(1)
    expect(m.intervalUpserts[0]).toHaveLength(96)
    for (const row of m.intervalUpserts[0]) expect(row.updated_at).toEqual(expect.any(String))
  })

  it('a forced refresh with an incomplete payload keeps an already verified day and records the failure', async () => {
    m.summary = { status: 'verified', source_checksum: 'verified_checksum' }
    const result = await importSpotPricesForDayArea({ calendarDate: '2025-10-01', priceArea: 'SE3', fetchImpl: payloadFetch(raw.slice(0, 40)), force: true })
    expect(m.summaryUpserts).toEqual([])
    expect(m.intervalUpserts).toEqual([])
    expect(result.status).toBe('verified')
    expect(result.error).toMatch(/Ofullständig/)
    expect(m.failures).toEqual([expect.objectContaining({ errorCode: 'market_price_incomplete_refresh_kept_verified' })])
    expect(m.events.some((event) => event.event_type === 'market_price.import.failed')).toBe(true)
  })

  it('an incomplete payload for a day without verified data is still stored as incomplete', async () => {
    const result = await importSpotPricesForDayArea({ calendarDate: '2025-10-01', priceArea: 'SE3', fetchImpl: payloadFetch(raw.slice(0, 40)), force: true })
    expect(result.status).toBe('incomplete')
    expect(m.summaryUpserts).toEqual([expect.objectContaining({ status: 'incomplete' })])
  })
})

describe('spot price cron', () => {
  it('force-refreshes yesterday once per run together with today and tomorrow', async () => {
    process.env.CRON_SECRET = 'synthetic-cron-secret'
    const response = await POST(new NextRequest('https://example.invalid/api/cron/pricing/spot-prices?include_next=true', {
      headers: { authorization: 'Bearer synthetic-cron-secret' },
    }))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.calendar_dates).toHaveLength(3)
    expect(new Set(body.calendar_dates).size).toBe(3)
    expect(m.routeCalls.map((call) => call.calendarDate)).toEqual(body.calendar_dates)
    expect(m.routeCalls.every((call) => call.force === true)).toBe(true)
  })
})

describe('OPS-145 omläsning av ett redan sparat dygn', () => {
  const importDay = () => importSpotPricesForDayArea({ calendarDate: '2025-10-01', priceArea: 'SE3', fetchImpl: payloadFetch(raw), force: true })
  async function storeDay() {
    await importDay()
    // Databasen lämnar tal och tider i egen form och nycklar i egen ordning.
    m.stored = m.intervalUpserts[0].map(row => ({ ...row, sek_per_kwh: String(row.sek_per_kwh), time_start: new Date(String(row.time_start)).toISOString(),
      source_payload: Object.fromEntries(Object.entries(row.source_payload as object).reverse()) }))
    m.intervalUpserts = []
  }

  it('skriver inga intervall när inget har ändrats men bekräftar dygnet', async () => {
    await storeDay()
    expect((await importDay()).status).toBe('verified')
    expect(m.intervalUpserts).toEqual([])
    expect(m.summaryUpserts).toHaveLength(2)
  })

  it.each([['sek_per_kwh', -0.25], ['eur_per_kwh', 9], ['exchange_rate', 1], ['resolution', 'hourly'], ['source_payload', { SEK_per_kWh: 1 }]])('skriver bara raden där %s skiljer sig', async (field, value) => {
    await storeDay()
    m.stored[7] = { ...m.stored[7], [field]: value }
    await importDay()
    expect(m.intervalUpserts).toHaveLength(1)
    expect(m.intervalUpserts[0]).toHaveLength(1)
  })
})

describe('PROD-80 och OPS-070 spotprisjobbets utfall', () => {
  const run = async () => {
    process.env.CRON_SECRET = 'synthetic-cron-secret'
    const response = await POST(new NextRequest('https://example.invalid/api/cron/pricing/spot-prices?include_next=true&price_areas=SE3', {
      headers: { authorization: 'Bearer synthetic-cron-secret' },
    }))
    return { status: response.status, body: await response.json() }
  }
  const good = { SE3: { imported: 96, status: 'verified' } }

  it('bygger områdets prisvyer en gång fast tre dygn läses', async () => {
    m.dayResult = { all: good }
    expect(await run()).toMatchObject({ status: 200, body: { ok: true } })
    expect(m.previews).toEqual(['SE3'])
    expect(m.routeCalls.every(call => call.deferPreviews === true)).toBe(true)
  })

  it('är misslyckat när ett dygn har fel', async () => {
    const dates = (await run()).body.calendar_dates as string[]
    m.dayResult = { all: good, [dates[1]]: { SE3: { imported: 0, status: 'retry_scheduled', error: 'synthetic' } } }
    expect(await run()).toMatchObject({ status: 500, body: { ok: false, code: 'spot_price_import_incomplete', failed: [{ price_area: 'SE3', status: 'retry_scheduled' }] } })
  })

  it('godtar att bara morgondagens priser ännu inte är publicerade', async () => {
    const dates = [...(await run()).body.calendar_dates as string[]].sort()
    const waiting = { SE3: { imported: 0, status: 'retry_scheduled', error: 'synthetic', notPublished: true } }
    m.dayResult = { all: good, [dates[2]]: waiting }
    expect((await run()).status).toBe(200)
    m.dayResult = { all: good, [dates[1]]: waiting }
    expect((await run()).status).toBe(500)
  })
})

describe('prisvyerna efter flera dygn', () => {
  it('byggs en gång per elområde hur många dygn som än lästes, och högst fyra gånger', async () => {
    expect(await rebuildSpotPreviews(Array.from({ length: 31 }, () => ['SE1', 'SE2', 'SE3', 'SE4'] as const).flat())).toEqual([])
    expect(m.previews).toEqual(['SE1', 'SE2', 'SE3', 'SE4'])
  })
  it('ett fel i ett område redovisas och stoppar inte de andra', async () => {
    vi.mocked(rebuildMarketPreviews).mockRejectedValueOnce(new Error('avbrott'))
    expect(await rebuildSpotPreviews(['SE1', 'SE3'])).toEqual(['SE1 preview: avbrott'])
    expect(m.previews).toEqual(['SE3'])
  })
})
