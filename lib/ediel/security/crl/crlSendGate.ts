// Fel-ID: A-CRL-HAMTNING, TR-09. Kopplar crlTransportDecision till sändvägen:
// efter CRL-tidsgränsen (nextUpdate) stoppas krypterad sändning av
// affärsmeddelanden med orsak och larm. Föreskrivna kvittenser stoppas aldrig
// av CRL-grinden; de går vidare på sin avtalade TLS-route.
import { createHash } from 'node:crypto'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { resolveEdielCertificateTrustAuthority, type EdielCertificateTrustResult } from '@/lib/ediel/security/certificateTrust'
import { crlSnapshotStopCode, crlTransportDecision, type CrlStopCode, type CrlTransportDecision } from '@/lib/ediel/security/crl/crlRefresh'
import type { CrlInterval } from '@/lib/ediel/security/crl/crlFetch'
import { parseCrl } from '@/lib/ediel/security/crl/derCrl'
import { supabaseService } from '@/lib/supabase/service'

export const EDIEL_CRL_ENCRYPTED_SEND_STOPPED = 'EDIEL_CRL_ENCRYPTED_SEND_STOPPED'

/** Intersect the validity periods of every required list for the receiver.
 * An absent, unreadable or disjoint set cannot establish current status. */
export function effectiveCrlTimeLimit(crls: unknown): CrlInterval | null {
  if (!Array.isArray(crls) || crls.length < 1) return null
  let start = -Infinity, end = Infinity
  for (const pem of crls) {
    if (typeof pem !== 'string') return null
    try {
      const { thisUpdate, nextUpdate } = parseCrl(Buffer.from(pem, 'latin1'))
      if (!nextUpdate) return null
      start = Math.max(start, thisUpdate.getTime())
      end = Math.min(end, nextUpdate.getTime())
    } catch { return null }
  }
  return start < end ? { thisUpdate: new Date(start), nextUpdate: new Date(end) } : null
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
  // The RPC requires an alarm timestamp. Observation time can timestamp the
  // alarm but cannot establish CRL validity if the check clock was unknown.
  const checkedAt = Number.isFinite(input.now.getTime()) ? input.now.toISOString() : null
  const { error } = await call('gridex_raise_ediel_drift_alarm_v1', {
    p_company_id: input.companyId, p_environment: input.environment, p_alarm_kind: 'crl_send_stopped', p_alarm_key: `receiver:${input.receiverEdielId}`,
    p_severity: 'critical', p_summary: 'Krypterad Ediel-sändning stoppad: spärrlistan (CRL) för mottagaren saknas eller är inte aktuell.',
    p_details: { messageId: input.messageId, receiverEdielId: input.receiverEdielId, code: input.code, crlNextUpdate: input.nextUpdate,
      ...(checkedAt === null ? { checkedAt: null } : {}) },
    p_raised_at: checkedAt ?? new Date().toISOString(),
  })
  if (error) {
    console.warn('[ediel-transport] crl_send_stopped-larmet kunde inte sparas', error)
    return false
  }
  return true
}

type VerifiedLeaf = Extract<EdielCertificateTrustResult, { verified: true }>
type SendDecision = CrlTransportDecision & { assertStillCurrent?: () => Promise<void> }

function trustChanged(): never {
  throw new EdielExecutionFailure({ kind: 'security_quarantine', code: 'EDIEL_RECIPIENT_CERTIFICATE_TRUST_HELD' },
    'Sändning stoppad: certifikat eller spärrlista saknar aktuell verifiering för mottagaren.')
}

/**
 * Called only for a send that will be S/MIME-encrypted and has no approved
 * transport exception (the previous-CRL reserve is decided by that source).
 * At preflight the recipient resolver handles an absent trust edition.
 * At provider entry an edition that disappeared must also raise the CRL alarm.
 */
