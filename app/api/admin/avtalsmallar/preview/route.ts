import { NextResponse } from 'next/server'
import { getAdminPageRequirement } from '@/lib/admin/accessModel'
import { jsonError, requireAdminApiAccess, requireAdminReadableCompany } from '@/lib/admin/apiGuards'
import { ContractDocumentTemplateError, loadContractDocumentTemplateVersion } from '@/lib/contract-documents/db'
import { CONTRACT_TEMPLATE_PAGE_KEY } from '@/lib/contract-template-editor/access'
import { renderContractTemplatePdfPreview } from '@/lib/contract-template-editor/previewPdf'
import { parseContractTemplateSampleToggles } from '@/lib/contract-template-editor/sampleValues'
import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { isUuid } from '@/lib/validation/uuid'

export const dynamic = 'force-dynamic'

/**
 * GET /api/admin/avtalsmallar/preview?version=<id>[&signerad=1][&kund=…&kampanj=…&tidsbestamt=…&upphor=…&telefon=…]
 *
 * The PDF of one of the company's template versions (draft, published or
 * superseded) filled with the built-in sample values, unsigned or "signerad
 * (exempel)". Read access as the company settings (page key company.settings).
 * The company is the one the user's permissions were resolved for; a company
 * in the request is never read, and a version of another company is not found.
 */
export const GET = withProtectedCustomerMask(async function GET(request: Request) {
  const access = await requireAdminApiAccess(getAdminPageRequirement(CONTRACT_TEMPLATE_PAGE_KEY))
  if (access.response) return access.response

  let companyId: string
  try {
    companyId = await requireAdminReadableCompany(access.guard)
  } catch {
    return jsonError('Välj ett bolag som du har behörighet till.', 403)
  }

  const url = new URL(request.url)
  const versionId = url.searchParams.get('version')?.trim() ?? ''
  if (!isUuid(versionId)) return jsonError('Versionen saknas eller är ogiltig.', 400)

  let version
  try {
    version = await loadContractDocumentTemplateVersion(companyId, versionId)
  } catch (error) {
    return jsonError(error instanceof ContractDocumentTemplateError ? error.message : 'Avtalsmallen kunde inte läsas.', 500)
  }
  if (!version || version.companyId !== companyId) return jsonError('Versionen finns inte hos bolaget.', 404)

  const signed = url.searchParams.get('signerad') === '1'
  let preview
  try {
    preview = await renderContractTemplatePdfPreview({
      version,
      toggles: parseContractTemplateSampleToggles((name) => url.searchParams.get(name)),
      signed,
      now: new Date(),
    })
  } catch {
    return jsonError('PDF:en kunde inte skapas.', 500)
  }
  if (!preview.ok) {
    return NextResponse.json({
      error: preview.reason === 'integrity'
        ? 'Versionens text stämmer inte med sin kontrollsumma.'
        : 'Versionen har fel och kan inte förhandsvisas som PDF.',
      issues: preview.errors.map((issue) => issue.message),
    }, { status: preview.reason === 'integrity' ? 409 : 422 })
  }

  return new NextResponse(new Uint8Array(preview.pdf), {
    headers: {
      'content-type': 'application/pdf',
      'content-length': String(preview.pdf.byteLength),
      'content-disposition': `attachment; filename="${preview.fileName}"`,
      'cache-control': 'private, no-store, max-age=0',
      'x-content-type-options': 'nosniff',
      'x-gridex-document-sha256': preview.documentSha256,
    },
  })
})
