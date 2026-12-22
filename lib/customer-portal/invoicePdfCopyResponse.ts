import 'server-only'
import { createHash } from 'node:crypto'
import { getPortalInvoiceDetail } from '@/lib/customer-portal/db'
import { readPortalInvoicePdfBytes, resolvePortalInvoicePdfSource, samePortalInvoicePdfCopy } from '@/lib/customer-portal/portalInvoicePdf'
import { readConsolidatedInvoiceDocument } from '@/lib/customer-portal/consolidatedInvoiceDocument'
import { PRICE_SERIES_TEST_INVOICE_SOURCE, type CustomerPortalContext } from '@/lib/customer-portal/types'
import { InvoiceCopyUnavailableError, loadInvoiceCopySeller, renderInvoiceCopyPdf } from '@/lib/billing/invoiceCopyPdf'
import { supabaseService } from '@/lib/supabase/service'

type CopyContext = Pick<CustomerPortalContext, 'companyId' | 'customerIds' | 'customers'>

const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}

function unavailable(status = 404) {
  return new Response('Ingen PDF-kopia kan visas här just nu. Kontakta kundservice om du behöver en kopia.', {
    status,
    headers: { ...privateHeaders, 'Content-Type': 'text/plain; charset=utf-8' },
  })
}

function pdfResponse(pdf: Uint8Array, fileName = 'faktura.pdf') {
  return new Response(new Uint8Array(pdf), {
    headers: {
      ...privateHeaders,
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': String(pdf.length),
    },
  })
}

/**
 * FK-06/FK-07: without a stored copy, Gridex's own copy is built from the invoice's frozen data. The invoice is read
 * with the same company- and customer-bound reader as the page, so another customer's or company's invoice is a 404.
 */
async function generatedCopy(context: CopyContext, id: string) {
  const { invoice, lines, documents, invoiceFileAvailability } = await getPortalInvoiceDetail(context, id)
  if (!invoice || !context.companyId || invoice.source_system === PRICE_SERIES_TEST_INVOICE_SOURCE
    || invoiceFileAvailability === 'retired' || documents.some(document => document.fileAvailability === 'retired')) return unavailable()
  const grouped = invoice.source_system === 'invoice_group_v1' ? await readConsolidatedInvoiceDocument(context, invoice.id) : null
  if (grouped && grouped.kind !== 'ready') return unavailable(grouped.kind === 'unavailable' ? 503 : 404)
  const seller = await loadInvoiceCopySeller(context.companyId)
  if (!seller) return unavailable()
  const stored = invoice as typeof invoice & { credit_deducted_inc_vat?: unknown; amount_to_pay_inc_vat?: unknown }
  try {
    const pdf = await renderInvoiceCopyPdf({
      invoice, lines, groupDocument: grouped?.kind === 'ready' ? grouped.document : null, seller,
      customer: context.customers.find(customer => customer.id === invoice.customer_id) ?? null,
      deductions: invoice.deducted_credit_notes ?? [],
      creditDeductedIncVat: stored.credit_deducted_inc_vat ?? null,
      amountToPayIncVat: stored.amount_to_pay_inc_vat ?? null,
    })
    const number = (invoice.invoice_number ?? '').replace(/[^A-Za-z0-9_-]+/g, '-')
    return pdfResponse(pdf, number ? `faktura-${number}.pdf` : 'faktura.pdf')
  } catch (error) {
    if (error instanceof InvoiceCopyUnavailableError) return unavailable()
    throw error
  }
}

/**
 * The customer's copy of one published invoice. The portal passes the signed-in customer; staff pass the invoice's own
 * customer in their selected company. Both get the same file, read inside that company and customer.
 */
export async function invoicePdfCopyResponse(readContext: () => Promise<CopyContext>, id: string): Promise<Response> {
  const readInvoice = async () => {
    const context = await readContext()
    const { invoice, documents } = await getPortalInvoiceDetail(context, id, { loadLines: false })
    return { context, source: invoice ? await resolvePortalInvoicePdfSource(context.companyId, invoice, documents) : null, found: Boolean(invoice) }
  }
  const readSource = async () => (await readInvoice()).source

  const first = await readInvoice()
  // Not a published invoice of this customer in this company: 404 without any further read.
  if (!first.found) return unavailable()
  const source = first.source
  if (!source) return generatedCopy(first.context, id)
  if (source.kind === 'partner') {
    return new Response(null, { status: 303, headers: { ...privateHeaders, Location: source.url } })
  }

  const signal = AbortSignal.timeout(10_000)
  const { data, error } = await supabaseService.storage.from(source.bucket)
    .download(source.path, {}, { cache: 'no-store', signal }).asStream()
  if (error || !data) return unavailable(error && 'statusCode' in error && String(error.statusCode) === '404' ? 404 : 503)

  const pdf = await readPortalInvoicePdfBytes(data, signal).catch(() => null)
  if (!pdf) return unavailable(signal.aborted ? 503 : 404)
  if (source.capture && (pdf.length !== source.capture.byteLength
    || createHash('sha256').update(pdf).digest('hex') !== source.capture.hash)) return unavailable()

  const current = await readSource()
  if (!samePortalInvoicePdfCopy(source, current)) return unavailable()

  return pdfResponse(pdf)
}
