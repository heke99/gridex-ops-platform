// S-läge: inkommande Z14S, Z14N, Z15S och Z18S (R44.3 rad 146–149, D43.2–D43.5).
// Den befintliga inkommande PRODAT-behandlingen (lib/ediel/flows/inboundProcessing.ts) lämnar
// varje S-transaktion hit före affärsbedömning, svar och verkställande. Granskningen kräver
// oberoende serverunderlag som flödet inte har, så transaktionen sparas som ett ärende för en
// person (supabase/migrations/20261222100500). Personens beslut är beviset; först då körs den
// befintliga gridex_ediel_smode_record_response_v1. Ingenting tillämpas automatiskt.
import { parseProdatMessage } from '@/lib/ediel/prodat/parser'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { sModeEffectiveAt, type SModeRpc } from './sMode'

export type SModeInboundProfile = 'Z14S' | 'Z14N' | 'Z15S' | 'Z18S'
export type SModeInboundTransaction = { lineNo: number, profile: SModeInboundProfile, fields: Record<string, string> }

/** Fältnummer → den befintliga PRODAT-parserns registerdefinierade värde (prodatFaltPlacering). */
export function sModeLineFields(parsed: ReturnType<typeof parseProdatMessage>, line: ReturnType<typeof parseProdatMessage>['lineItems'][number]) {
  const observation = line.observationLength && line.observationLengthFormat ? `${line.observationLength}:${line.observationLengthFormat}` : null
  const values: Record<string, string | null | undefined> = {
    207: parsed.legalSenderId, 208: parsed.legalReceiverId, 209: line.meteringPointId, 217: line.measuringMethod,
    222: line.reportingFrequency, 223: line.reasonForTransaction, 226: line.lineItemReference, 260: line.gridAreaId,
    261: line.agreementReference, 302: line.reportStartDate, 321: line.reportEndDate, 322: line.permissionStatus,
    323: line.permissionPurpose, 324: line.permissionEndReason, 325: line.permissionId, 326: line.permissionTimestamp,
    327: line.permissionEndTimestamp, 506: line.energyProductId, 508: observation, 513: line.installationDirection,
  }
  return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''))
}

/**
 * Kandidater ur ett mottaget PRODAT-meddelande. S19 på Z14/Z15/Z18 är S-läge; Z14 med Z96 är
 * en kandidat till Z14N som databasen avgör mot bolagets egna Z13S-referenser (F226).
 */
export function sModeInboundTransactions(message: EdielMessageRow): SModeInboundTransaction[] {
  const code = String(message.message_code ?? '').toUpperCase()
  if (message.direction !== 'inbound' || message.message_family !== 'PRODAT' || !['Z14', 'Z15', 'Z18'].includes(code) || !message.raw_payload) return []
  const parsed = parseProdatMessage(message)
  const out: SModeInboundTransaction[] = []
  for (const [lineNo, line] of parsed.lineItems.entries()) {
    const reason = line.reasonForTransaction
    const profile = reason === 'S19' ? `${code}S` as SModeInboundProfile : code === 'Z14' && reason === 'Z96' ? 'Z14N' : null
    if (profile) out.push({ lineNo, profile, fields: sModeLineFields(parsed, line) })
  }
  return out
}

/**
 * Sparar varje S-transaktion som ett ärende för en person. Returnerar held=true när minst en
 * transaktion hålls; då ska den befintliga behandlingen inte fortsätta för meddelandet.
 * Före ikraftträdandet anropas inte databasen; utan bolagets aktiveringsbevis skriver den inget ('not_active').
 */
export async function holdInboundSModeTransactions(rpc: SModeRpc, input: { actorUserId: string, message: EdielMessageRow, now?: Date }) {
  const { message } = input
  const environment = message.environment
  // Före ikraftträdandet finns inget S-läge: den befintliga behandlingen gäller utan databasanrop.
  if (!sModeEffectiveAt(input.now ?? new Date()) || !message.company_id || (environment !== 'test' && environment !== 'production')) {
    return { held: false as const, results: [] }
  }
  const results: Array<{ lineNo: number, profile: SModeInboundProfile, result: string, inboundId: string | null }> = []
  for (const tx of sModeInboundTransactions(message)) {
    const { data, error } = await rpc('gridex_ediel_smode_inbound_hold_v1', {
      p_company_id: message.company_id, p_actor_user_id: input.actorUserId, p_environment: environment,
      p_message_id: message.id, p_line_no: tx.lineNo, p_profile: tx.profile, p_fields: tx.fields,
    })
    if (error) throw new Error(error.message)
    const row = data as { result: string, inbound?: { id?: string } }
    results.push({ lineNo: tx.lineNo, profile: tx.profile, result: row.result, inboundId: row.inbound?.id ?? null })
  }
  return { held: results.some(r => r.result === 'held' || r.result === 'existing'), results }
}

/** En persons beslut om ett hållet S-svar. 'apply' kör registrets prövning mot den egna Z13S:en. */
export async function decideSModeInbound(rpc: SModeRpc, input: {
  companyId: string, actorUserId: string, environment: 'test' | 'production', inboundId: string, decision: 'apply' | 'dismiss', decisionRef: string
}) {
  const { data, error } = await rpc('gridex_ediel_smode_inbound_decide_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_environment: input.environment,
    p_inbound_id: input.inboundId, p_decision: input.decision, p_decision_ref: input.decisionRef,
  })
  if (error) throw new Error(error.message)
  return data as Record<string, unknown>
}
