// ediel-defect: G2-D-Z13-NATAVTALSSTART
// Gridex Z13 som ESCO hålls inte längre när nätavtalets startdatum saknas; nätägarens
// bekräftelse fastställer perioden. Ett angivet startdatum prövas som förut.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { patchedBodies } from './helpers/schemaFunctionPatch'

const MIGRATION = '20261213100300_ediel_z13_period_from_grid_confirmation.sql'
const EVAL = 'gridex_service_permission.evaluate_request_period_v1('
const TIMING = 'gridex_service_permission.current_request_timing_v1('

describe('Z13 utan nätavtalsstart (G2-D-Z13-NATAVTALSSTART)', () => {
  it('perioden prövas utan nätavtalsstart, och en andra körning vägras', async () => {
    const { db, bodies } = await patchedBodies(MIGRATION, [EVAL, TIMING], ['gridex_service_permission'])
    expect(bodies[TIMING]).not.toContain('x.permission_network_contract_start IS NOT NULL')
    const prov = async (networkStart: string | null) => (await db.query<{ r: Record<string, unknown> }>(
      `SELECT gridex_service_permission.evaluate_request_period_v1('V','2026-12-01T00:00:00+01:00'::timestamptz,null,'2026-12-10'::date,$1::date,null) r`, [networkStart])).rows[0].r
    expect(await prov(null)).toMatchObject({ status: 'authorized', networkStartFromGridConfirmation: true })
    expect(await prov('2026-12-05')).toMatchObject({ status: 'held', networkStartFromGridConfirmation: false })
    expect(await prov('2026-11-01')).toMatchObject({ status: 'authorized' })
    await expect(db.exec(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))).rejects.toThrow(/z13_network_start_prerequisite_changed/)
    await db.close()
  })
})
