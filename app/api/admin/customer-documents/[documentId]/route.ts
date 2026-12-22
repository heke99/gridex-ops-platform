import { createHash } from 'node:crypto'
import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { NextRequest, NextResponse } from 'next/server'
import {
  apiErrorResponse,
  jsonError,
  requireAdminApiAccess,
} from '@/lib/admin/apiGuards'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { internalApiError } from '@/lib/http/apiError'
import { derivePowerOfAttorneyLifecycleStatus, type PowerOfAttorneyLifecycleStatus } from '@/lib/customers/poaReadiness'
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
  const requested = parseDocumentAccessRequest(request.nextUrl.searchParams)
  if (!requested.ok) return jsonError(requested.message, 400)
  const mode = requested.access

  const { data: document, error } = await supabaseService
    .from('customer_authorization_documents')
    .select('id, customer_id, company_id, power_of_attorney_id, storage_bucket, file_path, file_name, mime_type, file_checksum, status, updated_at')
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

  const trace = documentAccessTrace({ document, actorUserId: access.guard.userId, request: requested })
  if (mode === 'verified' || mode === 'handout') {
    // Current authority: issuing bytes needs document rights in this company now, not only customer read access.
    if (!access.guard.isPlatformAdmin && !access.guard.permissions.includes('documents.read')) {
      return jsonError('Saknar behörighet att ladda ner eller lämna ut dokument.', 403)
    }
    if (mode === 'handout' && isThirdPartyPurpose(requested.purpose)) {
      const refused = await refuseHandoutWithoutValidPoa(document, trace)
      if (refused) return refused
    }
    return streamVerifiedDocument({ objectName, trace })
  }

  const signedUrlResponse = await supabaseService.storage
    .from(CUSTOMER_DOCUMENT_BUCKET)
    .createSignedUrl(objectName, SIGNED_LINK_SECONDS, {
      download: mode === 'link' ? document.file_name || true : undefined,
    })

  if (signedUrlResponse.error || !signedUrlResponse.data?.signedUrl) {
    return internalApiError({ context: 'customer-document-signed-url', error: signedUrlResponse.error ?? new Error('signed_url_missing'), code: 'customer_document_url_failed', message: 'Dokumentlänken kunde inte skapas.', status: 404 })
  }

  // A preview or an issued link is never a handout: the link can expire unused.
  // Its trace is best effort so that a log outage does not block reading.
  await recordDocumentAccess(trace, mode === 'link' ? 'download_link_issued' : 'preview_link_issued', {
    outcome: 'link_issued',
    linkExpiresAt: new Date(Date.now() + SIGNED_LINK_SECONDS * 1000).toISOString(),
  }).catch((auditError) => {
    console.error('[customer-document] access trace failed', { code: 'customer_document_access_trace_failed', documentId: document.id, error: auditError instanceof Error ? auditError.message : 'unknown' })
  })

  return NextResponse.redirect(signedUrlResponse.data.signedUrl)
}

// --- AVT-086: preview, issued link, verified download and handed-out copy ---

const SIGNED_LINK_SECONDS = 60
const STREAM_CHUNK_BYTES = 64 * 1024

type DocumentAccess = 'preview' | 'link' | 'verified' | 'handout'

/** Why a copy is handed out; stored as a code, never as free text. */
const HANDOUT_PURPOSES = ['customer_request', 'authority_request', 'dispute', 'grid_owner', 'current_supplier', 'internal_review'] as const
/** How the copy leaves the company. */
const HANDOUT_CHANNELS = ['email', 'postal', 'portal', 'in_person', 'secure_link'] as const

/** The customer and internal review are not third parties (owner decision D15). */
const FIRST_PARTY_PURPOSES: ReadonlySet<string> = new Set(['customer_request', 'internal_review'])
function isThirdPartyPurpose(purpose: string | null): boolean {
  return purpose !== null && !FIRST_PARTY_PURPOSES.has(purpose)
}

const POA_HANDOUT_REFUSAL: Record<Exclude<PowerOfAttorneyLifecycleStatus, 'valid'>, string> = {
  missing: 'Dokumentet saknar en giltig fullmakt för kunden.',
  awaiting_signature: 'Fullmakten är inte godkänd.',
  signed: 'Fullmakten gäller inte ännu.',
  expired: 'Fullmakten har gått ut.',
  revoked: 'Fullmakten är återkallad.',
  replaced: 'Fullmakten är ersatt.',
}

