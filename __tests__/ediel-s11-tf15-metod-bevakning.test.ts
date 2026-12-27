// Rättningsplanen: TF-15, TM-METHOD40 (rättningsplanen steg 11)
// Bevakningsdagen för nätets Z06 efter egen Z09F/G är den senare av
// mottagningsdag + 40 och giltighetsdatum (matrisrad TF-15).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EDIEL_METERING_METHOD_EXPECTATION_CONSTRAINTS } from '@/lib/ediel/meteringMethodExpectationPolicy'
import { afterRequeuePatches } from './helpers/requeuePatches'
import { patchedBodies, schemaFunctionDefinition } from './helpers/schemaFunctionPatch'

const MIGRATION = '20261212300300_ediel_method_watch_later_of_receipt_and_validity.sql'
const FUNCTIONS = [
  'gridex_method_expectations.require_binding_v1(',
  'gridex_method_expectations.mutate_before_requested_method_original_v1(',
]
const published = () => {
  const sql = readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8')
  const literal = /FROM \(SELECT '((?:[^']|'')*)'::jsonb value\) edition;/.exec(sql)![1]
  return JSON.parse(literal.replaceAll("''", "'")) as { sourceVersion: string; projection: unknown }
}

describe('TM-METHOD40 enligt TF-15', () => {
  it('projektionen anger den senare av mottagning + 40 och giltighetsdatum', () => {
    expect(EDIEL_METERING_METHOD_EXPECTATION_CONSTRAINTS.constraint).toMatchObject({
      kind: 'later_of_receipt_plus_offset_and_validity', receiptAnchor: 'actual_accepted_smtp_observed_at', offset: 40 })
    expect(published().projection).toEqual(JSON.parse(JSON.stringify(EDIEL_METERING_METHOD_EXPECTATION_CONSTRAINTS)))
  })

  it('SQL läser den nya utgåvan och räknar förfallodagen enligt TF-15', async () => {
    const { db, bodies } = await patchedBodies(MIGRATION, FUNCTIONS, ['gridex_method_expectations'],
      'CREATE TABLE public.ediel_messages(id uuid); CREATE TABLE gridex_method_expectations.editions(source_version text PRIMARY KEY,input_manifest jsonb,projection jsonb);',
      // 25.26 bytte bara kontrollen av kvittot efter en ny sändning. Raden som räknar förfallodagen är orörd.
      async (db, name, body) => name === FUNCTIONS[1] ? afterRequeuePatches(db, `${name}jsonb)`, body) : body)
    const version = published().sourceVersion
    for (const body of Object.values(bodies)) {
      expect(body).toContain(`source_version='${version}'`)
      expect(body).not.toContain('2c97fad0987131bb221c6bafb4c7c21183f6d7168a57486199b228cf1e452f31')
    }
    const due = /due_day:=greatest\([^;]*;/.exec(bodies[FUNCTIONS[1]])![0]
    const now = schemaFunctionDefinition(FUNCTIONS[1], null)
    expect(now.match(/due_day:=[^;]*;/g)).toEqual([due])
    await db.exec(`CREATE FUNCTION pg_temp.due(accepted jsonb, cfg jsonb, day date) RETURNS date LANGUAGE plpgsql AS $$DECLARE due_day date;BEGIN ${due} RETURN due_day;END$$;`)
    const at = async (observedAt: string, validity: string) => (await db.query<{ d: string }>(
      "SELECT pg_temp.due($1::jsonb,'{\"offset\":40}'::jsonb,$2::date)::text d", [JSON.stringify({ observedAt }), validity])).rows[0].d
    // Giltighet nära mottagningen: mottagning + 40.
    expect(await at('2026-12-10T09:00:00Z', '2026-12-15')).toBe('2027-01-19')
    // Giltighet långt fram: giltighetsdatumet.
    expect(await at('2026-12-10T09:00:00Z', '2027-03-01')).toBe('2027-03-01')
    // Mottagningsdagen räknas i Stockholm (23:30 UTC är nästa dag).
    expect(await at('2026-12-10T23:30:00Z', '2026-12-11')).toBe('2027-01-20')
    await expect(db.exec(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))).rejects.toThrow()
    await db.close()
  })
})
