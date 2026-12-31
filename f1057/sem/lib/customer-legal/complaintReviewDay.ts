// r4456: J03, SV.07, NY.13. Dagen som prövningen av klagomål och tvist ska gälla. Vid hävning är det dygnet efter
// sista leveransdagen, samma dag som mandatet för Z08H börjar gälla. Annars är det uppsägningsdagen. Databasen
// räknar likadant (gridex_record_supplier_termination_withdrawal_v3). Filen läser ingenting och kan användas i klienten.
import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'

/** Åtgärdsdagen vid hävning, eller null när dagen inte är ett giltigt datum. */
export function rescissionActionDay(supplyEndOn: string | null | undefined): string | null {
  if (!supplyEndOn) return null
  try { return addCalendarDays(supplyEndOn, 1) } catch { return null }
}

/** Åtgärdsdagen för ett mandat, räknad som i köningen och sändningen. */
export const mandateActionDay = (effectiveAt: string): string => stockholmDateForInstant(effectiveAt)

/** Vad som saknas och för vilken dag. null när koden inte handlar om dagen. */
export function reviewDayText(gap: string, days: { actionOn: string; assessed: string; rescission: boolean }): string | null {
  const action = `åtgärdsdagen ${days.actionOn}${days.rescission ? ', dygnet efter sista leveransdagen' : ''}`
  if (/(_provning_saknas|avbrottsprovning_saknas|flera_oppna_avbrottsprovningar)$/.test(gap)) return `Prövning av klagomål och tvistlösning saknas för ${action}. Registrera den ${days.assessed} under Hävningsunderlag.`
  if (gap.endsWith('_provning_avser_annan_atgardsdag')) return `Den registrerade prövningen gäller en annan dag. Den ska gälla ${action}. Registrera den ${days.assessed} under Hävningsunderlag.`
  if (gap.endsWith('_provning_inaktuell')) return `Prövningen är inte gjord ${days.assessed}. Registrera en ny för ${action} under Hävningsunderlag.`
  return null
}
