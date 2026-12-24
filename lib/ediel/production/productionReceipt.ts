import { createEdielMessageEvent, getEdielMessageById } from '@/lib/ediel/db'
import { applySupplyMarketSource, type SupplyMarketResult } from '@/lib/ediel/flows/supplyMarketTransition'
import { readSupplyReceptionNotice } from '@/lib/ediel/lastResort/supplyReception'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'

/** NY.62, PM.01: why a received Z04D waits for a person. It is never a reason to reject the message. */
const REASONS: Readonly<Record<string, string>> = {
  production_receipt_consumption_reference_missing: 'Fält 319 saknas. Fråga nätföretaget vilken förbrukningsanläggning produktionen hör till.',
  production_receipt_consumption_unknown: 'Förbrukningsanläggningen i fält 319 finns inte hos bolaget. Kontrollera id:t och lägg upp kunden om den saknas.',
  production_receipt_reference_not_consumption: 'Fält 319 pekar på en anläggning som inte är ren förbrukning. Kontrollera anläggningens riktning och fråga nätföretaget.',
  production_receipt_own_id_required: 'Produktionen har samma id som förbrukningen i fält 319. Den ska ha ett eget id. Fråga nätföretaget.',
  production_receipt_other_customer: 'Kunden i meddelandet är inte samma kund som på förbrukningsanläggningen i fält 319. Utred vem som är rätt kund.',
  production_receipt_no_consumption_supply: 'Bolaget har ingen leverans till förbrukningsanläggningen i fält 319 på startdagen. Kontrollera leveransen.',
  production_receipt_energy_type_contradicts: 'Meddelandet gäller mottagning av el men har en energiprodukt för förbrukning, eller en okänd energiprodukt. Fråga nätföretaget.',
  production_receipt_network_unverified: 'Avsändaren är inte ett verifierat nätföretag för bolaget. Registrera ett aktuellt underlag för nätföretaget.',
  production_receipt_network_mismatch: 'Avsändaren eller nätområdet stämmer inte med förbrukningsanläggningen i fält 319. Kontrollera nätuppgifterna på anläggningen.',
  production_receipt_own_point_conflict: 'Anläggningen finns redan med uppgifter som inte stämmer med meddelandet. Kontrollera kund, riktning, nätområde och koppling.',
  production_receipt_waits_for_message: 'Den är klar att registrera men väntar på de andra. Alla anläggningar i meddelandet registreras samtidigt.',
  own_application_not_accepted: 'Den är avvisad i svaret till nätföretaget och ska inte registreras.',
  ambiguous_physical_supply_scope: 'Den står flera gånger i meddelandet. Fråga nätföretaget vad som gäller.',
  regulated_supply_conflicting_period: 'Anläggningen har redan en leverans under samma tid. Kontrollera perioderna.',
}

const reasonText = (code: string) => REASONS[code] ?? 'Mottagningen kunde inte registreras automatiskt. Lämna ärendet till en plattformsadministratör.'

/** Which facility waits, and for what. A single facility needs no name of its own. */
function waitingLines(waiting: Array<{ facility: string | null; reason: string }>): string[] {
  return waiting.length === 1 ? [reasonText(waiting[0].reason)] : waiting.map(own => `Anläggning ${own.facility ?? 'utan id'}: ${reasonText(own.reason)}`)
}

type Outcome = Pick<SupplyMarketResult, 'partition' | 'reason'>
const waitingOf = (result: Outcome) => result.partition
  ? result.partition.flatMap(entry => entry.disposition === 'held' ? [{ facility: entry.object.objectId, reason: entry.reason }] : [])
  : [{ facility: null, reason: result.reason ?? 'unknown' }]

/** What a person is told once every facility that the answer accepts is received and the rest is refused. */
function refusedLines(result: Outcome): string[] | null {
  const partition = result.partition ?? []
  if (!partition.some(entry => entry.disposition === 'applied') || partition.some(entry => entry.disposition === 'held' && entry.reason !== 'own_application_not_accepted')) return null
  return [...partition.map(entry => `Anläggning ${entry.object.objectId ?? 'utan id'}: ${entry.disposition === 'held' ? reasonText(entry.reason) : 'Den är mottagen.'}`),
    'Kontrollera de avvisade med nätföretaget och stäng sedan uppgiften själv.']
}

export const productionReceiptReasons = (result: Outcome): string[] => waitingLines(waitingOf(result))

/** Lets the task show which facility waits and for what. Neither the answer nor the reception depends on it. */
export async function noteWaitingProduction(message: Pick<EdielMessageRow, 'id' | 'company_id'>, result: Outcome): Promise<string[]> {
  // The log names the message and the error code, never a value from the message.
  const failed = (code: unknown) => console.error('[production-receipt] the task could not show what waits', { messageId: message.id, code })
  try {
    const { error } = await supabaseService.rpc('ediel_note_waiting_production_v1' as never, { p_company_id: message.company_id, p_source_message_id: message.id, p_waiting: waitingOf(result) } as never)
    if (error) failed((error as { code?: unknown }).code)
  } catch { failed('unavailable') }
  return productionReceiptReasons(result)
}

/** The same lines for the task, saved at the latest attempt. */
export function waitingProduction(metadata: Record<string, unknown> | null | undefined): string[] {
  const saved = metadata?.productionWaiting
  return Array.isArray(saved) ? waitingLines(saved as Array<{ facility: string | null; reason: string }>) : []
}

/** Tries a received Z04D that still waits, for example when a missing customer has been added. Its facilities are
 * received together and no new answer is created. `registered` also when the answer refused some: the lines then say which. */
export async function registerReceivedProduction(input: { actorUserId: string; message: EdielMessageRow }): Promise<{ registered: boolean; reasons: string[] }> {
  let reasons: string[]
  try {
    const result = await applySupplyMarketSource(input)
    if (result.fullyApplied) return { registered: true, reasons: [] }
    const refused = refusedLines(result)
    if (refused) return { registered: true, reasons: refused }
    reasons = await noteWaitingProduction(input.message, result)
  } catch (error) {
    console.error('[production-receipt] registration failed', { messageId: input.message.id, error })
    reasons = [(error as { code?: unknown } | null)?.code === 'GX703' ? 'Uppgifterna ändrades medan mottagningen registrerades. Inget är sparat. Försök igen.'
      : 'Ett tekniskt fel stoppade registreringen. Lämna ärendet till en plattformsadministratör.']
  }
  await createEdielMessageEvent({ actorUserId: input.actorUserId, edielMessageId: input.message.id, eventType: 'manual_note', eventStatus: 'warning',
    message: `Mottagningen av el är inte registrerad. ${reasons.join(' ')}`, payload: { productionReceipt: 'held' } })
  return { registered: false, reasons }
}

export function isReceivedProduction(message: EdielMessageRow | null): message is EdielMessageRow {
  return message?.message_family === 'PRODAT' && message.message_code === 'Z04' && message.direction === 'inbound' && Boolean(message.raw_payload)
    && readSupplyReceptionNotice(message.raw_payload!)?.subtype === 'D'
}

/** The approval of a case can have added the customer that was missing. It stands whatever the outcome,
 * so an error here is logged and the open task remains. */
export async function receiveProductionAfterApproval(input: { actorUserId: string; messageId: string }): Promise<void> {
  try {
    const message = await getEdielMessageById(input.messageId)
    if (isReceivedProduction(message)) await registerReceivedProduction({ actorUserId: input.actorUserId, message })
  } catch (error) { console.error('[production-receipt] registration after approval failed', { messageId: input.messageId, code: (error as { code?: unknown } | null)?.code ?? null }) }
}
