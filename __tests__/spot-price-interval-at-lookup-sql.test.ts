// API-101: the covering-interval lookup keeps [start, end) semantics and uses the range index.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20261201180400_spot_price_interval_at_lookup.sql', 'utf8')
let db: PGlite
const lookup = async (at: string, sources = ['nordpool']) => (await db.query<{ source: string; sek_per_kwh: string; resolution: string }>(
  `SELECT source, sek_per_kwh::text, resolution FROM public.gridex_spot_price_intervals_at_v1($1::text[], 'SE3', $2::timestamptz)`, [sources, at])).rows

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE public.spot_price_intervals (id serial PRIMARY KEY, source text NOT NULL, price_area text NOT NULL,
      time_start timestamptz NOT NULL, time_end timestamptz NOT NULL, sek_per_kwh numeric NOT NULL, resolution text NOT NULL);
    INSERT INTO public.spot_price_intervals (source, price_area, time_start, time_end, sek_per_kwh, resolution)
    SELECT s, a, t, t + interval '15 minutes', extract(epoch from t)::bigint % 1000, 'quarter_hour'
    FROM unnest(ARRAY['nordpool', 'entsoe']) s, unnest(ARRAY['SE3', 'SE4']) a,
      generate_series(timestamptz '2026-11-01', timestamptz '2026-12-01 11:45+00', interval '15 minutes') t;
  `)
  await db.exec(migration)
  await db.exec('ANALYZE public.spot_price_intervals')
})
afterAll(async () => { await db.close() })

describe('spot price interval lookup', () => {
  it('returns the interval whose start is inclusive and end exclusive, scoped to source and area', async () => {
    expect(await lookup('2026-12-01T11:45:00Z')).toEqual([{ source: 'nordpool', sek_per_kwh: String(Date.parse('2026-12-01T11:45:00Z') / 1000 % 1000), resolution: 'quarter_hour' }])
    expect(await lookup('2026-12-01T11:44:59.999Z')).toHaveLength(1)
    expect(await lookup('2026-12-01T12:00:00Z')).toEqual([])
    expect(await lookup('2026-12-01T11:50:00Z', ['other'])).toEqual([])
    expect(await lookup('2026-12-01T11:50:00Z', [])).toEqual([])
  })

  it('finds the covering interval through the range index', async () => {
    const scans = async () => (await db.query<{ seq_scan: number; idx_scan: number }>(
      `SELECT seq_scan::int, idx_scan::int FROM pg_stat_xact_user_tables WHERE relname = 'spot_price_intervals'`)).rows[0]
    await db.exec('BEGIN; SET LOCAL enable_seqscan = off')
    const before = await scans()
    await lookup('2026-12-01T13:30:00Z')
    const after = await scans()
    await db.exec('ROLLBACK')
    expect(after.seq_scan - before.seq_scan).toBe(0)
    expect(after.idx_scan - before.idx_scan).toBeGreaterThan(0)
  })

  it('is executable only by service_role', async () => {
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`SELECT r AS role,
      has_function_privilege(r, 'public.gridex_spot_price_intervals_at_v1(text[], text, timestamptz)', 'EXECUTE') AS allowed
      FROM unnest(ARRAY['service_role', 'anon', 'authenticated']) r`)
    expect(rows).toEqual([{ role: 'service_role', allowed: true }, { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }])
  })
})
