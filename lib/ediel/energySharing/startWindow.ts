// SV.10, R5.04: när får en begäran om energidelning sändas? Tidigaste start är det senaste av tre
// år bakåt, nätavtalets start och 2027-01-01. En framtida start väntar till startdagen.
// Gränserna är regeln ENERGIDELNING-STARTFONSTER. Databasen prövar samma sak i
// gridex_energy_sharing_start_window_v1; __tests__/r4456-energidelning-januari-mars.test.ts
// kräver att svaren är lika.
import { getRule, param } from '@/lib/ediel/rules/registry'
import { flyttaDatum, type Grans } from '@/lib/ediel/rules/utvarderare/datumfonster'
import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'

const REGEL = 'ENERGIDELNING-STARTFONSTER'
export type EnergySharingStartWindow = {
  result: 'ok' | 'wait' | 'outside'
  /** Tidigaste tillåtna start den dag begäran kan sändas. */
  earliest: string
  /** Första dagen då begäran får sändas. Saknas när starten ligger utanför. */
  sendDay: string | null
}
const latest = (...days: (string | null)[]) => days.filter(value => value !== null).sort().at(-1)!

/**
 * `start` är dagen i fält 302 (fast UTC+1) och `day` är dagens datum i Sverige. De jämförs dag mot dag.
 * Okänd start på nätavtalet släpps: nätföretaget bekräftar den, som för annan Z13V.
 */
export function energySharingStartWindow(input: { start: string, day: string, networkStart: string | null }): EnergySharingStartWindow {
  const start = strictIsoDate(input.start), day = strictIsoDate(input.day)
  const network = input.networkStart === null ? null : strictIsoDate(input.networkStart)
  // Före ikraftträdandet gäller regelns första period, så att en start i januari kan sparas i december.
  const at = `${latest(day, getRule(REGEL).perioder[0].giltigFran)}T12:00:00Z`
  const till = param(REGEL, 'till', at) as Grans
  if (till.enhet !== 'kalenderdagar') throw new Error('energy_sharing_start_window_rule_invalid')
  const sendDay = latest(day, addCalendarDays(start, -till.antal))
  const earliest = latest(flyttaDatum(sendDay, param(REGEL, 'fran', at) as Grans), param(REGEL, 'golv', at) as string, network)
  if (start < earliest) return { result: 'outside', earliest, sendDay: null }
  return { result: sendDay > day ? 'wait' : 'ok', earliest, sendDay }
}
