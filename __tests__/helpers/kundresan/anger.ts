// Det ångerresorna delar: en kund som signerat genom länken, och personalens formulär för ånger.
import { expect } from 'vitest'
import { registerByStaff } from './kund'
import { afterResponse, form, runCustomerCron, type Journey } from './resa'
import { activeCompany, ADDRESS, CUSTOMERS, sendQueuedMail, signByLink } from './stationer'

export const customer = CUSTOMERS.private
export const subjects = (j: Journey) => j.mail.filter((mail) => String(mail.to).includes(customer.email)).map((mail) => mail.subject)

/** Kunden registreras av personalen och signerar genom länken. */
export async function signedCustomer(j: Journey, start: string, earlyStart: boolean) {
  const { company, offers } = await activeCompany(j)
  if (earlyStart) await j.stack.setClock('2027-01-09T08:00:00Z')
  await j.stack.failures(); j.mail.length = 0
  const result = await registerByStaff(j, company, {
    ...customer.form, ...ADDRESS, email: customer.email, invoiceEmail: customer.invoiceEmail, phone: '0701234567', facilityId: customer.facilityId, meterPointId: customer.facilityId,
    annualConsumptionKwh: '8000', contractOfferId: offers.private, contractStartDate: start, moveInDate: start, contractSigningMethod: 'send_for_signing',
    sales_channel: 'distance_customer_initiative', sales_withdrawal_information: 'yes',
  })
  expect(result.signingLinkStatus).toBe('sent')
  await afterResponse()
  expect(await signByLink(j, { earlyStart })).toContain('signed=1')
  await runCustomerCron(); await sendQueuedMail()
  return { company, target: { customer_id: result.createdCustomerId!, customer_contract_id: result.createdContractId! } }
}

/** Personalens formulär "Ånger" på avtalet. */
export async function staffDecides(j: Journey, { company, target }: Awaited<ReturnType<typeof signedCustomer>>, values: Record<string, string>) {
  await j.actAs(company.staff, company.companyId)
  const { deliveredWithdrawalAction } = await import('@/app/admin/customers/[id]/contracts/[contractId]/delivered-withdrawal-actions')
  const state = await deliveredWithdrawalAction({ status: 'idle' }, form({ ...target, ...values }))
  await afterResponse(); await sendQueuedMail()
  return state
}
export const contractStatus = async (j: Journey, id: string) => (await j.stack.query<{ status: string }>('select status from public.customer_contracts where id = $1', [id]))[0].status
export const openTasks = (j: Journey, companyId: string) => j.stack.query<{ task_type: string; description: string }>(
  `select task_type, description from public.customer_operation_tasks where company_id = $1 and status in ('open', 'in_progress', 'blocked')`, [companyId])
export const poa = (j: Journey, companyId: string) => j.stack.query('select status from public.powers_of_attorney where company_id = $1', [companyId])
