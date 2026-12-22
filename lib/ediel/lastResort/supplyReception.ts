// Mottagen Z04A och Z04D: vilken regel som gäller och vad handläggaren ska göra (NY.19, NY.35, NY.51,
// NY.60, SV.08). Leveransens startdatum (fält 210) avgör, inte mottagningsdagen. Ligger meddelandets
// datum (fält 205) på andra sidan regelskiftet i juli 2027 väljer en handläggare regel.
import { edielAckDeadlineMinutesAt } from '@/lib/ediel/ackDeadline'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { lastResortStart } from '@/lib/ediel/rulebook/lastResort'
import { stockholmDateForInstant, stockholmDayEndUtc } from '@/lib/time/stockholm'

const transitionStart = '2027-01-01'

export type SupplyReceptionPeriod =
  | 'mandatory_purchase'   // Z04D: mottagningsplikten gäller alltid (NY.60)
  | 'before_2027'
  | 'transition'           // första halvåret 2027 (NY.35)
  | 'last_resort'          // från 1 juli 2027 (SV.08)
  | 'crosses_2027_07_01'   // fält 205 och 210 pekar på olika regler
  | 'undetermined'         // ett av datumen kan inte läsas

export type SupplyReceptionNotice = Readonly<{
  subtype: 'A' | 'D'
  /** Fält 205 som svensk dag. Det är anmälningsdagen (NY.51). */
  documentDay: string | null
  /** Fält 210 per anläggning, som svensk dag. */
  startDays: readonly (string | null)[]
}>

/** Tiden i PRODAT är svensk normaltid (UTC+1) hela året. Dagen är den svenska kalenderdagen. */
function swedishDay(value: string | undefined): string | null {
  const parts = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value ?? '')
  const at = parts ? new Date(`${parts[1]}-${parts[2]}-${parts[3]}T${parts[4]}:${parts[5]}:00+01:00`) : null
  if (!at || !Number.isFinite(at.getTime())) return null
  // En dag som inte finns (30 februari) flyttas annars tyst till nästa månad.
  return new Date(at.getTime() + 3_600_000).toISOString().slice(0, 16).replace(/\D/g, '') === value ? stockholmDateForInstant(at) : null
}

/** Läser originalet. Null för allt som inte är ett Z04 med undertyp A eller D. */
export function readSupplyReceptionNotice(rawPayload: string): SupplyReceptionNotice | null {
  const { segments, una } = tokenizeEdifact(rawPayload)
  const day = (qualifier: string, scope: typeof segments) => {
    const values = scope.filter(token => token.tag === 'DTM').map(token => segmentComposite(token, 1, una))
      .filter(([code, , format]) => code === qualifier && format === '203')
    return values.length === 1 ? swedishDay(values[0][1]) : null
  }
  const lines = segments.flatMap((token, position) => token.tag === 'LIN' ? [position] : [])
  if (!lines.length || !segments.some(token => token.tag === 'BGM' && segmentComposite(token, 1, una)[0] === 'Z04')) return null
  const objects = lines.map((position, own) => segments.slice(position, lines[own + 1]))
    .map(scope => ({ scope, reason: prodatCharacteristicValues('223', scope, una)[0] })).filter(own => own.reason === 'Z26' || own.reason === 'Z70')
  if (!objects.length || objects.some(own => own.reason !== objects[0].reason)) return null
  return { subtype: objects[0].reason === 'Z26' ? 'A' : 'D', documentDay: day('137', segments.slice(0, lines[0])), startDays: objects.map(own => day('92', own.scope)) }
}

export function supplyReceptionPeriod(subtype: 'A' | 'D', documentDay: string | null, startDay: string | null): SupplyReceptionPeriod {
  if (subtype === 'D') return 'mandatory_purchase'
  if (!documentDay || !startDay) return 'undetermined'
  if ((documentDay < lastResortStart) !== (startDay < lastResortStart)) return 'crosses_2027_07_01'
  if (startDay >= lastResortStart) return 'last_resort'
  return startDay >= transitionStart ? 'transition' : 'before_2027'
}

