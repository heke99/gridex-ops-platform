// ediel-rule: ACK-FRIST-30MIN, Z04L-FRIST, Z02-SVAR-FRIST, Z14-SVAR-FRIST, Z06F-MATMETOD-FRIST, Z10M-FRIST, Z03L-SANDFONSTER, Z03LK-SANDFONSTER, Z03C-SANDFONSTER-L, Z03C-SANDFONSTER-LK, Z13V-STARTFONSTER, Z13VH-PERIODFONSTER, PRODAT-VERSION-SAND, PRODAT-VERSION-MOTTAG, UTILTS-VERSION, CONTRL-VERSION
// Kontrollerar att varje matris-ID och varje citat i registret finns ordagrant i
// den låsta regelmatrisen v55 (hela exporten i quality/sources, steg 6) eller i det
// angivna dokumentet. v54-utdraget, hela v54-exporten och planen i granskningskatalogen
// prövas alltid; saknas katalogen eller en fil, eller avviker en fil, failar testet.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import type { Kalla, Regel } from '@/lib/ediel/rules/defineRule'

// Regelfilerna importeras först när registerkontrollen är grön.
const { checkEdielRuleRegistry } = createRequire(import.meta.url)('../scripts/check-ediel-rule-registry.cjs') as {
  checkEdielRuleRegistry: (root?: string) => string[]
}
const forhandskontroll = checkEdielRuleRegistry(path.resolve(__dirname, '..'))
if (forhandskontroll.length) throw new Error(`Registerkontrollen är röd:\n${forhandskontroll.join('\n')}`)
const { ALL_RULES } = await import('@/lib/ediel/rules/index.generated')

type Rad = Record<string, unknown> & { id: string; kalla_dokument: string; kalla_sida: string }

const ROOT = path.resolve(__dirname, '..')
const AUDIT = 'quality/audits/ediel-regelgranskning-2026-12-03'
// Lokalt kan granskningskatalogen anges med EDIEL_AUDIT_DIR (t.ex. en annan arbetskopia).
const auditDir = process.env.EDIEL_AUDIT_DIR ?? path.join(ROOT, AUDIT)
const iAudit = (relative: string) =>
  relative.startsWith(`${AUDIT}/`) ? path.join(auditDir, relative.slice(AUDIT.length + 1)) : path.join(ROOT, relative)

const utdrag = JSON.parse(
  readFileSync(path.join(ROOT, 'quality/sources/ediel-regelmatris-v54/regelregister-utdrag.json'), 'utf8'),
) as { export: { fil: string; sha256: string; antal: number }; falt: string[]; rader: Rad[] }
const rader = new Map(utdrag.rader.map((rad) => [rad.id, rad]))
// Den låsta regelmatrisen v55 (steg 6) gäller för varje rad som finns där; v54-utdraget
// används bara för ett matris-ID som saknas i v55.
const v55Fil = path.join(ROOT, 'quality/sources/ediel-regelmatris-v55/regler_v55.jsonl.gz')
const v55 = new Map<string, Rad>(
  gunzipSync(readFileSync(v55Fil))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((rad) => JSON.parse(rad) as Rad)
    .map((rad) => [rad.id, rad]),
)
// Den låsta v56-exporten (quality/sources/ediel-regelmatris-v56) används bara för ett
// matris-ID som saknas i v55, t.ex. raderna som ägarbesluten delade (Ä4).
const v56 = new Map<string, Rad>(
  gunzipSync(readFileSync(path.join(ROOT, 'quality/sources/ediel-regelmatris-v56/regler_v56.jsonl.gz')))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((rad) => JSON.parse(rad) as Rad)
    .map((rad) => [rad.id, rad]),
)
const rad = (id: string) => v55.get(id) ?? v56.get(id) ?? rader.get(id)
// Spår 6a:s utdrag ur samma låsta export; prövas ordagrant mot exporten nedan.
const utdragV55 = JSON.parse(
  readFileSync(path.join(ROOT, 'quality/sources/ediel-regelregister/regelmatris-v55-utdrag.json'), 'utf8'),
) as { export: { fil: string; versions_id: string; sha256: string; antal: number }; falt: string[]; rader: Rad[] }

const regler = ALL_RULES as readonly Regel[]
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

describe('registret mot regelmatris v55 och v54-utdraget', () => {
  it('varje matris-ID finns i utdraget, och utdraget har inga överblivna rader', () => {
    expect([...refererade].filter((id) => !rad(id))).toEqual([])
    expect(utdrag.rader.map((rad) => rad.id).filter((id) => !refererade.has(id))).toEqual([])
  })

  it('varje matriskälla har ordagrant dokument, avsnitt och citat ur sin rad', () => {
    for (const { rule, kalla } of kallor) {
      expect(kalla.matrisId || kalla.fil, `${rule.id}: källan saknar matrisId och fil`).toBeTruthy()
      if (!kalla.matrisId) continue
      const matrisrad = rad(kalla.matrisId)
      expect(matrisrad, `${rule.id}: ${kalla.matrisId} saknas`).toBeDefined()
      expect(kalla.dokument).toBe(matrisrad!.kalla_dokument)
      expect(kalla.avsnitt).toBe(matrisrad!.kalla_sida)
      const text = String(matrisrad![kalla.matrisFalt ?? 'kalla_citat'])
      expect(text.includes(kalla.citat), `${rule.id}: citat ur ${kalla.matrisId}.${kalla.matrisFalt ?? 'kalla_citat'}`).toBe(true)
    }
  })

  it('granskningskatalogen finns', () => {
    expect(existsSync(auditDir), auditDir).toBe(true)
  })

  it('källor med fil citeras ordagrant ur filen', () => {
    const medFil = kallor.filter(({ kalla }) => kalla.fil)
    expect(medFil.length).toBeGreaterThan(0)
    for (const { rule, kalla } of medFil) {
      expect(readFileSync(iAudit(kalla.fil!), 'utf8').includes(kalla.citat), `${rule.id}: citat ur ${kalla.fil}`).toBe(true)
    }
  })

  it('utdraget stämmer med hela exporten (regler_v54.jsonl.gz)', () => {
    const gz = readFileSync(iAudit(utdrag.export.fil))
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

describe('registrets utdrag ur den låsta regelmatrisen v55', () => {
  it('är hämtat ordagrant ur den låsta exporten (regelmatris-v55-omg20-47eec4ab1a66)', () => {
    const exporten = JSON.parse(readFileSync(path.join(ROOT, 'quality/sources/ediel-regelmatris-v55/EXPORT_v55.json'), 'utf8')) as {
      versions_id: string
      last: boolean
      filer: Record<string, { sha256: string }>
    }
    expect(exporten.last).toBe(true)
    expect(utdragV55.export.versions_id).toBe(exporten.versions_id)
    const gz = readFileSync(path.join(ROOT, utdragV55.export.fil))
    expect(createHash('sha256').update(gz).digest('hex')).toBe(utdragV55.export.sha256)
    expect(utdragV55.export.sha256).toBe(exporten.filer['regler_v55.jsonl.gz'].sha256)
    const alla = gunzipSync(gz)
      .toString('utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Rad)
    expect(alla).toHaveLength(utdragV55.export.antal)
    const perId = new Map(alla.map((rad) => [rad.id, rad]))
    for (const rad of utdragV55.rader) {
      const full = perId.get(rad.id)
      expect(full, rad.id).toBeDefined()
      expect(Object.fromEntries(utdragV55.falt.map((falt) => [falt, full![falt]]))).toEqual(rad)
    }
  })
})
