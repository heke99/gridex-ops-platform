// V2-Z13-21D: en Z13 som elanvändaren inte godkänt får begäras på nytt först
// efter 21 dagar (regeln Z13-UPPREPNING-FRIST, matrisrad TE-09).
//
// Räknesätt. Elmarknadshandboken s. 202–203: "PRODAT Z13 som tidigare inte godkänts av
// elanvändaren kan först efter tidsfristen på 21 dagar begäras på nytt av berättigad part."
// Svk18 (bygghandboken 20_Z13.md): dag 0 är dagen då Z13 inkom, fristen löper ut samma
// veckodag tre veckor senare och slutdagen räknas hela dagen. GF-04 (96_verifieringsfall.md):
// "Ny Z13 dag 21 (2027-02-22) | Spärrad: dag 21 är fristens slutdag"; "Ny Z13 dag 22
// (2027-02-23) | Tillåten". Registervärdet 21 är fristens längd; första tillåtna dag är dag 22.
// Exempel: begäran 31 mars, spärrad till och med 21 april, tillåten 22 april.
//
// Helgflytt görs inte. Källorna går isär: GF-04 och 20_Z13.md flyttar en slutdag på lördag till
// måndag (lag 1930:173 2 §, Ei2), regelkortet anger helgflytt 'ingen' och bygghandbokens
// kontrollkapitel säger att Gridex planerar egna sändningar till den oflyttade dagen.

import { param } from '@/lib/ediel/rules/registry'
import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'

/** Statusar för en tidigare begäran som skickats men inte godkänts. */
export const Z13_UNAPPROVED_STATUSES = Object.freeze(['z13_sent', 'waiting_for_customer_approval', 'rejected_active', 'rejected_passive_timeout'] as const)
/** Statusar där nätföretaget har godkänt minst en anläggning, även när tillståndet sedan har avslutats.
 * De övriga i begäran är inte godkända. */
export const Z13_ANSWERED_STATUSES = Object.freeze(['partially_approved', 'approved', 'z14_received', 'active', 'ended'] as const)

/**
 * Första dagen (Stockholm) då en ny Z13 får sändas (dag 22), eller null om ingen
 * tidigare ej godkänd begäran spärrar. `previousSentAt` är sändtiderna för
 * tidigare ej godkända Z13 för samma kund och nätföretag.
 */
export function z13RepeatEarliestDate(previousSentAt: readonly string[], now: Date): string | null {
  const dates = previousSentAt.map((sent) => {
    const date = stockholmDateForInstant(new Date(sent))
    // Fristen omfattar dag 1–21 efter sändningsdagen (dag 0); ny begäran först dagen därefter.
    return addCalendarDays(date, param('Z13-UPPREPNING-FRIST', 'langd', sent) + 1)
  })
  const earliest = dates.sort().at(-1) ?? null
  return earliest && stockholmDateForInstant(now) < earliest ? earliest : null
}
