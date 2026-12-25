'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { archiveImportedContractPdf } from '@/lib/customer-contracts/importedContractArchive'
import { assertContractTenant, loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'

export async function archiveImportedAgreementAction(customerId: string, contractId: string) {
  const guard = await requireAdminActionAccess(['contracts.write'])
  const { companyId } = await loadCustomerTenantContext(customerId, guard)
  await assertContractTenant({ companyId, customerId, contractId })
  await requireCompanyOperationalForWrites(companyId)
  try {
    await archiveImportedContractPdf({ companyId, customerId, contractId, actorUserId: guard.userId })
  } catch {
    return 'Arkivkopian kunde inte verifieras. Kontrollera att originalet är en PDF på högst 10 MiB. Försök igen eller kontakta support.'
  }
  revalidatePath('/admin/customers/' + customerId)
  return 'Arkivkopian är verifierad.'
}
