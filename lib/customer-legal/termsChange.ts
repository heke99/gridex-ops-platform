// G2-VILLKORSANDRING (steg 13; SFS 2026:1281 12 kap. 17 §). En villkorsändring
// får registreras bara med särskilt meddelande, skäl, uppsägningsrätt och rätt
// framförhållning; registreringen bär rättslig grund och revisionslogg.
import { scopedSelect } from '@/lib/customer-legal/db'
import { termsChangeNoticeGaps } from '@/lib/customer-legal/obligations'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'

export async function registerTermsChangeNotice(input: {
  companyId: string
  contractId: string
  noticeSentOn: string
  effectiveOn: string
  reason: string
  terminationRightStated: boolean
  noticeReference: string
  channel: 'email' | 'post' | 'portal'
  actorUserId: string
}): Promise<string> {
  const { data, error } = await scopedSelect(input.companyId, 'customer_contracts', 'id,customer_id')
    .eq('id', input.contractId).maybeSingle()
  if (error) throw error
  const contract = data as { id: string; customer_id: string } | null
  if (!contract) throw new Error('terms_change_contract_not_found')
  const customer = await scopedSelect(input.companyId, 'customers', 'customer_type')
    .eq('id', contract.customer_id).maybeSingle()
  if (customer.error) throw customer.error
  const consumer = String((customer.data as { customer_type?: string | null } | null)?.customer_type ?? 'private') !== 'business'
  const gaps = termsChangeNoticeGaps({ noticeSentOn: input.noticeSentOn, effectiveOn: input.effectiveOn, consumer, reason: input.reason, terminationRightStated: input.terminationRightStated })
  if (!input.noticeReference.trim()) gaps.push('referens_saknas')
  if (gaps.length) throw new Error(`terms_change_notice_invalid:${gaps.join(',')}`)
  return recordCustomerLegalEvent({
    companyId: input.companyId, kind: 'terms_change_notice', customerId: contract.customer_id, contractId: contract.id,
    occurredOn: input.noticeSentOn, dueBy: input.effectiveOn,
    details: { effectiveOn: input.effectiveOn, consumer, noticeReference: input.noticeReference, channel: input.channel,
      reason: input.reason.trim(), terminationRightStated: input.terminationRightStated },
    actorUserId: input.actorUserId,
  })
}
