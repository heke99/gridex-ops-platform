'use server'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { cancelSupplyContractChange, decideWithdrawnSupplyContract, planSupplyContractChange } from '@/lib/customer-contracts/supplyContractChangeStore'
import { sendWithdrawalDecision } from '@/lib/customer-contracts/withdrawalDecisionStore'
import type { WithdrawnSupplyContractDecision } from '@/lib/customer-contracts/supplyContractChange'
import { databaseRefusal } from '@/lib/errors/databaseRefusals'
import { loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'

// N7: personalen kopplar ett signerat avtal till kundens pågående leverans, eller avbryter ett planerat
// byte. Behörigheten prövas i kundens bolag. Databasen avgör om dagen är tillåten.

export type SupplyContractChangeState = { status: 'idle' } | { status: 'done' | 'refused'; message: string }

const PERMISSION = ['contracts.write']

const DECISIONS: readonly string[] = ['restore_old', 'new_contract', 'end_supply', 'withdrawal_invalid'] satisfies WithdrawnSupplyContractDecision[]

const field = (formData: FormData, name: string) => {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

export async function changeSupplyContractAction(_previous: SupplyContractChangeState, formData: FormData): Promise<SupplyContractChangeState> {
  const customerId = field(formData, 'customer_id'), contractId = field(formData, 'customer_contract_id'), changeId = field(formData, 'change_id')
  const month = field(formData, 'month'), intent = field(formData, 'intent'), cancel = intent === 'cancel', decide = intent === 'withdrawal'
  if (!isUuid(customerId) || !isUuid(contractId) || ((cancel || decide) && !isUuid(changeId)) || (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))) {
    return { status: 'refused', message: 'Begäran kunde inte kontrolleras. Ladda om kundkortet och försök igen.' }
  }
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
    if (cancel) {
      const reason = field(formData, 'reason')
      if (reason.length < 3 || reason.length > 500) return { status: 'refused', message: 'Ange varför bytet avbryts (3 till 500 tecken).' }
      const outcome = await cancelSupplyContractChange({ companyId, changeId, reason, actorUserId })
      revalidatePath(`/admin/customers/${customerId}`)
      return outcome.status === 'cancelled'
        ? { status: 'done', message: 'Bytet är avbrutet. Det nuvarande avtalet fortsätter att gälla.' }
        : { status: 'refused', message: 'Bytet är redan genomfört och kan inte avbrytas.' }
    }
    if (decide) {
      const reason = field(formData, 'reason'), decision = field(formData, 'decision')
      if (!DECISIONS.includes(decision)) return { status: 'refused', message: 'Välj vad som ska gälla för leveransen.' }
      if (reason.length < 3 || reason.length > 500) return { status: 'refused', message: 'Ange skälet till valet (3 till 500 tecken).' }
      const outcome = await decideWithdrawnSupplyContract({ companyId, changeId, decision: decision as WithdrawnSupplyContractDecision, reason, actorUserId })
      // The choice also decides the withdrawal; the customer is told once per decision.
      if (outcome.status === 'decided') await sendWithdrawalDecision({ companyId, customerId, contractId, actorUserId, includeReason: false })
      revalidatePath(`/admin/customers/${customerId}`)
      return { status: outcome.status === 'decided' ? 'done' : 'refused', message: outcome.message }
    }
    const outcome = await planSupplyContractChange({ companyId, customerId, contractId, effectiveOn: month ? `${month}-01` : null, origin: 'staff', actorUserId })
    revalidatePath(`/admin/customers/${customerId}`)
    const gap = outcome.uncoveredFrom
      ? ` Observera: det tidigare avtalet slutar innan dess. Dagarna ${outcome.uncoveredFrom} till ${outcome.uncoveredTo} saknar avtal och faktureras inte automatiskt.` : ''
    if (outcome.status === 'applied') return { status: 'done', message: `Avtalet gäller leveransen från och med ${outcome.effectiveOn}.${gap}` }
    if (outcome.status === 'planned') {
      return { status: 'done', message: outcome.code === 'waiting_for_invoice' || outcome.code === 'waiting_for_withdrawal' ? outcome.message ?? '' : `Avtalet börjar gälla leveransen ${outcome.effectiveOn}.${gap}` }
    }
    return { status: 'refused', message: outcome.message ?? 'Avtalet kunde inte bytas. Granska avtalen.' }
  } catch (error) {
    unstable_rethrow(error)
    const refusal = databaseRefusal(error)
    if (refusal) return { status: 'refused', message: refusal.message }
    console.error('[supply-contract-change] staff action failed', { contractId, error: (error as { message?: string } | null)?.message ?? String(error) })
    return { status: 'refused', message: 'Avtalet kunde inte bytas just nu. Inget har ändrats. Försök igen om en stund.' }
  }
}
