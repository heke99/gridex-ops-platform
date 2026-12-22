// r4456 TR.12, TR.14: a revocation found in the CRL is remembered per company and certificate. After the end date
// the CRL no longer decides, and without this the certificate would count as only expired and open for plaintext.
import { supabaseService } from '@/lib/supabase/service'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
const rpc: Rpc = (name, args) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

/** Never stops the caller: a revoked certificate is left out either way, and the daily job records it again. */
export async function rememberRecipientRevocations(companyId: string, fingerprints: readonly string[]): Promise<void> {
  if (!fingerprints.length) return
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { error } = await rpc('gridex_ediel_recipient_revocations_record_v1', { p_company_id: companyId, p_fingerprints: [...fingerprints] })
      if (!error) return
    } catch { /* Tried once more. */ }
  }
  console.error('[ediel-certificates] revocation not recorded', { companyId, certificates: fingerprints.length })
}

/** A recipient certificate of this receiver has been seen revoked for this company. Throws when it cannot be read. */
export async function recipientRevocationRemembered(companyId: string, receiverEdielId: string): Promise<boolean> {
  const { data, error } = await rpc('gridex_ediel_recipient_revocation_remembered_v1', { p_company_id: companyId, p_receiver_ediel_id: receiverEdielId })
  if (error) throw error
  if (typeof data !== 'boolean') throw new Error('ediel_recipient_revocation_answer_invalid')
  return data
}
