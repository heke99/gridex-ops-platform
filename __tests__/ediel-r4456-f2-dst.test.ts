// r4456: F2
import { existsSync, readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

// Use the scalar production reader on branches that precede F2. Once F2 is
// included, require its one-pass hourly reader as well, without fallback.
const migration = '20270120000002_r4456_f2_observation'
const hasBulk = existsSync('supabase/migrations/' + migration + '.sql')
let db: PGlite

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  // Keep the original oracle even after the canonical schema is refreshed.
  const source = readFileSync('supabase/migrations/20260930175405_ediel_billing_qualified_exact_source_basis.sql', 'utf8')
  const signature = 'CREATE FUNCTION gridex_billing_source.observation_v1'
  const start = source.indexOf(signature)
  const oracle = source.slice(start, source.indexOf('END $$;', start) + 7)
  await db.exec(oracle.replace(signature, 'CREATE FUNCTION gridex_billing_source.before_f2'))
  await db.exec('SET check_function_bodies = on')
  if (hasBulk) await applyForwardMigration(db, migration)
}, 300_000)

afterAll(async () => { await db?.close() })

// DTM 735 fixes the offset for the message. Split at the transition and
// compare every absolute interval, including both occurrences of 02 in October.
it.each([
  { day: '20260329', next: '20260330', start: '2026-03-28T23:00Z', before: 2, after: 3, hours: 23, old: '0100', current: '0200' },
  { day: '20261025', next: '20261026', start: '2026-10-24T22:00Z', before: 3, after: 2, hours: 25, old: '0200', current: '0100' },
])('matches the pre-F2 decoder for all $hours hours on $day in Stockholm', async ({ day, next, start, before, after, hours, old, current }) => {
  let index = 0
  for (const [offset, period, count] of [
    [old, day + '0000' + day + '0' + before + '00', before],
    [current, day + '0' + after + '00' + next + '0000', 24 - after],
  ] as const) {
    const segments = ['UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+E66::260+D+9+AB', 'DTM+735:?+' + offset + ':406',
      'IDE+24+TX', 'LIN+++8716867000030:::9', 'DTM+324:' + period + ':719', 'DTM+354:60:806', 'MEA+AAZ++KWH', 'SEQ++1',
      ...Array.from({ length: count }, (_, n) => 'QTY+136:' + (index + n + 1))]
    const raw = "UNB+UNOC:3+A:ZZ+B:ZZ+261101:1200+I++23-DDQ-E66-T++++1'" + segments.join("'") + "'UNT+" + (segments.length + 1) + "+1'UNZ+1+I'"
    type Row = { periodStart: string, periodEnd: string, quantityKwh: string }
    const { rows: [{ actual, expected, bulk }] } = await db.query<{ actual: Row[], expected: Row[], bulk: Row[] | null }>(`
      with msg as materialized (select gridex_utilts_binding.wire_tokens_v1($1) t)
      select gridex_billing_source.observations_e66_quarter_v1(t,'TX','.') bulk,
        (select jsonb_agg(gridex_billing_source.observation_v1(t,'TX',i) order by i) from generate_series(0,$2::integer-1) i) actual,
        (select jsonb_agg(gridex_billing_source.before_f2(t,'TX',i) order by i) from generate_series(0,$2::integer-1) i) expected
      from msg`, [raw, count])
    if (hasBulk) expect(bulk).toEqual(expected)
    expect(actual).toEqual(expected)
    expect(actual).toHaveLength(count)
    for (const row of actual) {
      expect(Date.parse(row.periodStart)).toBe(Date.parse(start) + index * 3600000)
      expect(Number(row.quantityKwh)).toBe(index + 1)
      index++
      expect(Date.parse(row.periodEnd)).toBe(Date.parse(start) + index * 3600000)
    }
  }
  expect(index).toBe(hours)
})
