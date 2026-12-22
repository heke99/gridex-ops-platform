// Customer-facing contract terms that every contract document prints the same
// way: the agreement PDF, the signing page, the confirmation e-mail and the
// portal contract view. Pure text from frozen contract data; no reads.
//
// Owner decisions 2026-12-19:
// - Withdrawal: 14 days for consumers and sole traders (enskild firma); other
//   companies (AB, HB, föreningar) have no withdrawal right. Without an
//   explicit early-start request supply starts at the earliest the day after
//   the withdrawal period's last day.
// - Billing end: a fixed-term contract is billed until supply ends, never
//   after the contract's last day; an open-ended (tillsvidare) contract is
//   billed through the notice period or until the confirmed end of supply,
//   whichever comes first; a move-out ends billing earlier.
// - No invoice fee for electricity (9 kap. 27 § ellagen (1997:857)).
// - A fullmakt covers the switch and getting information; the confirmation
//   names its purposes (AVT-026/AVT-067, lib/customers/poaPurposes).

import { poaPurposeSentence } from '@/lib/customers/poaPurposes'
import { addCalendarDays, contractTerm, noticePeriodLabel } from './contractTerm'

/** Who holds the 14-day withdrawal right. `none`: a company that is not a sole trader. */
export type ContractWithdrawalRight = 'consumer' | 'sole_trader' | 'none'

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** A Swedish calendar date (YYYY-MM-DD) in long form, e.g. "21 december 2026". Other values are returned unchanged. */
export function swedishLongDate(value: string): string {
  const day = value.trim()
  if (!ISO_DATE.test(day)) return day
  const date = new Date(`${day}T12:00:00Z`)
  if (Number.isNaN(date.getTime())) return day
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeZone: 'UTC' }).format(date)
}

/** The Swedish calendar date of a stored date or instant (Europe/Stockholm), or null. */
export function swedishCalendarDate(value: string | null | undefined): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null
  if (ISO_DATE.test(text)) return text
  const instant = new Date(text)
  if (Number.isNaN(instant.getTime())) return null
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant)
}

/**
 * The last day the binding applies, as people read it ("till och med"). The binding end
 * (contractBindingEnd) is the first day after the binding: a renewal price applies from it and
 * billing compares against it. Text only; no calculation or stored date uses this day.
 */
export function lastBindingDay(bindingEndsOn: string | null | undefined): string | null {
  const day = swedishCalendarDate(bindingEndsOn)
  return day ? addCalendarDays(day, -1) : null
}

/**
 * The last bound day to show for a contract that runs on after its binding. Null for a contract
 * with an end date: it ends on that stored day, which is shown as it is.
 */
export function renewingLastBindingDay(contract: { ends_at?: string | null }, bindingEndsOn: string | null | undefined): string | null {
  return contract.ends_at ? null : lastBindingDay(bindingEndsOn)
}

function months(value: number): string {
  return `${value} ${value === 1 ? 'månad' : 'månader'}`
}

export const EARLY_START_REQUESTED_TEXT =
  'Du begärde att leveransen ska kunna börja innan ångerfristen har gått ut. Ångrar du avtalet efter att leveransen har börjat betalar du för den el som har levererats fram till dess (2 kap. 15 § lagen om distansavtal och avtal utanför affärslokaler).'
export const EARLY_START_NOT_REQUESTED_TEXT =
  'Du begärde inte att leveransen ska börja innan ångerfristen har gått ut. Leveransen börjar därför tidigast dagen efter att ångerfristen har gått ut.'
export const NO_WITHDRAWAL_RIGHT_TEXT =
  'Avtalet är tecknat av ett företag som inte är en enskild firma. Ångerrätten i lagen om distansavtal och avtal utanför affärslokaler gäller inte, och leveransen kan börja från det startdatum som har avtalats.'

/**
 * The withdrawal paragraph for the customer type, or null when nothing is
 * known (legacy callers): then a document prints no withdrawal section.
 * `lastDay` is the customer-facing last day (YYYY-MM-DD), already moved to a
 * weekday (lib/time/withdrawalDeadline).
 */
