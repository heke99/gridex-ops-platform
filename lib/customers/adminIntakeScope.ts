import 'server-only'

import { CUSTOMER_REGISTRATION_ACCESS, type PermissionRequirement } from '@/lib/admin/accessModel'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'

/** Registrera en kund i formuläret. Import och granskning av importerade rader kräver customers.write. */
export const requireAdminCustomerRegistrationContext = () => requireAdminCustomerIntakeContext(CUSTOMER_REGISTRATION_ACCESS)

export async function requireAdminCustomerIntakeContext(requirement: PermissionRequirement = { allOf: ['customers.write'] }) {
  const actor = await requireAdminActionAccess(requirement)
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId) throw new Error('Välj ett bolag innan du registrerar eller importerar kunder.')
  await requireCompanyOperationalForWrites(companyId)
  return { actor, companyId }
}
