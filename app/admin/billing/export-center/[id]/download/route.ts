import { NextRequest, NextResponse } from 'next/server'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import {
  BillingExportIncompleteError,
  BillingExportNotFoundError,
  BillingExportValidationError,
  buildBillingExportFile,
  getBillingExportRunWithItems,
} from '@/lib/billing/exportCenter'

export const dynamic = 'force-dynamic'

type RouteProps = {
  params: Promise<{ id: string }>
}

export async function GET(request: NextRequest, { params }: RouteProps) {
  const admin = await requireAdminPageKeyAccess('billing.export_center')
  // Export files are tenant documents: the export permission and an explicitly
  // selected company are required for every caller, including platform admins.
  if (!admin.permissions.includes('billing_underlay.export')) {
    return new NextResponse('Saknar behörighet.', { status: 403 })
  }
  const scope = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  const companyId = scope?.companyId ?? null
  if (!companyId) return new NextResponse('Välj ett bolag.', { status: 403 })

  const { id } = await params
  const format = request.nextUrl.searchParams.get('format')
  let runWithItems: Awaited<ReturnType<typeof getBillingExportRunWithItems>>
  try {
    runWithItems = await getBillingExportRunWithItems({ companyId, exportRunId: id })
  } catch (error) {
    if (error instanceof BillingExportNotFoundError) {
      return new NextResponse('Exportkörningen hittades inte.', { status: 404 })
    }
    if (error instanceof BillingExportIncompleteError) {
      // OPS-1711-15: an incomplete run is never delivered as a finished file.
      return new NextResponse(error.message, { status: 409, headers: { 'cache-control': 'no-store' } })
    }
    console.error('[billing-export-download] Failed to build export', error)
    return new NextResponse('Kunde inte skapa exportfil.', { status: 500 })
  }
  const { run, items } = runWithItems
  if (run.company_id !== companyId) return new NextResponse('Exportkörningen hittades inte.', { status: 404 })
  let file: ReturnType<typeof buildBillingExportFile>
  try {
    file = buildBillingExportFile({ run, items, format })
  } catch (error) {
    // A row that fails file validation is a data problem in this run, not a server fault; no file is returned.
    if (error instanceof BillingExportValidationError) {
      return new NextResponse(`Exportraden kunde inte valideras (${error.code}). Ingen fil skapades.`, { status: 422, headers: { 'cache-control': 'no-store' } })
    }
    throw error
  }

  const responseBody = typeof file.body === 'string' ? file.body : new Blob([file.body as BlobPart], { type: file.contentType })

  return new NextResponse(responseBody, {
    headers: {
      'content-type': file.contentType,
      'content-disposition': `attachment; filename="${file.fileName}"`,
      'cache-control': 'no-store',
    },
  })
}