export function withdrawalRightText(input: {
  right: ContractWithdrawalRight | null
  lastDay: string | null
  /** The proven choice for the signed attempt; null when it is not known. */
  earlyStartRequested: boolean | null
}): string[] | null {
  if (input.right === 'none') return [NO_WITHDRAWAL_RIGHT_TEXT]
  if (input.right === null && !input.lastDay) return null
  const lastDay = input.lastDay && ISO_DATE.test(input.lastDay) ? ` Din ångerfrist gäller till och med ${swedishLongDate(input.lastDay)}.` : ''
  const lines = [
    `Du har rätt att ångra avtalet inom 14 dagar från den dag du tecknade det.${lastDay} Information om hur du använder ångerrätten finns i de villkor du accepterade.`,
  ]
  if (input.right === 'sole_trader') {
    lines.push('Ångerrätten gäller även för dig som tecknar avtalet för en enskild firma.')
  }
  if (input.earlyStartRequested === true) lines.push(EARLY_START_REQUESTED_TEXT)
  else if (input.earlyStartRequested === false) lines.push(EARLY_START_NOT_REQUESTED_TEXT)
  return lines
}

/**
 * How long the contract runs and how its billing ends. The term comes from
 * contractTerm (AVT-037): a contract with a last day, or a binding without
 * renewal, is fixed-term; otherwise it is open-ended (tillsvidare) and the
 * binding is only the binding, never its end date (AVT-016). The notice period
 * is printed in days or months as stored (AVT-015).
 */
export function contractBillingEndText(input: {
  /** The contract's last day (date or instant); null for an open-ended contract. */
  endsAt?: string | null
  bindingMonths?: number | null
  noticeMonths?: number | null
  /** AVT-015: the notice period in days; wins over noticeMonths. */
  noticeDays?: number | null
  /** false: the contract ends when the binding period ends (fixed term without renewal). */
  automaticRenewal?: boolean | null
  /** The confirmed delivery start, when known: the binding end is then printed as a date. */
  startsOn?: string | null
}): string[] {
  const term = contractTerm({
    endsAt: swedishCalendarDate(input.endsAt),
    startsOn: swedishCalendarDate(input.startsOn),
    bindingMonths: input.bindingMonths,
    noticeDays: input.noticeDays,
    noticeMonths: input.noticeMonths,
    automaticRenewal: input.automaticRenewal,
  })
  const moveOut = 'Flyttar du från anläggningen avslutas faktureringen senast på flyttdagen.'
  const fixedTermBilling = ' Elen faktureras fram till den dag leveransen upphör, aldrig efter avtalets sista dag. ' + moveOut
  if (term.kind === 'fixed_term_until') return [`Avtalet gäller till och med ${swedishLongDate(term.lastDay)}.${fixedTermBilling}`]
  if (term.kind === 'fixed_term_months') {
    // F2: no end date is stored; the supply goes on until the customer leaves, at the price the contract states.
    const last = lastBindingDay(term.lastDay)
    const until = last ? `, till och med ${swedishLongDate(last)}` : ''
    return [`Avtalet är tecknat för ${months(term.months)} räknat från leveransstart${until}. Elen faktureras fram till den dag leveransen upphör. ` +
      `Fortsätter leveransen efter avtalstiden gäller det som avtalsvillkoren säger om priset därefter. ${moveOut}`]
  }
  const lastBoundDay = lastBindingDay(term.bindingEndsOn)
  const bindingUntil = lastBoundDay ? ` (till och med ${swedishLongDate(lastBoundDay)})` : ''
  const bindingText = term.bindingMonths
    ? ` med ${months(term.bindingMonths)} bindningstid räknat från leveransstart${bindingUntil}`
    : ''
  const notice = term.notice && (term.notice.unit === 'days' ? term.notice.days > 0 : term.notice.months > 0) ? term.notice : null
  const noticeText = notice
    ? `Säger du upp avtalet faktureras elen under uppsägningstiden på ${noticePeriodLabel(notice)}, eller fram till den dag leveransen bekräftat har upphört om det sker tidigare.`
    : 'Säger du upp avtalet faktureras elen fram till den dag leveransen bekräftat har upphört.'
  return [`Avtalet gäller tills vidare${bindingText}. ${noticeText} ${moveOut}`]
}

