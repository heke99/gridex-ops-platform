// ediel-defect: G-PROVREGISTER
// Provregistret (TGT- och AGT-facit för PRODAT) ska följa provanvisningens steg i den låsta
// regelmatrisen v55 (fliken "Ediel provsteg", rader R-PRODAT-X-150–299): samma riktning
// (testaktören = Gridex), samma familj och meddelande, och samma utfall där steget anger ett.
// Exempel: AGT E5/E6 kräver positivt CONTRL och negativ APERAK (AGT PRODAT §3.3.3–3.3.4),
// TGT 1.2.5 och 2.1.1–2.1.3 är mottagning hos Gridex, och TGT 1.1.1 ska finnas.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { getEdielTgtTestCases } from '@/lib/ediel/testing/tgtRegistry'
import { EDIEL_AGT_SUPPLIER_2026A_CASES } from '@/lib/ediel/testing/agtRegistry'

type Rad = { id: string; flik: string; kolumner: Record<string, string> }
type Steg = { direction: 'inbound' | 'outbound'; family: string; code: string; outcome?: 'positive' | 'negative' }

const rader = gunzipSync(readFileSync(path.join(process.cwd(), 'quality/sources/ediel-regelmatris-v55/regler_v55.jsonl.gz')))
  .toString('utf8').split('\n').filter(Boolean).map((rad) => JSON.parse(rad) as Rad)
  .filter((rad) => rad.flik === 'Ediel provsteg' && rad.kolumner.Familj === 'PRODAT')

/** Provstegets händelse som ett väntat steg sett från testaktören (Gridex). */
function tolka(rad: Rad): Steg | null {
  const { Riktning: riktning, Händelse: text } = rad.kolumner
  if (riktning !== 'In' && riktning !== 'Ut') return null
  const direction = riktning === 'Ut' ? 'outbound' : 'inbound'
  const outcome = /\bpositiv/.test(text) ? 'positive' : /\bnegativ/.test(text) ? 'negative' : undefined
  const prodat = /PRODAT (Z\d\d)|[Ee]tt (Z\d\d)[A-Z]*-meddelande/.exec(text)
  if (prodat) return { direction, family: 'PRODAT', code: prodat[1] ?? prodat[2] }
  if (/CONTRL/.test(text)) return { direction, family: 'CONTRL', code: 'CONTRL', ...(outcome ? { outcome } : {}) }
  if (/APERAK/.test(text)) return { direction, family: 'APERAK', code: 'APERAK', ...(outcome ? { outcome } : {}) }
  throw new Error(`${rad.id}: okänt provsteg ${text}`)
}

/** Provens steg per prov-ID, i matrisens ordning. */
const prov = new Map<string, { rader: string[]; steg: Steg[]; roll: string }>()
for (const rad of [...rader].sort((a, b) => Number(a.kolumner.Ordning) - Number(b.kolumner.Ordning))) {
  const steg = tolka(rad)
  if (!steg) continue
  const post = prov.get(rad.kolumner['Prov-ID']) ?? { rader: [], steg: [], roll: rad.kolumner.Roll }
  post.rader.push(rad.id)
  post.steg.push(steg)
  prov.set(rad.kolumner['Prov-ID'], post)
}

const tgt = getEdielTgtTestCases().filter((testCase) => testCase.suite === 'PRODAT')
const registrets = (code: string, roll: string) => tgt.find((testCase) => testCase.testCaseCode.toUpperCase() === code.toUpperCase()
  && (roll === 'energitjänsteföretag' ? testCase.roleCode === 'esco' : testCase.roleCode === 'supplier'))

function jamforbar(steg: readonly { direction: string; family: string; code: string; outcome?: string }[], facit: readonly Steg[]) {
  return steg.map((s, index) => ({
    direction: s.direction,
    family: s.family,
    code: s.family === 'PRODAT' ? s.code.slice(0, 3) : s.code,
    ...(facit[index]?.outcome ? { outcome: s.outcome } : {}),
  }))
}

