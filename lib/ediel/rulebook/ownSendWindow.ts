// Sändfrister för egna Z08H och Z09F/G (C2-SANDFRIST, rättningsplanen steg 11).
// Fönstren är regler i registret (Z08H-SANDFONSTER, Z09FG-SANDFONSTER) med
// utvärderaren datumfonster; här prövas datumet mot sändningsdagen i Stockholm.

import { evaluateRule } from '@/lib/ediel/rules/registry'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export type OwnSendWindowRule = 'Z08H-SANDFONSTER' | 'Z09FG-SANDFONSTER'

export type OwnSendWindowResult = Readonly<{ ok: boolean; ruleId: OwnSendWindowRule; date: string; sendDay: string; earliest: string | null }>

/** NY.13, T17: Z08H bär den tidpunkt då leveransen upphör. Klockan 00.00 är det dygnet efter hävningsdagen,
 * så här prövas sista leveransdagen i Ediels marknadstid (UTC+1). */
const lastSupplyDay = (end: string) => new Date(Date.parse(end) - 1 + 60 * 60 * 1000).toISOString().slice(0, 10)

/** `effective` är ett ISO-datum eller en tidpunkt. För Z09F/G prövas tidpunktens svenska datum. */
export function evaluateOwnSendWindow(ruleId: OwnSendWindowRule, effective: string, now: Date = new Date()): OwnSendWindowResult {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(effective) ? effective
    : ruleId === 'Z08H-SANDFONSTER' ? lastSupplyDay(effective) : stockholmDateForInstant(new Date(effective))
  const sendDay = stockholmDateForInstant(now)
  const utfall = evaluateRule(ruleId, { startdatum: date, sanddag: sendDay }, now).utfall
  return Object.freeze({ ok: utfall.status === 'pass', ruleId, date, sendDay, earliest: utfall.detalj?.tidigast ?? null })
}
