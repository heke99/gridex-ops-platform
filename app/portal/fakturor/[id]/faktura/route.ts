import { settledInvoiceResponse } from '@/lib/billing/settledInvoicePage'
import { getCustomerPortalContext, getPortalInvoiceDetail } from '@/lib/customer-portal/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Hela fakturan när inget ska betalas. Kundens egen koppling till fakturan kontrolleras först. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const context = await getCustomerPortalContext()
  const { invoice } = await getPortalInvoiceDetail(context, id, { loadLines: false })
  return settledInvoiceResponse(context.companyId, invoice?.id ?? null)
}
