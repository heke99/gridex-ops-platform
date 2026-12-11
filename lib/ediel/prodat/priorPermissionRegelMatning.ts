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

function matning(ruleId: string, fakta: Record<string, unknown>, at: string, falt: string, varde: string, lineIndex: number): PriorPermissionRegelMatning | null {
  const resultat = evaluateRule(ruleId, fakta, at)
  if (resultat.utfall.status !== 'fail') return null
  return { ruleId, editionHash: resultat.editionHash, falt, vidFel: [resultat.vidFel.typ, resultat.vidFel.kod].filter(Boolean).join(' '), varde, lineIndex }
}

const sparade = new WeakMap<PriorPermissionContext, readonly PriorPermissionRegelMatning[]>()

/** Mäter och sparar utfallen för kontexten (loadPriorPermissionFlow); läses med priorPermissionRegelMatningFor. */
export function matPriorPermissionFlow(context: PriorPermissionContext, candidates: readonly EdielMessageRow[], at: string | null | undefined): PriorPermissionContext {
  if (at) sparade.set(context, priorPermissionRegelMatning(context, candidates, at))
  return context
}

export function priorPermissionRegelMatningFor(context: PriorPermissionContext): readonly PriorPermissionRegelMatning[] {
  return sparade.get(context) ?? []
}

export function priorPermissionRegelMatning(context: PriorPermissionContext, candidates: readonly EdielMessageRow[], at: string): PriorPermissionRegelMatning[] {
  const ut: PriorPermissionRegelMatning[] = []
  for (const o of context.objects) {
    if (o.kind === 'internal_review' && (o.reason === 'unmatched' || o.reason === 'wire_conflict')) {
      const m = matning(KORRELATION, { finns: false }, at, '226', o.source.li ?? '', o.source.lineIndex)
      if (m) ut.push(m)
    }
    if (o.kind === 'correlated_request' && o.candidate && o.source.created && /^\d{12}$/.test(o.source.created)) {
      // G-Z13-TREVECKOR: 326 (DTM+693, svensk normaltid) mot Z13:s sändtid plus tre veckor.
      const z13 = candidates.find((c) => c.id === o.candidate!.id)
      const c = o.source.created
      const godkandAt = `${c.slice(0, 4)}-${c.slice(4, 6)}-${c.slice(6, 8)}T${c.slice(8, 10)}:${c.slice(10, 12)}:00+01:00`
      if (z13?.message_code === 'Z13' && z13.message_sent_at) {
        const resultat = evaluateRule(TREVECKOR, { godkandAt }, z13.message_sent_at)
        if (resultat.utfall.status === 'fail') ut.push({ ruleId: TREVECKOR, editionHash: resultat.editionHash, falt: '326', vidFel: resultat.vidFel.typ, varde: `${c}>${z13.message_sent_at}`, lineIndex: o.source.lineIndex })
      }
    }
    if (o.kind === 'correlated_cancellation' && o.candidate && o.source.created) {
      const original = candidates.find((c) => c.id === o.candidate!.id)
      const objekt = original ? priorPermissionWire(original).objects.find((x) => x.lineIndex === o.candidate!.lineIndex) : undefined
      if (!objekt?.created) continue
      const m = matning(Z15C_693, { varde: o.source.created, annat: objekt.created }, at, '326', `${o.source.created}:${objekt.created}`, o.source.lineIndex)
      if (m) ut.push(m)
    }
  }
  return ut
}
