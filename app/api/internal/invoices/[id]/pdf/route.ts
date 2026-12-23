import { NextResponse, type NextRequest } from 'next/server'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { invoicePdfCopyResponse } from '@/lib/customer-portal/invoicePdfCopyResponse'
import type { CustomerPortalCustomerRow } from '@/lib/customer-portal/types'
import { protectedCustomerAccess, RESTRICTED_FILE_MESSAGE } from '@/lib/customers/protectedIdentity'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { internalApiError } from '@/lib/http/apiError'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** FK-08: staff read the same PDF copy as the customer, in the invoice's own company. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const access = await requireAdminApiAccess(['billing_underlay.read'])
    if (access.response) {
      access.response.headers.set('Cache-Control', 'no-store')
      return access.response
    }
    const { id } = await params
    const missing = () => NextResponse.json({ error: 'Fakturan hittades inte.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })
    if (!UUID_PATTERN.test(id)) return missing()
    const companyId = await requireAdminOperationalCompany(access.guard)
    const invoice = await tenantSelect(companyId, 'customer_invoices', 'customer_id').eq('id', id).maybeSingle()
    if (invoice.error) throw invoice.error
    const customerId = (invoice.data as unknown as { customer_id: string | null } | null)?.customer_id
    if (!customerId) return missing()
    // R19. The copy carries the customer's name and address. Asked with the invoice's customer: the file lookup does not know customer_invoices.
    if (await protectedCustomerAccess({ companyId, actorUserId: access.guard.userId, customerId, subject: 'invoice' }) === 'denied') {
      return NextResponse.json({ error: RESTRICTED_FILE_MESSAGE }, { status: 403, headers: { 'Cache-Control': 'no-store' } })
    }
    const customer = await tenantSelect(companyId, 'customers', '*').eq('id', customerId).maybeSingle()
    if (customer.error) throw customer.error
    if (!customer.data) return missing()
    const row = customer.data as unknown as CustomerPortalCustomerRow
    return await invoicePdfCopyResponse(async () => ({ companyId, customerIds: [customerId], customers: [row] }), id)
  } catch (error) {
    const response = internalApiError({ context: 'staff_invoice_pdf', error, code: 'staff_invoice_pdf_failed', message: 'Fakturan kunde inte visas.' })
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
}
