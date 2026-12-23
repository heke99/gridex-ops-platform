import { NextResponse, type NextRequest } from 'next/server'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { creditNotePdfResponse, loadCreditNotePdf } from '@/lib/billing/creditNotePdf'
import { InvoiceCopyUnavailableError } from '@/lib/billing/invoiceCopyPdf'
import { protectedCustomerAccess, RESTRICTED_FILE_MESSAGE } from '@/lib/customers/protectedIdentity'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { internalApiError } from '@/lib/http/apiError'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'no-store' }

/** The issued credit note as a PDF, for staff in the invoice's company. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string; noteId: string }> }) {
  try {
    const access = await requireAdminApiAccess(['billing_underlay.read'])
    if (access.response) {
      access.response.headers.set('Cache-Control', 'no-store')
      return access.response
    }
    const { id, noteId } = await params
    const missing = () => NextResponse.json({ error: 'Kreditnotan hittades inte.' }, { status: 404, headers })
    if (!UUID_PATTERN.test(id) || !UUID_PATTERN.test(noteId)) return missing()
    const companyId = await requireAdminOperationalCompany(access.guard)
    const invoice = await tenantSelect(companyId, 'customer_invoices', 'customer_id').eq('id', id).maybeSingle()
    if (invoice.error) throw invoice.error
    const customerId = (invoice.data as unknown as { customer_id: string | null } | null)?.customer_id
    if (!customerId) return missing()
    // R19. The copy carries the customer's name and address. Asked with the invoice's customer: the file lookup does not know customer_invoices.
    if (await protectedCustomerAccess({ companyId, actorUserId: access.guard.userId, customerId, subject: 'invoice' }) === 'denied') {
      return NextResponse.json({ error: RESTRICTED_FILE_MESSAGE }, { status: 403, headers })
    }
    const loaded = await loadCreditNotePdf(companyId, id, noteId)
    if (!loaded) return missing()
    if (!loaded.pdf) return NextResponse.json({ error: 'Bolagets juridiska namn saknas. Fyll i det under Bolagsinställningar.' }, { status: 409, headers })
    return creditNotePdfResponse(loaded.pdf, loaded.note.creditNumber)
  } catch (error) {
    if (error instanceof InvoiceCopyUnavailableError) {
      return NextResponse.json({ error: 'Kreditnotans uppgifter kunde inte bekräftas.' }, { status: 409, headers })
    }
    const response = internalApiError({ context: 'credit_note_pdf', error, code: 'credit_note_pdf_failed', message: 'Kreditnotan kunde inte visas.' })
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
}
