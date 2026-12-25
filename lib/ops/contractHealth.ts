// R44.5.6 19.6. Systemstatus visar bara antal, aldrig signeringslänk eller rå feltext.
import 'server-only'
import { getNewBusinessWait } from '@/lib/customer-contracts/waitingNewBusiness'
import type { OnlineSignatureReceipt } from '@/lib/customer-contracts/onlineSigning'
import { supabaseService } from '@/lib/supabase/service'

const signingFailure = 'signature_finalization_failed'

/** Enbart när ett nytt kvitto har bekräftat att avtalet fortfarande är osignerat.
 * Händelsen ändrar varken avtal, länk eller bekräftelsekö. */
export async function recordSigningFailure(receipt: OnlineSignatureReceipt) {
  if (receipt.signed_at || receipt.used_at || receipt.already_signed) return
  const { company_id: companyId, request_id: requestId } = receipt
  // Ett sparat godkännande kan vänta på aktörstest även när signaturen saknas.
  const { waiting } = await getNewBusinessWait({
    companyId, customerId: receipt.customer_id, contractId: receipt.contract_id, action: 'contract_sign',
  })
  if (waiting?.requestKey === requestId) return
  const { error } = await supabaseService.from('audit_logs').insert({
    company_id: companyId,
    system_actor: 'contract_signing',
    action: signingFailure,
    entity_type: 'customer_contract_signature_request',
    entity_id: requestId,
  })
  if (error) throw error
}

async function signingFailures(companyId: string | null) {
  const since = new Date(Date.now() - 24 * 60 * 60_000).toISOString()
  const query = supabaseService.from('audit_logs')
    .select('id', { head: true, count: 'exact' })
    .eq('system_actor', 'contract_signing').eq('action', signingFailure).gte('created_at', since)
  const { count, error } = await (companyId ? query.eq('company_id', companyId) : query)
  return !error && count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null
}

async function confirmationErrors(companyId: string | null) {
  const query = supabaseService.from('customer_contract_confirmation_deliveries')
    .select('id', { head: true, count: 'exact' })
    .in('state', ['pending', 'failed']).not('last_error', 'is', null)
  const { count, error } = await (companyId ? query.eq('company_id', companyId) : query)
  return !error && count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null
}

export function readContractHealth(companyId: string | null) {
  return Promise.all([
    signingFailures(companyId).catch(() => null),
    confirmationErrors(companyId).catch(() => null),
  ])
}
