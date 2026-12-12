// Regelutfall i läget logg för mottagen Z14/Z15 mot eget original, via de befintliga
// korrelationsuppslagen i assessPriorPermissionFlow (prodatPriorPermissionFlow.ts).
//
// - V2-KORRELATION: ett objekt utan eget original eller med motsägande koppling (fel LI,
//   tillstånd eller undertyp) går i dag till intern granskning. Regeln
//   PRODAT-MOTT-KORRELATION-ORIGINAL mäter det som ERC 42 med A904 226 (E9).
// - G2-D-Z15C-693: en Z15C med DTM+693 jämförs med det annullerade Z15:s DTM+693; en
//   avvikelse går till handläggning utan att Z15C avvisas (Gridex tolkning F-014, FT-17-LUCKA).
// Utfallen styr inget; de mäts innan reglerna blir aktiva.

import { evaluateRule } from '@/lib/ediel/rules/registry'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { priorPermissionWire, type PriorPermissionContext } from './prodatPriorPermissionFlow'

export type PriorPermissionRegelMatning = {
  readonly ruleId: string
  readonly editionHash: string
  readonly falt: string
  readonly vidFel: string
  readonly varde: string
  readonly lineIndex: number
}

const KORRELATION = 'PRODAT-MOTT-KORRELATION-ORIGINAL'
const Z15C_693 = 'PRODAT-MOTT-Z15C-693-ORIGINAL'
const TREVECKOR = 'Z14-326-TREVECKOR'

export type PriorPermissionRegelBedomning = {
  /** Regler som bedömdes och inte underkände (sparas som passed). */
  readonly bedomda: readonly string[]
  /** Underkända utfall (sparas som would_reject med regelns vidFel). */
  readonly underkanda: readonly PriorPermissionRegelMatning[]
}

const sparade = new WeakMap<PriorPermissionContext, PriorPermissionRegelBedomning>()

/** Mäter och sparar utfallen för kontexten (loadPriorPermissionFlow); läses med priorPermissionRegelMatningFor. */
export function matPriorPermissionFlow(context: PriorPermissionContext, candidates: readonly EdielMessageRow[], at: string | null | undefined): PriorPermissionContext {
  if (at) sparade.set(context, priorPermissionRegelBedomning(context, candidates, at))
  return context
}

export function priorPermissionRegelMatningFor(context: PriorPermissionContext): readonly PriorPermissionRegelMatning[] {
  return sparade.get(context)?.underkanda ?? []
}

export function priorPermissionRegelBedomningFor(context: PriorPermissionContext): PriorPermissionRegelBedomning | null {
  return sparade.get(context) ?? null
}

export function priorPermissionRegelMatning(context: PriorPermissionContext, candidates: readonly EdielMessageRow[], at: string): PriorPermissionRegelMatning[] {
  return [...priorPermissionRegelBedomning(context, candidates, at).underkanda]
}

/** Bedömer reglerna per objekt. En regel räknas som bedömd bara när dess fakta fanns. */
export function priorPermissionRegelBedomning(context: PriorPermissionContext, candidates: readonly EdielMessageRow[], at: string): PriorPermissionRegelBedomning {
  const ut: PriorPermissionRegelMatning[] = []
  const bedomda = new Set<string>()
  const prova = (ruleId: string, fakta: Record<string, unknown>, tid: string, falt: string, varde: string, lineIndex: number, vidFelText?: (r: ReturnType<typeof evaluateRule>) => string) => {
    const resultat = evaluateRule(ruleId, fakta, tid)
    if (resultat.utfall.status === 'pass') bedomda.add(ruleId)
    if (resultat.utfall.status !== 'fail') return
    const vidFel = vidFelText ? vidFelText(resultat) : [resultat.vidFel.typ, resultat.vidFel.kod].filter(Boolean).join(' ')
    ut.push({ ruleId, editionHash: resultat.editionHash, falt, vidFel, varde, lineIndex })
  }
  for (const o of context.objects) {
    if (o.kind === 'internal_review' && (o.reason === 'unmatched' || o.reason === 'wire_conflict')) {
      prova(KORRELATION, { finns: false }, at, '226', o.source.li ?? '', o.source.lineIndex)
    }
    if ((o.kind === 'correlated_request' || o.kind === 'correlated_cancellation') && o.candidate) {
      // Objektet har ett eget original: regeln bedöms och godkänns.
      prova(KORRELATION, { finns: true }, at, '226', o.source.li ?? '', o.source.lineIndex)
    }
    if (o.kind === 'correlated_request' && o.candidate && o.source.created && /^\d{12}$/.test(o.source.created)) {
      // G-Z13-TREVECKOR: 326 (DTM+693, svensk normaltid) mot Z13:s sändtid plus tre veckor.
      const z13 = candidates.find((c) => c.id === o.candidate!.id)
      const c = o.source.created
      const godkandAt = `${c.slice(0, 4)}-${c.slice(4, 6)}-${c.slice(6, 8)}T${c.slice(8, 10)}:${c.slice(10, 12)}:00+01:00`
      if (z13?.message_code === 'Z13' && z13.message_sent_at) {
        prova(TREVECKOR, { godkandAt }, z13.message_sent_at, '326', `${c}>${z13.message_sent_at}`, o.source.lineIndex, (r) => r.vidFel.typ)
      }
    }
    if (o.kind === 'correlated_cancellation' && o.candidate && o.source.created) {
      const original = candidates.find((c) => c.id === o.candidate!.id)
      const objekt = original ? priorPermissionWire(original).objects.find((x) => x.lineIndex === o.candidate!.lineIndex) : undefined
      if (!objekt?.created) continue
      prova(Z15C_693, { varde: o.source.created, annat: objekt.created }, at, '326', `${o.source.created}:${objekt.created}`, o.source.lineIndex)
    }
  }
  return { bedomda: [...bedomda], underkanda: ut }
}