/** The fullmakt's stored validity, as the customer reads it; null when unknown. */
export function powerOfAttorneyValidityText(input: { validFrom?: string | null; validTo?: string | null } | null | undefined): string | null {
  const from = swedishCalendarDate(input?.validFrom ?? null)
  const to = swedishCalendarDate(input?.validTo ?? null)
  if (from && to) return `Fullmakten gäller från och med ${swedishLongDate(from)} till och med ${swedishLongDate(to)}.`
  if (to) return `Fullmakten gäller till och med ${swedishLongDate(to)}.`
  if (from) return `Fullmakten gäller från och med ${swedishLongDate(from)}.`
  return null
}

/**
 * The confirmation mail's attachment note ({{agreement_pdf_note}}). With an
 * attached fullmakt it names what the fullmakt covers, so a saved company
 * template shows the purposes without its text being changed. `poaScopes`:
 * the attached fullmakt's signed scopes, or null when none is attached.
 */
export function contractConfirmationPdfNote(poaScopes: readonly string[] | null | undefined): string {
  if (!poaScopes) return 'Din avtalsbekräftelse bifogas som PDF.'
  const purposes = poaPurposeSentence(poaScopes)
  return `Din avtalsbekräftelse och din fullmakt bifogas som PDF-filer.${purposes ? ` ${purposes}` : ''}`
}

/**
 * Owner decision 2026-12-20: the consent to quarter-hour pricing is always in
 * the contract documents (PDF, signing page, summary and confirmation mails),
 * with the version of the risk information and the time of consent.
 */
export type QuarterHourPriceConsentDocument = {
  /** The risk information version the customer consented to (label + text checksum). */
  riskInformationVersion: string
  /** When the consent was given (ISO instant). */
  consentedAt: string
}

/** An instant as Swedish date and time in Europe/Stockholm, e.g. "20 december 2026 kl. 10:15"; null when unreadable. */
export function swedishDateTime(value: string | null | undefined): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null
  const instant = new Date(text)
  if (Number.isNaN(instant.getTime())) return null
  const day = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeZone: 'Europe/Stockholm' }).format(instant)
  const time = new Intl.DateTimeFormat('sv-SE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm' }).format(instant)
  return `${day} kl. ${time}`
}

export const QUARTER_HOUR_PRICE_CONSENT_DOCUMENT_HEADING = 'SAMTYCKE TILL KVARTSPRIS'

export const QUARTER_HOUR_PRICE_CONSENT_GIVEN_TEXT =
  'Du samtyckte särskilt till avtalet med kvartspris (dynamiskt elpris) efter att ha fått information om riskerna: priset följer elbörsens pris för varje kvart eller timme och kan ändras kraftigt.'

/** The consent paragraph of the agreement PDF; null when no consent is recorded. */
export function quarterHourPriceConsentText(consent: QuarterHourPriceConsentDocument | null | undefined): string[] | null {
  const version = consent?.riskInformationVersion?.trim()
  const at = swedishDateTime(consent?.consentedAt)
  if (!version || !at) return null
  return [
    QUARTER_HOUR_PRICE_CONSENT_GIVEN_TEXT,
    `Samtycket lämnades ${at} (svensk tid).`,
    `Riskinformationens version: ${version}`,
  ]
}

/** One sentence for the summary and confirmation mails ({{legal_versions_summary}}); null when no consent is recorded. */
export function quarterHourPriceConsentSummary(consent: QuarterHourPriceConsentDocument | null | undefined): string | null {
  const version = consent?.riskInformationVersion?.trim()
  const at = swedishDateTime(consent?.consentedAt)
  if (!version || !at) return null
  return `Samtycke till kvartspris (dynamiskt elpris): lämnat ${at} efter riskinformation version ${version}`
}
