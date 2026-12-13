// G2-Z05H-FALTFEL: en bilateral Z05H med belagt fältfel hålls i dag för manuell granskning
// (bara Z04H har en egen 41/42-gren). Regeln PRODAT-MOTT-Z05H-FALTFEL (läge logg) mäter när
// registrets fältregler ger ett nationellt 41/42-fel i en hållen Z05H, innan grenen blir aktiv.

import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import { evaluateProdatFaltregler } from '@/lib/ediel/prodat/mottagning/registerregler'
import { evaluateRule } from '@/lib/ediel/rules/registry'

const REGEL = 'PRODAT-MOTT-Z05H-FALTFEL'

export type Z05hFaltfelMatning = { readonly ruleId: string; readonly editionHash: string; readonly vidFel: string; readonly regler: readonly string[] }

/** Regelns bedömning: `bedomd` när regeln har en giltig period; `matning` när den skulle avvisa. */
export function z05hFaltfelBedomning(input: { rawSegments: readonly string[]; una?: EdifactServiceStringAdvice; at: string }): { readonly bedomd: boolean; readonly matning: Z05hFaltfelMatning | null } {
  // Fältreglerna prövas som i aktivt läge: ett utfall som skulle bli 41/42 räknas, oavsett regelns eget läge.
  const { utfall } = evaluateProdatFaltregler({ code: 'Z05', subtype: 'H', rawSegments: input.rawSegments, una: input.una, at: input.at, riktning: 'tar_emot' })
  const fel = utfall.filter((u) => u.utfall.status === 'fail' && u.vidFel.typ === 'ERC' && (u.vidFel.kod === '41' || u.vidFel.kod === '42'))
  const resultat = evaluateRule(REGEL, { finns: fel.length === 0 }, input.at)
  if (resultat.utfall.status !== 'pass' && resultat.utfall.status !== 'fail') return { bedomd: false, matning: null }
  if (resultat.utfall.status !== 'fail') return { bedomd: true, matning: null }
  return { bedomd: true, matning: { ruleId: REGEL, editionHash: resultat.editionHash, vidFel: [resultat.vidFel.typ, resultat.vidFel.kod].filter(Boolean).join(' '), regler: [...new Set(fel.map((u) => u.ruleId))].sort() } }
}

export function z05hFaltfelMatning(input: { rawSegments: readonly string[]; una?: EdifactServiceStringAdvice; at: string }): Z05hFaltfelMatning | null {
  return z05hFaltfelBedomning(input).matning
}
