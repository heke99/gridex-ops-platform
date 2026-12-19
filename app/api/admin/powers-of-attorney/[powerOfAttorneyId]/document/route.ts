import { NextRequest, NextResponse } from 'next/server'
import { requireAdminApiAccess, jsonError } from '@/lib/admin/apiGuards'
import type { GuardResult } from '@/lib/admin/guards'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { supabaseService } from '@/lib/supabase/service'
import { PoaAcceptanceIdentityUncertainError, PoaArchiveChecksumMismatchError, PoaEvidenceChangedSinceArchiveError, readPoaOriginal,
  restorePoaPdfArchive, type PoaDocumentScope } from '@/lib/customers/poaDocuments'
import { FullmaktPdfUnsupportedCharactersError } from '@/lib/email/fullmaktPdf'
import { internalApiError } from '@/lib/http/apiError'

export const dynamic = 'force-dynamic'

async function resolveScope(guard: GuardResult, powerOfAttorneyId: string): Promise<{ scope: PoaDocumentScope } | { response: Response }> {
  if (!/^[a-f0-9-]{36}$/i.test(powerOfAttorneyId)) return { response: jsonError('Ogiltig fullmaktsreferens.', 400) }
  if (!guard.isPlatformAdmin && !guard.companyId) return { response: jsonError('Bolagskoppling saknas.', 403) }
  let query = supabaseService.from('powers_of_attorney').select('id,company_id,customer_id').eq('id', powerOfAttorneyId)
  if (!guard.isPlatformAdmin) query = query.eq('company_id', guard.companyId!)
  const { data, error } = await query.maybeSingle()
  if (error) return { response: internalApiError({ context: 'poa-document-read', error, code: 'poa_document_read_failed', message: 'Fullmakten kunde inte hämtas.' }) }
  if (!data?.company_id || !data.customer_id) return { response: jsonError('Fullmakten hittades inte.', 404) }
  try { await assertCompanyAccessForGuard(data.company_id, guard) } catch { return { response: jsonError('Saknar behörighet till fullmakten.', 403) } }
  return { scope: { companyId: data.company_id, customerId: data.customer_id, powerOfAttorneyId } }
}

/** View the original only. Never completes evidence, renders, uploads or archives. */
export async function GET(request: NextRequest, context: { params: Promise<{ powerOfAttorneyId: string }> }) {
  const access = await requireAdminApiAccess(['poa.read', 'documents.read', 'customers.read'])
  if (access.response) return access.response
  const resolved = await resolveScope(access.guard, (await context.params).powerOfAttorneyId)
  if ('response' in resolved) return resolved.response
  const { powerOfAttorneyId } = resolved.scope
  try {
    const original = await readPoaOriginal(resolved.scope)
    if (original.status === 'missing') {
      return NextResponse.json({ error: 'Fullmaktens original finns inte i arkivet. Det skapas bara genom en uttrycklig återställning.',
        code: 'poa_original_missing', archive_status: original.reason }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
    }
    if (original.status === 'integrity_failed') {
      return internalApiError({ context: 'poa-document-integrity', error: new Error(original.reason), code: 'poa_document_unavailable',
        message: 'Fullmaktens arkiverade original kunde inte verifieras. Kontrollera originalet innan det används.', status: 422, metadata: { reason: original.reason } })
    }
    const disposition = request.nextUrl.searchParams.get('download') === '1' ? 'attachment' : 'inline'
    return new Response(new Uint8Array(original.pdf), { headers: { 'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposition}; filename="fullmakt-${powerOfAttorneyId}.pdf"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'X-Poa-Archive-Status': original.archived ? 'verified' : 'original_not_archived',
      ...(original.status === 'verified' ? { 'X-Poa-Evidence-Status': original.evidence } : {}) } })
  } catch (documentError) {
    return internalApiError({ context: 'poa-document-read', error: documentError, code: 'poa_document_unavailable', message: 'Fullmaktens original kunde inte läsas.', status: 422 })
  }
}

/** Explicit staff action: create or restore the private archive. Requires write
 * rights to POAs and documents in an operable tenant, and a recorded reason. */
export async function POST(request: NextRequest, context: { params: Promise<{ powerOfAttorneyId: string }> }) {
  const access = await requireAdminApiAccess({ allOf: ['poa.write', 'documents.write'] })
  if (access.response) return access.response
  const body: unknown = await request.json().catch(() => null)
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null
  if (!input || Object.keys(input).some((key) => key !== 'reason') || typeof input.reason !== 'string'
    || input.reason.trim().length < 10 || input.reason.trim().length > 1000) {
    return NextResponse.json({ error: 'Ange ett skäl på 10–1000 tecken.', code: 'poa_archive_reason_required' }, { status: 400 })
  }
  const resolved = await resolveScope(access.guard, (await context.params).powerOfAttorneyId)
  if ('response' in resolved) return resolved.response
  try { await assertUserCanOperateCompany(access.guard.userId, resolved.scope.companyId) }
  catch { return jsonError('Bolaget kan inte ändras just nu.', 403) }
  try {
    const result = await restorePoaPdfArchive(resolved.scope, { actorUserId: access.guard.userId, reason: input.reason })
    return NextResponse.json({ data: result }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    const known = error instanceof PoaAcceptanceIdentityUncertainError || error instanceof FullmaktPdfUnsupportedCharactersError
      || error instanceof PoaEvidenceChangedSinceArchiveError
      ? { code: error.code, status: 409 } : error instanceof PoaArchiveChecksumMismatchError ? { code: 'poa_archive_integrity_failed', status: 409 } : null
    if (known) return NextResponse.json({ error: (error as Error).message, code: known.code }, { status: known.status })
    return internalApiError({ context: 'poa-document-archive', error, code: 'poa_document_unavailable', message: 'Fullmaktens originalunderlag behöver kompletteras eller PDF-lagringen kontrolleras.', status: 422 })
  }
}
