// Fel-ID: G2-TLS-KLARTEXT (T 24.A r7 Bil. A.3.2.1 s. 44, §3.1 s. 20; E53/Svk34). r4456: TR.12.
import { X509Certificate } from 'node:crypto'
import { fetchReceiverCertificatesFromExpisoft } from '@/lib/ediel/security/expisoftCertificateDirectory'
import { recipientRevocationRemembered } from '@/lib/ediel/security/recipientRevocations'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

/** Pure rule: a production PRODAT whose receiver has no encryption certificate
 * that is still running is sent in plaintext over mandatory TLS with an administrator
 * alarm. A present but unusable/untrusted certificate never qualifies: that
 * stays an S/MIME hold. Pausing is a separate owner decision, not this rule. */
export function missingRecipientCertificatePlaintextApplies(input: {
  environment: string; messageFamily: string; hasTransportException: boolean; hasControlledBinding: boolean; certificatePresent: boolean
}): boolean {
  return input.environment === 'production' && input.messageFamily === 'PRODAT' && !input.hasTransportException
    && !input.hasControlledBinding && !input.certificatePresent
}

const LISTED = 1000
/** A revoked or switched-off certificate holds the send, also after its end date. */
const HOLDING_STATUSES = ['revoked', 'suspended', 'inactive', 'invalid', 'pending_identifier']

/** Any receiver certificate (own tenant or platform-shared) for this Ediel id that has not ended counts as
 * present, in any environment. A revoked or switched-off one never counts as ended. An unknown end date counts as not ended, and so does a route certificate that is
 * not an ended receiver certificate of this receiver. The same selection decides in the database
 * (gridex_certificate_trust.recipient_certificates_v1, 20270102201000). */
export async function recipientCertificatePresent(input: RecipientCertificateScope): Promise<boolean> {
  return ['present', 'revoked'].includes(await recipientCertificateState(input))
}

type RecipientCertificateScope = { companyId: string; receiverEdielId: string | null; routeCertificateId: string | null; now?: Date }

type CertificateState = 'present' | 'revoked' | 'expired' | 'missing'

export async function recipientCertificateState(input: RecipientCertificateScope): Promise<CertificateState> {
  return (await recipientCertificateInventory(input)).state
}

// TR.15: directory searches concern a mailbox. TR.12 still judges the whole receiver.
export async function recipientCertificateInventory(input: RecipientCertificateScope, searchAddress?: string | null):
  Promise<{ state: CertificateState; otherAddressesOnly?: boolean }> {
  if (!input.receiverEdielId) return { state: 'present' } // unknown receiver: never downgrade
  const fields = 'id,valid_to,certificate_valid_to,status,encryption_status,metadata'
  const source = tenantDb(input.companyId).unscoped().from('ediel_certificates')
  const query = searchAddress ? source.select(`${fields},public_certificate_pem`) : source.select(fields)
  const { data, error } = await query
    .or(`company_id.eq.${input.companyId},and(company_id.is.null,scope.eq.platform_shared)`)
    .eq('usage', 'outbound_recipient').eq('owner_ediel_id', input.receiverEdielId)
    .in('purpose', ['encryption', 'both']).not('status', 'in', '(archived,deleted)').limit(LISTED)
  if (error) throw error
  const rows = data ?? [], now = (input.now ?? new Date()).getTime()
  const marks = (row: (typeof rows)[number]) => {
    const metadata = row.metadata as Record<string, unknown> | null
    return [row.status, row.encryption_status, metadata?.crlStatus, metadata?.crl_status].map(value => String(value ?? '').trim().toLowerCase())
  }
  const ended = (row: (typeof rows)[number]) => {
    if (marks(row).some(value => HOLDING_STATUSES.includes(value))) return false
    const ends = [row.valid_to, row.certificate_valid_to].filter(Boolean).map(value => Date.parse(String(value)))
    return ends.length > 0 && Math.max(...ends) <= now // an unreadable date gives NaN: not ended
  }
  if (rows.length >= LISTED) return { state: 'present' }
  const held = rows.filter(row => !ended(row))
  // A revoked one stops the send just like a present one, but with its own reason.
  if (held.length > 0) {
    if (held.every(row => marks(row).includes('revoked'))) return { state: 'revoked' }
    const otherAddressesOnly = !!searchAddress && held.every(row => {
      // Only a signed address can decide this. Missing or unreadable evidence stays held.
      const pem = 'public_certificate_pem' in row ? row.public_certificate_pem : null
      if (typeof pem !== 'string' || !pem || pem.length > 1_048_576) return false
      try { return !new X509Certificate(pem).checkEmail(searchAddress.trim().toLowerCase(), { subject: 'always' }) }
      catch { return false }
    })
    return { state: 'present', otherAddressesOnly }
  }
  if (input.routeCertificateId && !rows.some(row => row.id === input.routeCertificateId)) return { state: 'present' }
  if (rows.length === 0) return { state: 'missing' }
  return { state: await recipientRevocationRemembered(input.companyId, input.receiverEdielId) ? 'revoked' : 'expired' }
}

/** TR.12: "no certificate" needs an answer from the directory, at most an hour old. A directory that does not answer
 * is a temporary fault, never proof that the certificate is missing. The database requires the same answer. */
async function directoryCertificateAnswer(input: { companyId: string; receiverEdielId: string; receiverSubaddress: string | null; smtpEmail: string }): Promise<'none' | 'found' | 'unavailable'> {
  try {
    const lookup = await fetchReceiverCertificatesFromExpisoft({ smtpEmail: input.smtpEmail, edielId: input.receiverEdielId, subaddress: input.receiverSubaddress, companyId: input.companyId })
    return lookup.certificatesFound === 0 ? 'none' : 'found'
  } catch { return 'unavailable' }
}

/** The one decision before plaintext, for the outbox and for the transport itself. */
export async function recipientPlaintextDecision(input: RecipientCertificateScope & { receiverSubaddress: string | null; smtpEmail: string }): Promise<'plaintext' | 'held' | 'revoked' | 'directory_unavailable'> {
  const state = await recipientCertificateState(input)
  if (state !== 'missing' || !input.receiverEdielId) return state === 'expired' ? 'plaintext' : state === 'revoked' ? 'revoked' : 'held'
  const answer = await directoryCertificateAnswer({ companyId: input.companyId, receiverEdielId: input.receiverEdielId, receiverSubaddress: input.receiverSubaddress, smtpEmail: input.smtpEmail })
  return answer === 'unavailable' ? 'directory_unavailable' : answer === 'none' ? 'plaintext' : 'held'
}

export async function recordPlaintextNoCertificateAlarm(input: { companyId: string; environment: string; messageId: string; receiverEdielId: string }): Promise<string> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_ediel_plaintext_alarm_record_v1', { p_company_id: input.companyId, p_environment: input.environment,
    p_message_id: input.messageId, p_receiver_ediel_id: input.receiverEdielId })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('ediel_plaintext_alarm_not_recorded')
  return data
}
