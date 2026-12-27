// Rättningsplanen: R-Z13V-X-001, G-Z13-TREVECKOR (rättningsplanen steg 11)
// Z14-fristen (tre veckor efter Z13) flyttas till nästa vardag enligt lag
// (1930:173) 2 § även i databasens bevakning. Planen bär helgflytten och
// helgdagarna; SQL-hjälparen flyttar förfallodagen.
import { readFileSync } from 'node:fs'
import { afterRequeuePatches } from './helpers/requeuePatches'
import { schemaFunctionDefinition } from './helpers/schemaFunctionPatch'
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
import { PGlite } from '@electric-sql/pglite'
import { prepareEdielBusinessExpectationPlan } from '@/lib/ediel/businessExpectations'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { permissionAckMessage } from './fixtures/prodat-permission-ack'
import type { EdielMessageRow } from '@/lib/ediel/types'

const policy = (code: string, subtype: string) => resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: code, subtypeOrReasonCode: subtype, direction: 'outbound', referenceDate: '2026-09-30', mode: 'catalog_evidence' })

describe('Z14-fristens helgflytt i planen (R-Z13V-X-001)', () => {
  it('Z13V-planen bär helgflytten och helgdagarna ur registrets kalender', () => {
    const plan = prepareEdielBusinessExpectationPlan({ ...permissionAckMessage('Z13'), direction: 'outbound' } as EdielMessageRow, policy('Z13', 'V'))
    expect(plan?.holidayShift).toBe('sfs1930_173')
    expect(plan?.nonWorkingDates).toContain('2026-12-25')
    expect(plan?.nonWorkingDates).toContain('2026-06-19')
    expect(plan?.nonWorkingDates).not.toContain('2026-12-28')
  })
  it('Z01-planen (minuter) har ingen helgflytt', () => {
    const plan = prepareEdielBusinessExpectationPlan({ ...permissionAckMessage('Z18'), direction: 'outbound' } as EdielMessageRow, policy('Z18', 'V'))
    expect(plan?.holidayShift).toBeNull()
    expect(plan?.nonWorkingDates).toEqual([])
  })
})

describe('SQL: förfallodagen flyttas till nästa vardag (R-Z13V-X-001)', () => {
  const sql = readFileSync('supabase/migrations/20261212300100_ediel_z14_watch_holiday_shift.sql', 'utf8')
  const helper = sql.slice(sql.indexOf('-- helper:start'), sql.indexOf('-- helper:end'))
  const shift = async (db: PGlite, at: string, dates: string[]) =>
    (await db.query<{ d: string }>(`SELECT to_char(gridex_business_expectations.shift_due_to_business_day_v1($1::timestamptz,$2::jsonb) AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI') d`, [at, JSON.stringify(dates)])).rows[0].d

  it('lördag, söndag och helgdagar flyttas; vardag står kvar', async () => {
    const db = new PGlite()
    await db.exec('CREATE SCHEMA gridex_business_expectations;')
    await db.exec(helper)
    // 2026-12-26 (lördag, annandag jul) -> 2026-12-28 (måndag).
    expect(await shift(db, '2026-12-26T10:00:00+01:00', ['2026-12-25', '2026-12-26'])).toBe('2026-12-28 10:00')
    // 2026-12-24 (torsdag, julafton) och 2026-12-25 -> 2026-12-28.
    expect(await shift(db, '2026-12-24T10:00:00+01:00', ['2026-12-24', '2026-12-25', '2026-12-26'])).toBe('2026-12-28 10:00')
    // Vanlig onsdag står kvar.
    expect(await shift(db, '2026-12-09T10:00:00+01:00', [])).toBe('2026-12-09 10:00')
    await db.close()
  })

  it('migreringen byter bara calendar_days-raden i den pinnade mutate_v1 och vägrar en ändrad förkropp', async () => {
    // Förkroppen tas ur fångsten före migreringen; den aktuella fångsten har redan den nya raden.
    const create = schemaFunctionDefinition('gridex_business_expectations.mutate_v1(p_input jsonb)')
    const db = new PGlite()
    // Bara förkroppen prövas här; tabellerna som %rowtype pekar på finns inte i testet.
    await db.exec('SET check_function_bodies = off; CREATE SCHEMA gridex_business_expectations;')
    await db.exec(create)
    await db.exec(sql)
    const body = (await db.query<{ src: string }>("SELECT prosrc src FROM pg_proc WHERE proname='mutate_v1'")).rows[0].src
    expect(body).toContain("IF plan->>'holidayShift'='sfs1930_173' THEN due:=gridex_business_expectations.shift_due_to_business_day_v1(due,plan->'nonWorkingDates');")
    expect(body.match(/shift_due_to_business_day_v1/g)).toHaveLength(1)
    // En andra körning möter en ändrad förkropp och vägrar.
    await expect(db.exec(sql)).rejects.toThrow(/holiday_shift_prerequisite_changed/)
    // 25.26 räknar om fristen efter en ny sändning. Helgflytten i kroppen är orörd.
    expect(readFileSync('supabase/schema.sql', 'utf8')).toContain(await afterRequeuePatches(db, 'gridex_business_expectations.mutate_v1(jsonb)', body))
    await db.close()
  })
})
