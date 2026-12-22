import { wrapPdfLines, type PdfLine } from '@/lib/customer-contracts/agreementPdf'
import { formatCopyMoney, InvoiceCopyUnavailableError, ore, renderPdfLines, type InvoiceCopySeller } from '@/lib/billing/invoiceCopyPdf'
import type { IssuedCreditNote } from '@/lib/billing/creditNotes'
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

function name(customer: Record<string, unknown> | null): string | null {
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
  const buyer = name(customer)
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
    push(`${labels.get(line.originalLineId) ?? 'Fakturarad'}: ${formatCopyMoney(cents(line.amountExVat))} exkl. moms (moms ${percent}: ${formatCopyMoney(cents(line.vatAmount))})`)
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

export async function renderCreditNotePdf(input: CreditNotePdfInput): Promise<Buffer> {
  return renderPdfLines(buildCreditNoteLines(input))
}

export function creditNotePdfResponse(pdf: Buffer, creditNumber: string) {
  return new Response(new Uint8Array(pdf), { headers: {
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="kreditnota-${creditNumber}.pdf"`, 'Content-Length': String(pdf.length),
  } })
}