export async function assertCrlAllowsEncryptedSend(input: {
  message: CrlSendGateMessage
  receiverEdielId: string | null
  actorUserId: string
  now?: Date
  requireAuthority?: boolean
  verifiedRecipients?: readonly VerifiedLeaf[]
}): Promise<SendDecision | null> {
  const { message } = input
  const family = String(message.message_family ?? ''), messageCode = message.message_code == null ? null : String(message.message_code)
  const exempt = crlTransportDecision({ snapshot: null, now: input.now ?? new Date(), family, messageCode })
  if (exempt.action === 'tls_acknowledgement') return exempt
  const environment = message.environment, receiverEdielId = input.receiverEdielId?.trim()
  const companyId = message.company_id
  if (!companyId || (environment !== 'test' && environment !== 'production') || !receiverEdielId) {
    if (input.verifiedRecipients) trustChanged()
    return null
  }
  const authority = await resolveEdielCertificateTrustAuthority({ companyId, environment, receiverEdielId })
  if (!authority && !input.verifiedRecipients && !input.requireAuthority) return null
  const limit = effectiveCrlTimeLimit(authority?.crls)
  // Reading trust may itself span nextUpdate.
  const now = input.now ?? new Date()
  const decision = crlTransportDecision({ snapshot: limit, now, family, messageCode })
  const stop = async (code: CrlStopCode, now: Date): Promise<never> => {
    const nextUpdate = limit?.nextUpdate.toISOString() ?? null
    await raiseCrlSendStoppedAlarm({ companyId, environment, messageId: message.id, receiverEdielId, code, nextUpdate, now }).catch(() => false)
    await createEdielMessageEvent({
      actorUserId: input.actorUserId, edielMessageId: message.id, eventType: 'manual_note', eventStatus: 'error',
      message: 'SMTP-skick stoppades: spärrlistan (CRL) för mottagaren saknas eller är inte aktuell. Krypterad sändning hålls tills en aktuell CRL har hämtats.',
      payload: { block_reason: code, receiverEdielId, crlThisUpdate: limit?.thisUpdate.toISOString() ?? null,
        crlNextUpdate: nextUpdate, checkedAt: Number.isFinite(now.getTime()) ? now.toISOString() : null },
    }).catch(error => { console.warn('[ediel-transport] CRL-stoppets händelse kunde inte sparas', error) })
    throw new EdielExecutionFailure({ kind: 'security_quarantine', code: EDIEL_CRL_ENCRYPTED_SEND_STOPPED },
      `Sändning stoppad: ${code}. Krypterad sändning hålls tills en aktuell CRL har hämtats.`)
  }
  if (decision.action === 'hold') return stop(decision.code, now)
  const proofs = input.verifiedRecipients
  if (!proofs) return decision

  // The final trust read must cover the exact edition and CRLs that verified
  // every leaf, including a rotation that left the mailbox unchanged.
  if (!authority || authority.companyId !== companyId || authority.environment !== environment ||
      authority.receiverEdielId !== receiverEdielId || !authority.registrationId || !authority.registerVersion ||
      !Array.isArray(authority.recipientFingerprints) || !proofs.length ||
      proofs.length !== authority.recipientFingerprints.length) trustChanged()
  const hashes = authority.crls.map(pem => createHash('sha256').update(pem, 'utf8').digest('hex')).sort()
  const remaining = new Set(authority.recipientFingerprints)
  for (const proof of proofs) {
    if (!proof?.verified || proof.registrationId !== authority.registrationId ||
        proof.registerVersion !== authority.registerVersion || !remaining.delete(proof.leafFingerprint) ||
        proof.crlSha256.length !== hashes.length ||
        [...proof.crlSha256].sort().some((hash, index) => hash !== hashes[index])) trustChanged()
  }
  const start = Date.parse(authority.validFrom), end = Date.parse(authority.validTo)
  if (!(start <= now.getTime() && now.getTime() < end)) trustChanged()
  return { ...decision, assertStillCurrent: async () => {
    const at = new Date()
    const code = crlSnapshotStopCode(limit, at)
    if (code) return stop(code, at)
    if (!(start <= at.getTime() && at.getTime() < end)) trustChanged()
  } }
}
