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
  /** 'mixed': både Z04A och Z04D i samma meddelande. */
  subtype: 'A' | 'D' | 'mixed'
  /** Fält 205 som svensk dag. Det är anmälningsdagen (NY.51). */
  documentDay: string | null
  /** Fält 210 per anläggning, som svensk dag. */
  startDays: readonly (string | null)[]
  /** Anläggningar med mätaruppgifter (fält 214 eller 218) men utan fält 259. */
  withoutReadingFlag: number
}>

/** Tiden i PRODAT är svensk normaltid (UTC+1) hela året. Dagen är den svenska kalenderdagen. */
export function swedishDay(value: string | undefined): string | null {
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
  if (!objects.length) return null
  const own = new Set(objects.map(object => object.reason)), given = (field: string, scope: typeof segments) => prodatCharacteristicValues(field, scope, una).some(Boolean)
  return { subtype: own.size > 1 ? 'mixed' : own.has('Z26') ? 'A' : 'D', documentDay: day('137', segments.slice(0, lines[0])), startDays: objects.map(object => day('92', object.scope)),
    withoutReadingFlag: objects.filter(({ scope }) => !given('259', scope) && (given('214', scope) || given('218', scope))).length }
}

export function supplyReceptionPeriod(subtype: 'A' | 'D', documentDay: string | null, startDay: string | null): SupplyReceptionPeriod {
  if (subtype === 'D') return 'mandatory_purchase'
  if (!documentDay || !startDay) return 'undetermined'
  if ((documentDay < lastResortStart) !== (startDay < lastResortStart)) return 'crosses_2027_07_01'
  if (startDay >= lastResortStart) return 'last_resort'
  return startDay >= transitionStart ? 'transition' : 'before_2027'
}

/** 'supply_started': underlaget räckte och leveransen är verkställd. */
export type SupplyReceptionState = 'supply_started' | 'ground_missing'
/** Svaret som det faktiskt ligger, inte som det var planerat. */
export type SupplyAnswer =
  | 'positive'   // positivt APERAK på väg eller sänt
  | 'partial'    // ett APERAK som godtar vissa anläggningar och avvisar andra
  | 'unsent'     // svaret är sparat men ligger inte i utskickskön
  | 'uncertain'  // svaret kan redan vara sänt, men leveransen är osäker
  | 'missing'    // inget svar finns
  | 'held'       // inget svar: det är inte avgjort vem som är utsedd för nätområdet
  | 'unrouted'   // inget svar: bolagets Ediel-id eller roll som elleverantör kunde inte fastställas

const swedishClock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const steps = (rows: readonly string[]) => rows.map((row, position) => `${position + 1}. ${row}`).join('\n')

