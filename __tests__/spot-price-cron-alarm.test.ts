// PROD-80: spotprisjobbets fel larmar en gång per svenskt dygn. Rutten körs mot databasens egen räkning.
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const m = vi.hoisted(() => ({ dayResult: {} as Record<string, unknown>, previews: [] as string[], rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: m.rpc } }))
vi.mock('@/lib/pricing/spot/spotPriceImporter', () => ({
  importSpotPricesForDay: async ({ calendarDate }: { calendarDate: string }) => {
    if (m.dayResult[calendarDate] === 'avbryt') throw new Error('synthetic outage')
    return { calendarDate, status: 'completed', result: m.dayResult[calendarDate] ?? m.dayResult.all ?? {}, errors: [] }
  },
  rebuildSpotPreviews: async (areas: Iterable<string>) => { m.previews.push(...new Set(areas)); return [] },
}))
import { POST } from '@/app/api/cron/pricing/spot-prices/route'

let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120679659_spot_import_alarm')
  m.rpc.mockImplementation(async (name: string, p: { p_source: string; p_keys: string[]; p_failures: unknown }) => {
    expect(name).toBe('gridex_claim_spot_import_alarm_v1')
    const { rows } = await db.query<{ r: boolean }>('select gridex_claim_spot_import_alarm_v1($1,$2,$3) r', [p.p_source, p.p_keys, JSON.stringify(p.p_failures)])
    return { data: rows[0].r, error: null }
  })
}, 120_000)
afterAll(async () => { await db.close() })
beforeEach(async () => { m.dayResult = {}; m.previews = []; await db.exec('delete from canonical_energy_flow_events') })

const good = { SE3: { imported: 96, status: 'verified' } }
const run = async () => {
  process.env.CRON_SECRET = 'synthetic-cron-secret'
  const response = await POST(new NextRequest('https://example.invalid/api/cron/pricing/spot-prices?include_next=true&price_areas=SE3', {
    headers: { authorization: 'Bearer synthetic-cron-secret' },
  }))
  return { status: response.status, body: await response.json() }
}

describe('spotprisjobbets larm', () => {
  it.each(['retry_wait', 'failed'])('räknar ett dygn som står i %s som fel men larmar en gång per dygn och fel', async status => {
    const dates = [...(await run()).body.calendar_dates as string[]].sort()
    m.dayResult = { all: good, [dates[1]]: { SE3: { imported: 0, status } } }
    expect(await run()).toMatchObject({ status: 500, body: { ok: false, already_alarmed: false, failed: [{ calendar_date: dates[1], status }] } })
    // Nästa timme är samma fel kvar, även om jobbet har gått från väntan till misslyckat.
    m.dayResult = { all: good, [dates[1]]: { SE3: { imported: 0, status: 'failed', error: 'synthetic' } } }
    expect(await run()).toMatchObject({ status: 200, body: { ok: false, already_alarmed: true } })
    // Ett annat fel larmar, och nästa dygn larmar det gamla igen.
    m.dayResult[dates[0]] = { SE3: { imported: 0, status } }
    expect((await run()).status).toBe(500)
    await db.exec(`update canonical_energy_flow_events set created_at = created_at - interval '1 day'`)
    expect((await run()).status).toBe(500)
  })

  it('räknar inte ett väntande jobb för morgondagen som fel', async () => {
    const dates = [...(await run()).body.calendar_dates as string[]].sort()
    m.dayResult = { all: good, [dates[2]]: { SE3: { imported: 0, status: 'retry_wait' } } }
    expect(await run()).toMatchObject({ status: 200, body: { ok: true } })
  })

  it('bygger prisvyerna för de sparade dygnen även när ett senare dygn avbryts', async () => {
    const dates = [...(await run()).body.calendar_dates as string[]].sort()
    m.previews = []
    m.dayResult = { all: good, [dates[2]]: 'avbryt' }
    expect(await run()).toMatchObject({ status: 500, body: { ok: false, failed: [{ calendar_date: dates[2], status: 'import_aborted' }] } })
    expect(m.previews).toEqual(['SE3'])
  })

  it('svarar med fel om larmet inte kan sparas', async () => {
    const dates = [...(await run()).body.calendar_dates as string[]].sort()
    m.dayResult = { all: good, [dates[1]]: { SE3: { imported: 0, status: 'failed' } } }
    m.rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'timeout' } })
    expect((await run()).status).toBe(500)
  })

  it('kan bara köras av tjänsten', async () => {
    expect((await db.query(`select r, has_function_privilege(r,'gridex_claim_spot_import_alarm_v1(text,text[],jsonb)','execute') ok
      from unnest(array['anon','authenticated','service_role']) with ordinality x(r,n) order by n`)).rows)
      .toEqual([{ r: 'anon', ok: false }, { r: 'authenticated', ok: false }, { r: 'service_role', ok: true }])
  })
})
