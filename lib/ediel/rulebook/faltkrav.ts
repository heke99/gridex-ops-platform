// Fältkrav från regelregistret med kompletterande närvaro per variant i R44.3 P27.
// P26 behåller katalogens övergångsregler nedan.
//
// Ägarbeslut 2026-12-10: matrisen vinner, katalogen fyller luckor.
// - Matrisens fältregler (params.falt och params.rdo) för meddelandet gäller. Är
//   varianterna oeniga gäller D: kravet beror på varianten.
// - Saknar matrisen raden gäller katalogregeln (KAT-, säkerhet HÄRLEDD) som
//   scripts/generate-ediel-faltkatalog-v57.cjs har gjort av den gamla katalogens värde.
// - Avviker matrisen från katalogen (37 celler) körs matrisens värde först i läget logg
//   (rättningsplanen steg 6, utrullning): katalogregeln med params.matrisRdo gäller, och
//   faltkravMatrisLogg ger matrisens värde för jämförelsen. Byte till matrisens värde kräver
//   att villkorsmotorn för D-fält (steg 7/11) följer med; då tas katalogregeln bort.
// - Ingen regel: fältet används inte i meddelandet ('-').
//
// Reglerna läses i stegen validering (mottagning) och sandning.

import { prodat27Presence } from './prodat27Presence'
import { rulesForStage } from '@/lib/ediel/rules/registry'
import { KATALOG_PREFIX } from '@/lib/ediel/rules/generatedFormat'
import type { Familj } from '@/lib/ediel/rules/defineRule'

export type Faltkrav = 'R' | 'D' | 'O' | 'X' | '-'
export type FaltkravFamilj = Extract<Familj, 'PRODAT' | 'UTILTS'>

/**
 * Dagen då fältkraven läses när anroparen inte anger någon: första dagen för den utgåva som
 * katalogerna beskrev (PRODAT 26.A, UTILTS 25.A-5). Utgåvebytet till 27.A ägs av steg 7.
 */
export const FALTKRAV_REFERENSDATUM: Readonly<Record<FaltkravFamilj, string>> = Object.freeze({ PRODAT: '2026-04-01', UTILTS: '2026-10-01' })

type Rad = { readonly rdo: string; readonly katalog: boolean; readonly semantik: string | null; readonly matrisRdo: string | null }
// familj|datum → "meddelande|fält" → rader. Byggs en gång per familj och dag ur två registeranrop.
const CACHE = new Map<string, ReadonlyMap<string, readonly Rad[]>>()

function familjensFalt(familj: FaltkravFamilj, at: string): ReadonlyMap<string, readonly Rad[]> {
  const nyckel = `${familj}|${at}`
  const cachad = CACHE.get(nyckel)
  if (cachad) return cachad
  const karta = new Map<string, Rad[]>()
  const datum = `${at}T12:00:00+01:00`
  for (const steg of ['validering', 'sandning'] as const) {
    for (const regel of rulesForStage(steg, { familj, kategori: 'falt' }, datum)) {
      if (regel.kategori !== 'falt') continue
      const meddelanden = regel.scope.meddelanden.filter((m) => m.startsWith(`${familj} `)).map((m) => m.slice(familj.length + 1))
      if (!meddelanden.length) continue
      for (const period of regel.perioder) {
        const { falt, rdo, semantik, matrisRdo } = period.params as { falt?: unknown; rdo?: unknown; semantik?: unknown; matrisRdo?: unknown }
        if (typeof falt !== 'string' || typeof rdo !== 'string') continue
        if ((period.giltigFran && period.giltigFran > at) || (period.giltigTill && period.giltigTill < at)) continue
        const rad: Rad = {
          rdo,
          katalog: regel.id.startsWith(KATALOG_PREFIX),
          semantik: typeof semantik === 'string' ? semantik : null,
          matrisRdo: typeof matrisRdo === 'string' ? matrisRdo : null,
        }
        for (const meddelande of meddelanden) {
          const k = `${meddelande}|${falt}`
          const rader = karta.get(k) ?? []
          rader.push(rad)
          karta.set(k, rader)
        }
      }
    }
  }
  CACHE.set(nyckel, karta)
  return karta
}

function radernaFor(familj: FaltkravFamilj, meddelande: string, falt: string, at: string): readonly Rad[] {
  return familjensFalt(familj, at).get(`${String(meddelande).trim().toUpperCase()}|${falt}`) ?? []
}

/** Fältkravet för (familj, meddelande, fält) enligt registret. `semantik` skiljer katalogens grenar av ett fält. */
export function faltkrav(familj: FaltkravFamilj, meddelande: string, falt: string, options: { semantik?: string; at?: string; variant?: string } = {}): Faltkrav {
  const at = options.at ?? FALTKRAV_REFERENSDATUM[familj]
  const p27 = familj === 'PRODAT' && at >= '2027-04-01'
  if (options.variant !== undefined && !p27) throw new Error('Variantuppslag kräver PRODAT 27.A.')
  const presence = p27 ? prodat27Presence(meddelande, falt, options.variant) : undefined
  const rader = radernaFor(familj, meddelande, presence?.name ?? falt, at)
  if (presence?.usage) return presence.usage
  const iLogg = loggRad(rader, options.semantik)
  if (iLogg) return iLogg.rdo as Faltkrav
  const matris = rader.filter((r) => !r.katalog)
  if (matris.length) {
    const varden = [...new Set(matris.map((r) => r.rdo))]
    return (varden.length === 1 ? varden[0] : 'D') as Faltkrav
  }
  const katalog = rader.filter((r) => r.katalog && (!options.semantik || r.semantik === options.semantik))
  if (!katalog.length) return '-'
  const varden = [...new Set(katalog.map((r) => r.rdo))]
  return (varden.length === 1 ? varden[0] : 'D') as Faltkrav
}

function loggRad(rader: readonly Rad[], semantik: string | undefined): Rad | undefined {
  return rader.find((r) => r.katalog && r.matrisRdo !== null && (!semantik || !r.semantik || r.semantik === semantik))
}

/**
 * Matrisens värde för en cell vars matrisvärde körs i läget logg, annars null. Används för
 * jämförelsen innan matrisens värde blir aktivt.
 */
export function faltkravMatrisLogg(familj: FaltkravFamilj, meddelande: string, falt: string, options: { semantik?: string; at?: string } = {}): Faltkrav | null {
  const at = options.at ?? FALTKRAV_REFERENSDATUM[familj]
  const rad = loggRad(radernaFor(familj, meddelande, falt, at), options.semantik)
  return (rad?.matrisRdo ?? null) as Faltkrav | null
}
