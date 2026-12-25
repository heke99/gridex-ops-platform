import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { NextRequest, NextResponse } from 'next/server'
import {
  apiErrorResponse,
  jsonError,
  requireAdminApiAccess,
} from '@/lib/admin/apiGuards'
import { supabaseService } from '@/lib/supabase/service'
import { requireContractRecordsAvailable } from '@/lib/ediel/retention/customerRecordClasses'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { internalApiError } from '@/lib/http/apiError'
import {
  isCompanyPrefixedStorageObject,
  legacyCustomerRootSegment,
  normalizedStorageObjectName,
} from '@/lib/tenant/storageObjectScope'

const CUSTOMER_DOCUMENT_BUCKET = 'customer-documents'

/**
 * storage_bucket/file_path are tenant-writable. Sign only objects in the
 * document company's own customer-documents space: its canonical prefixes, or
 * the legacy <customer_id>/ root of a customer that belongs to that company.
 */
async function companyOwnedObjectName(document: { company_id: string; customer_id: string | null; storage_bucket: string | null; file_path: string }) {
  if ((document.storage_bucket || CUSTOMER_DOCUMENT_BUCKET) !== CUSTOMER_DOCUMENT_BUCKET) return null
  const name = normalizedStorageObjectName(document.file_path)
  if (!name) return null
  if (isCompanyPrefixedStorageObject(name, document.company_id)) return name
  const legacyCustomerId = legacyCustomerRootSegment(name)
  if (!legacyCustomerId) return null
  const owner = await supabaseService
    .from('customers')
    .select('id')
    .eq('id', legacyCustomerId)
    .eq('company_id', document.company_id)
    .limit(1)
    .maybeSingle()
  if (owner.error) throw owner.error
  return owner.data ? name : null
}

export const dynamic = 'force-dynamic'

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ documentId: string }> }
) {
  const access = await requireAdminApiAccess(['documents.read', 'poa.read', 'customers.read'])
  if (access.response) return access.response

  const { documentId } = await context.params
  const mode = request.nextUrl.searchParams.get('mode') === 'download'
    ? 'download'
    : 'open'

  const { data: document, error } = await supabaseService
    .from('customer_authorization_documents')
    .select('id, customer_id, company_id, customer_contract_id, document_type, storage_bucket, file_path, file_name')
    .eq('id', documentId)
    .maybeSingle()

  if (error) return internalApiError({ context: 'customer-document-read', error, code: 'customer_document_read_failed', message: 'Dokumentet kunde inte hämtas.' })

  if (!document) {
    return jsonError('Dokumentet hittades inte', 404)
  }

  try {
    await assertCompanyAccessForGuard(document.company_id, access.guard)
  } catch (tenantError) {
    return apiErrorResponse(tenantError, 403)
  }
  // R19. The stored file shows the customer's name and cannot be masked.
  if (document.customer_id && await protectedCustomerAccess({ companyId: document.company_id, actorUserId: access.guard.userId,
    customerId: document.customer_id, subject: 'document' }) === 'denied') return jsonError(RESTRICTED_CUSTOMER_MESSAGE, 403)

  if (!document.file_path) {
    return jsonError('Dokumentet saknar lagringsväg', 422)
  }

  let objectName: string | null
  try {
    objectName = await companyOwnedObjectName(document)
  } catch (scopeError) {
    return internalApiError({ context: 'customer-document-scope', error: scopeError, code: 'customer_document_read_failed', message: 'Dokumentet kunde inte hämtas.' })
  }
  if (!objectName) {
    return jsonError('Dokumentet hittades inte', 404)
  }

  const available = async () => {
    if (document.document_type !== 'complete_agreement' || !document.customer_contract_id) return true
    try {
      await requireContractRecordsAvailable({ companyId: document.company_id, contractId: document.customer_contract_id })
      return true
    } catch {
      return false
    }
  }
  if (!await available()) return jsonError('Dokumentet är inte tillgängligt.', 404)
  const signedUrlResponse = await supabaseService.storage
    .from(CUSTOMER_DOCUMENT_BUCKET)
    .createSignedUrl(objectName, 60, {
      download: mode === 'download' ? document.file_name || true : undefined,
    })

  if (signedUrlResponse.error || !signedUrlResponse.data?.signedUrl) {
    return internalApiError({ context: 'customer-document-signed-url', error: signedUrlResponse.error ?? new Error('signed_url_missing'), code: 'customer_document_url_failed', message: 'Dokumentlänken kunde inte skapas.', status: 404 })
  }

  if (!await available()) return jsonError('Dokumentet är inte tillgängligt.', 404)
  return NextResponse.redirect(signedUrlResponse.data.signedUrl)
}
