import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { CustomerActionError, getActorUserId } from './profile-actions.part-1'

export const formText = (form: FormData,key: string) => String(form.get(key) ?? '').trim()

/** Kunden, bolaget och handläggaren för en handling på kundkortet. Bolaget prövas mot den inloggade. */
export async function customerScope(form: FormData) {
  const actorUserId = await getActorUserId(), customerId = formText(form,'customer_id'), expected = formText(form,'expected_company_id')
  if (!customerId || !expected) throw new CustomerActionError('self_billing_scope','Kund eller bolag saknas.')
  const companyId = await assertUserCanOperateCompany(actorUserId,expected)
  if (expected !== companyId || await protectedCustomerAccess({companyId,actorUserId,customerId}) === 'denied')
    throw new CustomerActionError('customer_restricted',RESTRICTED_CUSTOMER_MESSAGE)
  return {p_company_id:companyId,p_actor_user_id:actorUserId,p_customer_id:customerId}
}
