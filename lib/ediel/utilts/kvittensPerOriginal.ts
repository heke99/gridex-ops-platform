// G2-KVITTENS-PER-IDE: Gridex-krav U-07-B71058C, högst en positiv APERAK, en negativ APERAK
// och ett UTILTS-ERR per originalmeddelande. Kvittenserna skapas i dag per transaktion
// (tillåtet enligt källan). Regeln UTILTS-KVITTENS-PER-ORIGINAL (läge logg) mäter hur många
// kvittenser av varje slag ett original skulle få, innan grupperingen blir aktiv.

import { evaluateRule } from '@/lib/ediel/rules/registry'
import type { UtiltsRegelMatning } from '@/lib/ediel/utilts/registerKontroll'

const REGEL = 'UTILTS-KVITTENS-PER-ORIGINAL'
const SLAG = ['positive_aperak', 'negative_aperak', 'utilts_err'] as const

export function utiltsKvittensPerOriginal(
  dispositions: readonly { readonly responseType: string }[],
  at: string,
): UtiltsRegelMatning[] {
  const matningar: UtiltsRegelMatning[] = []
  for (const slag of SLAG) {
    const antal = dispositions.filter((d) => d.responseType === slag).length
    if (antal === 0) continue
    const resultat = evaluateRule(REGEL, { antal }, at)
    if (resultat.utfall.status !== 'fail') continue
    matningar.push({ ruleId: REGEL, editionHash: resultat.editionHash, falt: 'X', erc: null,
      vidFel: [resultat.vidFel.typ, resultat.vidFel.kod].filter(Boolean).join(' '),
      orsak: 'flera_kvittenser', varde: `${slag}:${antal}`, transaktion: null })
  }
  return matningar
}
