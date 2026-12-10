// Sändfrister för egna Z08H och Z09F/G (C2-SANDFRIST, rättningsplanen steg 11).
// Fönstren är regler i registret (Z08H-SANDFONSTER, Z09FG-SANDFONSTER) med
// utvärderaren datumfonster; här prövas datumet mot sändningsdagen i Stockholm.

import { evaluateRule } from '@/lib/ediel/rules/registry'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export type OwnSendWindowRule = 'Z08H-SANDFONSTER' | 'Z09FG-SANDFONSTER'

export type OwnSendWindowResult = Readonly<{ ok: boolean; ruleId: OwnSendWindowRule; date: string; sendDay: string; earliest: string | null }>

/** `effective` är ett ISO-datum eller en tidpunkt; dess svenska datum prövas. */
export function evaluateOwnSendWindow(ruleId: OwnSendWindowRule, effective: string, now: Date = new Date()): OwnSendWindowResult {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(effective) ? effective : stockholmDateForInstant(new Date(effective))
  const sendDay = stockholmDateForInstant(now)
  const utfall = evaluateRule(ruleId, { startdatum: date, sanddag: sendDay }, now).utfall
  return Object.freeze({ ok: utfall.status === 'pass', ruleId, date, sendDay, earliest: utfall.detalj?.tidigast ?? null })
}
