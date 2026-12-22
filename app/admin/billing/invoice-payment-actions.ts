'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { INVOICE_PAYMENT_PERMISSION, registerInvoicePayment, reverseInvoicePayment } from '@/lib/billing/invoicePayments'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { DatabaseRefusalError } from '@/lib/errors/databaseRefusals'
import { formatSek } from '@/lib/format/money'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'

export type InvoicePaymentState = { status: 'idle' | 'success' | 'error'; message: string; over?: boolean }

const failed = (message: string, over = false): InvoicePaymentState => ({ status: 'error', message, over })
const field = (formData: FormData, name: string) => {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/** Staff register a payment, or take back a wrong one. The database checks the right, the company, the amount and what is paid back. */
export async function invoicePaymentAction(_previous: InvoicePaymentState, formData: FormData): Promise<InvoicePaymentState> {
  const invoiceId = field(formData, 'invoice_id'), paymentId = field(formData, 'payment_id'), requestKey = field(formData, 'request_key')
  if (!UUID_PATTERN.test(invoiceId) || !UUID_PATTERN.test(paymentId || requestKey)) return failed('Ingenting sparades. Läs om sidan och försök igen.')
  try {
    const base = await requireAdminActionAccess([INVOICE_PAYMENT_PERMISSION])
    const { companyId } = await resolveAdminSelectedCompanyReadScope(base, { allowMissing: true })
    if (!companyId) return failed('Välj ett bolag först.')
    const { userId: actorUserId } = await requireCompanyOperationalActionAccess(companyId, [INVOICE_PAYMENT_PERMISSION])
    const receipt = paymentId ? await reverseInvoicePayment({ companyId, invoiceId, paymentId, actorUserId, reason: field(formData, 'reason') })
      : await registerInvoicePayment({ companyId, invoiceId, actorUserId, requestKey, paidOn: field(formData, 'paid_on'), amount: field(formData, 'amount'), reference: field(formData, 'reference'),
        allowOverpayment: formData.get('allow_overpayment') === 'on' })
    for (const path of ['/admin/billing/invoices/[id]', '/admin/customers/[id]', '/admin/operations/tasks']) revalidatePath(path, 'page')
    const left = Math.round((receipt.toPay - receipt.paid) * 100) / 100
    return { status: 'success', message: [
      paymentId ? 'Betalningen är borttagen med en motpost.' : 'Betalningen är registrerad.',
      left > 0 ? `Betalt ${formatSek(receipt.paid)} av ${formatSek(receipt.toPay)}. Kvar att betala: ${formatSek(left)}.` : receipt.toPay > 0 ? 'Fakturan är betald.' : '',
      receipt.refund > 0 ? `${formatSek(receipt.refund)} ska betalas tillbaka till kunden. Registrera utbetalningen under Återbetalningar på kundkortet.` : '',
      receipt.alreadyRefunded ? 'Kunden har redan fått pengar tillbaka för fakturan. Kontrollera om det blev för mycket: det finns en uppgift om det.' : '',
    ].filter(Boolean).join(' ') }
  } catch (error) {
    if (error instanceof DatabaseRefusalError) return failed(error.message, error.code === 'invoice_payment_over_amount')
    if (error instanceof Error && (['Unauthorized', 'Forbidden'].includes(error.message) || error.message.startsWith('Du saknar'))) {
      return failed('Du saknar behörighet att registrera betalningar i bolaget. Det görs av den som får besluta om kredit.')
    }
    console.error('invoice_payment_failed', { code: (error as { code?: unknown })?.code ?? null })
    return failed('Svaret kunde inte bekräftas. Försök igen med samma knapp: betalningen kan inte registreras två gånger.')
  }
}
