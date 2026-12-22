// G2-VILLKORSANDRING (steg 13; SFS 2026:1281 12 kap. 17 §). En villkorsändring
// får registreras bara med särskilt meddelande, skäl, uppsägningsrätt och rätt
// framförhållning; registreringen bär rättslig grund och revisionslogg.
// Funktionen skickar inget: personalen intygar att meddelandet redan är skickat (N14, ellagen 9 kap.
// 18 b §: två månader för konsument, två veckor för andra; skäl och uppsägningsrätt).
import { scopedSelect } from '@/lib/customer-legal/db'
import { earliestTermsChangeDate, termsChangeNoticeGaps } from '@/lib/customer-legal/obligations'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'
import { isConsumerCustomerType } from '@/lib/customers/consumer'
import { currentStockholmCalendarDate, strictIsoDate } from '@/lib/time/stockholm'

export async function registerTermsChangeNotice(input: {
  companyId: string
  contractId: string
  noticeSentOn: string
  /** Personalens intyg att meddelandet verkligen är skickat; systemet skickar det inte. */
  noticeWasSent: boolean
  effectiveOn: string
  reason: string
  terminationRightStated: boolean
  noticeReference: string
  channel: 'email' | 'post' | 'portal'
  actorUserId: string
}): Promise<string> {
  if (input.noticeWasSent !== true) throw new Error('terms_change_notice_not_sent')
  if (strictIsoDate(input.noticeSentOn, 'noticeSentOn') > currentStockholmCalendarDate()) throw new Error('terms_change_notice_date_in_future')
  strictIsoDate(input.effectiveOn, 'effectiveOn')
  const { data, error } = await scopedSelect(input.companyId, 'customer_contracts', 'id,customer_id')
    .eq('id', input.contractId).maybeSingle()
  if (error) throw error
  const contract = data as { id: string; customer_id: string } | null
  if (!contract) throw new Error('terms_change_contract_not_found')
  const customer = await scopedSelect(input.companyId, 'customers', 'customer_type')
    .eq('id', contract.customer_id).maybeSingle()
  if (customer.error) throw customer.error
  // En okänd kundtyp får konsumentens längre tid.
  const consumer = isConsumerCustomerType((customer.data as { customer_type?: string | null } | null)?.customer_type)
  const gaps = termsChangeNoticeGaps({ noticeSentOn: input.noticeSentOn, effectiveOn: input.effectiveOn, consumer, reason: input.reason, terminationRightStated: input.terminationRightStated })
  // Ett meddelande som inte går att peka ut är inget bevis: utan referens styr det inget pris (20261224891300).
  if (!input.noticeReference.trim()) gaps.push('referens_saknas')
  // Efter luckorna: första möjliga dag och kundens tid, så att felet kan säga vad som krävs.
  if (gaps.length) {
    throw new Error(`terms_change_notice_invalid:${gaps.join(',')};${earliestTermsChangeDate(input.noticeSentOn, consumer)};${consumer ? 'consumer' : 'business'}`)
  }
  return recordCustomerLegalEvent({
    companyId: input.companyId, kind: 'terms_change_notice', customerId: contract.customer_id, contractId: contract.id,
    occurredOn: input.noticeSentOn, dueBy: input.effectiveOn,
    details: { effectiveOn: input.effectiveOn, consumer, noticeReference: input.noticeReference.trim(), channel: input.channel },
    actorUserId: input.actorUserId,
  })
}
