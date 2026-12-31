// Rättningsplanen: G2-Z04LK-DATUM (rättningsplanen steg 11)
// Z04LK (orsak Z23) godtas med ett styrkt inflyttningsdatum inom ±15 dagar från eget Z03LK.
import { describe, expect, it } from 'vitest'
import { patchedBodies } from './helpers/schemaFunctionPatch'

const MIGRATION = '20261212300400_ediel_z04lk_move_in_date_within_15_days.sql'
const FUNCTIONS = [
  'gridex_received_sources.normal_switch_confirm_v1(',
  'gridex_received_sources.normal_switch_confirm_mixed_v1(',
  'gridex_received_sources.normal_switch_scope_effect_v1(',
]
const SENDER_ANCHOR = ' basis:=gridex_ediel_inbound_context.require_v1(m.company_id,m.id);'
const SENDER_CHECK = " IF gridex_received_sources.prodat_sender_transport_v1(m.environment,m.raw_payload,coalesce(m.message_received_at,m.created_at)) NOT IN('own','registered') THEN RETURN jsonb_build_object('applied',false,'reason','sender_transport_mandate_required');END IF;\n"

describe('Z04LK med avvikande inflyttningsdatum (G2-Z04LK-DATUM)', () => {
  it('byter startjämförelsen i alla tre mottagarfunktionerna, och en andra körning vägras', async () => {
    const { db, bodies } = await patchedBodies(MIGRATION, FUNCTIONS, ['gridex_received_sources'], '',
      // 20270120679360 lade bara till kontrollen av parten i UNB före första effekten.
      async (_db, name, body) => {
        if (name !== FUNCTIONS[2]) return body
        expect(body.split(SENDER_ANCHOR)).toHaveLength(2)
        return body.replace(SENDER_ANCHOR, () => SENDER_CHECK + SENDER_ANCHOR)
      })
    for (const body of Object.values(bodies)) {
      expect(body.match(/o->>'reason'='Z23' AND own->>'reason'='Z23'/g)).toHaveLength(2)
      expect(body.match(/<=15\)\)/g)).toHaveLength(2)
    }
    await expect(db.exec((await import('node:fs')).readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))).rejects.toThrow(/z04lk_date_prerequisite_changed/)

    // Predikatet ur förkroppen, prövat mot exemplen i handboken (önskat 1 februari).
    const predicate = /\(o->>'start'=own->>'start' OR \(o->>'reason'='Z23'[^\n]*?<=15\)\)/.exec(bodies[FUNCTIONS[0]])![0]
    const matches = async (sent: Record<string, string>, z04: Record<string, string>) =>
      (await db.query<{ ok: boolean }>(`SELECT ${predicate} AS ok FROM (SELECT $1::jsonb o, $2::jsonb own) x`, [JSON.stringify(sent), JSON.stringify(z04)])).rows[0].ok
    const lk = (start: string) => ({ reason: 'Z23', start })
    expect(await matches(lk('202702010000'), lk('202702130000'))).toBe(true)
    expect(await matches(lk('202702010000'), lk('202702160000'))).toBe(true)
    expect(await matches(lk('202702010000'), lk('202701170000'))).toBe(true)
    expect(await matches(lk('202702010000'), lk('202702170000'))).toBe(false)
    // Leverantörsbyte (Z03L, inte Z23) kräver fortfarande samma start.
    expect(await matches({ reason: 'E03', start: '202702010000' }, { reason: 'E03', start: '202702020000' })).toBe(false)
    expect(await matches({ reason: 'E03', start: '202702010000' }, { reason: 'E03', start: '202702010000' })).toBe(true)
    await db.close()
  })
})
