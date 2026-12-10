// ediel-rule: ACK-FRIST-30MIN, Z04L-FRIST, Z02-SVAR-FRIST, Z14-SVAR-FRIST, Z06F-MATMETOD-FRIST, Z10M-FRIST, Z03L-SANDFONSTER, Z03LK-SANDFONSTER, Z03C-SANDFONSTER-L, Z03C-SANDFONSTER-LK, Z13V-STARTFONSTER, Z13VH-PERIODFONSTER, PRODAT-VERSION-SAND, PRODAT-VERSION-MOTTAG, UTILTS-VERSION, CONTRL-VERSION
// Kontrollerar att varje matris-ID och varje citat i registret finns ordagrant i
// den låsta regelmatrisen v55 (hela exporten i quality/sources, steg 6) eller i det
// angivna dokumentet. Planen prövas när granskningskatalogen finns; finns katalogen
// men en fil saknas eller avviker, failar testet.
// TODO(#1339): ta bort skipIf när granskningskatalogen finns på main.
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
// Är variabeln satt krävs katalogen: testerna körs och failar om den saknas.
const uttryckligAuditDir = process.env.EDIEL_AUDIT_DIR !== undefined
const auditDir = process.env.EDIEL_AUDIT_DIR ?? path.join(ROOT, AUDIT)
const hoppaOver = !uttryckligAuditDir && !existsSync(auditDir)
const iAudit = (relative: string) =>
  relative.startsWith(`${AUDIT}/`) ? path.join(auditDir, relative.slice(AUDIT.length + 1)) : path.join(ROOT, relative)

// Den låsta exporten (EXPORT_v55.json anger fil, sha256 och antal rader).
const SOURCES = 'quality/sources/ediel-regelmatris-v55'
const exporten = JSON.parse(readFileSync(path.join(ROOT, SOURCES, 'EXPORT_v55.json'), 'utf8')) as {
  filer: Record<string, { sha256: string }>
}
const gz = readFileSync(path.join(ROOT, SOURCES, 'regler_v55.jsonl.gz'))
const allaRader = gunzipSync(gz)
  .toString('utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Rad)
const rader = new Map(allaRader.map((rad) => [rad.id, rad]))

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

describe('registret mot regelmatris v55', () => {
  it('läser den låsta exporten med unika id', () => {
    expect(createHash('sha256').update(gz).digest('hex')).toBe(exporten.filer['regler_v55.jsonl.gz'].sha256)
    expect(rader.size).toBe(allaRader.length) // kolumnen id är unik
  })

  it('varje matris-ID finns i den låsta exporten', () => {
    expect([...refererade].filter((id) => !rader.has(id))).toEqual([])
  })

  it('varje matriskälla har ordagrant dokument, avsnitt och citat ur sin rad', () => {
    for (const { rule, kalla } of kallor) {
      expect(kalla.matrisId || kalla.fil, `${rule.id}: källan saknar matrisId och fil`).toBeTruthy()
      if (!kalla.matrisId) continue
      const rad = rader.get(kalla.matrisId)
      expect(rad, `${rule.id}: ${kalla.matrisId} saknas`).toBeDefined()
      expect(kalla.dokument).toBe(rad!.kalla_dokument)
      expect(kalla.avsnitt).toBe(rad!.kalla_sida)
      const text = String(rad![kalla.matrisFalt ?? 'kalla_citat'])
      expect(text.includes(kalla.citat), `${rule.id}: citat ur ${kalla.matrisId}.${kalla.matrisFalt ?? 'kalla_citat'}`).toBe(true)
    }
  })

  it.runIf(uttryckligAuditDir)('EDIEL_AUDIT_DIR pekar på en befintlig katalog', () => {
    expect(existsSync(auditDir), auditDir).toBe(true)
  })

  it.skipIf(hoppaOver)('källor med fil citeras ordagrant ur filen', () => {
    const medFil = kallor.filter(({ kalla }) => kalla.fil)
    expect(medFil.length).toBeGreaterThan(0)
    for (const { rule, kalla } of medFil) {
      expect(readFileSync(iAudit(kalla.fil!), 'utf8').includes(kalla.citat), `${rule.id}: citat ur ${kalla.fil}`).toBe(true)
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
