// Utvärderaren `matrisrad`: för regler som genereras ur regelmatrisen
// (scripts/generate-ediel-rules.cjs). Regeln är data med källa och period,
// men har ännu ingen granskad, körbar kontroll. Utfallet är därför alltid
// `pending` med orsak: inget avgörs, och regeln styr ingen kvittens. En körbar
// kontroll kommer som en handskriven regel (som vinner vid ID-krock) eller en
// ny granskad utvärderare.
//
//   utvardering: { typ: 'matrisrad' }   // inga andra nycklar
//
// Ren: ingen klocka och ingen I/O.

import type { Regel, Utfall } from '../defineRule'

const UTFALL: Utfall = Object.freeze({
  status: 'pending',
  detalj: Object.freeze({ orsak: 'matrisrad_utan_korbar_kontroll' }),
})

export function validera(rule: Regel): string[] {
  const nycklar = Object.keys(rule.utvardering ?? {}).filter((key) => key !== 'typ')
  return nycklar.length ? [`utvärderaren matrisrad tar inga inställningar (${nycklar.join(', ')})`] : []
}

/** Samma utfall för alla fakta och tidpunkter (se ovan). */
export function utvardera(): Utfall {
  return UTFALL
}
