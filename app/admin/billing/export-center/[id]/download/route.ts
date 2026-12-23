import { logProtectedExportHandover, protectedExportAccess, RESTRICTED_FILE_MESSAGE } from '@/lib/customers/protectedIdentity'
import { NextRequest, NextResponse } from 'next/server'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { holdRestrictedInvoiceExports, partitionRestrictedInvoiceRows } from '@/lib/gdpr/invoiceExportRestriction'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import {
  BillingExportIncompleteError,
  BillingExportNotFoundError,
  BillingExportValidationError,
  buildBillingExportFile,
  getBillingExportRunWithItems,
  partitionCorrectedExportRows,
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
  const { run, items: runItems } = runWithItems
  if (run.company_id !== companyId) return new NextResponse('Exportkörningen hittades inte.', { status: 404 })
  // R19. As for the invoice files: the permission is needed when a protected customer is in the run.
  const scoped = { companyId, actorUserId: admin.userId }
  const access = await protectedExportAccess(scoped, id)
  if (access === 'denied') return new NextResponse(RESTRICTED_FILE_MESSAGE, { status: 403, headers: { 'cache-control': 'no-store' } })
  // GDPR art. 18 (owner decision 2026-12-02): the file is built and handed off in this request.
  // Rows of a customer restricted for invoice export, and whole consolidated invoices with such
  // rows, are left out and their invoices held as restricted_review; the rest is delivered.
  let items = runItems
  let held = 0
  try {
    const partition = await partitionRestrictedInvoiceRows(companyId, runItems)
    items = partition.allowed
    held = partition.held.length
    if (held > 0) {
      const heldIds = partition.held.map((row) => row.id)
      const { data, error } = await tenantSelect(companyId, 'invoice_export_items', 'id')
        .in('id', heldIds).in('status', ['pending', 'failed', 'failed_retryable'])
      if (error) throw error
      const canonical = ((data ?? []) as unknown as Array<{ id: string }>).map((row) => row.id)
      await holdRestrictedInvoiceExports({ companyId, actorUserId: admin.userId, stage: 'transfer', itemIds: canonical })
    }
  } catch {
    return new NextResponse('Kontrollen av begränsning av behandling (GDPR) kunde inte göras. Ingen fil skapades.', {
      status: 503, headers: { 'cache-control': 'no-store' },
    })
  }
  if (items.length === 0 && held > 0) {
    return new NextResponse(`Alla ${held} rader är spärrade för granskning (GDPR art. 18). Ingen fil skapades.`, {
      status: 409, headers: { 'cache-control': 'no-store' },
    })
  }
  // Rows whose metering values were corrected, and where nobody has decided the correction, are
  // left out: the file would carry the old quantity. Rows already sent stay.
  let corrected = 0
  try {
    const partition = await partitionCorrectedExportRows(companyId, items)
    items = partition.allowed
    corrected = partition.corrected.length
  } catch {
    return new NextResponse('Kontrollen av rättade mätvärden kunde inte göras. Ingen fil skapades.', {
      status: 503, headers: { 'cache-control': 'no-store' },
    })
  }
  if (items.length === 0 && corrected > 0) {
    return new NextResponse(
      `Ingen fil skapades. Mätvärdena är rättade för ${corrected} ${corrected === 1 ? 'rad' : 'rader'}, och raderna har kvar den gamla mängden. ` +
      `Beräkna om månaden eller avgör rättelsen först.${held > 0 ? ` ${held} ${held === 1 ? 'annan rad är spärrad' : 'andra rader är spärrade'} för granskning (GDPR art. 18).` : ''}`,
      { status: 409, headers: { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' } },
    )
  }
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

  if (access === 'allowed') await logProtectedExportHandover(scoped, id, 'export_run')
  // The file is downloaded without a page in between, so its name says what is missing and why.
  const fileName = corrected === 0 ? file.fileName
    : file.fileName.replace(/(\.[a-z]+)$/, `-UTAN-${corrected}-${corrected === 1 ? 'rad' : 'rader'}-med-rattade-matvarden$1`)
  const responseBody = typeof file.body === 'string' ? file.body : new Blob([file.body as BlobPart], { type: file.contentType })

  return new NextResponse(responseBody, {
    headers: {
      'content-type': file.contentType,
      'content-disposition': `attachment; filename="${fileName}"`,
      'cache-control': 'no-store',
      'x-gridex-exported-rows': String(items.length),
      'x-gridex-restricted-review-rows': String(held),
      'x-gridex-corrected-rows': String(corrected),
    },
  })
}
