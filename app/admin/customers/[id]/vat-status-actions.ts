'use server'

import { revalidatePath } from 'next/cache'
import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { vatStatusErrorText } from '@/lib/production/vatStatus'
import { supabaseService } from '@/lib/supabase/service'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import type { CustomerActionState } from './customer-action-state'
import { CustomerActionError, getActorUserId, runCustomerCardAction } from './profile-actions.part-1'

export async function registerCustomerVatStatusAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return runCustomerCardAction(async () => {
    const text = (key: string) => String(form.get(key) ?? '').trim()
    const actorUserId = await getActorUserId(), customerId = text('customer_id')
    // The database checks the permission in this company and that the customer belongs to it.
    const companyId = await assertUserCanOperateCompany(actorUserId, text('expected_company_id'))
    if (await protectedCustomerAccess({ companyId, actorUserId, customerId }) === 'denied') throw new CustomerActionError('customer_restricted', RESTRICTED_CUSTOMER_MESSAGE)
    const other = text('registered_for_other_business')
    const { error } = await supabaseService.rpc('ediel_register_customer_vat_status_v1' as never, {
      p_company_id: companyId, p_actor_user_id: actorUserId, p_customer_id: customerId,
      p_status: {
        status: text('status') || null, validFrom: text('valid_from') || null, vatNumber: text('vat_number') || null,
        // An unanswered question is sent as unanswered, never as no.
        registeredForOtherBusiness: other === 'yes' ? true : other === 'no' ? false : null,
        decisionDate: text('decision_date') || null, decisionRef: text('decision_ref') || null, statedBy: text('stated_by') || null, statedAt: text('stated_at') || null,
      },
    } as never)
    if (error) {
      const message = (error as { message?: string }).message
      if (!message?.startsWith('customer_vat_status_')) throw error
      throw new CustomerActionError(message, vatStatusErrorText(message))
    }
    revalidatePath(`/admin/customers/${customerId}`)
    return { status: 'success', message: 'Momsstatusen är registrerad.' }
  })
}