/** Uppgiften till handläggaren: vad som ska göras och senast när. Den bär inga kunduppgifter. */
export function supplyReceptionTask(notice: SupplyReceptionNotice, state: SupplyReceptionState, answered: SupplyAnswer, receivedAt: string) {
  const { subtype } = notice, unsettled = answered !== 'positive' && answered !== 'partial'
  const periods = new Set(subtype === 'mixed' ? [] : notice.startDays.map(start => supplyReceptionPeriod(subtype, notice.documentDay, start)))
  const days = [...new Set(notice.startDays.map(start => start ?? 'okänd dag'))].sort()
  // Många olika dagar skrivs som första och sista, så att uppgiften alltid får plats.
  const starts = days.length > 5 ? `${days[0]} till ${days.filter(day => day !== 'okänd dag').at(-1)}${days.includes('okänd dag') ? ' och okänd dag' : ''}` : days.join(', ')
  const received = stockholmDateForInstant(receivedAt)
  const answerBy = new Date(new Date(receivedAt).getTime() + edielAckDeadlineMinutesAt(receivedAt) * 60_000)
  const due = unsettled ? answerBy : stockholmDayEndUtc(received), dueAt = due.toISOString()
  const latest = `${stockholmDateForInstant(due)} kl. ${swedishClock.format(due)}`
  const facts = `Startdag: ${starts}. Meddelandets datum: ${notice.documentDay ?? 'okänt'}.${notice.startDays.length > 1 ? ` Meddelandet gäller ${notice.startDays.length} anläggningar.` : ''}${notice.withoutReadingFlag
    ? '\nFält 259 saknas trots att mätarens konstant eller antal siffror är ifyllt (fält 214 och 218). Fråga nätföretaget hur avläsningarna skickas.' : ''}`
  const done = `Uppgiften ska vara klar senast ${latest} svensk tid.`
  const sender = `Svaret ska vara sänt senast ${latest} svensk tid. En plattformsadministratör sänder det.`
  const answer = {
    positive: 'Meddelandet besvaras med ett positivt svar. Svaret skapar inget avtal, ingen faktura och inget utskick till kunden. ' + done,
    partial: 'Meddelandet besvaras med ett svar som godtar vissa anläggningar och avvisar andra. Se svaret på meddelandet. Svaret skapar inget avtal, ingen faktura och inget utskick till kunden. ' + done,
    unsent: 'Svaret är sparat men har inte lagts i utskickskön. ' + sender,
    uncertain: 'Svaret kan redan vara sänt, men leveransen är osäker. Kontrollera om svaret har gått fram. Sänd det inte igen. ' + done,
    missing: 'Meddelandet är inte besvarat. Det gick inte att svara automatiskt. ' + sender,
    held: 'Meddelandet är inte besvarat. Rollen som sistahandsleverantör är på, men det är inte avgjort vilken leverantör som är utsedd för nätområdet. Svaret väntar på ditt besked. '
      + `Registrera områdesbeskedet före ${latest} svensk tid. Systemet prövar sedan meddelandet igen. En passerad frist ger aldrig i sig ett svar.`,
    unrouted: 'Meddelandet är inte besvarat. Systemet kunde inte fastställa bolagets Ediel-id och roll som elleverantör. Kontrollera dem i dag. ' + sender,
  }[answered]
  const customer = state === 'supply_started' ? ['Leveransen är registrerad. Kontrollera kunden, anläggningen och startdagen.']
    : ['Hitta kunden och anläggningen, eller lägg upp dem.', 'Registrera underlaget för leveransen. Leveransen startar inte av sig själv, och ett underlag som godkänns efter meddelandet räknas inte automatiskt. Lämna i så fall över till en plattformsadministratör, som avgör nästa steg.']

  if (subtype === 'mixed') return { dueAt, title: 'Avgör en anmälan om både leverans och mottagning av el', description: [
    'Nätföretaget har anmält både leverans och mottagning av el i samma meddelande.', facts, answer,
    steps(['Fråga nätföretaget i dag vad som gäller för varje anläggning.', ...customer])].join('\n') }

  // NY.59, NY.62: ett mottaget Z04D är sin egen grund. Inget underlag eller avtal behöver registreras.
  const receive = state === 'supply_started' ? customer : ['Hitta kunden och anläggningen i fält 319, eller lägg upp dem.',
    'Välj Registrera mottagningen här på uppgiften. Inget nytt svar sänds. Alla anläggningar som svaret godtar registreras samtidigt.',
    answered === 'partial' ? 'Kontrollera de avvisade anläggningarna med nätföretaget. Stäng sedan uppgiften själv.' : 'Uppgiften stängs när alla är registrerade och svaret är på väg.']

  if (subtype === 'D') return { dueAt, title: 'Ta hand om anmälan om mottagning av el', description: [
    'Nätföretaget har anmält att bolaget ska ta emot el från en anläggning.', facts, answer,
    'Mottagningsplikten gäller alltid. Svara inte nej för att bolaget saknar öppna produktionsavtal eller för att anläggningens storlek är ovanlig.',
    steps(['Kontrollera att uttagspunkten i fält 319 hör till samma kund.', ...receive, 'Fråga nätföretaget i dag om något i anmälan är oklart.'])].join('\n') }

  if (periods.has('crosses_2027_07_01') || periods.has('undetermined')) return { dueAt, title: 'Avgör vilken regel som gäller för anmälan om leverans', description: [
    'Nätföretaget har anmält bolaget som elleverantör. Datumen avgör inte ensamma om det gäller anvisning (före den 1 juli 2027) eller sistahandsleverans (från den 1 juli 2027).',
    facts, answer, 'Systemet har inte kontrollerat att bolaget är anvisat eller sistahandsleverantör.', steps(['Fråga nätföretaget i dag vad anmälan gäller.', 'Avgör vilken regel som gäller och anteckna varför.', ...customer])].join('\n') }

  if (periods.has('last_resort')) return { dueAt, title: 'Registrera anmälan om sistahandsleverans', description: [
    'Nätföretaget har anmält sistahandsleverans. Övertagandet och informationen till kunden följs i ärendet.', facts, answer,
    'Ett positivt svar betyder inte att rollen är på. Kontrollera offentliggörandet och beslutet för området.',
    steps([...(answered === 'held' ? ['Kontrollera offentliggörandet och registrera beskedet för nätområdet innan du registrerar ärendet.'] : []), `Kontakta nätföretaget i dag om uppgift eller orsak saknas. Om bolaget är utsett och rollen är av ska ansvarig genast pröva aktivering.`,
      ...(notice.startDays.some(start => start !== notice.documentDay) ? ['Anmälningsdagen och startdagen skiljer sig. Avgör vilken dag som gäller.'] : []),
      'Registrera ärendet. Då stängs uppgiften.'])].join('\n') }

  return { dueAt, title: 'Ta hand om anvisningen av leverantör', description: [
    `Nätföretaget har anmält bolaget som anvisad elleverantör.${periods.has('transition') ? ' Startdagen ligger i första halvåret 2027, då övergångsregeln gäller.' : ''}`, facts, answer,
    'Systemet har inte kontrollerat att bolaget är anvisat.',
    steps(['Kontrollera i dag med nätföretaget att bolaget är anvisat i nätområdet.', ...customer])].join('\n') }
}
