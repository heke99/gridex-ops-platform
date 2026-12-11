// Fel-ID: A-CRL-HAMTNING, TR-09. Kopplar crlTransportDecision till sändvägen:
// efter CRL-tidsgränsen (nextUpdate) stoppas krypterad sändning av
// affärsmeddelanden med orsak och larm. Föreskrivna kvittenser stoppas aldrig
// av CRL-grinden; de går vidare på sin avtalade TLS-route.
import { createEdielMessageEvent } from '@/lib/ediel/db'
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { resolveEdielCertificateTrustAuthority } from '@/lib/ediel/security/certificateTrust'
import { crlTransportDecision, type CrlStopCode, type CrlTransportDecision } from '@/lib/ediel/security/crl/crlRefresh'
import { parseCrl } from '@/lib/ediel/security/crl/derCrl'
import { supabaseService } from '@/lib/supabase/service'

export const EDIEL_CRL_ENCRYPTED_SEND_STOPPED = 'EDIEL_CRL_ENCRYPTED_SEND_STOPPED'

/** The time limit of the CRL set the trust read serves for a receiver: the
 * earliest nextUpdate. An empty set, an unreadable CRL or a CRL without
 * nextUpdate gives no time limit (null), which stops encryption. */
export function effectiveCrlTimeLimit(crls: unknown): { nextUpdate: Date } | null {
  if (!Array.isArray(crls) || crls.length < 1) return null
  let earliest: Date | null = null
  for (const pem of crls) {
    if (typeof pem !== 'string') return null
    let next: Date | null
    try { next = parseCrl(Buffer.from(pem, 'latin1')).nextUpdate } catch { return null }
    if (!next) return null
    if (!earliest || next.getTime() < earliest.getTime()) earliest = next
  }
  return earliest ? { nextUpdate: earliest } : null
}

export type CrlSendGateMessage = {
  id: string; company_id?: string | null; environment?: string | null
  message_family: string; message_code?: unknown
}

type Rpc = (name: 'gridex_raise_ediel_drift_alarm_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>

/** Company drift alarm for a stopped send. Never replaces the hold: a failed
 * alarm write is logged and the send still stops. */
export async function raiseCrlSendStoppedAlarm(input: { companyId: string; environment: 'test' | 'production'; messageId: string; receiverEdielId: string; code: CrlStopCode; nextUpdate: string | null; now: Date }): Promise<boolean> {
  const call = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const { error } = await call('gridex_raise_ediel_drift_alarm_v1', {
    p_company_id: input.companyId, p_environment: input.environment, p_alarm_kind: 'crl_send_stopped', p_alarm_key: `receiver:${input.receiverEdielId}`,
    p_severity: 'critical', p_summary: 'Krypterad Ediel-sändning stoppad: spärrlistan (CRL) för mottagaren saknas eller har passerat sin tidsgräns.',
    p_details: { messageId: input.messageId, receiverEdielId: input.receiverEdielId, code: input.code, crlNextUpdate: input.nextUpdate }, p_raised_at: input.now.toISOString(),
  })
  if (error) {
    console.warn('[ediel-transport] crl_send_stopped-larmet kunde inte sparas', error)
    return false
  }
  return true
}

/**
 * Called only for a send that will be S/MIME-encrypted and has no approved
 * transport exception (the previous-CRL reserve is decided by that source).
 * Returns the decision, or null when no trust edition exists for the receiver;
 * the existing trust hold then decides. Throws on hold.
 */
export async function assertCrlAllowsEncryptedSend(input: { message: CrlSendGateMessage; receiverEdielId: string | null; actorUserId: string; now?: Date }): Promise<CrlTransportDecision | null> {
  const { message } = input, now = input.now ?? new Date()
  const family = String(message.message_family ?? ''), messageCode = message.message_code == null ? null : String(message.message_code)
  const exempt = crlTransportDecision({ snapshot: null, now, family, messageCode })
  if (exempt.action === 'tls_acknowledgement') return exempt
  const environment = message.environment, receiverEdielId = input.receiverEdielId?.trim()
  if (!message.company_id || (environment !== 'test' && environment !== 'production') || !receiverEdielId) return null
  const authority = await resolveEdielCertificateTrustAuthority({ companyId: message.company_id, environment, receiverEdielId })
  if (!authority) return null
  const limit = effectiveCrlTimeLimit(authority.crls)
  const decision = crlTransportDecision({ snapshot: limit, now, family, messageCode })
  if (decision.action !== 'hold') return decision
  const nextUpdate = limit?.nextUpdate.toISOString() ?? null
  await raiseCrlSendStoppedAlarm({ companyId: message.company_id, environment, messageId: message.id, receiverEdielId, code: decision.code, nextUpdate, now }).catch(() => false)
  await createEdielMessageEvent({
    actorUserId: input.actorUserId, edielMessageId: message.id, eventType: 'manual_note', eventStatus: 'error',
    message: 'SMTP-skick stoppades: spärrlistan (CRL) för mottagaren saknas eller har passerat sin tidsgräns. Krypterad sändning hålls tills en aktuell CRL har hämtats.',
    payload: { block_reason: decision.code, receiverEdielId, crlNextUpdate: nextUpdate, checkedAt: now.toISOString() },
  }).catch(error => { console.warn('[ediel-transport] CRL-stoppets händelse kunde inte sparas', error) })
  throw new EdielExecutionFailure({ kind: 'security_quarantine', code: EDIEL_CRL_ENCRYPTED_SEND_STOPPED },
    `Sändning stoppad: ${decision.code}. Krypterad sändning hålls tills en aktuell CRL har hämtats.`)
}
