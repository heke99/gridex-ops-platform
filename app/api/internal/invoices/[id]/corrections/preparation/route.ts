import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { NextResponse, type NextRequest } from 'next/server'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { InvoiceCorrectionSourceChanged, readInvoiceCorrectionPreparation } from '@/lib/billing/invoiceCorrectionPreparation'
import { internalApiError } from '@/lib/http/apiError'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ id: string }> }
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const headers = { 'Cache-Control': 'no-store' }

export const GET = withProtectedCustomerMask(async function GET(request: NextRequest, { params }: Props) {
  try {
    const access = await requireAdminApiAccess(['billing_underlay.export'])
    if (access.response) {
      access.response.headers.set('Cache-Control', 'no-store')
      return access.response
    }
    const invoiceId = (await params).id
    const originals = request.nextUrl.searchParams.getAll('original_underlay_id')
    if (!uuid.test(invoiceId) || originals.length !== 1 || !uuid.test(originals[0])) {
      return NextResponse.json({ error: 'Ange ett giltigt ID för fakturan och originalunderlaget.' }, { status: 400, headers })
    }
    const companyId = await requireAdminOperationalCompany(access.guard)
    const review = await readInvoiceCorrectionPreparation({
      companyId, actorUserId: access.guard.userId,
      invoiceId: invoiceId.toLowerCase(), underlayId: originals[0].toLowerCase(),
    })
    return NextResponse.json({ ...review, approval_required: true }, { headers })
  } catch (error) {
    const fault = error && typeof error === 'object' ? error as Record<string, unknown> : {}
    const { code, message } = fault
    if (code === '42501' && message === 'invoice_correction_permission_denied') {
      return NextResponse.json({ error: 'Saknar behörighet för bolaget.' }, { status: 403, headers })
    }
    if (code === 'P0002' && message === 'invoice_correction_original_not_found') {
      return NextResponse.json({ error: 'Ett utfärdat original som stöds av den här granskningen hittades inte.' }, { status: 404, headers })
    }
    if (code === '23514' && message === 'finance_copy_retention_tombstoned') {
      return NextResponse.json({ error: 'Originalunderlaget får inte längre användas.' }, { status: 410, headers })
    }
    if (error instanceof InvoiceCorrectionSourceChanged || code === '40001' ||
      (code === '23514' && (message === 'invoice_correction_origin_unqualified' || message === 'invoice_file_frozen_artifact_invalid'
        || message === 'invoice_group_file_source_invalid' || message === 'invoice_group_file_not_issued'))) {
      return NextResponse.json({ error: 'Rättelsens underlag behöver kontrolleras. Läs om granskningen.' }, { status: 409, headers })
    }
    const response = internalApiError({
      context: 'invoice_correction_preparation',
      error,
      code: 'invoice_correction_preparation_failed',
      message: 'Rättelsens granskningsunderlag kunde inte läsas.',
    })
    response.headers.set('Cache-Control', 'no-store')
    return response
  }
})
