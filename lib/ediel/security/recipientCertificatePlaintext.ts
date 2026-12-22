// Fel-ID: G2-TLS-KLARTEXT (T 24.A r7 Bil. A.3.2.1 s. 44, §3.1 s. 20; E53/Svk34). r4456: TR.12.
import { supabaseService } from '@/lib/supabase/service'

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
 * (gridex_certificate_trust.recipient_certificates_v1, 20261228300000). */
export async function recipientCertificatePresent(input: {
  companyId: string; receiverEdielId: string | null; routeCertificateId: string | null; now?: Date
}): Promise<boolean> {
  if (!input.receiverEdielId) return true // unknown receiver: never downgrade
  const { data, error } = await supabaseService.from('ediel_certificates').select('id,valid_to,certificate_valid_to,status,encryption_status,metadata')
    .or(`company_id.eq.${input.companyId},and(company_id.is.null,scope.eq.platform_shared)`)
    .eq('usage', 'outbound_recipient').eq('owner_ediel_id', input.receiverEdielId)
    .in('purpose', ['encryption', 'both']).not('status', 'in', '(archived,deleted)').limit(LISTED)
  if (error) throw error
  const rows = data ?? [], now = (input.now ?? new Date()).getTime()
  const ended = (row: (typeof rows)[number]) => {
    const metadata = row.metadata as Record<string, unknown> | null
    if ([row.status, row.encryption_status, metadata?.crlStatus, metadata?.crl_status].some(value => HOLDING_STATUSES.includes(String(value ?? '').trim().toLowerCase()))) return false
    const ends = [row.valid_to, row.certificate_valid_to].filter(Boolean).map(value => Date.parse(String(value)))
    return ends.length > 0 && Math.max(...ends) <= now // an unreadable date gives NaN: not ended
  }
  if (rows.length >= LISTED || rows.some(row => !ended(row))) return true
  return Boolean(input.routeCertificateId) && !rows.some(row => row.id === input.routeCertificateId)
}

export async function recordPlaintextNoCertificateAlarm(input: { companyId: string; environment: string; messageId: string; receiverEdielId: string }): Promise<string> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_ediel_plaintext_alarm_record_v1', { p_company_id: input.companyId, p_environment: input.environment,
    p_message_id: input.messageId, p_receiver_ediel_id: input.receiverEdielId })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('ediel_plaintext_alarm_not_recorded')
  return data
}
