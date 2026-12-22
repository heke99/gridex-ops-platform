import { requireAdminApiAccess, jsonError } from '@/lib/admin/apiGuards'
import { internalApiError } from '@/lib/http/apiError'
import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { readSourceStatementDocument } from '@/lib/operations/sourceStatements'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'

export const dynamic = 'force-dynamic'

/** The original behind a registration, so that the person who decides can read it. Selected company only. */
export const GET = withProtectedCustomerMask(async function GET(_request: Request, context: { params: Promise<{ documentId: string }> }) {
  const access = await requireAdminApiAccess({ allOf: ['communication.read', 'customers.read', 'contracts.read'] })
  if (access.response) return access.response
  const { documentId } = await context.params, companyId = access.guard.companyId
  if (!isUuid(documentId)) return jsonError('Ogiltig dokumentreferens.', 400)
  if (!companyId) return jsonError('Välj ett bolag först.', 403)
  try {
    await assertCompanyAccessForGuard(companyId, access.guard)
  } catch {
    return jsonError('Saknar behörighet till dokumentet.', 403)
  }
  try {
    const document = await readSourceStatementDocument(companyId, documentId)
    if (!document) return jsonError('Dokumentet hittades inte.', 404)
    return new Response(new Uint8Array(document.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="underlag.pdf"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
  } catch (error) {
    return internalApiError({ context: 'source-statement-document', error, code: 'source_statement_document_unavailable', message: 'Dokumentet kunde inte läsas.' })
  }
})
