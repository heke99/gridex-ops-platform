import { formatSek } from '@/lib/format/money'

export type InvoicePayment = {
  id: string; paidOn: string; amount: number; reference: string | null
  /** Set on the entry that takes back a wrong payment. */
  reversesId: string | null; reason: string | null; reversed: boolean
  registeredByLabel: string; registeredAt: string
}

export type InvoicePaymentStatus = {
  /** Staff register the payments: the invoice provider does not report them. */
  takesPayments: boolean
  /** After deducted credit notes. Zero for a cancelled invoice. */
  toPay: number
  registered: number
  /** What is paid of toPay, never more. */
  paid: number
  /** The provider or staff have said whether the invoice is paid. */
  known: boolean
  payments: InvoicePayment[]
}

/** The payment of an invoice where staff register it; null when another source tells it. */
export function registeredPaymentText(status: InvoicePaymentStatus | null | undefined): string | null {
  if (!status || !status.takesPayments) return null
  if (status.payments.length === 0) return status.known ? null : 'Ingen betalning registrerad'
  if (status.paid > 0 && status.paid < status.toPay) return `Delvis betald: ${formatSek(status.paid)} av ${formatSek(status.toPay)}`
  return status.registered > 0 ? null : 'Ingen betalning registrerad'
}
