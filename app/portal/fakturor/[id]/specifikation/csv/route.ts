import { intervalSpecificationCsv, readInvoiceIntervalSpecification } from '@/lib/billing/invoiceIntervalSpecification'
import { portalInvoiceCustomerIsConsumer } from '@/lib/billing/portalInvoiceLegalInformation'
import { getCustomerPortalContext, getPortalInvoiceDetail } from '@/lib/customer-portal/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }

/** The hour or quarter-hour specification of the signed-in customer's own invoice, as a file. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const context = await getCustomerPortalContext()
  const { invoice } = await getPortalInvoiceDetail(context, id, { loadLines: false })
  const missing = () => new Response('Specifikationen hittades inte.', { status: 404, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } })
  if (!invoice || !context.companyId) return missing()
  try {
    const specification = await readInvoiceIntervalSpecification(context.companyId, invoice, new URL(request.url).searchParams.get('anlaggning'))
    if (!specification) return missing()
    const number = (invoice.invoice_number ?? '').replace(/[^A-Za-z0-9_-]+/g, '-')
    return new Response(intervalSpecificationCsv(specification, portalInvoiceCustomerIsConsumer(invoice, context.customers)), { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="specifikation${number ? `-${number}` : ''}.csv"` } })
  } catch (error) {
    console.error('portal_interval_specification_failed', { code: (error as { code?: unknown })?.code ?? null })
    return new Response('Specifikationen kan inte visas just nu. Kontakta kundservice om du behöver den.', { status: 503, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } })
  }
}
