// Fel-ID: G2-TLS-KLARTEXT (T 24.A r7 Bil. A.3.2.1 s. 44, §3.1 s. 20; E53/Svk34).
import { supabaseService } from '@/lib/supabase/service'

/** Pure rule: a production PRODAT whose receiver has no registered encryption
 * certificate is sent in plaintext over mandatory TLS with an administrator
 * alarm. A present but unusable/untrusted certificate never qualifies: that
 * stays an S/MIME hold. Pausing is a separate owner decision, not this rule. */
export function missingRecipientCertificatePlaintextApplies(input: {
  environment: string; messageFamily: string; hasTransportException: boolean; hasControlledBinding: boolean; certificatePresent: boolean
}): boolean {
  return input.environment === 'production' && input.messageFamily === 'PRODAT' && !input.hasTransportException
    && !input.hasControlledBinding && !input.certificatePresent
}

/** Any receiver certificate row (own tenant or platform-shared) for this Ediel id,
 * in any environment and of any validity, or a route-bound certificate, counts
 * as present. The same predicate decides in the database
 * (gridex_transport_exception.prodat_plaintext_without_certificate_v1, 20261208830000). */
export async function recipientCertificatePresent(input: {
  companyId: string; receiverEdielId: string | null; routeCertificateId: string | null
}): Promise<boolean> {
  if (input.routeCertificateId) return true
  if (!input.receiverEdielId) return true // unknown receiver: never downgrade
  const { data, error } = await supabaseService.from('ediel_certificates').select('id')
    .or(`company_id.eq.${input.companyId},and(company_id.is.null,scope.eq.platform_shared)`)
    .eq('usage', 'outbound_recipient').eq('owner_ediel_id', input.receiverEdielId)
    .in('purpose', ['encryption', 'both']).not('status', 'in', '(archived,deleted)').limit(1)
  if (error) throw error
  return (data ?? []).length > 0
}

export async function recordPlaintextNoCertificateAlarm(input: { companyId: string; environment: string; messageId: string; receiverEdielId: string }): Promise<string> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_ediel_plaintext_alarm_record_v1', { p_company_id: input.companyId, p_environment: input.environment,
    p_message_id: input.messageId, p_receiver_ediel_id: input.receiverEdielId })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('ediel_plaintext_alarm_not_recorded')
  return data
}
