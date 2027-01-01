import { performance } from 'node:perf_hooks'
import type { PGlite } from '@electric-sql/pglite'
import { expect } from 'vitest'

type Probe = {
  db: PGlite
  company: string
  point: string
  customer: string
  payload: (day: number) => string
  send: (payload: string) => void
  run: () => Promise<string>
  status: (payload: string) => Promise<Record<string, unknown> | undefined>
}

const normalize = '/rest/v1/rpc/gridex_normalize_e66_with_customer_outcome_v1'
const batch = '/rest/v1/rpc/gridex_commit_e66_readiness_batch_v1'
const lookups = new Set(['/rest/v1/normalized_metering_values', '/rest/v1/customer_supply_periods', '/rest/v1/customer_contracts'])
const single = '/rest/v1/rpc/gridex_commit_e66_readiness_v1'

// Klockan för affärsdatum är fryst i provet. Mät förfluten tid separat med Nodes monotona klocka.
// Mät på den lokala REST-bryggan så att även transaktion, SQL och svar ingår.
async function measureWrites(probe: Probe, payload: string) {
  const localFetch = globalThis.fetch
  const calls: { path: string; start: number; end: number }[] = []
  let reads = 0, matchedReads = 0
  globalThis.fetch = async (input, init) => {
    const path = new URL(input instanceof Request ? input.url : String(input)).pathname
    if (calls.length && lookups.has(path)) reads++
    if (path !== normalize && path !== batch && path !== single) return localFetch(input, init)
    const start = performance.now()
    const response = await localFetch(input, init)
    calls.push({ path, start, end: performance.now() })
    matchedReads = reads
    expect(response.ok, path).toBe(true)
    return response
  }
  try {
    probe.send(payload)
    const start = performance.now()
    for (let i = 0; i < 10; i++) {
      expect(await probe.run()).toBe('[]')
      if ((await probe.status(payload))?.phase === 'complete') break
    }
    const elapsed = performance.now() - start
    const sum = (path: string) => calls.filter(c => c.path === path).reduce((total, c) => total + c.end - c.start, 0)
    return {
      matchedReads, calls: calls.length, groups: calls.filter(c => c.path === batch).length,
      single: calls.filter(c => c.path === single).length,
      normalizationMs: Math.round(sum(normalize)), batchMs: Math.round(sum(batch)),
      firstToLastMs: calls.length ? Math.round(calls.at(-1)!.end - calls[0].start) : 0,
      engineMs: Math.round(elapsed),
    }
  } finally {
    globalThis.fetch = localFetch
  }
}

async function saved({ db, company, point, customer }: Probe, day: number) {
  const since = new Date(Date.UTC(2026, 10, day) - 3_600_000).toISOString()
  const params = [company, point, since]
  const source = await db.query(`select id from metering_values where company_id=$1 and metering_point_id=$2
    and period_start >= $3::timestamptz and period_start < $3::timestamptz + interval '24 hours' order by id`, params)
  const normalized = await db.query(`select id, source_metering_value_id from normalized_metering_values where company_id=$1 and metering_point_id=$2
    and period_start >= $3::timestamptz and period_start < $3::timestamptz + interval '24 hours' order by id`, params)
  const stats = await db.query(`select count(distinct n.period_start)::int as quarters, sum(n.quantity_kwh)::int as kwh,
      count(distinct m.id)::int as originals, count(distinct n.source_message_id)::int as files
    from normalized_metering_values n join metering_values m on (m.id,m.company_id,m.customer_id,m.metering_point_id) =
      (n.source_metering_value_id,n.company_id,n.customer_id,n.metering_point_id)
    where n.company_id=$1 and n.metering_point_id=$2 and n.customer_id=$4 and n.period_start >= $3::timestamptz
      and n.period_start < $3::timestamptz + interval '24 hours' and n.period_end=n.period_start+interval '15 minutes'
      and m.is_current and n.revision_status='current' and n.billing_status='billable'
      and n.quantity_kwh=3 and n.period_start=m.period_start and n.period_end=m.period_end`, [...params, customer])
  expect(source.rows).toHaveLength(96)
  expect(normalized.rows).toHaveLength(96)
  expect(stats.rows).toEqual([{ quarters: 96, kwh: 288, originals: 96, files: 1 }])
  return { source: source.rows, normalized: normalized.rows }
}

export async function measureE66(probe: Probe) {
  for (const day of [17, 18, 19, 20, 21, 22]) {
    const payload = probe.payload(day)
    await probe.db.exec('analyze')
    const result = await measureWrites(probe, payload)
    expect(await probe.status(payload)).toMatchObject({ phase: 'complete' })
    expect(result.groups).toBeGreaterThan(0)
    expect(result.single).toBe(0)
    // En gemensam revision-, period- och avtalsfråga per grupp för den här entydiga filen.
    expect(result.matchedReads).toBe(3 * result.groups)
    expect(result.normalizationMs).toBeGreaterThan(0)
    const stored = await saved(probe, day)
    const replay = await measureWrites(probe, payload)
    expect(replay.calls).toBe(0)
    expect(await probe.status(payload)).toMatchObject({ phase: 'complete' })
    expect(await saved(probe, day)).toEqual(stored)
    console.info('SIM-65', JSON.stringify({ day, warmup: day === 17, ...result, replayMs: replay.engineMs }))
  }
}
