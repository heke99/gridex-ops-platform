import { createHash } from 'node:crypto'

// Owner decision B1e (2026-12-19): prepare reading the invoice PDF through Capway's API. No route or job
// calls this yet. It uses only the documented GET /v1/Invoices/{guid} (CapwayApticClient.getInvoice) and
// the invoice's `document` list (fileDataBase64); no endpoint is assumed.

export type CapwayInvoicePdf = { fileName: string; bytes: Buffer; sha256: string; loggedAt: string | null }

type InvoiceReader = { getInvoice(invoiceGuid: string): Promise<Record<string, unknown>> }

const MAX_PDF_BYTES = 10 * 1024 * 1024
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isPdfDocument(document: Record<string, unknown>): boolean {
  const type = (text(document.documentType) ?? '').toLowerCase()
  const name = (text(document.originalFileName) ?? '').toLowerCase()
  return type.includes('pdf') || name.endsWith('.pdf')
}

/** Picks the invoice PDF from an Aptic invoice; null when the invoice carries none. Never guesses between two. */
export function extractCapwayInvoicePdf(invoice: Record<string, unknown>): CapwayInvoicePdf | null {
  const documents = Array.isArray(invoice.document) ? invoice.document : []
  const pdfs = documents.filter((entry): entry is Record<string, unknown> =>
    Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry) && isPdfDocument(entry as Record<string, unknown>) &&
    text((entry as Record<string, unknown>).fileDataBase64) !== null)
  if (pdfs.length === 0) return null
  if (pdfs.length > 1) throw new Error('Capway-fakturan har flera PDF-dokument; vilket som är fakturan går inte att avgöra.')
  const [document] = pdfs
  const data = (text(document.fileDataBase64) ?? '').replace(/\s+/g, '')
  if (!BASE64.test(data) || data.length % 4 !== 0 || (data.length / 4) * 3 > MAX_PDF_BYTES + 2) {
    throw new Error('Capway-fakturans PDF är inte giltig base64 eller är för stor.')
  }
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length === 0 || bytes.length > MAX_PDF_BYTES || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error('Capway-fakturans dokument är inte en PDF.')
  }
  const fileName = (text(document.originalFileName) ?? 'faktura.pdf').replace(/[^A-Za-z0-9._-]/g, '_')
  return { fileName, bytes, sha256: createHash('sha256').update(bytes).digest('hex'), loggedAt: text(document.loggedAt) }
}

export async function fetchCapwayInvoicePdf(client: InvoiceReader, invoiceGuid: string): Promise<CapwayInvoicePdf | null> {
  if (!text(invoiceGuid)) throw new Error('Capway-fakturans ID saknas.')
  return extractCapwayInvoicePdf(await client.getInvoice(invoiceGuid.trim()))
}
