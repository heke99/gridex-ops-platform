'use server'

import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import type { WithdrawalSettlementDecision } from '@/lib/customer-contracts/withdrawalSettlement'
import { decideWithdrawalSettlement } from '@/lib/customer-contracts/withdrawalSettlementStore'
import { portalCustomerName } from '@/lib/customer-legal/portalWithdrawal'
import {
  readWithdrawalContract,
  readWithdrawalCustomer,
  StaffWithdrawalPeriodPassedError,
  submitWithdrawal,
  type StaffWithdrawalChannel,
} from '@/lib/customer-legal/withdrawalRequests'
import { databaseRefusal } from '@/lib/errors/databaseRefusals'
import { loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { stockholmDateForInstant, stockholmLocalToUtc } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

// Ånger av ett avtal som redan levereras (lag 2005:59 2 kap. 10 § och 15 §): personalen registrerar kundens
// meddelande och godkänner sedan vad kunden ska betala. Databasen prövar rätten, bevisen och bolaget.

export type DeliveredWithdrawalState = { status: 'idle' } | { status: 'done' | 'refused'; message: string }

const PERMISSION = ['contracts.write']
const CHANNELS: readonly string[] = ['phone', 'letter', 'email', 'other'] satisfies StaffWithdrawalChannel[]
const DECISIONS: readonly string[] = ['charge', 'none', 'released'] satisfies WithdrawalSettlementDecision[]

const field = (formData: FormData, name: string) => {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}
const refused = (message: string): DeliveredWithdrawalState => ({ status: 'refused', message })

/** The Swedish day as an instant: midday, or now when it is today. Null for a day that does not exist or lies ahead. */
function receivedInstant(day: string, now: Date): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return null
  const today = stockholmDateForInstant(now)
  if (day === today) return now
  if (day > today) return null
  try {
    return stockholmLocalToUtc({ year: Number(match[1]), month: Number(match[2]), day: Number(match[3]), hour: 12 })
  } catch { return null }
}

const REFUSALS: Record<string, string> = {
  portal_withdrawal_no_withdrawal_right: 'Kunden har ingen ångerrätt för det här avtalet.',
  portal_withdrawal_already_registered: 'Ångern är redan registrerad för avtalet.',
  portal_withdrawal_period_passed: 'Ångerrätten hade upphört när kunden lämnade meddelandet. Inget har registrerats. Svara kunden.',
  portal_withdrawal_contract_ended: 'Avtalet är redan avslutat som ångrat.',
  staff_withdrawal_before_signing: 'Dagen kan inte vara före den dag kunden skrev under avtalet.',
}

const RECEIPT: Record<string, string> = {
  queued: 'Kvittot skickas till kundens e-post.', held: 'Kvittot kan inte skickas med e-post ännu. Skicka det per post enligt uppgiften på kunden.',
  no_email: 'Kunden saknar e-postadress. Skicka kvittot per post.', failed: 'Kvittot kunde inte skickas med e-post. Skicka det till kunden på annat sätt.',
}

export async function deliveredWithdrawalAction(_previous: DeliveredWithdrawalState, formData: FormData): Promise<DeliveredWithdrawalState> {
  const customerId = field(formData, 'customer_id'), contractId = field(formData, 'customer_contract_id'), decide = field(formData, 'intent') === 'settle'
  if (!isUuid(customerId) || !isUuid(contractId)) return refused('Begäran kunde inte kontrolleras. Ladda om kundkortet och försök igen.')
  let companyId: string
  let actorUserId: string
  try {
    const guard = await requireAdminActionAccess(PERMISSION)
    ;({ companyId } = await loadCustomerTenantContext(customerId, guard))
    actorUserId = (await requireCompanyOperationalActionAccess(companyId, PERMISSION)).userId
  } catch (error) {
    unstable_rethrow(error)
    return refused('Du saknar behörighet att ändra kundens avtal.')
  }
  try {
    if (decide) {
      const decision = field(formData, 'decision'), reason = field(formData, 'reason')
      if (!DECISIONS.includes(decision)) return refused('Välj vad kunden ska betala.')
      if (reason.length < 3 || reason.length > 500) return refused('Ange skälet till beslutet (3 till 500 tecken).')
      const outcome = await decideWithdrawalSettlement({ companyId, customerId, contractId, decision: decision as WithdrawalSettlementDecision, reason, actorUserId })
      revalidatePath(`/admin/customers/${customerId}`)
      return { status: outcome.status === 'decided' ? 'done' : 'refused', message: outcome.message }
    }
    const channel = field(formData, 'received_channel'), note = field(formData, 'note')
    const receivedAt = receivedInstant(field(formData, 'received_on'), new Date())
    if (!CHANNELS.includes(channel)) return refused('Välj hur kunden lämnade meddelandet.')
    if (!receivedAt) return refused('Ange dagen då kunden lämnade eller skickade meddelandet. Den kan inte ligga framåt i tiden.')
    if (note.length > 1000) return refused('Anteckningen får vara högst 1 000 tecken.')
    const [contract, customer] = await Promise.all([readWithdrawalContract(companyId, contractId), readWithdrawalCustomer(companyId, customerId)])
    if (!contract || !customer || contract.customer_id !== customerId) return refused('Avtalet hittades inte på kunden. Ladda om kundkortet och försök igen.')
    const receipt = await submitWithdrawal({
      companyId, contract, customer, customerName: portalCustomerName(customer), recipientEmail: customer.email ?? null, now: receivedAt,
      channel: 'staff', actorUserId, receivedChannel: channel as StaffWithdrawalChannel, note: note || null,
    })
    revalidatePath(`/admin/customers/${customerId}`)
    const review = receipt.withinDeadline === true ? '' : ' Ångern kom efter den ordinarie fristen eller så är fristen okänd. Pröva vilken ångerinformation kunden fick innan du svarar kunden.'
    return { status: 'done', message: `Ångern är registrerad med dagen ${receipt.receivedOn} och kvittonummer ${receipt.reference}.${review} ${RECEIPT[receipt.receiptEmail ?? 'failed'] ?? ''}`.trim() }
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof StaffWithdrawalPeriodPassedError) {
      return refused(error.reason === 'informed'
        ? `Ångerrätten gällde till och med ${error.endedOn} och kunden fick fullständig information om den. Inget har registrerats. Svara kunden.`
        : `Ångerrätten upphörde senast ${error.endedOn}. Inget har registrerats. Svara kunden.`)
    }
    const message = (error as { message?: string } | null)?.message ?? String(error)
    if (Object.hasOwn(REFUSALS, message)) return refused(REFUSALS[message])
    const refusal = databaseRefusal(error)
    if (refusal) return refused(refusal.message)
    console.error('[delivered-withdrawal] staff action failed', { contractId, decide, error: message })
    return refused(decide ? 'Beslutet kunde inte sparas just nu. Inget har ändrats. Försök igen om en stund.' : 'Ångern kunde inte registreras just nu. Försök igen om en stund.')
  }
}
