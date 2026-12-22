import { wrapPdfLines, type PdfLine } from '@/lib/customer-contracts/agreementPdf'
import { readSavedInvoiceCopy, saveInvoiceCopy } from '@/lib/billing/savedInvoiceCopy'
import { formatCopyMoney, InvoiceCopyUnavailableError, loadInvoiceCopySeller, ore, renderPdfLines, type InvoiceCopySeller } from '@/lib/billing/invoiceCopyPdf'
import { readInvoiceCreditNotes, readInvoiceLineLabels, type IssuedCreditNote } from '@/lib/billing/creditNotes'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export type CreditNotePdfInput = {
  note: IssuedCreditNote
  originalIssuedAt: string | null
  /** Descriptions of the original invoice's lines, by line id. */
  labels: ReadonlyMap<string, string>
  seller: InvoiceCopySeller
  customer: Record<string, unknown> | null
}

function cents(value: unknown): number {
  const amount = ore(value)
  if (amount === null) throw new InvoiceCopyUnavailableError('credit_note_amount')
  return amount
}

/** The customer's name as documents show it. */
export function creditNoteBuyerName(customer: Record<string, unknown> | null): string | null {
  const text = (key: string) => typeof customer?.[key] === 'string' && (customer[key] as string).trim() ? (customer[key] as string).trim() : null
  return text('company_name') ?? text('full_name') ?? ([text('first_name'), text('last_name')].filter(Boolean).join(' ') || null)
}

/**
 * The credit note as a document (ML 17 kap.: a change of an invoice refers specifically and unambiguously to the original
 * invoice, with the changed amounts and VAT). Every amount is the issued note's own; nothing is computed anew.
 */
export function buildCreditNoteLines({ note, originalIssuedAt, labels, seller, customer }: CreditNotePdfInput): PdfLine[] {
  const lines: PdfLine[] = []
  const push = (text: string, style: PdfLine['style'] = 'body') => {
    if (style === 'body' && text) lines.push(...wrapPdfLines(text))
    else lines.push({ text, style })
  }
  const sum = (key: 'amountExVat' | 'vatAmount' | 'amountIncVat') => note.lines.reduce((total, line) => total + cents(line[key]), 0)
  if (sum('amountExVat') !== cents(note.amountExVat) || sum('vatAmount') !== cents(note.vatAmount) || sum('amountIncVat') !== cents(note.amountIncVat)) {
    throw new InvoiceCopyUnavailableError('credit_note_lines_do_not_add_up')
  }
  push(seller.legalName.toUpperCase(), 'small')
  push(`Kreditnota ${note.creditNumber}`, 'title')
  push(`Kreditnotan ändrar faktura ${note.originalInvoiceNumber}${originalIssuedAt ? ` av den ${stockholmDateForInstant(originalIssuedAt)}` : ''}.`)
  push(`Kreditnotans datum: ${stockholmDateForInstant(note.issuedAt)}`)
  push('')
  push('SÄLJARE', 'heading')
  push(seller.legalName)
  if (seller.orgNumber) push(`Organisationsnummer: ${seller.orgNumber}`)
  if (seller.vatNumber) push(`Momsregistreringsnummer: ${seller.vatNumber}`)
  for (const line of seller.addressLines) push(line)
  if (seller.supportEmail) push(`E-post: ${seller.supportEmail}`)
  const buyer = creditNoteBuyerName(customer)
  if (buyer) {
    push('')
    push('KUND', 'heading')
    push(buyer)
  }
  push('')
  push('KREDITERADE RADER', 'heading')
  const vat = new Map<string, { ex: number; vat: number }>()
  for (const line of note.lines) {
    const rate = Number(line.vatRate)
    if (!line.vatRate.trim() || !Number.isFinite(rate)) throw new InvoiceCopyUnavailableError('credit_note_vat_rate')
    const percent = `${Math.round(rate * 10000) / 100} %`.replace('.', ',')
    push(`${line.label ?? (line.originalLineId ? labels.get(line.originalLineId) : undefined) ?? 'Fakturarad'}: ${formatCopyMoney(cents(line.amountExVat))} exkl. moms (moms ${percent}: ${formatCopyMoney(cents(line.vatAmount))})`)
    const current = vat.get(percent) ?? { ex: 0, vat: 0 }
    vat.set(percent, { ex: current.ex + cents(line.amountExVat), vat: current.vat + cents(line.vatAmount) })
  }
  push('')
  push('SUMMERING', 'heading')
  for (const [percent, amounts] of vat) push(`Moms ${percent}: beskattningsunderlag ${formatCopyMoney(amounts.ex)}, moms ${formatCopyMoney(amounts.vat)}`)
  push(`Summa exkl. moms: ${formatCopyMoney(cents(note.amountExVat))}`)
  push(`Moms: ${formatCopyMoney(cents(note.vatAmount))}`)
  push(`Summa inkl. moms: ${formatCopyMoney(cents(note.amountIncVat))}`)
  push('')
  push('När beloppet dras av på en faktura står kreditnotans nummer på den fakturan.', 'small')
  return lines
}

