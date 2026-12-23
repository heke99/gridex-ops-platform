import { createEdielMessageEvent } from '@/lib/ediel/db'
import { applySupplyMarketSource, type SupplyMarketResult } from '@/lib/ediel/flows/supplyMarketTransition'
import { readSupplyReceptionNotice } from '@/lib/ediel/lastResort/supplyReception'
import type { EdielMessageRow } from '@/lib/ediel/types'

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
  production_receipt_waits_for_message: 'En annan anläggning i samma meddelande saknar uppgifter. Alla anläggningar i meddelandet registreras samtidigt.',
  regulated_supply_conflicting_period: 'Anläggningen har redan en leverans under samma tid. Kontrollera perioderna.',
}

export function productionReceiptReasons(result: Pick<SupplyMarketResult, 'partition' | 'reason'>): string[] {
  const codes = result.partition?.flatMap(entry => entry.disposition === 'held' ? [entry.reason] : []) ?? [result.reason ?? '']
  return [...new Set(codes.map(code => REASONS[code] ?? 'Mottagningen kunde inte registreras automatiskt. Lämna ärendet till en plattformsadministratör.'))]
}

/** Tries a received Z04D that still waits, for example when a missing customer has been added. Its facilities are
 * received together and no new answer is created. Empty when every facility is received. */
export async function registerReceivedProduction(input: { actorUserId: string; message: EdielMessageRow }): Promise<string[]> {
  let reasons: string[]
  try {
    const result = await applySupplyMarketSource(input)
    if (result.fullyApplied) return []
    reasons = productionReceiptReasons(result)
  } catch (error) {
    console.error('[production-receipt] registration failed', { messageId: input.message.id, error })
    reasons = ['Ett tekniskt fel stoppade registreringen. Lämna ärendet till en plattformsadministratör.']
  }
  await createEdielMessageEvent({ actorUserId: input.actorUserId, edielMessageId: input.message.id, eventType: 'manual_note', eventStatus: 'warning',
    message: `Mottagningen av el är inte registrerad. ${reasons.join(' ')}`, payload: { productionReceipt: 'held' } })
  return reasons
}

export function isReceivedProduction(message: EdielMessageRow | null): message is EdielMessageRow {
  return message?.message_family === 'PRODAT' && message.message_code === 'Z04' && message.direction === 'inbound' && Boolean(message.raw_payload)
    && readSupplyReceptionNotice(message.raw_payload!)?.subtype === 'D'
}

/** The approval of a case can have added the customer that was missing. It stands whatever the outcome. */
export async function receiveProductionAfterApproval(input: { actorUserId: string; message: EdielMessageRow | null }): Promise<void> {
  if (isReceivedProduction(input.message)) await registerReceivedProduction({ actorUserId: input.actorUserId, message: input.message })
}
