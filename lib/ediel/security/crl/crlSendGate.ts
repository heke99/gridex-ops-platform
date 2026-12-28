// Fel-ID: A-CRL-HAMTNING, TR-09. Kopplar crlTransportDecision till sändvägen:
// saknas en läsbar spärrlista stoppas krypterad sändning av affärsmeddelanden
// med orsak och larm. SV.03, R26: efter tidsgränsen (nextUpdate) fortsätter
// sändningen med den föregående listan, med en händelse på meddelandet.
// Föreskrivna kvittenser stoppas aldrig av CRL-grinden; de går vidare på sin
// avtalade TLS-route.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { platformRecipientMapping } from '../platformRecipientMapping'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { resolveEdielCertificateTrustAuthority, type EdielCertificateTrustResult } from '@/lib/ediel/security/certificateTrust'
import { crlTransportDecision, type CrlStopCode, type CrlTransportDecision } from '@/lib/ediel/security/crl/crlRefresh'
import type { CrlInterval } from '@/lib/ediel/security/crl/crlFetch'
import type { SkippedRecipientCertificate } from '@/lib/ediel/security/outboundRecipientCertificate'
import { newestCrlPerIssuer, readCrlTimes } from '@/lib/ediel/security/crl/crlTimes'
import { supabaseService } from '@/lib/supabase/service'

export const EDIEL_CRL_ENCRYPTED_SEND_STOPPED = 'EDIEL_CRL_ENCRYPTED_SEND_STOPPED'

/** The newest list of each CA decides: the latest start and the earliest time
 * limit. The start may lie after the limit when one CA's list is the previous
 * one. An absent or unreadable list cannot establish any status. */
