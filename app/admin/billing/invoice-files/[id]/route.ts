import { protectedExportAccess, RESTRICTED_FILE_MESSAGE } from '@/lib/customers/protectedIdentity'
import { NextRequest, NextResponse } from 'next/server'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { hasInvoiceFileDownloadPermission } from '@/lib/billing/invoiceFileAccess'
import { loadInvoiceFile, parseInvoiceFileFormat, renderInvoiceFile, rowsSha256 } from '@/lib/billing/invoiceFileExport'
import { InvalidInvoiceFileArtifactError, loadInvoiceFileArtifact } from '@/lib/billing/invoiceFileArtifactRead'
import { readInvoiceFileOutcomes } from '@/lib/billing/invoiceFileOutcome'
import { checkInvoiceFileBeforeHandoff, type InvoiceFileHandoff } from '@/lib/billing/invoiceFileRestriction'
import { normalizeNordfinClientId } from '@/lib/billing/providers/registry'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'

export const dynamic = 'force-dynamic'

const rejectedFile = () => new NextResponse('Filen är markerad som avvisad och lämnas inte ut igen. Skapa en ny fakturafil.', { status: 409, headers: { 'cache-control': 'no-store' } })

type RouteProps = {
  params: Promise<{ id: string }>
}

// A versioned archive returns the bytes from its original export. Only a file
// explicitly classified as legacy uses its existing row renderer.
export async function GET(request: NextRequest, { params }: RouteProps) {
  const admin = await requireAdminPageKeyAccess('billing.workspace')
  if (!hasInvoiceFileDownloadPermission(admin.permissions)) {
    return new NextResponse('Saknar behörighet.', { status: 403 })
  }
  const scope = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  if (!scope?.companyId) return new NextResponse('Bolag saknas.', { status: 403 })

  const { id } = await params
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return new NextResponse('Fakturafilen hittades inte.', { status: 404 })
  const file = await loadInvoiceFile(scope.companyId, id)
  if (!file) return new NextResponse('Fakturafilen hittades inte.', { status: 404 })

  // R19. The file carries every detail. With a protected customer in it, only a person with the permission hands it over.
  if (await protectedExportAccess({ companyId: scope.companyId, actorUserId: admin.userId }, file.id) === 'denied') {
    return new NextResponse(RESTRICTED_FILE_MESSAGE, { status: 403, headers: { 'cache-control': 'no-store' } })
  }

  const requestedFormat = request.nextUrl.searchParams.get('format')
  const mixed = file.preparation_kind === 'mixed_neutral_v1'
  if (mixed && requestedFormat !== null && requestedFormat !== 'json') {
    return new NextResponse('Den här månadsfilen är ett neutralt JSON-underlag.', { status: 400, headers: { 'cache-control':'no-store' } })
  }
  const format = mixed ? 'json' : parseInvoiceFileFormat(requestedFormat, file.provider)
  if (format === 'nordfin_xml' && file.provider !== 'nordfin') {
    return new NextResponse('Nordfin XML kan bara hämtas för en Nordfinfil.', {
      status: 400,
      headers: { 'cache-control': 'no-store' },
    })
  }

  let artifact: Awaited<ReturnType<typeof loadInvoiceFileArtifact>>
  try {
    artifact = await loadInvoiceFileArtifact(scope.companyId, file, format)
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23514' &&
        'message' in error && error.message === 'finance_copy_retention_tombstoned') {
      return new NextResponse('Fakturafilen får inte längre lämnas ut.', { status: 410, headers: { 'cache-control':'no-store' } })
    }
    const invalid = error instanceof InvalidInvoiceFileArtifactError
    // The invoices of a rejected file are free for a new one, so its archive no longer verifies.
    if (invalid && await readInvoiceFileOutcomes(scope.companyId, [file.id]).then(found => found.get(file.id)?.outcome === 'rejected', () => false)) return rejectedFile()
    return new NextResponse(
      invalid ? 'Fakturafilens sparade innehåll kunde inte verifieras.' : 'Fakturafilen kan inte hämtas just nu.',
      { status: invalid ? 409 : 503, headers: { 'cache-control': 'no-store' } },
    )
  }

  if (!artifact && (mixed || !Array.isArray(file.rows) || rowsSha256(file.rows) !== file.rows_sha256)) {
    return new NextResponse('Fakturafilens sparade innehåll kunde inte verifieras.', { status: 409, headers: { 'cache-control':'no-store' } })
  }
  if (!artifact && format === 'nordfin_xml') {
    // Only the legacy renderer needs the current ClientId rules. The frozen
    // archive's original provider bytes are verified by its native receipt.
    const clientId = normalizeNordfinClientId(file.rows[0]?.nordfin_client_id)
    if (!clientId || file.rows.some(row => row?.nordfin_client_id !== clientId)) {
      return new NextResponse('Nordfinfilen saknar ett giltigt och enhetligt sparat ClientId.', {
        status: 409,
        headers: { 'cache-control': 'no-store' },
      })
    }
  }
  // GDPR art. 18: checked immediately before the handoff. A file with restricted data is
  // never handed off; a file not yet handed off is stopped and rebuilt without it.
  let handoff: InvoiceFileHandoff
  try {
    handoff = await checkInvoiceFileBeforeHandoff({ companyId: scope.companyId, fileId: file.id, actorUserId: admin.userId })
  } catch (error) {
    if (error instanceof Error && error.message === 'invoice_file_rejected') {
      return rejectedFile()
    }
    return new NextResponse('Kontrollen av begränsning av behandling (GDPR) kunde inte göras. Filen lämnas inte ut.', {
      status: 503, headers: { 'cache-control': 'no-store' },
    })
  }
  if (handoff.kind === 'restricted_after_handoff') {
    return new NextResponse(
      'Filen innehåller fakturor som nu omfattas av en begränsning av behandling (GDPR art. 18) och lämnas inte ut igen. ' +
      'Den har redan lämnats över; inga fakturor skickas om.',
      { status: 409, headers: { 'cache-control': 'no-store' } },
    )
  }
  if (handoff.kind === 'stopped') {
    const target = new URL('/admin/billing', request.nextUrl.origin)
    target.searchParams.set('month', handoff.billingMonth)
    target.searchParams.set('file_stopped', file.id)
    target.searchParams.set('held', String(handoff.heldForReview))
    if (handoff.rebuiltFileId) target.searchParams.set('file', handoff.rebuiltFileId)
    if (handoff.rebuildError) target.searchParams.set('file_error', handoff.rebuildError)
    return NextResponse.redirect(target, { status: 303, headers: { 'cache-control': 'no-store' } })
  }

  // Without a stored artifact this re-renders an already exported legacy file:
  // keep its historical bytes (OPS-1811C-08); new exports render strictly.
  const rendered = artifact ?? renderInvoiceFile(file, format, undefined, { legacyReplay: true })
  const body = typeof rendered.body === 'string' ? rendered.body : new Blob([rendered.body as BlobPart], { type: rendered.contentType })
  return new NextResponse(body, {
    headers: {
      'content-type': rendered.contentType,
      'content-disposition': `attachment; filename="${rendered.fileName}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}
