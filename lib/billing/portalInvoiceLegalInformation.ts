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