/**
 * Kvarstående avvikelse: TGT 1.2.5 är enligt provet mottagning av Z04 (R-PRODAT-X-215–217), men
 * registret och det registerstyrda TGT-flödet (tgtTestData, tgtEdifact, portalTestCustomer och
 * TGT-registerutkasten) bygger på att Gridex sänder Z03 och Z04D. Flödet måste göras om till en
 * mottagningskontroll innan registret kan rättas; testet nedan tvingar bort undantaget när det sker.
 */
const KANDA_AVVIKELSER: Record<string, string> = {
  'GT-1.2.5': 'registerstyrt TGT-flöde bygger på utgående Z03/Z04D',
}

describe('G-PROVREGISTER: TGT-registret följer provanvisningens steg (GT §5)', () => {
  const tgtProv = [...prov.entries()].filter(([id]) => id.startsWith('GT-') && !id.startsWith('GT-U'))

  it('matrisen har PRODAT-proven för TGT', () => {
    expect(tgtProv.length).toBeGreaterThanOrEqual(30)
  })

  it.each(Object.keys(KANDA_AVVIKELSER))('%s avviker fortfarande (ta bort undantaget när registret rättas)', (id) => {
    const facit = prov.get(id)!
    expect(jamforbar(registrets(id.slice(3), facit.roll)!.expectedSteps, facit.steg)).not.toEqual(facit.steg)
  })

  it.each(tgtProv.filter(([id]) => !(id in KANDA_AVVIKELSER)))('%s finns i registret med samma steg som provet', (id, facit) => {
    const testCase = registrets(id.slice(3), facit.roll)
    expect(testCase, `${id} (${facit.rader.join(', ')}) saknas i TGT-registret`).toBeDefined()
    expect(jamforbar(testCase!.expectedSteps, facit.steg), facit.rader.join(', ')).toEqual(facit.steg)
  })
})

describe('G-PROVREGISTER: AGT-facit för elhandlare och energitjänsteföretag (AT §3.2–3.3)', () => {
  const agtProv = [...prov.entries()].filter(([id]) => id.startsWith('AT-'))

  it.each(agtProv.filter(([id]) => id.startsWith('AT-E')))('%s (energitjänsteföretag) har samma steg som provet', (id, facit) => {
    const testCase = registrets(id.slice(3), 'energitjänsteföretag')
    expect(testCase, `${id} saknas`).toBeDefined()
    expect(jamforbar(testCase!.expectedSteps, facit.steg), facit.rader.join(', ')).toEqual(facit.steg)
  })

  it('AGT E5 och E6: positivt CONTRL och negativ APERAK från Gridex (R-PRODAT-X-184/185, 188/189)', () => {
    for (const code of ['E5', 'E6']) {
      const steps = registrets(code, 'energitjänsteföretag')!.expectedSteps
      expect(steps.filter((step) => step.direction === 'outbound').map((step) => [step.family, step.outcome])).toEqual([
        ['CONTRL', 'positive'],
        ['APERAK', 'negative'],
      ])
    }
  })

  it.each(agtProv.filter(([id]) => id.startsWith('AT-L')))('%s (elhandlare) har samma steg som provet', (id, facit) => {
    const testCase = EDIEL_AGT_SUPPLIER_2026A_CASES.find((candidate) => candidate.testCaseCode === id.slice(3))
    expect(testCase, `${id} saknas`).toBeDefined()
    // AGT-stegen bär inget eget utfall; facit står i expectedResponses (t.ex. positive_contrl, negative_aperak).
    const svar = (family: string) => testCase!.expectedResponses.find((r) => r.endsWith(`_${family.toLowerCase()}`))?.split('_')[0]
    const steg = testCase!.expectedSteps.map((step) => ({ direction: step.direction, family: step.family, code: step.code,
      outcome: step.family === 'CONTRL' || step.family === 'APERAK' ? svar(step.family) : undefined }))
    expect(jamforbar(steg, facit.steg),
      facit.rader.join(', ')).toEqual(facit.steg)
  })
})
