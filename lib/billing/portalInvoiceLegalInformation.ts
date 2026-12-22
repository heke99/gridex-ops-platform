import { isConsumerInvoiceCustomer } from '@/lib/billing/invoicePaymentPeriod'
import { readFrozenInvoiceLegalInformation, type FrozenInvoiceLegalInformation } from '@/lib/billing/invoiceLegalInformation'

function child(value: unknown, key: string): unknown {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined
}

/** The texts frozen on the customer's own invoice; null for an older invoice or an unreadable section. */
export function portalInvoiceLegalInformation(invoice: object): FrozenInvoiceLegalInformation | null {
  try {
    return readFrozenInvoiceLegalInformation(child(child(child(child(invoice, 'metadata'), 'approval'), 'invoice_snapshot'), 'legal_information'))
  } catch {
    return null
  }
}

/** The invoice's own frozen customer decides; an invoice without one follows the signed-in customer's record. */
export function portalInvoiceCustomerIsConsumer(invoice: object, customers: ReadonlyArray<{ id: string; customer_type?: string | null }>): boolean {
  const customer = child(child(child(child(invoice, 'metadata'), 'approval'), 'invoice_snapshot'), 'customer')
  return isConsumerInvoiceCustomer(customer && typeof customer === 'object' ? customer as { customer_type?: unknown }
    : customers.find(entry => entry.id === child(invoice, 'customer_id')))
}

/** True only when the invoice's own frozen customer is a consumer; an older invoice without a snapshot is shown as before. */
export function portalInvoiceIsConsumer(invoice: object): boolean {
  const customer = child(child(child(child(invoice, 'metadata'), 'approval'), 'invoice_snapshot'), 'customer')
  return customer !== null && typeof customer === 'object' && isConsumerInvoiceCustomer(customer as { customer_type?: unknown })
}
