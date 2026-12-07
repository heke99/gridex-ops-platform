// ediel-rule: ACK-FRIST-30MIN, Z04L-FRIST
// Kontrollerar att varje matris-ID och varje citat i registret finns ordagrant i
// regelmatris v54. Utdraget i quality/sources prövas alltid; hela exporten
// (regler_v54.jsonl.gz) prövas när den finns, eftersom den ännu inte ligger på
// main (AR-B1). Sökväg kan anges med EDIEL_V54_EXPORT.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { AnyRegel, Kalla } from '@/lib/ediel/rules/defineRule'
import { ALL_RULES } from '@/lib/ediel/rules/index.generated'

type Rad = Record<string, unknown> & {
  id: string
  kalla_dokument: string
  kalla_sida: string
  kalla_citat: string
}

const ROOT = path.resolve(__dirname, '..')
const utdrag = JSON.parse(
  readFileSync(path.join(ROOT, 'quality/sources/ediel-regelmatris-v54/regelregister-utdrag.json'), 'utf8'),
) as { export: { fil: string; sha256: string; antal: number }; falt: string[]; rader: Rad[] }
const rader = new Map(utdrag.rader.map((rad) => [rad.id, rad]))
const exportPath = process.env.EDIEL_V54_EXPORT ?? path.join(ROOT, utdrag.export.fil)

const regler = ALL_RULES as readonly AnyRegel[]
const perioder = regler.flatMap((rule) => rule.perioder.map((period) => ({ rule, period })))
const kallor = perioder.flatMap(({ rule, period }) =>
  [period.kalla, ...(period.ovrigaKallor ?? []), ...(period.avvikelser ?? []).flatMap((a) => a.kallor)].map(
    (kalla: Kalla) => ({ rule, kalla }),
  ),
)
const refererade = new Set([
  ...perioder.flatMap(({ period }) => period.matrisId),
  ...kallor.flatMap(({ kalla }) => (kalla.matrisId ? [kalla.matrisId] : [])),
])

describe('registret mot regelmatris v54', () => {
  it('varje matris-ID finns i utdraget, och utdraget har inga överblivna rader', () => {
    expect([...refererade].filter((id) => !rader.has(id))).toEqual([])
    expect(utdrag.rader.map((rad) => rad.id).filter((id) => !refererade.has(id))).toEqual([])
  })

  it('varje källa har matrisrad, och dokument, avsnitt och citat är ordagranna', () => {
    for (const { rule, kalla } of kallor) {
      const rad = kalla.matrisId ? rader.get(kalla.matrisId) : undefined
      expect(rad, `${rule.id}: källan saknar matrisrad`).toBeDefined()
      expect(kalla.dokument).toBe(rad!.kalla_dokument)
      expect(kalla.avsnitt).toBe(rad!.kalla_sida)
      expect(rad!.kalla_citat.includes(kalla.citat), `${rule.id}: citat ur ${kalla.matrisId}`).toBe(true)
    }
  })

  it.skipIf(!existsSync(exportPath))('utdraget stämmer med hela exporten (regler_v54.jsonl.gz)', () => {
    const gz = readFileSync(exportPath)
    expect(createHash('sha256').update(gz).digest('hex')).toBe(utdrag.export.sha256)
    const alla = gunzipSync(gz)
      .toString('utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Rad)
    expect(alla).toHaveLength(utdrag.export.antal)
    const perId = new Map(alla.map((rad) => [rad.id, rad]))
    expect(perId.size).toBe(alla.length) // kolumnen id är unik
    for (const rad of utdrag.rader) {
      const full = perId.get(rad.id)
      expect(full, rad.id).toBeDefined()
      expect(Object.fromEntries(utdrag.falt.map((falt) => [falt, full![falt]]))).toEqual(rad)
    }
  })
})
