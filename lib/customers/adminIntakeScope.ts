import 'server-only'

import type { PermissionRequirement } from '@/lib/admin/accessModel'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'

/** Import och övriga ändringar kräver customers.write. Registrering av en ny kund skickar med CUSTOMER_REGISTRATION_REQUIREMENT. */
export async function requireAdminCustomerIntakeContext(requirement: PermissionRequirement = { allOf: ['customers.write'] }) {
  const actor = await requireAdminActionAccess(requirement)
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId) throw new Error('Välj ett bolag innan du registrerar eller importerar kunder.')
  await requireCompanyOperationalForWrites(companyId)
  return { actor, companyId }
}
