import { creditNotePdfResponse, savedCreditNotePdf } from '@/lib/billing/creditNotePdf'
import { readInvoiceCreditNotes } from '@/lib/billing/creditNotes'
import { InvoiceCopyUnavailableError, loadInvoiceCopySeller } from '@/lib/billing/invoiceCopyPdf'
import { getCustomerPortalContext, getPortalInvoiceDetail } from '@/lib/customer-portal/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const unavailable = () => new Response('Kreditnotan kan inte visas här just nu. Kontakta kundservice om du behöver den.', {
  status: 404, headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
})

/** The signed-in customer's credit note; the original invoice is read with the same company- and customer-bound reader as its page. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; noteId: string }> }) {
  const { id, noteId } = await params
  const context = await getCustomerPortalContext()
  const { invoice, lines } = await getPortalInvoiceDetail(context, id)
  if (!invoice || !context.companyId) return unavailable()
  const [notes, seller] = await Promise.all([readInvoiceCreditNotes(context.companyId, invoice.id), loadInvoiceCopySeller(context.companyId)])
  const note = notes.find(entry => entry.creditNoteId === noteId)
  if (!note) return unavailable()
  try {
    const pdf = await savedCreditNotePdf(context.companyId, note.creditNoteId, () => seller ? { note, originalIssuedAt: invoice.issued_at ?? null, seller,
      labels: new Map(lines.map(line => [line.id, line.description?.trim() || 'Fakturarad'])),
      customer: (context.customers.find(customer => customer.id === invoice.customer_id) ?? null) as Record<string, unknown> | null } : null)
    if (!pdf) return unavailable()
    return creditNotePdfResponse(pdf, note.creditNumber)
  } catch (error) {
    if (error instanceof InvoiceCopyUnavailableError) return unavailable()
    throw error
  }
}