type Row = Record<string, unknown>
export type LoadedCreditNote = {
  note: IssuedCreditNote
  invoice: { customer_id: string; issued_at: string | null; invoice_export_item_id: string | null }
  customer: Row | null
  /** The saved copy, made and saved the first time. Null when the company's legal name is missing. */
  pdf: Buffer | null
}

/** One issued credit note of one invoice in the company, with its document. Null when it is not there. */
export async function loadCreditNotePdf(companyId: string, invoiceId: string, noteId: string): Promise<LoadedCreditNote | null> {
  const found = await tenantSelect(companyId, 'customer_invoices', 'id,customer_id,issued_at,invoice_export_item_id').eq('id', invoiceId).maybeSingle()
  if (found.error) throw found.error
  const invoice = found.data as unknown as LoadedCreditNote['invoice'] | null
  if (!invoice) return null
  const [notes, labels, seller, customer] = await Promise.all([
    readInvoiceCreditNotes(companyId, invoiceId), readInvoiceLineLabels(companyId, invoiceId), loadInvoiceCopySeller(companyId),
    tenantSelect(companyId, 'customers', 'id,company_name,full_name,first_name,last_name,customer_number,email,invoice_email').eq('id', invoice.customer_id).maybeSingle(),
  ])
  if (customer.error) throw customer.error
  const note = notes.find(entry => entry.creditNoteId.toLowerCase() === noteId.toLowerCase())
  if (!note) return null
  const buyer = customer.data as unknown as Row | null
  return { note, invoice, customer: buyer, pdf: await savedCreditNotePdf(companyId, note.creditNoteId, () => seller
    ? { note, originalIssuedAt: invoice.issued_at, seller, labels: new Map(labels.map(line => [line.id, line.label])), customer: buyer } : null) }
}

/** The saved copy of the credit note; without one it is made, saved and given out. */
export async function savedCreditNotePdf(companyId: string, creditNoteId: string, input: () => CreditNotePdfInput | null): Promise<Buffer | null> {
  const saved = await readSavedInvoiceCopy(companyId, 'credit_note', creditNoteId)
  if (saved) return saved
  const values = input()
  return values ? saveInvoiceCopy(companyId, 'credit_note', creditNoteId, await renderCreditNotePdf(values)) : null
}

export async function renderCreditNotePdf(input: CreditNotePdfInput): Promise<Buffer> {
  return renderPdfLines(buildCreditNoteLines(input))
}

export function creditNotePdfResponse(pdf: Buffer, creditNumber: string) {
  return new Response(new Uint8Array(pdf), { headers: {
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="kreditnota-${creditNumber}.pdf"`, 'Content-Length': String(pdf.length),
  } })
}
