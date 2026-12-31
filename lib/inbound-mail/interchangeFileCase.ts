// NY.54, R5.20, PROV.A14: ärendetexterna för en fil med flera meddelanden. Texten säger vad som stoppade filen,
// om filens svar (CONTRL) är köat och vad handläggaren gör härnäst. Den bär aldrig parter, referenser eller innehåll.
import type { InterchangeFileCheck } from '@/lib/ediel/ack/ombudContrl'
import { edielAckDeadlineMinutesAt } from '@/lib/ediel/ackDeadline'

/** Filens svar: köat, eller varför det inte är det. `unplanned`: filen har inget svar som går att köa. */
export type FileReply = Readonly<{ state: 'queued'; outcome: 'positive' | 'negative' } | { state: 'missing'; code: string } | { state: 'unplanned' }>

const RELEASE = 'Köa sedan svaret under "Hållna utbyten med planerad CONTRL" på sidan för olösta ärenden.'
const CAUSES: ReadonlyArray<readonly [codes: readonly string[], cause: string, remedy: string, retry: boolean]> = [
  [['packaging_release_endpoint_not_unique', 'ediel_technical_intake_birth_required'], 'Mottagaradressen har inget eller flera bolag som själva har dess Ediel-id.',
    'Rätta uppgifterna så att exakt ett bolag har det.', true],
  [['packaging_release_forbidden', 'ediel_technical_ack_current_actor_required'], 'Automatiken saknar skrivrätt för kommunikation i bolaget som äger mottagaradressen.', 'Ge den behörigheten.', true],
  [['ediel_technical_ack_route_count'], 'Bolaget som äger mottagaradressen har ingen entydig öppen kvittensrutt till avsändaren.', 'Skapa och öppna rutten under Ruttberedskap.', true],
  [['current_actor_required'], 'Automatikens användare är inte inställd.', 'Ställ in den.', true],
  [['packaging_release_original_already_received', 'ediel_technical_intake_physical_original_exists'], 'Ett annat original med samma referens finns redan, och det är inte en fil som svaret kan skiljas från.',
    'Kontrollera vilket svar avsändaren redan har fått, och kontakta avsändaren.', false],
  [['packaging_release_custody_unproven', 'packaging_release_original_unavailable', 'ediel_technical_intake_original_custody_required'], 'Filen gick inte att styrka mot det mottagna mejlet.', 'Be avsändaren sända filen igen med en ny referens.', false],
  [['packaging_release_outcome_changed', 'packaging_release_reuse_unproven'], 'En ny kontroll av filen gav inte samma utfall som det planerade svaret.', 'Granska filen och kontakta avsändaren.', false],
]

function cause(code: string, retry: string): string {
  // Ärendet sparas innan svaret köas. Texten står kvar bara om körningen avbryts där emellan.
  if (code === 'pending') return `Svaret köas nu. Finns det inte i utkorgen har körningen avbrutits. ${retry}`
  const known = CAUSES.find(([codes]) => codes.some(item => code.includes(item)))
  return known ? `${known[1]} ${known[2]}${known[3] ? ` ${retry}` : ''}` : `Ett tekniskt fel stoppade svaret. ${retry}`
}

const unsent = (at: string | Date) => `Svaret (CONTRL) har ännu inte gått ut. Fristen är ${edielAckDeadlineMinutesAt(at)} minuter.`

function replyText(reply: FileReply, at: string | Date): string {
  if (reply.state === 'queued') return `Filens svar är köat och sänds automatiskt: ${reply.outcome === 'positive' ? 'CONTRL med godkänd syntax' : 'negativ CONTRL'}.`
  return reply.state === 'unplanned' ? `${unsent(at)} Systemet kan inte avgöra svaret. Granska filen och kontakta avsändaren.` : `${unsent(at)} ${cause(reply.code, RELEASE)}`
}

/** Filen stoppades av ett fel, eller innehåller något som inte kan prövas. */
export function rejectedFileReason(messageCount: number, check: InterchangeFileCheck, reply: FileReply, at: string | Date): string {
  const shown = check.issues.slice(0, 3).map(issue => issue.message), more = check.issues.length - shown.length
  const why = shown.length ? `Fel: ${shown.join(' ')}${more > 0 ? ` Ytterligare ${more} fel finns.` : ''}`
    : check.outcome === 'unavailable' ? 'Minst ett meddelande har en version som inte kan prövas.' : 'Filens kuvert går inte att besvara med en CONTRL.'
  const stopped = messageCount === 1 ? 'Filen stoppades och innehållet har inte behandlats.'
    : `Filen innehåller ${messageCount} meddelanden och stoppades i sin helhet. Inget av dem har behandlats.`
  return `${stopped} ${why} ${replyText(reply, at)}`
}

/** Filen är felfri men innehåller UTILTS och delas därför inte upp. En person avgör innehållet. */
export function heldContentReason(messageCount: number, reply: FileReply, at: string | Date): string {
  return `Filen innehåller ${messageCount} meddelanden, och minst ett av dem är UTILTS. Inget av dem har behandlats. Granska filen och avgör vem varje meddelande gäller innan svarstiden för APERAK går ut. ${replyText(reply, at)}`
}

/** Filen kunde inte få ett eget original, trots att den är felfri. */
export function conflictingFileReason(messageCount: number, at: string | Date): string {
  return `Filen innehåller ${messageCount} meddelanden. Inget av dem har behandlats. ${unsent(at)} ${cause('ediel_technical_intake_physical_original_exists', '')}`
}

/** Meddelandena är fördelade, men filens svar kunde inte skapas. */
export function missingFileReplyReason(messageCount: number, code: string, at: string | Date): string {
  return `Filen innehåller ${messageCount} meddelanden. Meddelandena behandlas var för sig, men filens svar kunde inte skapas. ${unsent(at)} ${cause(code, 'Välj sedan "Processa om" på mejlet.')}`
}

/** Två olika filer med samma referens kom samma sekund. Ingen av dem får behandlas förrän ordningen är känd. */
export function unprovenOrderReason(at: string | Date): string {
  return `Två filer med samma referens från samma avsändare kom samma sekund, men innehållet är inte lika. Det går inte att avgöra vilken som gäller. Ingen av dem har behandlats. ${unsent(at)} Kontakta avsändaren och be om en ny fil med en ny referens.`
}
