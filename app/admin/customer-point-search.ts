'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { canOpenCustomerDetail } from '@/lib/admin/accessModel'
import { isPlatformAdminContext, requireAdminActionAccess } from '@/lib/admin/guards'
import { protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import { searchCustomersAndPoints, type CustomerPointOption, type PickMode } from '@/lib/customers/pointSearch'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'

export type CustomerPointSearchResult = { options: CustomerPointOption[]; message: string }

/** Läser bara. Bolaget kommer från den inloggades val, aldrig från webbläsaren. */
export async function searchCustomerPointsAction(query: string, mode: PickMode): Promise<CustomerPointSearchResult> {
  const admin = await requireAdminActionAccess({ anyOf: ['customers.read', 'masterdata.read', 'metering.read', 'communication.read'] })
  const { companyId } = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  if (!companyId) return { options: [], message: 'Välj ett bolag först.' }
  if (typeof query !== 'string' || query.trim().length < 2) return { options: [], message: 'Skriv minst två tecken.' }
  if (!['customer', 'customer_or_point', 'point'].includes(mode)) return { options: [], message: 'Sökningen kunde inte göras.' }
  const canReadCustomer = isPlatformAdminContext(admin) || canOpenCustomerDetail(admin.permissions)
  if (mode === 'customer' && !canReadCustomer) return { options: [], message: 'Du saknar behörighet att söka kunder.' }
  try {
    const { options, more } = await searchCustomersAndPoints(await createSupabaseServerClient(), {
      companyId, query, mode, canReadCustomer, protectedIds: await protectedCustomerIds(companyId),
    })
    if (!options.length) return { options, message: mode === 'point' ? 'Ingen anläggning hittades.' : 'Ingen kund hittades.' }
    return { options, message: more ? 'Fler träffar finns. Skriv mer för att hitta rätt.' : 'Välj i listan.' }
  } catch {
    return { options: [], message: adminProblem('GX-CUSTOMER-POINT-SEARCH-D54', 'Sökningen kunde inte göras. Försök igen.') }
  }
}
