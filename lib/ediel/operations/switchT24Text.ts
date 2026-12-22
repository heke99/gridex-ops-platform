// Visningstexter för T24 (24 timmar för de tekniska stegen vid leverantörsbyte). Bara text.
import type { SwitchT24Assessment, SwitchT24Basis, SwitchT24Result } from '@/lib/ediel/operations/switchT24Watch'

export const SWITCH_T24_LABEL = 'Tekniska steg vid leverantörsbyte inom 24 timmar'

export const SWITCH_T24_RESULTS: Readonly<Record<SwitchT24Result, string>> = {
  pending: '24 timmar har inte gått. Bytet bevakas.',
  threatened: 'Mindre än en timme återstår av de 24 timmarna. Kontrollera steget som saknas.',
  passed: '24 timmar har passerat och ett steg har inte setts. Kontrollera bytet med nätföretaget.',
  late: 'Minst ett steg gjordes senare än 24 timmar efter mottagningen.',
  within: 'Stegen 1.13–1.19 slutfördes inom 24 timmar.',
  steps_missing: '24 timmar har passerat och uppgift saknas om minst ett steg. Fråga nätföretaget efter tiderna och registrera dem på bytet.',
  registration_differs: 'En registrerad tid stämmer inte med det systemet har sett. Kontrollera uppgiften med källan.',
  not_assessable: 'Alla steg har en tid, men de går inte att bedöma. Kontrollera ordningen och att stegen gjordes på vardagar.',
  reception_not_proven: 'Det är inte styrkt när nätföretaget tog emot begäran. De 24 timmarna kan inte räknas förrän tiden är känd.',
  process_unclear: 'Bytesbegäran kan inte knytas till bytesärendet. Kontrollera ärendet.',
  rejected: 'Nätföretaget avvisade begäran. De 24 timmarna bevakas inte.',
  withdrawn: 'Bytet är återkallat eller ska återkallas. De 24 timmarna bevakas inte.',
  not_applicable: 'Bytet omfattas inte av kravet på 24 timmar.',
}

/** Samma texter med koderna som sparas i regelprövningen. */
export const SWITCH_T24_REVIEW_RESULTS: Readonly<Record<string, string>> =
  Object.fromEntries(Object.entries(SWITCH_T24_RESULTS).map(([result, text]) => [`switch_24h_${result}`, text]))

export const SWITCH_T24_STEP_LABELS: Readonly<Record<number, string>> = {
  13: 'Nätföretaget tog emot begäran', 14: 'Nätföretagets kontroll', 15: 'Nätföretagets besked till oss', 16: 'Vårt besked till kunden',
  17: 'Nätföretagets besked till alla parter', 18: 'Nätföretagets register uppdateras', 19: 'Uppdaterade uppgifter till parterna',
}

export const SWITCH_T24_SOURCES: Readonly<Record<SwitchT24Basis, string>> = {
  receipt_declared: 'Senast, enligt tiden i nätföretagets kvittens', receipt_arrival: 'Senast, när nätföretagets kvittens kom hit',
  confirmation_arrival: 'När Z04L kom hit', customer_mail: 'När mejlet till kunden skickades', registered: 'Registrerad av en person',
}

const TIME = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })
/** Svensk tid med sekunder. CET eller CEST visas, så att timmen som upprepas i oktober går att skilja åt. */
export const switchT24Time = (at: string) => TIME.format(new Date(at))

export function switchT24Summary(assessed: SwitchT24Assessment): string {
  const step = assessed.alarm ? ` Det gäller steg 1.${assessed.alarm.step}.` : ''
  return `${SWITCH_T24_RESULTS[assessed.result]}${step}`
}
