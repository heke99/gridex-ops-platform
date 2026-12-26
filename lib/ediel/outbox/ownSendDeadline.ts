// r4456: V28-FRIST-06, TF-04, V21-Z08-K05, V25-Z09FG-R03, V30-TID-KÄLLA-01, V30-TID-KÄLLA-02
// Ett eget meddelande kan ha väntat i kön, till exempel när brevlådan inte fungerade. Har dess eget sändfönster
// stängts sedan det skrevs sänds det inte. Ett svar till motparten sänds alltid, och ett återtagande (Z03C)
// skickas också efter fristen.
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { prodatMessageSubtype } from '@/lib/ediel/prodat/prodatSubtypeProblem'
import { evaluateOwnSendWindow } from '@/lib/ediel/rulebook/ownSendWindow'
import { evaluateRule } from '@/lib/ediel/rules/registry'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

type Window = { qualifier: string; earliest: (date: string, now: Date) => { date: string; earliest: string | null }; text: string }

const registryWindow = (rule: 'Z03L-SANDFONSTER' | 'Z03LK-SANDFONSTER' | 'Z13V-STARTFONSTER' | 'Z13VH-PERIODFONSTER') => (value: string, now: Date) => {
  const date = value.slice(0, 10)
  const utfall = evaluateRule(rule, { leveransstart: date, startdatum: date, sanddag: stockholmDateForInstant(now) }, now).utfall
  return { date, earliest: utfall.detalj?.tidigast ?? null }
}
const ownWindow = (rule: 'Z08H-SANDFONSTER' | 'Z09FG-SANDFONSTER') => (value: string, now: Date) =>
  evaluateOwnSendWindow(rule, rule === 'Z09FG-SANDFONSTER' ? value.slice(0, 10) : value, now)

/** Z09D (Elmarknadshandboken 26B avsnitt 4.1.13): avtalets start eller slut meddelas senast samma dag. Slutet bärs som klockan 00.00 dygnet efter sista dagen. */
const agreementWindow = (side: 'start' | 'end') => (value: string, now: Date) => ({
  date: side === 'start' ? value.slice(0, 10) : new Date(Date.parse(value) - 1 + 60 * 60 * 1000).toISOString().slice(0, 10),
  earliest: stockholmDateForInstant(now),
})

/** Z09B (Elmarknadshandboken 26B avsnitt 4.2.1 och 4.2.3): bytet den första i månaden ska vara anmält en hel kalendermånad i förväg,
 * till exempel senast den 31 juli för den 1 september. Andra datum följer leveransens start och skickas snarast, utan sista dag. */
const balanceChangeWindow = (value: string, now: Date) => {
  const date = value.slice(0, 10), [year, month] = stockholmDateForInstant(now).split('-').map(Number)
  return { date, earliest: date.endsWith('-01') ? new Date(Date.UTC(year, month + 1, 1)).toISOString().slice(0, 10) : null }
}

const WINDOWS: Readonly<Record<string, Window | readonly Window[]>> = {
  'Z03:Z22': { qualifier: '92', earliest: registryWindow('Z03L-SANDFONSTER'), text: 'Leveransstarten ligger för nära.' },
  'Z03:Z23': { qualifier: '92', earliest: registryWindow('Z03LK-SANDFONSTER'), text: 'Inflyttsdagen har passerat.' },
  'Z08:Z25': { qualifier: '93', earliest: ownWindow('Z08H-SANDFONSTER'), text: 'Hävningsdagen har passerat.' },
  'Z09:E64': { qualifier: '157', earliest: ownWindow('Z09FG-SANDFONSTER'), text: 'Datumet för ändringen har passerat.' },
  'Z09:E32': { qualifier: '157', earliest: ownWindow('Z09FG-SANDFONSTER'), text: 'Datumet för ändringen har passerat.' },
  'Z09:Z27': { qualifier: '157', earliest: balanceChangeWindow, text: 'Bytet av balansansvarig skulle ha anmälts en hel kalendermånad i förväg.' },
  'Z09:Z70': [
    { qualifier: '92', earliest: agreementWindow('start'), text: 'Avtalets startdag har passerat.' },
    { qualifier: '93', earliest: agreementWindow('end'), text: 'Avtalets sista dag har passerat.' },
  ],
  'Z13:S17': { qualifier: '90', earliest: registryWindow('Z13V-STARTFONSTER'), text: 'Startdatumet ligger mer än tre år bakåt.' },
  'Z13:S18': { qualifier: '90', earliest: registryWindow('Z13VH-PERIODFONSTER'), text: 'Periodens start ligger mer än tre år bakåt.' },
}

/** Z09B, bytet av balansansvarig. Databasen vet om det är ett vanligt byte eller följer en ny leverans (ownSendStop). */
export function isBalanceChangeNotice(message: Pick<EdielMessageRow, 'raw_payload'>): boolean {
  if (!message.raw_payload) return false
  const { segments, una } = tokenizeEdifact(message.raw_payload)
  const header = segments.find(segment => segment.tag === 'BGM')
  const code = header ? segmentComposite(header, 1, una)[0]?.trim().toUpperCase() ?? null : null
  return code === 'Z09' && prodatMessageSubtype(segments, una, code) === 'Z27'
}

export const OWN_SEND_DEADLINE_PASSED = 'ediel_own_send_deadline_passed'

/** Texten till handläggaren när fönstret var öppet dagen då meddelandet skrevs men är stängt i dag. Annars null. */
export function ownSendDeadlinePassed(message: Pick<EdielMessageRow, 'direction' | 'message_family' | 'message_code' | 'raw_payload' | 'created_at'>, now: Date = new Date()): string | null {
  if (message.direction !== 'outbound' || message.message_family !== 'PRODAT' || !message.raw_payload) return null
  const written = new Date(message.created_at)
  if (Number.isNaN(written.getTime())) return null
  const { segments, una } = tokenizeEdifact(message.raw_payload)
  const header = segments.find(segment => segment.tag === 'BGM')
  const code = header ? segmentComposite(header, 1, una)[0]?.trim().toUpperCase() ?? null : null
  const windows = [WINDOWS[`${code}:${prodatMessageSubtype(segments, una, code)}`] ?? []].flat()
  if (!windows.length) return null
  for (const segment of segments) {
    if (segment.tag !== 'DTM') continue
    const [qualifier, value, format] = segmentComposite(segment, 1, una)
    const parts = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value ?? '')
    const window = windows.find(item => item.qualifier === qualifier)
    if (!window || format !== '203' || !parts) continue
    // Ediels marknadstid är UTC+1 hela året.
    const instant = `${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}:${parts[5]}:00+01:00`
    const open = (at: Date) => { const { date, earliest } = window.earliest(instant, at); return earliest === null || date >= earliest }
    if (open(written) && !open(now)) return `Sändfristen gick ut innan meddelandet kunde sändas. ${window.text} Gör ett nytt underlag.`
  }
  return null
}
