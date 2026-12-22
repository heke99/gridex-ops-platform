import { NextResponse, type NextRequest } from 'next/server'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { creditNotePdfResponse, renderCreditNotePdf } from '@/lib/billing/creditNotePdf'
import { readInvoiceCreditNotes, readInvoiceLineLabels } from '@/lib/billing/creditNotes'
import { InvoiceCopyUnavailableError, loadInvoiceCopySeller } from '@/lib/billing/invoiceCopyPdf'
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
    const invoice = await tenantSelect(companyId, 'customer_invoices', 'id,customer_id,issued_at').eq('id', id).maybeSingle()
    if (invoice.error) throw invoice.error
    const row = invoice.data as unknown as { customer_id: string; issued_at: string | null } | null
    if (!row) return missing()
    const [notes, labels, seller, customer] = await Promise.all([
      readInvoiceCreditNotes(companyId, id), readInvoiceLineLabels(companyId, id), loadInvoiceCopySeller(companyId),
      tenantSelect(companyId, 'customers', 'id,company_name,full_name,first_name,last_name').eq('id', row.customer_id).maybeSingle(),
    ])
    if (customer.error) throw customer.error
    const note = notes.find(entry => entry.creditNoteId.toLowerCase() === noteId.toLowerCase())
    if (!note) return missing()
    if (!seller) return NextResponse.json({ error: 'Bolagets juridiska namn saknas. Fyll i det under Bolagsinställningar.' }, { status: 409, headers })
    const pdf = await renderCreditNotePdf({ note, originalIssuedAt: row.issued_at, seller,
      labels: new Map(labels.map(line => [line.id, line.label])), customer: customer.data as unknown as Record<string, unknown> | null })
    return creditNotePdfResponse(pdf, note.creditNumber)
  } catch (error) {
    if (error instanceof InvoiceCopyUnavailableError) {
      return NextResponse.json({ error: 'Kreditnotans uppgifter kunde inte bekräftas.' }, { status: 409, headers })
    }
    const response = internalApiError({ context: 'credit_note_pdf', error, code: 'credit_note_pdf_failed', message: 'Kreditnotan kunde inte visas.' })
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
}
