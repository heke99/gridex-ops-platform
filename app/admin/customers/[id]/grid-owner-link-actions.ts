'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { sendNewGridOwnerLink } from '@/lib/grid-owners/secureCase'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const DENIED = 'Du har inte behörighet att ändra länken, eller så har ärendet ändrats.'

/** Databasen prövar rätten att skicka mejl för bolaget i båda valen. */
export async function gridOwnerLinkAction(_previous: string, form: FormData): Promise<string> {
  const companyId = String(form.get('company') ?? ''), requestId = String(form.get('request') ?? ''), customerId = String(form.get('customer') ?? '')
  const { userId } = await requireAdminActionAccess(['communication.write'])
  if (![companyId, requestId, customerId].every(id => UUID.test(id)) || await assertUserCanOperateCompany(userId, companyId) !== companyId) return DENIED
  const db = await createSupabaseServerClient()
  if (form.get('step') === 'revoke') {
    const { data, error } = await db.rpc('gridex_revoke_grid_owner_link_v1', { p_company_id: companyId, p_request_id: requestId })
    if (error) return DENIED
    revalidatePath(`/admin/customers/${customerId}`)
    return data ? 'Länken är återkallad.' : 'Det finns ingen länk att återkalla.'
  }
  const allowed = await db.rpc('gridex_grid_owner_link_status_v1', { p_company_id: companyId, p_request_id: requestId })
  if (allowed.error) return DENIED
  try {
    const queued = await sendNewGridOwnerLink({ companyId, requestId })
    revalidatePath(`/admin/customers/${customerId}`)
    return queued === 'queued' ? 'En ny länk är köad. Den gamla slutar gälla när mejlet skickas.'
      : 'Ingen ny länk skickades. Kontrollera mottagarens adress, fullmakten och att ärendet väntar på svar.'
  } catch {
    return 'Ingen ny länk kunde skickas just nu. Försök igen.'
  }
}
