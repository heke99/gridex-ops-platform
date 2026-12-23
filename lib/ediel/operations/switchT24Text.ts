// Visningstexter för T24 (24 timmar för de tekniska stegen vid leverantörsbyte). Bara text.
import { instant } from '@/lib/ediel/rules/tid'
import type { SwitchT24Assessment, SwitchT24Basis, SwitchT24Result } from '@/lib/ediel/operations/switchT24Watch'

export const SWITCH_T24_LABEL = 'Tekniska steg vid leverantörsbyte inom 24 timmar'

/** Ett utfall ger en text, med steget det gäller och vad som ska göras. */
export const SWITCH_T24_RESULTS: Readonly<Record<SwitchT24Result, string>> = {
  pending: 'Bytet bevakas.',
  threatened: 'Mindre än en timme återstår av de 24 timmarna och ett steg har inte setts. Det gäller steg 1.15, nätföretagets besked. Kontrollera bytet med nätföretaget.',
  passed: '24 timmar har passerat sedan vi skickade begäran och ett steg har inte setts. Det gäller steg 1.15, nätföretagets besked. Kontrollera bytet med nätföretaget.',
  late: 'Nätföretagets besked, steg 1.15, kom mer än 24 timmar efter att vi skickade begäran. Fråga nätföretaget om orsaken.',
  within: 'Stegen 1.13–1.15 slutfördes inom 24 timmar.',
  undetermined: 'Nätföretagets besked, steg 1.15, kom mer än 24 timmar efter att vi skickade begäran, men inom 24 timmar från att den senast togs emot. Fråga nätföretaget när begäran togs emot och avgör ärendet.',
  steps_missing: 'Nätföretagets besked kom inom 24 timmar. Uppgift saknas om steg 1.14, nätföretagets kontroll, så stegen 1.13–1.15 räknas inte som uppfyllda.',
  customer_not_informed: 'Kunden har inte fått vårt besked om bytet. Det gäller steg 1.16. Kontrollera mejlet till kunden, eller lämna beskedet på annat sätt och registrera det. Beskedet ska lämnas så snart resultatet finns, om möjligt inom 24 timmar. Det är vår egen bevakning och ingen överträdelse.',
  customer_without_email: 'Kunden har ingen e-postadress. Lämna beskedet om bytet på annat sätt och registrera det som steg 1.16.',
  switch_day_differs: 'De uppdaterade uppgifterna, steg 1.19, lämnades en annan dag än bytesdagen. Kontrollera med nätföretaget.',
  registration_differs: 'En registrerad tid är inte möjlig eller stämmer inte med det systemet har sett. Kontrollera uppgiften med källan och rätta den om den är fel.',
  not_assessable: 'Nätföretagets kontroll, steg 1.14, har en tid i fel ordning mot de andra stegen. Kontrollera uppgiften med källan och rätta den om den är fel.',
  process_unclear: 'Bytesbegäran kan inte knytas till bytesärendet. Kontrollera ärendet.',
  rejected: 'Nätföretaget avvisade begäran. De 24 timmarna bevakas inte.',
  withdrawn: 'Bytet är återkallat eller ska återkallas. De 24 timmarna bevakas inte.',
  not_applicable: 'Bytet omfattas inte av kravet på 24 timmar.',
  review_failed: 'Bytets tider kunde inte prövas. Kontrollera ärendet.',
}
/** Utfall där det inte finns något att registrera. */
export const SWITCH_T24_CLOSED: ReadonlySet<SwitchT24Result> = new Set(['rejected', 'withdrawn', 'not_applicable'])

/** Samma texter med koderna som sparas i regelprövningen. */
export const SWITCH_T24_REVIEW_RESULTS: Readonly<Record<string, string>> =
  Object.fromEntries(Object.entries(SWITCH_T24_RESULTS).map(([result, text]) => [`switch_24h_${result}`, text]))

export const SWITCH_T24_STEP_LABELS: Readonly<Record<number, string>> = {
  13: 'Vi lämnade begäran till nätföretaget', 14: 'Nätföretagets kontroll', 15: 'Nätföretagets besked till oss', 16: 'Vårt besked till kunden',
  17: 'Nätföretagets besked till alla parter', 18: 'Nätföretagets register uppdateras', 19: 'Uppdaterade uppgifter till parterna',
}

/** Vad som gäller för varje steg. Bara 1.13–1.15 omfattas av de 24 timmarna. */
export function switchT24Requirement(step: number, switchDate: string | null): string {
  if (step <= 15) return step === 13 ? 'Startar de 24 timmarna' : 'Inom 24 timmar från att vi lämnade begäran'
  if (step === 16) return 'Så snart resultatet finns, om möjligt inom 24 timmar. Egen bevakning.'
  if (step === 17) return 'Direkt efter kontrollen'
  const day = switchDate ? `bytesdagen ${switchDate}` : 'bytesdagen'
  return step === 18 ? `Från och med ${day}` : `På ${day}`
}

export const SWITCH_T24_SOURCES: Readonly<Record<SwitchT24Basis, string>> = {
  sent: 'När vi skickade Z03. Uppskattad starttid.',
  confirmation_arrival: 'När Z04L kom hit', customer_mail: 'När mejlet till kunden skickades', registered: 'Registrerad av en person',
}

const TIME = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })
/** Svensk tid med sekunder. CET eller CEST visas, så att timmen som upprepas i oktober går att skilja åt. */
export const switchT24Time = (at: string) => switchT24TimeValid(at) ? TIME.format(new Date(at)) : `${at} (ogiltig tid)`
/** Datum, klockslag och zon finns på riktigt. `Date.parse` räknar om 30 februari till mars. */
export function switchT24TimeValid(at: string): boolean {
  try { instant(at); return true } catch { return false }
}

/** Det viktigaste utfallet och, när fler saker kräver åtgärd, vad de gäller. */
export function switchT24Summary(assessed: SwitchT24Assessment): string {
  const customer = assessed.actions.includes('customer') && !assessed.result.startsWith('customer_') ? ' Kunden har inte heller fått vårt besked om bytet.' : ''
  return `${SWITCH_T24_RESULTS[assessed.result]}${customer}`
}
