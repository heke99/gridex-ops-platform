import { NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'
import { saveInvoiceCopiesAfterIssue } from '@/lib/billing/issuedInvoiceCopies'
import { requireAdminApiAccess, requireAdminOperationalCompany } from '@/lib/admin/apiGuards'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { sendApprovedInvoiceExportRun } from '@/lib/billing/invoiceApprovedDispatch'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Props) {
  try {
    const { id } = await params
    const rawBody = await request.text()
    let payload: unknown
    try {
      payload = rawBody.trim() ? JSON.parse(rawBody) : {}
    } catch {
      payload = null
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return NextResponse.json({ error: 'Begärans JSON måste vara ett objekt.' }, { status: 400 })
    }
    const body = payload as Record<string, unknown>
    const requestedCompanyId = typeof body.companyId === 'string' ? body.companyId : typeof body.company_id === 'string' ? body.company_id : null
    const access = await requireAdminApiAccess(['billing_underlay.export'], { companyId: requestedCompanyId })
    if (access.response) return access.response
    const companyId = requestedCompanyId?.trim()
      ? await assertUserCanOperateCompany(access.guard.userId, requestedCompanyId)
      : await requireAdminOperationalCompany(access.guard)
    saveInvoiceCopiesAfterIssue(companyId)
    const result = await sendApprovedInvoiceExportRun({ companyId, exportRunId: id, actorUserId: access.guard.userId })
    return NextResponse.json({ data: result, approval_enforced: true })
  } catch (error) {
    return internalApiError({
      context: 'approved_invoice_export_send_failed',
      error,
      code: 'approved_invoice_export_send_failed',
      message: 'Fakturaexporten kunde inte skickas. Kontrollera att fakturan är explicit godkänd och fortfarande faktureringsklar.',
    })
  }
}