export type SupplyReceptionState =
  | 'supply_started'   // underlaget räckte: leveransen är verkställd
  | 'ground_missing'   // positivt svar, men leveransen saknar underlag
  | 'answer_missing'   // inget automatiskt svar kunde lämnas

const steps = (rows: readonly string[]) => rows.map((row, position) => `${position + 1}. ${row}`).join('\n')

/** Uppgiften till handläggaren: vad som ska göras och senast när. Den bär inga kunduppgifter. */
export function supplyReceptionTask(notice: SupplyReceptionNotice, state: SupplyReceptionState, receivedAt: string) {
  const periods = new Set(notice.startDays.map(start => supplyReceptionPeriod(notice.subtype, notice.documentDay, start)))
  const starts = [...new Set(notice.startDays.map(start => start ?? 'okänd dag'))].join(', ')
  const received = stockholmDateForInstant(receivedAt)
  const answerBy = new Date(new Date(receivedAt).getTime() + edielAckDeadlineMinutesAt(receivedAt) * 60_000)
  const dueAt = (state === 'answer_missing' ? answerBy : stockholmDayEndUtc(received)).toISOString()
  const facts = `Startdag: ${starts}. Meddelandets datum: ${notice.documentDay ?? 'okänt'}.${notice.startDays.length > 1 ? ` Meddelandet gäller ${notice.startDays.length} anläggningar.` : ''}`
  const answer = state === 'answer_missing'
    ? 'Meddelandet är inte besvarat. Det gick inte att svara automatiskt. Avgör svaret före sluttiden.'
    : 'Meddelandet besvaras med ett positivt APERAK. Svaret skapar inget avtal, ingen faktura och inget utskick till kunden.'
  const customer = state === 'supply_started' ? ['Leveransen är registrerad. Kontrollera kunden, anläggningen och startdagen.']
    : ['Hitta kunden och anläggningen, eller lägg upp dem.', 'Registrera underlaget för leveransen. Utan underlag startar den inte.']

  if (notice.subtype === 'D') return { dueAt, title: 'Ta hand om anmälan om mottagning av el (Z04D)', description: [
    'Nätföretaget har anmält att bolaget ska ta emot el från en anläggning.', facts, answer,
    'Mottagningsplikten gäller alltid. Svara inte nej för att bolaget saknar öppna produktionsavtal eller för att anläggningens storlek är ovanlig.',
    steps([...customer, 'Fråga nätföretaget i dag om något i anmälan är oklart.'])].join('\n') }

  if (periods.has('crosses_2027_07_01') || periods.has('undetermined')) return { dueAt, title: 'Avgör vilken regel som gäller för Z04A', description: [
    'Nätföretaget har anmält bolaget som elleverantör. Datumen avgör inte ensamma om det gäller anvisning (före den 1 juli 2027) eller sistahandsleverans (från den 1 juli 2027).',
    facts, answer, steps(['Fråga nätföretaget i dag vad anmälan gäller.', 'Avgör vilken regel som gäller och anteckna varför.', ...customer])].join('\n') }

  if (periods.has('last_resort')) return { dueAt, title: 'Registrera anmälan om sistahandsleverans', description: [
    'Nätföretaget har skickat ett Z04A. Övertagandet och informationen till kunden följs i ärendet.', facts, answer,
    steps([`Kontrollera i dag med nätföretaget att bolaget är sistahandsleverantör i nätområdet.`,
      ...(notice.startDays.some(start => start !== notice.documentDay) ? ['Anmälningsdagen och startdagen skiljer sig. Avgör vilken dag som gäller.'] : []),
      'Registrera ärendet. Då stängs uppgiften.'])].join('\n') }

  return { dueAt, title: 'Ta hand om anvisningen av leverantör (Z04A)', description: [
    `Nätföretaget har anmält bolaget som anvisad elleverantör.${periods.has('transition') ? ' Startdagen ligger i första halvåret 2027, då övergångsregeln gäller.' : ''}`, facts, answer,
    steps(['Kontrollera i dag med nätföretaget att bolaget är anvisat i nätområdet.', ...customer])].join('\n') }
}