/**
 * Owner decision D15: a copy goes to a third party (grid owner, current
 * supplier, authority, dispute) only while the document's linked fullmakt is
 * valid now. Ended, expired, not yet valid, unapproved or missing refuses, and
 * the refusal is logged. The fullmakt is read in the document's own company and
 * customer only.
 */
async function refuseHandoutWithoutValidPoa(
  document: { company_id: string; customer_id: string | null; power_of_attorney_id?: string | null },
  trace: DocumentAccessTrace,
): Promise<Response | null> {
  let lifecycle: PowerOfAttorneyLifecycleStatus = 'missing'
  if (document.power_of_attorney_id && document.customer_id) {
    const { data, error } = await tenantSelect(document.company_id, 'powers_of_attorney',
      'id,company_id,customer_id,status,signed_at,accepted_at,valid_from,valid_to,valid_until,expires_at,revoked_at,legal_text_version_id,evidence_payload,fullmakt_snapshot')
      .eq('id', document.power_of_attorney_id).eq('customer_id', document.customer_id).maybeSingle()
    if (error) {
      return internalApiError({ context: 'customer-document-handout-poa', error, code: 'customer_document_handout_poa_unverified', message: 'Fullmakten kunde inte kontrolleras och dokumentet lämnas inte ut.' })
    }
    const poa = data as Record<string, unknown> | null
    if (poa && poa.company_id === document.company_id && poa.customer_id === document.customer_id) {
      lifecycle = derivePowerOfAttorneyLifecycleStatus(poa)
    }
  }
  if (lifecycle === 'valid') return null
  try {
    await recordDocumentAccess(trace, 'copy_handout_rejected', { outcome: 'power_of_attorney_not_valid', powerOfAttorneyId: document.power_of_attorney_id ?? null, powerOfAttorneyLifecycle: lifecycle })
  } catch (auditError) {
    console.error('[customer-document] access trace failed', { code: 'customer_document_access_trace_failed', documentId: trace.documentId, error: auditError instanceof Error ? auditError.message : 'unknown' })
  }
  return NextResponse.json({ error: `${POA_HANDOUT_REFUSAL[lifecycle]} En kopia lämnas inte ut till tredje part.`,
    code: 'customer_document_handout_poa_not_valid', powerOfAttorneyLifecycle: lifecycle }, { status: 409 })
}

type DocumentAccessRequest =
  | { ok: true; access: DocumentAccess; purpose: string | null; channel: string | null }
  | { ok: false; message: string }

function parseDocumentAccessRequest(params: URLSearchParams): DocumentAccessRequest {
  const raw = params.get('mode')
  const access: DocumentAccess = raw === 'download' ? 'link' : raw === 'verified' ? 'verified' : raw === 'handout' ? 'handout' : 'preview'
  if (access !== 'handout') return { ok: true, access, purpose: null, channel: null }
  const purpose = params.get('purpose')
  const channel = params.get('channel')
  if (!purpose || !(HANDOUT_PURPOSES as readonly string[]).includes(purpose) || !channel || !(HANDOUT_CHANNELS as readonly string[]).includes(channel)) {
    return { ok: false, message: 'Ange syfte och kanal för utlämnandet.' }
  }
  return { ok: true, access, purpose, channel }
}

type DocumentAccessTrace = {
  companyId: string
  documentId: string
  actorUserId: string
  access: DocumentAccess
  base: Record<string, unknown>
  mimeType: string
  fileName: string
  expectedSha256: string | null
}

function documentAccessTrace(input: {
  document: { id: string; company_id: string; customer_id: string | null; file_name: string | null; mime_type?: string | null; file_checksum?: string | null; status?: string | null; updated_at?: string | null }
  actorUserId: string
  request: Extract<DocumentAccessRequest, { ok: true }>
}): DocumentAccessTrace {
  const checksum = typeof input.document.file_checksum === 'string' ? input.document.file_checksum.trim().toLowerCase() : ''
  return {
    companyId: input.document.company_id,
    documentId: input.document.id,
    actorUserId: input.actorUserId,
    access: input.request.access,
    mimeType: input.document.mime_type || 'application/octet-stream',
    fileName: input.document.file_name || `dokument-${input.document.id}`,
    expectedSha256: /^[0-9a-f]{64}$/.test(checksum) ? checksum : null,
    // Minimal personal data: internal ids, codes and the file version only; no file name, path, IP or e-mail.
    base: {
      access: input.request.access,
      purpose: input.request.purpose,
      channel: input.request.channel,
      customerId: input.document.customer_id,
      fileSha256: /^[0-9a-f]{64}$/.test(checksum) ? checksum : null,
      documentVersion: input.document.updated_at ?? null,
      documentStatus: input.document.status ?? null,
      handedOut: false,
    },
  }
}

