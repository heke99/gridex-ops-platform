import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { invoicePdfCopyResponse } from '@/lib/customer-portal/invoicePdfCopyResponse'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** FK-06/FK-07: the signed-in customer's own copy of the invoice. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return invoicePdfCopyResponse(getCustomerPortalContext, (await params).id)
}
