import { formatCopyMoney, ore } from '@/lib/billing/invoiceCopyPdf'
import { creditNoteBuyerName, loadCreditNotePdf } from '@/lib/billing/creditNotePdf'
import { CREDIT_NOTE_ISSUED_EVENT } from '@/lib/email/creditNoteEmails'
import { sendCompanyEmail } from '@/lib/email/sendCompanyEmail'
import { customerServiceContactText, readCustomerServiceContact } from '@/lib/email/withdrawalLateNotice'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

/**
 * sent: queued or already sent. held: waits for the company's verified sender. disabled: switched off by the company's rule.
 * no_email: the customer has no address. missing_information: the company's legal name or contact is missing.
 * test: the invoice belongs to the test environment. failed: could not be queued; the reason is in the communication log.
 */
export type CreditNoteEmailState = 'sent' | 'held' | 'disabled' | 'no_email' | 'missing_information' | 'test' | 'failed'

/** What staff are told about the customer's mail right after the credit note was issued. */
export const CREDIT_NOTE_EMAIL_STAFF_TEXT: Record<CreditNoteEmailState, string> = {
  sent: 'Kunden får kreditnotan med e-post.',
  held: 'Mejlet till kunden väntar tills bolagets avsändardomän är verifierad. Det skickas då automatiskt.',
  disabled: 'Kunden får inget mejl: utskicket är avstängt i bolagets mejlinställningar. Lämna kreditnotan till kunden på annat sätt.',
  no_email: 'Kunden har ingen e-postadress. Ladda ner kreditnotan och lämna den till kunden på annat sätt.',
  missing_information: 'Kunden har inte fått något mejl: bolagets juridiska namn eller kundtjänstens e-post och telefon saknas. Fyll i dem under Bolagsinställningar och lämna kreditnotan till kunden.',
  test: 'Fakturan hör till testmiljön, så inget mejl skickas.',
  failed: 'Mejlet till kunden kunde inte skickas. Se kundens utskick och lämna kreditnotan till kunden på annat sätt.',
}

const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

async function send(companyId: string, invoiceId: string, creditNoteId: string, actorUserId: string | null): Promise<CreditNoteEmailState> {
  const loaded = await loadCreditNotePdf(companyId, invoiceId, creditNoteId)
  if (!loaded) return 'failed'
  const { note, invoice, customer } = loaded
  if (invoice.invoice_export_item_id) {
    const item = await tenantSelect(companyId, 'invoice_export_items', 'environment').eq('id', invoice.invoice_export_item_id).maybeSingle()
    if (item.error) throw item.error
    if ((item.data as unknown as { environment: string | null } | null)?.environment === 'test') return 'test'
  }
  const to = text(customer?.invoice_email) ?? text(customer?.email)
  if (!to) return 'no_email'
  const contact = await readCustomerServiceContact(companyId)
  const amount = ore(note.amountIncVat)
  if (!loaded.pdf || amount === null || (!contact.email && !contact.phone)) return 'missing_information'
  const result = await sendCompanyEmail({
    companyId, customerId: invoice.customer_id, eventKey: CREDIT_NOTE_ISSUED_EVENT, templateKey: CREDIT_NOTE_ISSUED_EVENT,
    to: to.toLowerCase(), createdBy: actorUserId, legalOrCritical: true,
    // One mail per credit note, however many times the issue command or the daily job runs.
    idempotencyKey: `credit_note_issued:${note.creditNoteId}`,
    variables: {
      customer_name: creditNoteBuyerName(customer) ?? 'kund', first_name: text(customer?.first_name) ?? '', customer_number: text(customer?.customer_number) ?? '',
      company_name: contact.companyName, credit_note_number: note.creditNumber, credit_note_date: stockholmDateForInstant(note.issuedAt),
      credited_invoice_number: note.originalInvoiceNumber, credit_amount: formatCopyMoney(Math.abs(amount)),
      customer_service_contact: customerServiceContactText(contact), support_email: contact.email ?? '', support_phone: contact.phone ?? '',
      support_url: contact.url ?? '', portal_url: contact.portalUrl ?? '',
    },
    attachments: [{ filename: `kreditnota-${note.creditNumber}.pdf`, content: loaded.pdf.toString('base64'), contentType: 'application/pdf' }],
    metadata: { source: 'credit_note_issued', credit_note_id: note.creditNoteId, invoice_id: invoiceId },
  })
  if (result.ok) return 'sent'
  if ('held' in result && result.held) return 'held'
  return 'skipped' in result && result.skipped ? 'disabled' : 'failed'
}

/** The credit note stands whatever happens to the mail: this never throws. */
export async function sendCreditNoteEmail(input: { companyId: string; invoiceId: string; creditNoteId: string; actorUserId: string | null }): Promise<CreditNoteEmailState> {
  try {
    return await send(input.companyId, input.invoiceId, input.creditNoteId, input.actorUserId)
  } catch (error) {
    console.warn('[credit-note] customer email not queued', error instanceof Error ? error.message : 'unknown')
    return 'failed'
  }
}

type PendingRpc = (name: 'gridex_list_credit_notes_without_customer_email_v1', args: { p_company_id: string; p_issued_after: string; p_issued_before: string }) =>
  PromiseLike<{ data: unknown; error: { message?: string } | null }>

/** Credit notes of the last two days whose mail was never queued: the issuing request was interrupted. */
export async function sendMissingCreditNoteEmails(companyId: string, now: Date, stopAt = Infinity): Promise<number> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as PendingRpc
  const { data, error } = await rpc('gridex_list_credit_notes_without_customer_email_v1', {
    p_company_id: companyId, p_issued_after: new Date(now.getTime() - 48 * 3_600_000).toISOString(), p_issued_before: new Date(now.getTime() - 10 * 60_000).toISOString(),
  })
  if (error) throw error
  let sent = 0
  for (const row of (data ?? []) as Array<{ creditNoteId: string; invoiceId: string }>) {
    if (Date.now() >= stopAt) break
    if (await sendCreditNoteEmail({ companyId, invoiceId: row.invoiceId, creditNoteId: row.creditNoteId, actorUserId: null }) === 'sent') sent += 1
  }
  return sent
}