async function recordDocumentAccess(trace: DocumentAccessTrace, event: string, extra: Record<string, unknown>) {
  const { error } = await (tenantDb(trace.companyId).from('audit_logs').insert({
    actor_user_id: trace.actorUserId,
    entity_type: 'customer_authorization_document',
    entity_id: trace.documentId,
    action: `customer_document.${event}`,
    metadata: { ...trace.base, ...extra },
  }) as PromiseLike<{ error: unknown }>)
  if (error) throw error instanceof Error ? error : new Error('customer_document_access_trace_failed')
}

function attachmentDisposition(fileName: string) {
  const ascii = fileName.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '').trim() || 'dokument'
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

/**
 * Verified download / handed-out copy: the server reads the stored object,
 * proves it is the locked version (file_checksum) and streams it. Completion is
 * logged only after the last byte was handed to the response; a cancelled
 * stream is logged as aborted. The start is logged before any byte leaves
 * (fail closed).
 */
async function streamVerifiedDocument(input: { objectName: string; trace: DocumentAccessTrace }) {
  const { trace } = input
  const prefix = trace.access === 'handout' ? 'copy_handout' : 'verified_download'
  if (!trace.expectedSha256) {
    return jsonError('Dokumentet saknar låst kontrollsumma och kan inte verifieras.', 409)
  }
  const downloaded = await supabaseService.storage.from(CUSTOMER_DOCUMENT_BUCKET).download(input.objectName)
  if (downloaded.error || !downloaded.data) {
    return internalApiError({ context: 'customer-document-verified-read', error: downloaded.error ?? new Error('object_missing'), code: 'customer_document_read_failed', message: 'Dokumentet kunde inte hämtas.', status: 404 })
  }
  const bytes = new Uint8Array(await downloaded.data.arrayBuffer())
  const actualSha256 = createHash('sha256').update(bytes).digest('hex')
  try {
    if (actualSha256 !== trace.expectedSha256) {
      await recordDocumentAccess(trace, `${prefix}_rejected`, { outcome: 'checksum_mismatch', sizeBytes: bytes.byteLength })
      return jsonError('Filen stämmer inte med den låsta versionen och lämnas inte ut.', 409)
    }
    await recordDocumentAccess(trace, `${prefix}_started`, { outcome: 'started', sizeBytes: bytes.byteLength })
  } catch (auditError) {
    return internalApiError({ context: 'customer-document-access-trace', error: auditError, code: 'customer_document_access_trace_failed', message: 'Utlämnandet kunde inte loggas och avbröts.' })
  }

  let offset = 0
  let settled = false
  const settle = async (event: 'completed' | 'aborted') => {
    if (settled) return
    settled = true
    await recordDocumentAccess(trace, `${prefix}_${event}`, {
      outcome: event,
      sizeBytes: bytes.byteLength,
      bytesDelivered: offset,
      handedOut: event === 'completed' && trace.access === 'handout',
    }).catch((auditError) => {
      console.error('[customer-document] access trace failed', { code: 'customer_document_access_trace_failed', documentId: trace.documentId, event, error: auditError instanceof Error ? auditError.message : 'unknown' })
    })
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= bytes.byteLength) {
        // Every byte has been handed to the response; record before closing.
        await settle('completed')
        controller.close()
        return
      }
      const end = Math.min(offset + STREAM_CHUNK_BYTES, bytes.byteLength)
      controller.enqueue(bytes.slice(offset, end))
      offset = end
    },
    async cancel() {
      await settle('aborted')
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': trace.mimeType,
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': attachmentDisposition(trace.fileName),
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
      ETag: `"${actualSha256}"`,
    },
  })
}
