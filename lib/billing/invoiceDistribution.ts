/**
 * FK-01: the one reader of an approved invoice's delivery, shared by the invoice file and the
 * Capway export so they can never disagree.
 *
 * Preparation resolves recipient, invoice e-mail, reference and postal address once with the
 * shared resolver (effectiveInvoiceDelivery.ts) and stores them on the distribution row
 * (`billing_export_run_items.invoice_address_snapshot`); the approval freezes that row in its
 * snapshot. The customer's chosen delivery method (`contract_price_snapshots.invoice_delivery_method`)
 * is frozen into the invoice's calculation snapshot at preparation. Every sender reads only these.
 */
type Row = Record<string, unknown>

export type InvoiceDeliveryMethod = 'email' | 'paper' | 'e_invoice'

export type FrozenInvoiceDelivery = {
  recipient: string | null
  email: string | null
  reference: string | null
  street: string | null
  postalCode: string | null
  city: string | null
  /** Null only for a chosen paper delivery without a frozen country (the paper check refuses it). */
  country: string | null
  /** The frozen choice; null for a historical draft prepared without one. */
  deliveryMethod: InvoiceDeliveryMethod | null
  completePostalAddress: boolean
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isRow(value: unknown): value is Row {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function invoiceDeliveryMethod(value: unknown): InvoiceDeliveryMethod | null {
  return value === 'email' || value === 'paper' || value === 'e_invoice' ? value : null
}

/** The delivery method frozen into the invoice's calculation snapshot at preparation. */
export function frozenInvoiceDeliveryMethod(calculationSnapshot: unknown): InvoiceDeliveryMethod | null {
  return isRow(calculationSnapshot) ? invoiceDeliveryMethod(calculationSnapshot.invoice_delivery_method) : null
}

/**
 * Reads the frozen distribution row. With a chosen method only the frozen address object is used;
 * a historical draft without a choice may fall back to the row's own e-mail. Paper never carries e-mail.
 */
export function readFrozenInvoiceDelivery(input: {
  distribution: Row | null | undefined
  deliveryMethod: InvoiceDeliveryMethod | null | undefined
}): FrozenInvoiceDelivery {
  const distribution = input.distribution ?? null
  const address = isRow(distribution?.invoice_address_snapshot) ? distribution.invoice_address_snapshot : {}
  const deliveryMethod = input.deliveryMethod ?? null
  const email = deliveryMethod ? text(address.email) : text(address.email) ?? text(distribution?.invoice_email)
  const country = text(address.country)
  const street = text(address.street)
  const postalCode = text(address.postal_code)
  const city = text(address.city)
  const resolvedCountry = deliveryMethod === 'paper' ? country : country ?? 'SE'
  return {
    recipient: text(address.recipient) ?? text(distribution?.invoice_recipient),
    email: deliveryMethod === 'paper' ? null : email,
    reference: text(address.reference) ?? text(distribution?.invoice_reference),
    street,
    postalCode,
    city,
    country: resolvedCountry,
    deliveryMethod,
    completePostalAddress: Boolean(street && postalCode && city && resolvedCountry),
  }
}
