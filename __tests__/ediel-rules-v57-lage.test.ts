// Regelmatris v57 (omgång 22): varje regel vars matrisrad ändrades eller lades till i v57
// går i läget logg eller manuell, aldrig aktiv, tills beteendet är jämfört. (v56-ändringarna
// i handskrivna regler, t.ex. UTILTS-MOTT-313-KOD, togs in och prövades tidigare.)
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { allGeneratedRuleIds, allRuleIds, getRule } from '@/lib/ediel/rules/registry'

const ROOT = path.resolve(__dirname, '..')
const rader = gunzipSync(readFileSync(path.join(ROOT, 'quality/sources/ediel-regelmatris-v57/regler_v57.jsonl.gz')))
  .toString('utf8')
  .split('\n')
  .filter((rad) => rad.trim() !== '')
  .map((rad) => JSON.parse(rad) as { id: string; andringar_v57?: string[] })

const andrade = new Set(rader.filter((rad) => (rad.andringar_v57?.length ?? 0) > 0).map((rad) => rad.id))

describe('regelmatris v57: ändrade regler går i läget logg', () => {
  it('v57 har ändrade rader', () => {
    expect(andrade.has('FK-PF-Z02L-209')).toBe(true)
    expect(andrade.has('KAT-PRODAT-Z01-235')).toBe(true)
    expect(andrade.has('G2-DGI-HOLD-E50')).toBe(true)
  })

  it('ingen period med en ändrad matrisrad är aktiv', () => {
    const traffar: string[] = []
    const aktiva: string[] = []
    for (const id of [...allRuleIds(), ...allGeneratedRuleIds()]) {
      for (const period of getRule(id).perioder) {
        if (!(period.matrisId ?? []).some((m) => andrade.has(m))) continue
        traffar.push(id)
        if (period.lage === 'aktiv') aktiva.push(id)
      }
    }
    expect(traffar.length).toBeGreaterThan(40)
    expect(traffar).toEqual(expect.arrayContaining(['KAT-PRODAT-Z01-235', 'G2-DGI-HOLD-E50', 'M01-APERAK-RFF-ORDNING']))
    expect(aktiva).toEqual([])
  })
})
