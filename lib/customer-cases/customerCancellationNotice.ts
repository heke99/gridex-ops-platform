import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { CustomerCaseRow } from './types'
import { isDistanceChannel } from './engine'
import { withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'

/**
 * Customer-facing Swedish texts for withdrawal and cancellation outcomes.
 *
 * EU 2026/855 bilaga tabell III.2 steg 2.3 (EU-III2-2.3, V46-EU-R44): when the
 * new supplier's validation fails, the customer is told "att valideringen
 * misslyckats, och anger tydligt skälen till detta, samt att begäran om
 * annullering har avslutats". Steg 2.10 (EU-III2-2.10): when the metering point
 * administrator's validation fails, "informerar den nya leverantören slutkunden
 * och anger tydligt skälen/lämnar en förklaring till detta".
 *
 * Internal next-action texts and raw Ediel codes are never shown to customers.
 */

export const CANCELLATION_NOTICE_RULE_SOURCE = 'EU 2026/855 bilaga tabell III.2 steg 2.3 och 2.10'

const GENERIC_ACK_REASON = 'Nätägaren kunde inte godkänna annulleringen. Kontakta oss så hjälper vi dig vidare.'

/** The customer's next step for a withdrawal case, replacing the internal staff instruction. */
export function customerWithdrawalNextAction(row: Pick<CustomerCaseRow, 'withdrawal_scenario'>
  & Partial<Pick<CustomerCaseRow, 'withdrawal_possible' | 'metadata'>>): string {
  // The number of switches the database stopped when the case was saved.
  const stopped = (row.metadata?.switchStop as { stopped?: unknown } | undefined)?.stopped
  switch (row.withdrawal_scenario) {
    case 'before_prodat_sent':
      if (row.withdrawal_possible === false) {
        return `Vi har tagit emot din ånger och prövar om ångerrätten gäller.${stopped === 0 ? '' : ' Leverantörsbytet är stoppat under tiden.'} Vi återkommer med besked.`
      }
      if (stopped === 0) return 'Vi har tagit emot din ånger. Inget leverantörsbyte är anmält till nätägaren. Du behöver inte göra något mer.'
      return 'Vi har stoppat leverantörsbytet innan det anmäldes till nätägaren. Du behöver inte göra något mer.'
    case 'after_prodat_before_start':
      return 'Leverantörsbytet är redan anmält till nätägaren. Vi begär nu att det återtas och meddelar dig när återtaget är bekräftat.'
    case 'cannot_stop_switch':
      return 'Leverantörsbytet kunde inte annulleras. Din begäran om annullering är avslutad.'
    default:
      return 'Vi har tagit emot ditt ärende och återkommer om nästa steg.'
  }
}

/** Step 2.3: why our own validation of the customer's cancellation failed. */
export function cancellationValidationFailedReason(row: Pick<CustomerCaseRow,
  'withdrawal_possible' | 'switch_can_be_stopped' | 'withdrawal_deadline_at'>
  & Partial<Pick<CustomerCaseRow, 'is_distance_agreement' | 'agreement_channel'>>): string {
  if (!row.withdrawal_possible) {
    // The last day after the weekday shift (lag 1930:173), whatever shape was stored.
    const deadline = withdrawalLastDayForDisplay(row.withdrawal_deadline_at)
    if (deadline) return `Ångerfristen på 14 dagar gick ut ${deadline}, och ångerrätten kan därför inte längre användas.`
    // assessWithdrawal gives no deadline both outside distance agreements and
    // when the agreement or information date is missing; tell them apart.
    const distance = row.is_distance_agreement === true || isDistanceChannel(row.agreement_channel)
    if (distance) return 'Vi saknar uppgift om när avtalet ingicks eller när du fick information om ångerrätten, så ångerfristen kunde inte bekräftas. Kontakta oss om du har underlag, så prövar vi din ånger igen.'
    // An unknown channel proves nothing about the agreement: stay neutral.
    if (!row.agreement_channel?.trim()) return 'Vi kunde inte fastställa att avtalet omfattas av ångerrätten. Kontakta oss om du har underlag, så prövar vi din ånger igen.'
    return 'Avtalet ingicks inte på distans och omfattas därför inte av ångerrätten.'
  }
  if (!row.switch_can_be_stopped) {
    return 'Leveransen startar så snart att leverantörsbytet inte längre kan annulleras hos nätägaren.'
  }
  return 'Annulleringen kunde inte genomföras.'
}

/** Field numbers (A904) that the customer can recognise. */
const FIELD_REASONS: Record<string, string> = {
  '208': 'Begäran skickades till fel mottagare hos nätägaren.',
  '209': 'Anläggnings-id saknades eller stämde inte med nätägarens uppgifter.',
  '226': 'Referensen till det ursprungliga leverantörsbytet stämde inte med nätägarens uppgifter.',
  '227': 'Person- eller organisationsnumret stämde inte med nätägarens uppgifter.',
}

/** Coded reasons (A903) used with ERC 40, PRODAT/APERAK 26.A r4 §3.5. */
const CODED_REASONS: Record<string, string> = {
  '100': 'Nätägaren kan inte ta emot den här typen av ärende.',
  '102': 'Nätägaren kunde inte läsa begäran.',
  '103': 'Nätägaren har redan tagit emot samma begäran.',
  '104': 'Nätägaren har redan tagit emot en likadan begäran.',
  '105': 'Nätägaren kunde inte identifiera din anläggning.',
  '106': 'Nätägaren har redan tagit emot en likadan begäran från någon annan.',
  // A903 107 "saknad objektrelation": the sender is not linked to the facility.
  '107': 'Hos nätägaren är vi inte kopplade till din anläggning, så annulleringen kunde inte registreras.',
  '108': 'Det finns redan en motsvarande registrering hos nätägaren.',
  // A903 109: a point in time for start or end was missing or wrong. That is an
  // error in how the request was built, not in the customer's data.
  '109': 'Begäran saknade, eller hade fel, tidpunkt för start eller slut. Felet låg i hur begäran byggdes och inte i dina uppgifter.',
  '110': 'Nätägaren kunde inte godkänna avsändaren av begäran.',
}

export type AckReasonCodes = { family: string | null; ercCodes: string[]; ftxCodes: string[] }

/** Step 2.10: a customer-friendly reason from the acknowledgement's codes. Unknown codes give a general text. */
export function customerReasonForNegativeAck(codes: AckReasonCodes): string {
  if (codes.family === 'CONTRL') return 'Begäran kunde inte tas emot av nätägaren av tekniska skäl.'
  const reasons: string[] = []
  const add = (text: string | undefined) => { if (text && !reasons.includes(text)) reasons.push(text) }
  const erc = new Set(codes.ercCodes)
  for (const code of codes.ftxCodes) {
    if (erc.has('40')) add(CODED_REASONS[code])
    if (erc.has('41') || erc.has('42')) add(FIELD_REASONS[code])
  }
  if (reasons.length === 0) {
    if (erc.has('41')) add('En obligatorisk uppgift saknades i begäran.')
    if (erc.has('42')) add('En uppgift i begäran hade fel värde eller format.')
  }
  return reasons.length > 0 ? reasons.join(' ') : GENERIC_ACK_REASON
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map(item => item.trim()) : []
}

/** ERC codes and FTX C107/4441 codes (A903 or A904) of a received acknowledgement. */
export function extractAckReasonCodes(ack: Pick<EdielMessageRow, 'message_family' | 'raw_payload' | 'parsed_payload'>): AckReasonCodes {
  const family = ack.message_family ?? null
  let ercCodes = strings(ack.parsed_payload?.errorCodes)
  const ftxCodes: string[] = []
  if (ack.raw_payload) {
    try {
      const parsed = parseEdifactPayload(ack.raw_payload)
      if (ercCodes.length === 0) ercCodes = parsed.errorCodes
      for (const segment of parsed.segments) {
        if (!segment.startsWith('FTX+')) continue
        const code = segment.replace(/'\s*$/, '').split('+')[3]?.split(':')[0]?.trim()
        if (code && /^\d{3}$/.test(code)) ftxCodes.push(code)
      }
    } catch {
      // An unreadable acknowledgement gives the general reason.
    }
  }
  return { family, ercCodes: [...new Set(ercCodes)], ftxCodes: [...new Set(ftxCodes)] }
}
