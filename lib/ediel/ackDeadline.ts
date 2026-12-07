// Kvittensfristen (CONTRL/APERAK/UTILTS ERR) ur regelregistret.
// Enda TS-källan för fristens längd: regeln ACK-FRIST-30MIN, parametern `langd`
// i perioden som gäller vid tidpunkten. SQL läser samma utgåva genom
// gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',at).
import { param } from '@/lib/ediel/rules/registry'

export const EDIEL_ACK_DEADLINE_RULE_ID = 'ACK-FRIST-30MIN' as const

/** Kvittensfristen i minuter vid `at`. Fail closed för ogiltig tidpunkt och okänd enhet. */
export function edielAckDeadlineMinutesAt(at: Date | string): number {
  const enhet: string = param(EDIEL_ACK_DEADLINE_RULE_ID, 'enhet', at)
  if (enhet !== 'minuter') throw new Error(`ediel_ack_deadline_unit_unsupported:${enhet}`)
  const langd: number = param(EDIEL_ACK_DEADLINE_RULE_ID, 'langd', at)
  if (!Number.isSafeInteger(langd) || langd <= 0) throw new Error(`ediel_ack_deadline_invalid:${String(langd)}`)
  return langd
}

/** Ankaret plus kvittensfristen som gäller vid ankaret. Kastar för ogiltigt ankare. */
export function addEdielAckDeadline(anchor: Date): Date {
  const ms = anchor.getTime()
  if (!Number.isFinite(ms)) throw new Error('ediel_ack_deadline_anchor_invalid')
  return new Date(ms + edielAckDeadlineMinutesAt(anchor) * 60_000)
}
