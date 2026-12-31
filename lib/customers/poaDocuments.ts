import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizedStorageObjectName } from '@/lib/tenant/storageObjectScope'
import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { renderFullmaktPdf } from '@/lib/email/fullmaktPdf'
import { poaMailEvidence, poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'
import { inspectPdfStructure } from '@/lib/documents/pdfStructure'
import { ensurePoaVerificationReference } from './poaEvidenceCompletion'

type Row = Record<string, unknown>
export type PoaDocumentScope = { companyId: string; customerId: string; powerOfAttorneyId: string }
const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
/** Den som skrev under för ett företag, fryst vid signeringen. Saknas för privatpersoner. */
function companySignerOf(snapshot: Row) {
  const signer = record(snapshot.company_signer), name = clean(signer.name)
  return name ? { name, role: clean(signer.role) ?? '', statement: clean(signer.statement) ?? '' } : null
}

/** Use the immutable producer's format, never whichever hash happens to match. */
function acceptedDocumentHash(bundle: Row, document: Row): string | null {
  if (!bundle.locked_at || document.module_key !== 'power_of_attorney' || typeof document.rendered_body !== 'string') return null
  const snapshot = record(bundle.rendered_snapshot), body = document.rendered_body
  if (snapshot.schema === 'gridex_legal_bundle_v5') {
    return typeof document.title === 'string' ? createHash('sha256').update(`${document.title}\n${body}`, 'utf8').digest('hex') : null
  }
  if (snapshot.schema === 'gridex_legal_bundle_v4') return createHash('sha256').update(body, 'utf8').digest('hex')
  // The earliest actual producer had no schema key. Its exact frozen legacy
  // references and document tuple distinguish it from an unknown/null format.
  if (Object.prototype.hasOwnProperty.call(snapshot, 'schema') || !bundle.legacy_legal_bundle_id
    || !document.legacy_legal_text_version_id || !Array.isArray(snapshot.documents)
    || snapshot.documents.some(item => !item || typeof item !== 'object' || Array.isArray(item)
      || typeof record(item).module_key !== 'string' || !record(item).module_key)) return null
  const matching = snapshot.documents.map(record).filter(item => item.module_key === document.module_key)
  if (matching.length !== 1 || matching[0].legacy_id !== document.legacy_legal_text_version_id
    || matching[0].body_sha256 !== document.content_sha256 || matching[0].title !== document.title) return null
  return createHash('sha256').update(body, 'utf8').digest('hex')
}
const BUCKET = 'customer-documents'
const evidenceFingerprint = poaMailEvidenceFingerprint

export function assertPoaDocumentPath(path: string, scope: PoaDocumentScope): void {
  const canonical = `companies/${scope.companyId}/customers/${scope.customerId}/`
  const legacy = `${scope.customerId}/`
  // normalizedStorageObjectName refuses percent escapes and dot segments that Storage/fetch would resolve later.
  if (normalizedStorageObjectName(path) === null || (!path.startsWith(canonical) && !path.startsWith(legacy))) {
    throw new Error('Fullmaktsdokumentets lagringsväg tillhör inte kunden och tenantens dokumentutrymme.')
  }
}

async function readPoa(scope: PoaDocumentScope): Promise<Row> {
  const { data, error } = await tenantSelect(scope.companyId, 'powers_of_attorney')
    .eq('customer_id', scope.customerId).eq('id', scope.powerOfAttorneyId).maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Fullmakten hittades inte.')
  return data as Row
}

function archiveOwner(path: string, scope: PoaDocumentScope): { customerId: string; sha256: string } | null {
  const match = path.match(/^companies\/([A-Za-z0-9_-]+)\/customers\/([A-Za-z0-9_-]+)\/powers-of-attorney\/([A-Za-z0-9_-]+)\/fullmakt-([a-f0-9]{64})\.pdf$/)
  return match && match[1] === scope.companyId && match[3] === scope.powerOfAttorneyId ? { customerId: match[2], sha256: match[4] } : null
}

/** Only an existing archive of this exact POA may follow a canonical merge.
 * Customer aliases alone never grant access to arbitrary former prefixes. */
async function verifiedMergedArchive(path: string, scope: PoaDocumentScope, poa: Row): Promise<{ sha256: string } | null> {
  const owner = archiveOwner(path, scope), archive = record(record(poa.metadata).document_archive)
  if (!owner || owner.customerId === scope.customerId || poa.id !== scope.powerOfAttorneyId || poa.company_id !== scope.companyId
    || poa.customer_id !== scope.customerId || archive.path !== path || archive.storage_bucket !== BUCKET
    || archive.sha256 !== owner.sha256 || archive.evidence_sha256 !== evidenceFingerprint(poa)) return null
  let customerId = owner.customerId
  const visited = new Set<string>()
  // query-loop-budget: bounded-canonical-merge-chain max=8
  for (let depth = 0; depth < 8; depth += 1) {
    if (visited.has(customerId)) return null
    visited.add(customerId)
    const customerResult = await tenantSelect(scope.companyId, 'customers', 'id,company_id,status,merge_status,merged_into_customer_id,merged_at,merged_by')
      .eq('id', customerId).maybeSingle()
    if (customerResult.error) throw customerResult.error
    const customer = customerResult.data as Row | null
    if (!customer || customer.company_id !== scope.companyId) return null
    if (customerId === scope.customerId) return customer.merged_into_customer_id == null ? { sha256: owner.sha256 } : null
    const next = clean(customer.merged_into_customer_id), actor = clean(customer.merged_by), mergedAt = clean(customer.merged_at)
    if (!next || next === customerId || customer.merge_status !== 'merged' || !['inactive', 'archived'].includes(String(customer.status))
      || !actor || !mergedAt || !Number.isFinite(Date.parse(mergedAt))) return null
    const eventResult = await tenantSelect(scope.companyId, 'customer_merge_events', 'id,company_id,primary_customer_id,merged_customer_id,moved_counts,source_snapshot,created_by,created_at')
      .eq('merged_customer_id', customerId).eq('primary_customer_id', next).eq('created_by', actor).limit(2)
    if (eventResult.error) throw eventResult.error
    const events = (eventResult.data ?? []) as Row[]
    const event = events[0], moved = record(event?.moved_counts).powers_of_attorney
    if (events.length !== 1 || record(event?.source_snapshot).id !== customerId || typeof moved !== 'number' || !Number.isInteger(moved) || moved < 1
      || typeof event.created_at !== 'string' || Date.parse(event.created_at) !== Date.parse(mergedAt)) return null
    customerId = next
  }
  return null
}

async function download(path: string, scope: PoaDocumentScope, verifiedPartnerOriginal = false, poa?: Row): Promise<Buffer> {
  let mergedArchive: { sha256: string } | null = null
  if (!(verifiedPartnerOriginal && path.startsWith(`partner-api/${scope.companyId}/`) && /^partner-api\/[^/]+\/[A-Za-z0-9_-]+\.pdf$/.test(path))) {
    try { assertPoaDocumentPath(path, scope) }
    catch (pathError) {
      mergedArchive = poa ? await verifiedMergedArchive(path, scope, poa) : null
      if (!mergedArchive) throw pathError
    }
  }
  const { data, error } = await supabaseService.storage.from(BUCKET).download(path)
  if (error || !data) throw error ?? new Error('Det sparade fullmaktsdokumentet kunde inte hämtas.')
  const bytes = Buffer.from(await data.arrayBuffer())
  if (!inspectPdfStructure(bytes).ok) throw new Error('Det sparade fullmaktsdokumentet är inte en läsbar PDF.')
  if (mergedArchive && createHash('sha256').update(bytes).digest('hex') !== mergedArchive.sha256) throw new Error('Det tidigare fullmaktsarkivets kontrollsumma kunde inte verifieras.')
  return bytes
}

export class PoaArchiveChecksumMismatchError extends Error {
  constructor() {
    super('Det befintliga fullmaktsarkivets kontrollsumma matchar inte originalet.')
  }
}

async function downloadVerifiedArchive(path: string, scope: PoaDocumentScope, sha256: string): Promise<Buffer> {
  const pdf = await download(path, scope)
  if (createHash('sha256').update(pdf).digest('hex') !== sha256) {
    throw new PoaArchiveChecksumMismatchError()
  }
  return pdf
}

/** Read only the original. Never regenerate, reserve or accept a customer-level fallback. */
export async function readConfirmationPoaPdf(scope: PoaDocumentScope, path: string, hash: string): Promise<Buffer> {
  const expected = `companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/fullmakt-${hash}.pdf`
  if (path !== expected || !/^[a-f0-9]{64}$/.test(hash) || !Object.values(scope).every(x => /^[A-Za-z0-9_-]+$/.test(x))) {
    throw new Error('confirmation_poa_archive_invalid')
  }
  return downloadVerifiedArchive(path, scope, hash)
}

// A lost pointer is not a first capture. Rebuilding from current company or
// site data would replace the record of what was originally archived.
function assertArchivePointer(path: string | null, archive: Row) {
  if (!path && (clean(archive.path) || clean(archive.sha256))) {
    throw new Error('Fullmaktens tidigare arkivkoppling saknas. Kontrollera originalet före fortsatt hantering.')
  }
}

// No overwrite: a signed/uploaded original and its bytes survive later edits
// to the customer, tenant profile or email templates. New consent gets a new POA.
// loadedPath: pdf is already the checked original at that path, so it is not read again.
export async function savePoaPdfArchive(scope: PoaDocumentScope, pdf: Buffer, expectedEvidenceFingerprint: string, loadedPath?: string) {
  const poa = await readPoa(scope)
  if (evidenceFingerprint(poa) !== expectedEvidenceFingerprint) throw new Error('Fullmaktens underlag ändrades under PDF-genereringen. Läs om underlaget.')
  const previousPath = clean(poa.document_path)
  const previousArchive = record(record(poa.metadata).document_archive)
  assertArchivePointer(previousPath, previousArchive)
  const archivePrefix = `companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/`
  const previousSha256 = clean(previousArchive.sha256)
  const isArchived = previousPath?.startsWith(archivePrefix) && Boolean(previousSha256)
  const priorOwner = previousPath ? archiveOwner(previousPath, scope) : null
  const movedArchive = Boolean(priorOwner && priorOwner.customerId !== scope.customerId && previousArchive.path === previousPath && previousArchive.sha256 === priorOwner.sha256)
  const originalUpload = Boolean(previousPath && !isArchived && !movedArchive)
  if (previousPath && !isArchived && previousPath !== loadedPath) pdf = await download(previousPath, scope, poa.source === 'partner_api', poa)
  const sha256 = createHash('sha256').update(pdf).digest('hex')
  if (isArchived && previousPath && previousSha256 &&
      (previousSha256 === sha256 || previousArchive.original_upload || previousArchive.evidence_sha256 === expectedEvidenceFingerprint)) {
    return { path: previousPath, pdf: await downloadVerifiedArchive(previousPath, scope, previousSha256) }
  }
  if (!inspectPdfStructure(pdf).ok) throw new Error('Fullmakten kunde inte arkiveras som en läsbar PDF.')
  for (const value of Object.values(scope)) if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Ogiltig dokumentkoppling.')
  const path = `companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/fullmakt-${sha256}.pdf`
  // Reserve the first document before object storage and the row can diverge.
  // Never publish the reservation as a completed archive.
  let version = poa.updated_at
  const metadata = { ...record(poa.metadata) }
  const pending = record(metadata.pending_pdf_archive)
  let original = pdf
  let archivePath = path
  const previousPaths = Array.isArray(previousArchive.previous_paths) ? [...previousArchive.previous_paths] : []
  if (!previousPath && metadata.pending_pdf_archive != null) {
    const digest = clean(pending.sha256)
    if (!digest || !/^[a-f0-9]{64}$/.test(digest) || typeof pending.evidence_sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(pending.evidence_sha256)) {
      throw new Error('Fullmaktens påbörjade arkivering behöver granskas.')
    }
    if (digest !== sha256) {
      const firstPath = archivePrefix + 'fullmakt-' + digest + '.pdf'
      const first = await downloadVerifiedArchive(firstPath, scope, digest)
      if (pending.evidence_sha256 === expectedEvidenceFingerprint) {
        archivePath = firstPath
        original = first
      } else {
        // A later evidence completion creates a revision, never discard the first upload.
        previousPaths.push(firstPath)
      }
    }
  } else if (!previousPath) {
    let claim = tenantUpdate(scope.companyId, 'powers_of_attorney', {
      metadata: { ...metadata, pending_pdf_archive: { sha256, evidence_sha256: expectedEvidenceFingerprint } },
      updated_at: new Date().toISOString(),
    }).eq('customer_id', scope.customerId).eq('id', scope.powerOfAttorneyId).is('document_path', null)
    claim = version ? claim.eq('updated_at', String(version)) : claim.is('updated_at', null)
    const reserved = await claim.select('updated_at').maybeSingle()
    if (reserved.error) throw reserved.error
    if (!reserved.data?.updated_at) throw new Error('Fullmakten ändrades samtidigt. Läs om underlaget före arkivering.')
    version = reserved.data.updated_at
  }
  if (archivePath === path) {
    const result = await supabaseService.storage.from(BUCKET).upload(path, pdf, { contentType: 'application/pdf', upsert: false })
    if (result.error) {
      if (String((result.error as { statusCode?: unknown }).statusCode) !== '409') throw result.error
      original = await downloadVerifiedArchive(path, scope, sha256)
    }
  }
  delete metadata.pending_pdf_archive
  const archive = { storage_bucket: BUCKET, path: archivePath, sha256: createHash('sha256').update(original).digest('hex'),
    saved_at: new Date().toISOString(), verification_number: poaMailEvidence(poa).verificationReference,
    evidence_sha256: evidenceFingerprint(poa),
    ...(originalUpload ? { source_path: previousPath, original_upload: true } :
      previousArchive.original_upload ? { source_path: previousArchive.source_path, original_upload: true } : {}),
    previous_paths: [...previousPaths, ...(previousPath && previousPath !== archivePath ? [previousPath] : [])],
  }
  let update = tenantUpdate(scope.companyId, 'powers_of_attorney', { document_path: archivePath,
    metadata: { ...metadata, document_archive: archive }, updated_at: new Date().toISOString() })
    .eq('customer_id', scope.customerId).eq('id', scope.powerOfAttorneyId)
  update = previousPath ? update.eq('document_path', previousPath) : update.is('document_path', null)
  update = version ? update.eq('updated_at', String(version)) : update.is('updated_at', null)
  const saved = await update.select('id').maybeSingle()
  if (saved.error) throw saved.error
  if (!saved.data) {
    const current = await readPoa(scope)
    const currentPath = clean(current.document_path)
    if (!currentPath || currentPath !== archivePath || evidenceFingerprint(current) !== evidenceFingerprint(poa)) {
      throw new Error('Fullmakten ändrades samtidigt. Läs om underlaget före arkivering eller utskick.')
    }
    return { path: currentPath, pdf: await downloadVerifiedArchive(currentPath, scope, archive.sha256) }
  }
  return { path: archivePath, pdf: original }
}

/** Sant när en godkänd fullmakt saknar en PDF som stämmer med dagens underlag. */
export function poaPdfNeedsArchive(poa: Row): boolean {
  const path = clean(poa.document_path), archive = record(record(poa.metadata).document_archive)
  if (!path || !/\.pdf$/i.test(path)) return true
  return Boolean(clean(archive.sha256)) && archive.original_upload !== true && archive.evidence_sha256 !== evidenceFingerprint(poa)
}

/** Vilka fullmakter på sidan som saknar en aktuell PDF. Klienten är den inloggades, så bolagsgränsen gäller. */
export async function poaIdsNeedingPdf(client: Pick<SupabaseClient, 'from'>, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const result = await client.from('powers_of_attorney').select('id,reference,document_path,metadata,evidence_payload,fullmakt_snapshot,signed_scope_snapshot,scope_summary,scope,accepted_at,signed_at,signer_name,signer_identity_number,method').in('id', ids)
  if (result.error) throw result.error
  return new Set(((result.data ?? []) as Row[]).filter(poaPdfNeedsArchive).map((row) => String(row.id)))
}

/** Läser bara den sparade filen. Skapar, kompletterar och skriver ingenting. */
export async function readStoredPoaPdf(scope: PoaDocumentScope): Promise<Buffer | null> {
  const poa = await readPoa(scope)
  if (poaPdfNeedsArchive(poa)) return null
  const path = clean(poa.document_path)!, sha256 = clean(record(record(poa.metadata).document_archive).sha256)
  const ownArchive = path.startsWith(`companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/`)
  return ownArchive && sha256 ? downloadVerifiedArchive(path, scope, sha256) : download(path, scope, poa.source === 'partner_api', poa)
}

export async function ensurePoaPdfArchive(scope: PoaDocumentScope) {
  const poa = await ensurePoaVerificationReference(scope)
  const previousPath = clean(poa.document_path)
  const archive = record(record(poa.metadata).document_archive)
  if (previousPath && /\.pdf$/i.test(previousPath)) {
    const sha256 = clean(archive.sha256)
    const ownArchive = previousPath.startsWith(`companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/`)
    if (!ownArchive || !sha256) return savePoaPdfArchive(scope, await download(previousPath, scope, poa.source === 'partner_api', poa), evidenceFingerprint(poa), previousPath)
    if (archive.original_upload || archive.evidence_sha256 === evidenceFingerprint(poa)) {
      return { path: previousPath, pdf: await downloadVerifiedArchive(previousPath, scope, sha256) }
    }
  }
  // pending_verification holds the customer's captured acceptance; its PDF is
  // the evidence the manual verification reviews. Status still gates any use.
  if (!['signed', 'pending_verification', 'active', 'accepted', 'completed', 'expired', 'revoked', 'replaced', 'superseded'].includes(String(poa.status))) {
    throw new Error('Fullmakten har ännu inget registrerat godkännande att skapa PDF från.')
  }
  let proof = poaMailEvidence(poa)
  if (!proof.legalText) {
    // Old portal captures kept immutable document IDs/hashes rather than a
    // rendered body. Resolve that exact acceptance, never today's legal text.
    const snapshot = record(poa.fullmakt_snapshot), evidence = record(poa.evidence_payload)
    const bundleId = clean(snapshot.legal_bundle_version_id) ?? clean(evidence.legal_bundle_version_id)
    const documentId = clean(snapshot.legal_bundle_version_document_id) ?? clean(evidence.legal_bundle_version_document_id)
    const hash = clean(snapshot.document_hash) ?? clean(evidence.legal_document_sha256)
    if (bundleId && documentId && hash) {
      const bundle = await tenantSelect(scope.companyId, 'legal_bundle_versions', 'id,rendered_snapshot,legacy_legal_bundle_id,locked_at').eq('id', bundleId).maybeSingle()
      if (bundle.error) throw bundle.error
      if (!bundle.data) throw new Error('Det godkända juridikpaketet tillhör inte fullmaktens tenant.')
      // Documents have no company_id; the exact parent bundle was tenant-verified above.
      const document = await tenantDb(scope.companyId).unscoped().from('legal_bundle_version_documents').select('id,title,template_version,rendered_body,content_sha256,module_key,legacy_legal_text_version_id')
        .eq('id', documentId).eq('legal_bundle_version_id', bundleId).eq('content_sha256', hash).maybeSingle()
      if (document.error) throw document.error
      const body = document.data?.rendered_body
      if (!document.data || typeof body !== 'string' || acceptedDocumentHash(record(bundle.data), record(document.data)) !== hash.toLowerCase()) throw new Error('Den godkända fullmaktstextens dokumentformat eller kontrollsumma kunde inte verifieras.')
      proof = { ...proof, legalText: body, legalTextTitle: document.data.title, legalTextVersion: document.data.template_version }
    }
  }
  if (!proof.legalText) throw new Error('Fullmakten saknar den sparade godkända texten. Komplettera originalunderlaget före PDF-generering.')
  assertArchivePointer(previousPath, archive)
  const siteId = clean(poa.customer_site_id) ?? clean(poa.site_id)
  const [customerResult, companyResult, siteResult] = await Promise.all([
    tenantSelect(scope.companyId, 'customers').eq('id', scope.customerId).maybeSingle(),
    // companies identifies the tenant by its own id, not a company_id column.
    tenantDb(scope.companyId).unscoped().from('companies').select('*').eq('id', scope.companyId).maybeSingle(),
    siteId ? tenantSelect(scope.companyId, 'customer_sites').eq('customer_id', scope.customerId).eq('id', siteId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  for (const result of [customerResult, companyResult, siteResult]) if (result.error) throw result.error
  if (!customerResult.data || !companyResult.data || (siteId && !siteResult.data)) throw new Error('Fullmaktens kund-, tenant- eller anläggningskoppling kunde inte verifieras.')
  const customer = customerResult.data as Row, company = companyResult.data as Row, site = record(siteResult.data)
  const snapshot = record(poa.fullmakt_snapshot), frozen = record(snapshot.customer)
  // Bolag och anläggning som de såg ut vid signeringen. Äldre fullmakter saknar dem och använder nuvarande uppgifter.
  const frozenCompany = record(snapshot.representative), signedSite = snapshot.site ? record(snapshot.site) : site
  const pdf = renderFullmaktPdf({
    powerOfAttorneyId: scope.powerOfAttorneyId, reference: proof.reference,
    customerName: clean(frozen.name) ?? clean(customer.company_name) ?? clean(customer.full_name),
    customerIdentity: clean(frozen.identity) ?? clean(customer.org_number) ?? clean(customer.personal_number),
    siteAddress: clean(signedSite.street), sitePostalCode: clean(signedSite.postal_code), siteCity: clean(signedSite.city),
    facilityId: clean(signedSite.facility_id), validFrom: clean(poa.valid_from), validTo: clean(poa.valid_to) ?? clean(poa.valid_until),
    representativeName: clean(frozenCompany.name) ?? clean(company.legal_name) ?? clean(company.name), representativeOrganizationNumber: clean(frozenCompany.organization_number) ?? clean(company.org_number),
    legalTextTitle: proof.legalTextTitle, legalTextVersion: proof.legalTextVersion, legalTextVersionId: clean(poa.legal_text_version_id),
    legalText: proof.legalText, signedScopes: proof.signedScopes, verificationReference: proof.verificationReference,
    signerIpAddress: proof.signerIpAddress, bankidVerified: proof.bankidVerified, bankidReference: proof.bankidReference,
    acceptedAt: clean(poa.accepted_at) ?? clean(poa.signed_at), signerName: clean(poa.signer_name), companySigner: companySignerOf(snapshot),
    signerIdentityNumber: clean(poa.signer_identity_number), method: clean(poa.method), source: clean(poa.source),
  })
  return savePoaPdfArchive(scope, pdf, evidenceFingerprint(poa))
}
