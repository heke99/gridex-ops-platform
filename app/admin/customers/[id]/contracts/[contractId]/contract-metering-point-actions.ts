'use server'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { chooseContractMeteringPoint } from '@/lib/customer-contracts/contractMeteringPoint'
import { databaseRefusal } from '@/lib/errors/databaseRefusals'
import { loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'

export type ContractMeteringPointState = { status: 'idle' } | { status: 'done' | 'refused'; message: string }

const PERMISSION = ['contracts.write']
const field = (formData: FormData, name: string) => {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/** Staff choose the metering point of a signed contract that has none. The database decides whether it may be used. */
export async function chooseContractMeteringPointAction(_previous: ContractMeteringPointState, formData: FormData): Promise<ContractMeteringPointState> {
  const customerId = field(formData, 'customer_id'), contractId = field(formData, 'customer_contract_id'), meteringPointId = field(formData, 'metering_point_id')
  if (!isUuid(customerId) || !isUuid(contractId)) return { status: 'refused', message: 'Begäran kunde inte kontrolleras. Ladda om kundkortet och försök igen.' }
  if (!isUuid(meteringPointId)) return { status: 'refused', message: 'Välj mätpunkt.' }
  let companyId: string
  let actorUserId: string
  try {
    const guard = await requireAdminActionAccess(PERMISSION)
    ;({ companyId } = await loadCustomerTenantContext(customerId, guard))
    actorUserId = (await requireCompanyOperationalActionAccess(companyId, PERMISSION)).userId
  } catch (error) {
    unstable_rethrow(error)
    return { status: 'refused', message: 'Du saknar behörighet att ändra kundens avtal.' }
  }
  try {
    const outcome = await chooseContractMeteringPoint({ companyId, customerId, contractId, meteringPointId, actorUserId })
    revalidatePath(`/admin/customers/${customerId}`)
    return { status: outcome.done ? 'done' : 'refused', message: outcome.message }
  } catch (error) {
    console.error('[contract-metering-point] failed', { contractId, error: (error as { message?: string } | null)?.message ?? String(error) })
    return { status: 'refused', message: databaseRefusal(error)?.message ?? 'Mätpunkten kunde inte sparas. Försök igen.' }
  }
}