export function effectiveCrlTimeLimit(crls: unknown): CrlInterval | null {
  const read = readCrlTimes(crls)
  if (!read) return null
  const lists = newestCrlPerIssuer(read)
  return { thisUpdate: new Date(Math.max(...lists.map(list => list.thisUpdate.getTime()))),
    nextUpdate: new Date(Math.min(...lists.map(list => list.nextUpdate.getTime()))) }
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
    p_severity: 'critical', p_summary: 'Krypterad Ediel-sändning stoppad: spärrlistan (CRL) för mottagaren saknas, går inte att läsa eller har inte börjat gälla.',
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
  receiverSubaddress?: string | null
  smtpTo?: string | null
  verifiedRecipients?: readonly VerifiedLeaf[]
  /** TR.14: certificates of the edition that the recipient set skipped. Left out, every one must be used. */
  skippedRecipients?: readonly SkippedRecipientCertificate[]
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
      message: 'SMTP-skick stoppades: spärrlistan (CRL) för mottagaren saknas, går inte att läsa eller har inte börjat gälla. Krypterad sändning hålls tills en läsbar CRL har hämtats.',
      payload: { block_reason: code, receiverEdielId, crlThisUpdate: limit?.thisUpdate.toISOString() ?? null,
        crlNextUpdate: nextUpdate, checkedAt: Number.isFinite(now.getTime()) ? now.toISOString() : null },
    }).catch(error => { console.warn('[ediel-transport] CRL-stoppets händelse kunde inte sparas', error) })
    throw new EdielExecutionFailure({ kind: 'security_quarantine', code: EDIEL_CRL_ENCRYPTED_SEND_STOPPED },
      `Sändning stoppad: ${code}. Krypterad sändning hålls tills en läsbar CRL har hämtats.`)
  }
  if (decision.action === 'hold') return stop(decision.code, now)
  const proofs = input.verifiedRecipients, skipped = input.skippedRecipients ?? []
  if (!proofs) return decision
  // The lists this recipient's own chain uses; without that detail, every list.
  const used = proofs.every(proof => proof?.crlTimes)
    ? new Set(proofs.flatMap(proof => proof.crlTimes!.filter(list => list.usedForRecipient).map(list => list.sha256))) : null
  let noted = false
  const notePreviousCrl = async (at: Date) => {
    const previous = newestCrlPerIssuer(readCrlTimes(authority?.crls) ?? []).filter(list => list.nextUpdate.getTime() <= at.getTime() && (!used || used.has(list.sha256)))
    if (noted || !previous.length) return
    // Saved once; an attempt that failed is made again at the last check.
    noted = await createEdielMessageEvent({
      actorUserId: input.actorUserId, edielMessageId: message.id, eventType: 'manual_note', eventStatus: 'warning',
      message: 'Krypterad sändning går vidare med föregående spärrlista (CRL). Ingen nyare lista finns. Mottagarens certifikat är giltigt och finns inte i listan.',
      payload: { crlResult: 'previous_crl_used', receiverEdielId, certificateFingerprints: proofs.map(proof => proof.leafFingerprint), checkedAt: at.toISOString(),
        previousCrls: previous.map(list => ({ sha256: list.sha256, thisUpdate: list.thisUpdate.toISOString(), nextUpdate: list.nextUpdate.toISOString() })) },
    }).then(() => true, error => { console.warn('[ediel-transport] Händelsen om föregående spärrlista kunde inte sparas', error); return false })
  }

  // The final trust read must cover the exact edition and CRLs that verified
  // every leaf, including a rotation that left the mailbox unchanged.
  if (!authority || authority.companyId !== companyId || authority.environment !== environment ||
      authority.receiverEdielId !== receiverEdielId || !authority.registrationId || !authority.registerVersion ||
      !Array.isArray(authority.recipientFingerprints) || !proofs.length) trustChanged()
  const scope = { companyId, environment, receiverEdielId, messageFamily: family, businessCode: messageCode,
    receiverSubaddress: input.receiverSubaddress, smtpTo: input.smtpTo } as const
  const shared = platformRecipientMapping(authority, scope)
  if (shared === false) trustChanged()
  const required = shared ? [...shared.ids.keys()] : authority.recipientFingerprints
  if (proofs.length + skipped.length !== required.length) trustChanged()
  const hashes = authority.crls.map(pem => createHash('sha256').update(pem, 'utf8').digest('hex')).sort()
  const remaining = new Set(required)
  for (const proof of proofs) {
    if (!proof?.verified || proof.registrationId !== authority.registrationId ||
        (shared && (shared.ids.get(proof.leafFingerprint) !== proof.platformCertificateId || shared.revoked.has(proof.leafFingerprint))) ||
        proof.registerVersion !== authority.registerVersion || !remaining.delete(proof.leafFingerprint) ||
        proof.crlSha256.length !== hashes.length ||
        [...proof.crlSha256].sort().some((hash, index) => hash !== hashes[index])) trustChanged()
  }
  if (skipped.some(certificate => (shared && shared.ids.get(certificate.fingerprintSha256) !== certificate.id) ||
      !remaining.delete(certificate.fingerprintSha256)) || remaining.size) trustChanged()
  const start = Date.parse(authority.validFrom), end = Date.parse(authority.validTo)
  if (!(start <= now.getTime() && now.getTime() < end)) trustChanged()
  if (skipped.length) await createEdielMessageEvent({
    actorUserId: input.actorUserId, edielMessageId: message.id, eventType: 'manual_note', eventStatus: 'warning',
    message: 'Ett eller flera av mottagarens certifikat används inte: de har gått ut, har inte börjat gälla eller är spärrade. Meddelandet krypteras med de övriga.',
    payload: { recipientCertificateResult: 'recipient_certificates_skipped', receiverEdielId, usedFingerprints: proofs.map(proof => proof.leafFingerprint),
      skipped: skipped.map(({ id, fingerprintSha256, reason }) => ({ id, fingerprintSha256, reason })) },
  }).catch(error => { console.warn('[ediel-transport] Händelsen om överhoppade certifikat kunde inte sparas', error) })
  await notePreviousCrl(now)
  return { ...decision, assertStillCurrent: async () => {
    const last = new Date()
    const still = crlTransportDecision({ snapshot: limit, now: last, family, messageCode })
    if (still.action === 'hold') return stop(still.code, last)
    await notePreviousCrl(last)
    // A company decision, new CRL or changed registry binding can supersede
    // the shared decision while the signed envelope is waiting.
    if (shared) {
      const current = await resolveEdielCertificateTrustAuthority({ companyId, environment, receiverEdielId })
      if (!current || !isDeepStrictEqual(current, authority)) trustChanged()
    }
    // Read after the event was saved: this is the last check before the provider call.
    const at = new Date()
    if (!(start <= at.getTime() && at.getTime() < end)) trustChanged()
  } }
}
