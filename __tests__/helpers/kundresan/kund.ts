import { form, type Journey } from './resa'
import { GRID_AREA, type Company } from './bolag'
import { minimalPdf } from '../minimalPdf'

export const pdf = (text: string, name = `${text}.pdf`) => new File([new Uint8Array(minimalPdf(text))], name, { type: 'application/pdf' })

/** Personalens kundregistrering: samma formulär som /admin/customers/intake. */
export async function registerByStaff(j: Journey, c: Company, values: Record<string, unknown>) {
  await j.actAs(c.seller, c.companyId)
  const { createCustomerAction } = await import('@/app/admin/customers/actions')
  return createCustomerAction({ status: 'idle', message: '', fieldErrors: {} } as never, form({
    country: 'SE', siteType: 'consumption', priceAreaCode: 'SE3', gridOwnerId: c.gridOwnerId, gridAreaCode: GRID_AREA, intakeFlowType: 'switch', currentSupplierUnknown: 'on', billingAddressSameAsSite: 'on',
    invoiceDeliveryMethod: 'email', billingLevel: 'customer', postCreateAction: 'open_customer', ...values,
  }))
}
