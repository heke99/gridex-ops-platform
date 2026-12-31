import 'server-only'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

const problem = 'Kontrollera e-postadressen på rätt kundkort innan du skapar en signeringslänk.'

/** Server preflight only. The queue checks the same customer under a lock. */
export async function requireSignatureContact(input: {
  companyId: string
  customerId: string
  recipientEmail: string
}): Promise<string> {
  const {companyId,customerId,recipientEmail}=input
  if (!companyId || !customerId || typeof recipientEmail !== 'string') throw new Error(problem)
  const requested=recipientEmail.trim().toLowerCase()
  if (requested.length>254 || !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(requested)) {
    throw new Error(problem)
  }
  // The generated column uses gridex_normalize_email. Never resolve a person
  // by address, and never fall back to an invoice address or another record.
  const result=await tenantSelect(companyId,'customers','id,company_id,normalized_email')
    .eq('company_id',companyId).eq('id',customerId)
    .is('archived_at',null).is('anonymized_at',null).is('merged_into_customer_id',null)
    .maybeSingle()
  const row:unknown=result.data
  if (result.error || !row || typeof row !== 'object' ||
      !('id' in row) || row.id!==customerId || !('company_id' in row) || row.company_id!==companyId ||
      !('normalized_email' in row) || row.normalized_email!==requested) throw new Error(problem)
  return requested
}
