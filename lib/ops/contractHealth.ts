// R44.5.6 19.6. Systemstatus visar bara antal, aldrig signeringslänk eller rå feltext.
import 'server-only'
import { getNewBusinessWait } from '@/lib/customer-contracts/waitingNewBusiness'
import type { OnlineSignatureReceipt } from '@/lib/customer-contracts/onlineSigning'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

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
  const { error } = await (tenantDb(companyId).from('audit_logs').insert({
    system_actor: 'contract_signing',
    action: signingFailure,
    entity_type: 'customer_contract_signature_request',
    entity_id: requestId,
  }) as PromiseLike<{ error: unknown }>)
  if (error) throw error
}

/** Antal i ett bolag. Utan bolag räknas hela plattformen, bara för plattformens Systemstatus. */
function countRows(table: string, companyId: string | null): ScopedSelect {
  const options = { head: true, count: 'exact' } as const
  return companyId
    ? tenantDb(companyId).from(table).select('id', options) as ScopedSelect
    : supabaseService.from(table).select('id', options) as unknown as ScopedSelect
}

async function signingFailures(companyId: string | null) {
  const since = new Date(Date.now() - 24 * 60 * 60_000).toISOString()
  const { count, error } = await countRows('audit_logs', companyId)
    .eq('system_actor', 'contract_signing').eq('action', signingFailure).gte('created_at', since)
  return !error && count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null
}

async function confirmationErrors(companyId: string | null) {
  const { count, error } = await countRows('customer_contract_confirmation_deliveries', companyId)
    .in('state', ['pending', 'failed']).not('last_error', 'is', null)
  return !error && count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null
}

export function readContractHealth(companyId: string | null) {
  return Promise.all([
    signingFailures(companyId).catch(() => null),
    confirmationErrors(companyId).catch(() => null),
  ])
}
