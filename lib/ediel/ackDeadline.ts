// Kvittensfristen (CONTRL/APERAK/UTILTS ERR) ur regelregistret.
// Enda TS-källan för fristens längd: regeln ACK-FRIST-30MIN, parametern `langd`
// i perioden som gäller vid tidpunkten. SQL läser samma utgåva genom
// gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',at).
import { getRule, param } from '@/lib/ediel/rules/registry'

export const EDIEL_ACK_DEADLINE_RULE_ID = 'ACK-FRIST-30MIN' as const

/**
 * Referensdagen för den tekniska kvittensprojektionen som är publicerad i SQL
 * (supabase/migrations/20261021052940_…, offset 30). Konstanter som måste vara
 * deterministiska räknas vid den dagen, aldrig vid klockan.
 */
export const EDIEL_ACK_PROJECTION_REFERENCE_DATE = '2026-10-21'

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

/** Kvittensfristen för en svensk kalenderdag (YYYY-MM-DD). Kl. 12 UTC ligger alltid på samma dag i Stockholm. */
export function edielAckDeadlineMinutesOnDate(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`ediel_ack_deadline_date_invalid:${date}`)
  return edielAckDeadlineMinutesAt(`${date}T12:00:00Z`)
}

const MINUTER_PER_ENHET: ReadonlyMap<string, number> = new Map([
  ['minuter', 1],
  ['timmar', 60],
])

/**
 * Den kortaste fristen i minuter i någon period: en säker förfiltrering innan
 * fristen räknas per ankare. Kastar för en enhet som inte kan räknas om till minuter.
 */
export function edielAckDeadlineShortestMinutes(): number {
  return Math.min(
    ...getRule(EDIEL_ACK_DEADLINE_RULE_ID).perioder.map((period) => {
      const enhet: string = period.params.enhet
      const faktor = MINUTER_PER_ENHET.get(enhet)
      if (faktor === undefined) throw new Error(`ediel_ack_deadline_unit_unsupported:${enhet}`)
      return period.params.langd * faktor
    }),
  )
}
