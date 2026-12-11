// ediel-defect: G2-TESTLANK (rättningsplanen steg 13; Gridex-krav V33-WIRE-K03)
// De tryckta UTILTS-objektexemplen (1b, 2 och den negativa ramen i 3 m.fl.) är
// egna testfall: varje V33-WIRE-OBJ-rad i den låsta matrisen v55 körs genom
// kuvertvalideringen, och räknar- och referensutfallet ska stämma med radens
// fysiska kontroll.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'

type Row = { id: string; kolumner: Record<string, string> }
const rows: Row[] = gunzipSync(readFileSync('quality/audits/ediel-regelgranskning-2026-12-03/regelmatris-v55/regler_v55.jsonl.gz'))
  .toString('utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Row)
  .filter((row) => /^V33-WIRE-OBJ-\d+$/.test(row.id) && row.kolumner?.['Maskerad tråd'] && row.kolumner?.['Fysisk kontroll'])

function kontroll(text: string): Record<string, string> {
  return Object.fromEntries(text.split('\n').map((line) => line.split(' = ').map((part) => part.trim()) as [string, string]))
}

describe('tryckta UTILTS-objektexempel som egna testfall', () => {
  it('matrisen har exemplen', () => {
    expect(rows.length).toBeGreaterThanOrEqual(30)
    expect(rows.map((row) => row.id)).toEqual(expect.arrayContaining(['V33-WIRE-OBJ-01', 'V33-WIRE-OBJ-02', 'V33-WIRE-OBJ-15']))
  })

  it.each(rows.map((row) => [row.id, row] as const))('%s', (_id, row) => {
    const fysisk = kontroll(row.kolumner['Fysisk kontroll'])
    const codes = validateEdifactEnvelope(row.kolumner['Maskerad tråd']).issues.map((issue) => issue.code)
    if (fysisk.har_UNT_UNZ === 'False') return expect(codes.length).toBeGreaterThan(0)
    expect(codes.includes('unt_count_mismatch'), 'UNT-räknaren').toBe(fysisk.unt_antal_matchar !== 'True')
    expect(codes.includes('unz_unb_reference_mismatch'), 'UNB/UNZ-referensen').toBe(fysisk.unb_unz_referens_lika !== 'True')
  })
})
