// ediel-defect: G2-Z03C-SPARR
// Kundens ånger ska kunna verkställas: Z03C på Z03L skickas omedelbart även efter
// startdagen minus 4 (så långt som möjligt, före start), och Z03C på Z03LK till och
// med startdagen (EIFS 2025:1 10 kap. 3 §, 11 kap. 8 §; EMH §4.1.7; TF-05).
import { describe, expect, it } from 'vitest'
import { assessWithdrawal } from '@/lib/customer-cases/engine'
import { patchedBodies } from './helpers/schemaFunctionPatch'

const MIGRATION = '20261213100000_ediel_z03c_send_while_possible.sql'
const FUNCTION = 'gridex_switch_cancellations.context_v1('

const base = {
  caseType: 'withdrawal',
  agreementChannel: 'web',
  isDistanceAgreement: true,
  agreementCreatedAt: '2026-12-01T10:00:00Z',
  withdrawalInformationSentAt: '2026-12-01T10:00:00Z',
  withdrawalRequestedAt: '2026-12-08T10:00:00Z',
  prodatSentAt: '2026-12-02T10:00:00Z',
  deliveryStartAt: '2026-12-10T00:00:00+01:00',
}

describe('assessWithdrawal skiljer Z03L och Z03LK (G2-Z03C-SPARR)', () => {
  it('LK: återtag kan skickas till och med startdagen', () => {
    const lk = assessWithdrawal({ ...base, switchSubtype: 'LK', now: new Date('2026-12-09T22:00:00Z') })
    expect(lk.scenario).toBe('after_prodat_before_start')
    expect(lk.cancellationRequired).toBe(true)
  })
  it('L: efter startdagen minus 4 skickas återtaget ändå före start', () => {
    const l = assessWithdrawal({ ...base, switchSubtype: 'L', now: new Date('2026-12-08T10:00:00Z') })
    expect(l.switchCanBeStopped).toBe(true)
    expect(l.cancellationRequired).toBe(true)
  })
  it('efter start kan bytet inte stoppas', () => {
    const l = assessWithdrawal({ ...base, switchSubtype: 'L', now: new Date('2026-12-10T10:00:00Z') })
    expect(l.scenario).toBe('cannot_stop_switch')
    const lk = assessWithdrawal({ ...base, switchSubtype: 'LK', now: new Date('2026-12-10T23:30:00Z') })
    expect(lk.scenario).toBe('cannot_stop_switch')
  })
})

describe('SQL-spärren för Z03C (G2-Z03C-SPARR)', () => {
  it('håller bara efter start (L) eller efter startdagen (LK), och en andra körning vägras', async () => {
    const { db, bodies } = await patchedBodies(MIGRATION, [FUNCTION], ['gridex_switch_cancellations'])
    const body = bodies[FUNCTION]
    expect(body).not.toContain('today>deadline')
    // PL/pgSQL läser IF-villkoret fram till första THEN: den bytta raden måste gå att kompilera.
    const guardLine = body.split('\n').find((line) => line.includes('source_z03_cancellation_calendar_window'))!
    await db.exec(`SET check_function_bodies = on; CREATE FUNCTION pg_temp.z03c_guard_compiles(own jsonb, today date, start_day date, deadline date) RETURNS jsonb LANGUAGE plpgsql AS $guard$ DECLARE s record; BEGIN ${guardLine} RETURN NULL; END $guard$; SET check_function_bodies = off;`)
    const predicate = /\(today>start_day OR today=start_day AND own->>'reason' IS NOT DISTINCT FROM 'Z22'\)/.exec(body)
    expect(predicate).not.toBeNull()
    const held = async (reason: string, today: string, start: string) =>
      (await db.query<{ held: boolean }>(`SELECT ${predicate![0]} AS held FROM (SELECT $1::jsonb own, $2::date today, $3::date start_day) x`, [JSON.stringify({ reason }), today, start])).rows[0].held
    expect(await held('Z22', '2026-12-08', '2026-12-10')).toBe(false)
    // C03-L3-ALLOW: the native C03-L3-HOLD (Z03L held on start-3) was removed with the old
    // start-4 spärr; start-4 and start-3 are now allowed and only the start day holds.
    expect(await held('Z22', '2026-12-06', '2026-12-10')).toBe(false)
    expect(await held('Z22', '2026-12-07', '2026-12-10')).toBe(false)
    expect(await held('Z22', '2026-12-09', '2026-12-10')).toBe(false)
    expect(await held('Z22', '2026-12-10', '2026-12-10')).toBe(true)
    expect(await held('Z23', '2026-12-10', '2026-12-10')).toBe(false)
    expect(await held('Z23', '2026-12-11', '2026-12-10')).toBe(true)
    await expect(db.exec((await import('node:fs')).readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))).rejects.toThrow(/z03c_window_prerequisite_changed/)
    await db.close()
  })
})
