'use server'

import { revalidatePath } from 'next/cache'
import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { isUuid } from '@/lib/validation/uuid'
import type { CustomerActionState } from './customer-action-state'
import { CustomerActionError, getActorUserId, runCustomerCardAction } from './profile-actions.part-1'

const FAILURES: Record<string, string> = {
  portal_retention_actor_not_company_member: 'Bara en medarbetare hos elhandlaren kan öppna portalen igen.',
  portal_retention_closure_not_found: 'Portalen är redan öppnad. Ladda om sidan.',
  portal_retention_access_changed_since_closure: 'Kundens inloggning har ändrats sedan portalen stängdes. Ladda om sidan.',
}

/** Handläggaren öppnar en kundportal som stängts efter avslutat kundförhållande. */
export async function reopenPortalAccessAction(_previous: CustomerActionState, form: FormData): Promise<CustomerActionState> {
  return runCustomerCardAction(async () => {
    const text = (key: string) => String(form.get(key) ?? '').trim()
    const customerId = text('customer_id'), closureId = text('closure_id'), reason = text('reason')
    const actorUserId = await getActorUserId()
    const companyId = await assertUserCanOperateCompany(actorUserId, text('expected_company_id'))
    if (!isUuid(customerId) || !isUuid(closureId)) throw new CustomerActionError('missing_customer', 'Uppgiften saknas. Ladda om sidan.')
    if (reason.length < 3 || reason.length > 500) throw new CustomerActionError('reason_required', 'Skriv varför portalen öppnas igen (3–500 tecken).')
    if (await protectedCustomerAccess({ companyId, actorUserId, customerId }) === 'denied') {
      throw new CustomerActionError('customer_restricted', RESTRICTED_CUSTOMER_MESSAGE)
    }
    const { data, error: readError } = await tenantSelect(companyId, 'customer_portal_access_closures', 'id')
      .eq('id', closureId).eq('customer_id', customerId).maybeSingle()
    if (readError) throw readError
    if (!data) throw new CustomerActionError('closure_not_found', FAILURES.portal_retention_closure_not_found)

    // Skrivrätten (getActorUserId), bolaget och kunden är prövade ovan. Funktionen tar bolagets id och prövar medlemskapet igen.
    const { error } = await tenantDb(companyId).unscoped().rpc('gridex_reopen_portal_access_v1', {
      p_company_id: companyId, p_actor_user_id: actorUserId, p_closure_id: closureId, p_reason: reason,
    })
    if (error) {
      const code = Object.keys(FAILURES).find(key => error.message.includes(key))
      if (!code) throw error
      throw new CustomerActionError(code, FAILURES[code])
    }
    revalidatePath(`/admin/customers/${customerId}`)
    return { status: 'success', message: 'Kundportalen är öppen igen. Orsaken är sparad i historiken.' }
  })
}
