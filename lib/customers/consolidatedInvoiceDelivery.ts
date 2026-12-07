// OPS-1811B-16: a saved consolidated-invoice choice needs the customer's explicit invoice delivery method in the
// contract price snapshot. gridex_prepare_consolidated_invoice_v1 accepts only 'email' and 'paper'; the method is
// never derived from the presence of an e-mail or postal address.

export type ConsolidatedInvoiceDeliveryMethod = 'email' | 'paper'

export const CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE =
  'Samlingsfaktura kräver ett uttryckligt fakturaleveranssätt: välj e-post eller papper.'

const SYNONYMS: Record<string, ConsolidatedInvoiceDeliveryMethod> = {
  email: 'email', 'e-mail': 'email', 'e-post': 'email', epost: 'email', 'e-postfaktura': 'email',
  paper: 'paper', papper: 'paper', pappersfaktura: 'paper',
}

/** The explicit choice (form value, import column or label) as a consolidated delivery method, else null. */
export function normalizeInvoiceDeliveryMethod(value: unknown): ConsolidatedInvoiceDeliveryMethod | null {
  if (typeof value !== 'string') return null
  return SYNONYMS[value.trim().toLowerCase()] ?? null
}

type DeliveryChoice = { consolidatedInvoice: boolean; invoiceDeliveryMethod: unknown }

/** Throws the Swedish validation error when consolidated invoicing is chosen without an explicit method. */
export function requireConsolidatedInvoiceDelivery(input: DeliveryChoice): ConsolidatedInvoiceDeliveryMethod | null {
  const method = normalizeInvoiceDeliveryMethod(input.invoiceDeliveryMethod)
  if (input.consolidatedInvoice === true && method === null) throw new Error(CONSOLIDATED_INVOICE_DELIVERY_REQUIRED_MESSAGE)
  return input.consolidatedInvoice === true ? method : null
}

/** Fields to add to the intake price snapshot (stored once, immutable): the explicit method only, never a default. */
export function consolidatedIntakePriceSnapshotFields(input: DeliveryChoice): { invoice_delivery_method?: ConsolidatedInvoiceDeliveryMethod } {
  const required = requireConsolidatedInvoiceDelivery(input)
  const method = required ?? normalizeInvoiceDeliveryMethod(input.invoiceDeliveryMethod)
  return method ? { invoice_delivery_method: method } : {}
}
