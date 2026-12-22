import { normalizedStorageObjectName } from '@/lib/tenant/storageObjectScope'
import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { FULLMAKT_PDF_LAYOUTS, renderFullmaktPdf, type FullmaktPdfInput, type FullmaktPdfLayout, type FullmaktPdfProvenance } from '@/lib/email/fullmaktPdf'
import { poaAcceptanceParties, poaApprovedValidity, poaPrintedValidity, poaPrintedValidityText, poaSignedRepresentative, poaEvidenceBinding, poaEvidenceFingerprintMatches, poaEvidenceFingerprintV2,
  poaMailEvidence, poaMailEvidenceFingerprint } from '@/lib/email/poaMailEvidence'
import { inspectPdfStructure } from '@/lib/documents/pdfStructure'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { agreementPoaSource } from './agreementPoaSource'
import { ensurePoaVerificationReference } from './poaEvidenceCompletion'

type Row = Record<string, unknown>
export type PoaDocumentScope = { companyId: string; customerId: string; powerOfAttorneyId: string }
const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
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

// A lost pointer is not a first capture. Rebuilding from current company or
// site data would replace the record of what was originally archived.
function assertArchivePointer(path: string | null, archive: Row) {
  if (!path && (clean(archive.path) || clean(archive.sha256))) {
    throw new Error('Fullmaktens tidigare arkivkoppling saknas. Kontrollera originalet före fortsatt hantering.')
  }
}

/** One archived original of a fullmakt. Every original, the first upload and a
 * later supplement alike, is kept as its own version with its own checksum. */
export type PoaArchiveVersion = {
  version: number
  path: string
  sha256: string
  saved_at: string | null
  original_upload: boolean
  source_path: string | null
  evidence_sha256: string | null
  evidence_fingerprint_version: number | null
}

function versionEntry(value: unknown): Omit<PoaArchiveVersion, 'version'> | null {
  const row = record(value), path = clean(row.path), sha256 = clean(row.sha256)
  if (!path || !sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return null
  return { path, sha256, saved_at: clean(row.saved_at), original_upload: row.original_upload === true, source_path: clean(row.source_path),
    evidence_sha256: clean(row.evidence_sha256), evidence_fingerprint_version: typeof row.evidence_fingerprint_version === 'number' ? row.evidence_fingerprint_version : null }
}

/** The versions an archive record names; a record from before versions lists its own archive as version 1. */
export function poaArchiveVersions(archive: unknown): PoaArchiveVersion[] {
  const record_ = record(archive)
  const entries = Array.isArray(record_.versions) ? record_.versions.map(versionEntry) : [versionEntry(record_)]
  return entries.filter((entry): entry is Omit<PoaArchiveVersion, 'version'> => Boolean(entry))
    .map((entry, index) => ({ ...entry, version: index + 1 }))
}

function nextPoaArchiveVersions(previousArchive: Row, current: Omit<PoaArchiveVersion, 'version'>): PoaArchiveVersion[] {
  // The same bytes at the same path are the same version, never a new one.
  const prior = poaArchiveVersions(previousArchive).filter((entry) => !(entry.path === current.path && entry.sha256 === current.sha256))
  return [...prior, current].map((entry, index) => ({ ...entry, version: index + 1 }))
}

/** Which parts of a generated PDF came from evidence frozen at acceptance. */
export type PoaArchiveIdentity = { source: 'acceptance_parties' | 'legacy_capture'; unfrozen: string[] }

// No overwrite: a signed/uploaded original and its bytes survive later edits
// to the customer, tenant profile or email templates. New consent gets a new POA.
export async function savePoaPdfArchive(scope: PoaDocumentScope, pdf: Buffer, expectedEvidenceFingerprint: string,
  options: { identity?: PoaArchiveIdentity } = {}) {
  const poa = await readPoa(scope)
  if (evidenceFingerprint(poa) !== expectedEvidenceFingerprint) throw new Error('Fullmaktens underlag ändrades under PDF-genereringen. Läs om underlaget.')
  // New archives and reservations bind the versioned V2 record; historic V1 hashes are never rewritten.
  const binding = poaEvidenceBinding(poa)
  const previousPath = clean(poa.document_path)
  const previousArchive = record(record(poa.metadata).document_archive)
  assertArchivePointer(previousPath, previousArchive)
  const archivePrefix = `companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/`
  const previousSha256 = clean(previousArchive.sha256)
  const isArchived = previousPath?.startsWith(archivePrefix) && Boolean(previousSha256)
  const priorOwner = previousPath ? archiveOwner(previousPath, scope) : null
  const movedArchive = Boolean(priorOwner && priorOwner.customerId !== scope.customerId && previousArchive.path === previousPath && previousArchive.sha256 === priorOwner.sha256)
  const originalUpload = Boolean(previousPath && !isArchived && !movedArchive)
  if (previousPath && !isArchived) pdf = await download(previousPath, scope, poa.source === 'partner_api', poa)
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
      // A reservation made before V2 carries an unversioned V1 hash.
      if (poaEvidenceFingerprintMatches(poa, { sha256: pending.evidence_sha256, version: pending.evidence_fingerprint_version })) {
        archivePath = firstPath
        original = first
      } else {
        // A later evidence completion creates a revision, never discard the first upload.
        previousPaths.push(firstPath)
      }
    }
  } else if (!previousPath) {
    let claim = tenantUpdate(scope.companyId, 'powers_of_attorney', {
      metadata: { ...metadata, pending_pdf_archive: { sha256, evidence_sha256: binding.sha256, evidence_fingerprint_version: binding.version } },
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
  const archiveSha256 = createHash('sha256').update(original).digest('hex'), savedAt = new Date().toISOString()
  const provenance = originalUpload ? { source_path: previousPath, original_upload: true as const } :
    previousArchive.original_upload ? { source_path: previousArchive.source_path, original_upload: true as const } : {}
  // AVT-069: an archived original that a later upload (a supplement) replaces
  // stays its own version: its path is kept and the version list names it.
  const replacedArchivePath = clean(previousArchive.path) && previousArchive.path !== archivePath ? String(previousArchive.path) : null
  const archive = { storage_bucket: BUCKET, path: archivePath, sha256: archiveSha256,
    saved_at: savedAt, verification_number: poaMailEvidence(poa).verificationReference,
    evidence_sha256: binding.sha256, evidence_fingerprint_version: binding.version, evidence_customer_id: binding.customerId,
    // A copied original keeps the provenance recorded when it was generated.
    ...(options.identity ? { acceptance_identity: options.identity }
      : !originalUpload && previousArchive.acceptance_identity ? { acceptance_identity: previousArchive.acceptance_identity } : {}),
    ...provenance,
    previous_paths: Array.from(new Set([...previousPaths.map(String), ...(replacedArchivePath ? [replacedArchivePath] : []),
      ...(previousPath && previousPath !== archivePath ? [previousPath] : [])])),
    versions: nextPoaArchiveVersions(previousArchive, { path: archivePath, sha256: archiveSha256, saved_at: savedAt,
      original_upload: originalUpload || previousArchive.original_upload === true, source_path: clean(record(provenance).source_path),
      evidence_sha256: binding.sha256, evidence_fingerprint_version: binding.version }),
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
    if (!currentPath || currentPath !== archivePath || poaEvidenceFingerprintV2(current) !== binding.sha256) {
      throw new Error('Fullmakten ändrades samtidigt. Läs om underlaget före arkivering eller utskick.')
    }
    return { path: currentPath, pdf: await downloadVerifiedArchive(currentPath, scope, archive.sha256) }
  }
  return { path: archivePath, pdf: original }
}

/** The parties at acceptance cannot be established from frozen evidence. No
 * PDF is generated and the POA must not be used externally until resolved. */
export class PoaAcceptanceIdentityUncertainError extends Error {
  readonly code = 'poa_acceptance_identity_uncertain'
  constructor(readonly uncertain: string[]) {
    super(`Fullmaktens ${uncertain.join(', ')} vid godkännandet kan inte fastställas ur det frysta underlaget. `
      + 'Ingen PDF skapas och fullmakten får inte användas externt förrän uppgifterna är utredda.')
    this.name = 'PoaAcceptanceIdentityUncertainError'
  }
}

type PoaPdfParties = Pick<FullmaktPdfInput, 'customerName' | 'customerIdentity' | 'siteAddress' | 'sitePostalCode' | 'siteCity'
  | 'facilityId' | 'meteringPointId' | 'facilityReference' | 'representativeName' | 'representativeOrganizationNumber'
  | 'executorName' | 'executorOrganizationNumber' | 'validFrom' | 'validTo' | 'validToRule' | 'validityText'>
  & { provenance: Record<'holder' | 'customer' | 'facility' | 'validity', FullmaktPdfProvenance> }

/** Render only from the database freeze at acceptance and the signing snapshot. */
function frozenPoaParties(poa: Row, frozen: Row): PoaPdfParties {
  const holder = record(frozen.holder), executor = record(frozen.executor), customer = record(frozen.customer)
  const facility = record(frozen.facility), meter = record(frozen.metering_point), signed = record(record(poa.fullmakt_snapshot).customer)
  const customerName = clean(signed.name) ?? clean(customer.name)
  const siteId = clean(poa.customer_site_id) ?? clean(poa.site_id), meterId = clean(poa.metering_point_id)
  const uncertain = [
    ...(!clean(holder.name) || !clean(holder.organization_number) ? ['fullmaktshavare'] : []),
    ...(!customerName ? ['kund'] : []),
    // The POA now points at another facility, or its facility was not found when frozen.
    ...(clean(facility.site_id) !== siteId || clean(meter.id) !== meterId || (siteId && facility.found !== true) || (meterId && meter.found !== true) ? ['anläggning'] : []),
  ]
  if (uncertain.length) throw new PoaAcceptanceIdentityUncertainError(uncertain)
  const validity = poaPrintedValidity(poa)
  return {
    customerName, customerIdentity: clean(signed.identity) ?? clean(customer.identity),
    siteAddress: clean(facility.street), sitePostalCode: clean(facility.postal_code), siteCity: clean(facility.city),
    facilityId: clean(facility.facility_id) ?? clean(meter.site_facility_id), meteringPointId: clean(meter.metering_point_id), facilityReference: siteId ?? meterId,
    representativeName: clean(holder.name), representativeOrganizationNumber: clean(holder.organization_number),
    executorName: clean(executor.name), executorOrganizationNumber: clean(executor.organization_number),
    validFrom: validity.validFrom, validTo: validity.validTo, validToRule: validity.validToRule, validityText: poaPrintedValidityText(poa),
    provenance: { holder: 'acceptance', customer: 'acceptance', facility: 'acceptance', validity: 'acceptance' },
  }
}

/** Captures made before the acceptance freeze. Frozen sources win (the accepted
 * legal bundle's tenant profile, the signing snapshot); anything else is read
 * now and marked as registry data in the PDF and the archive record. */
async function legacyPoaParties(poa: Row, scope: PoaDocumentScope): Promise<PoaPdfParties> {
  const snapshot = record(poa.fullmakt_snapshot)
  const siteId = clean(poa.customer_site_id) ?? clean(poa.site_id), meterId = clean(poa.metering_point_id)
  const bundleId = clean(snapshot.legal_bundle_version_id) ?? clean(record(snapshot.public_offer).legal_bundle_version_id)
    ?? clean(record(poa.evidence_payload).legal_bundle_version_id)
  const none = Promise.resolve({ data: null, error: null })
  const [customerResult, companyResult, siteResult, meterResult, bundleResult] = await Promise.all([
    tenantSelect(scope.companyId, 'customers').eq('id', scope.customerId).maybeSingle(),
    // companies identifies the tenant by its own id, not a company_id column.
    tenantDb(scope.companyId).unscoped().from('companies').select('*').eq('id', scope.companyId).maybeSingle(),
    siteId ? tenantSelect(scope.companyId, 'customer_sites').eq('customer_id', scope.customerId).eq('id', siteId).maybeSingle() : none,
    meterId ? tenantSelect(scope.companyId, 'metering_points', 'id,metering_point_id,meter_point_id,ediel_metering_point_id,site_facility_id').eq('id', meterId).maybeSingle() : none,
    bundleId ? tenantSelect(scope.companyId, 'legal_bundle_versions', 'id,tenant_legal_profile_snapshot').eq('id', bundleId).maybeSingle() : none,
  ])
  for (const result of [customerResult, companyResult, siteResult, meterResult, bundleResult]) if (result.error) throw result.error
  if (!customerResult.data || !companyResult.data || (siteId && !siteResult.data)) throw new Error('Fullmaktens kund-, tenant- eller anläggningskoppling kunde inte verifieras.')
  const customer = customerResult.data as Row, company = companyResult.data as Row, site = record(siteResult.data), meter = record(meterResult.data)
  // A workspace acts for its legal company: the legal company holds the authority.
  let owner = company
  const ownerId = clean(company.legal_company_id)
  if (ownerId) {
    const ownerResult = await tenantDb(scope.companyId).unscoped().from('companies').select('*').eq('id', ownerId)
      .eq('normalized_org_number', String(company.normalized_org_number ?? '')).is('legal_company_id', null).maybeSingle()
    if (ownerResult.error) throw ownerResult.error
    if (!ownerResult.data) throw new Error('Arbetsytans juridiska bolag kunde inte verifieras för fullmakten.')
    owner = ownerResult.data as Row
  }
  const profile = record(record(bundleResult.data).tenant_legal_profile_snapshot)
  const bundleHolder = clean(profile.legal_name) && clean(profile.organization_number)
  const signed = record(snapshot.customer)
  const validity = poaPrintedValidity(poa), approved = poaApprovedValidity(poa)
  return {
    customerName: clean(signed.name) ?? clean(customer.company_name) ?? clean(customer.full_name),
    customerIdentity: clean(signed.identity) ?? clean(customer.org_number) ?? clean(customer.personal_number),
    siteAddress: clean(site.street), sitePostalCode: clean(site.postal_code), siteCity: clean(site.city),
    facilityId: clean(site.facility_id) ?? clean(meter.site_facility_id),
    meteringPointId: clean(meter.metering_point_id) ?? clean(meter.meter_point_id) ?? clean(meter.ediel_metering_point_id),
    facilityReference: siteId ?? meterId,
    representativeName: bundleHolder ? clean(profile.legal_name) : clean(owner.legal_name) ?? clean(owner.name),
    representativeOrganizationNumber: bundleHolder ? clean(profile.organization_number) : clean(owner.org_number) ?? clean(owner.organization_number),
    executorName: !bundleHolder && ownerId ? clean(company.name) : null,
    executorOrganizationNumber: null,
    validFrom: validity.validFrom, validTo: validity.validTo, validToRule: validity.validToRule, validityText: poaPrintedValidityText(poa),
    provenance: { holder: bundleHolder ? 'acceptance' : 'registry', customer: clean(signed.name) ? 'acceptance' : 'registry',
      facility: siteId || meterId ? 'registry' : 'acceptance', validity: approved.frozen ? 'acceptance' : 'registry' },
  }
}

export async function ensurePoaPdfArchive(scope: PoaDocumentScope) {
  const poa = await ensurePoaVerificationReference(scope)
  const previousPath = clean(poa.document_path)
  const archive = record(record(poa.metadata).document_archive)
  if (previousPath && /\.pdf$/i.test(previousPath)) {
    const sha256 = clean(archive.sha256)
    const ownArchive = previousPath.startsWith(`companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/`)
    if (!ownArchive || !sha256) return savePoaPdfArchive(scope, await download(previousPath, scope, poa.source === 'partner_api', poa), evidenceFingerprint(poa))
    if (archive.original_upload || archive.evidence_sha256 === evidenceFingerprint(poa)) {
      return { path: previousPath, pdf: await downloadVerifiedArchive(previousPath, scope, sha256) }
    }
  }
  const rendered = await renderPoaPdf(scope, poa, () => assertArchivePointer(previousPath, archive))
  return savePoaPdfArchive(scope, rendered.pdf, evidenceFingerprint(poa), { identity: rendered.identity })
}

/** The document the current approval record renders to. Reads only; writes
 * nothing. `beforeParties` runs once the approved text is established. */
async function renderPoaPdf(scope: PoaDocumentScope, poa: Row, beforeParties?: () => void,
  layouts: readonly FullmaktPdfLayout[] = [4]): Promise<{ pdf: Buffer; identity: PoaArchiveIdentity; layouts: Buffer[] }> {
  // pending_verification holds the customer's captured acceptance; its PDF is
  // the evidence the manual verification reviews. Status still gates any use.
  if (!['signed', 'pending_verification', 'active', 'accepted', 'completed', 'expired', 'revoked', 'replaced', 'superseded'].includes(String(poa.status))) {
    throw new Error('Fullmakten har ännu inget registrerat godkännande att skapa PDF från.')
  }
  let proof = poaMailEvidence(poa)
  // The text of a fullmakt in a signed agreement is in the agreement; its document is a certificate.
  const agreement = agreementPoaSource(poa)
  if (!proof.legalText && !agreement) {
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
  if (!proof.legalText && !agreement) throw new Error('Fullmakten saknar den sparade godkända texten. Komplettera originalunderlaget före PDF-generering.')
  beforeParties?.()
  // Parties, facility and validity come from the evidence frozen at acceptance.
  // A capture with that freeze never reads today's company or site registry.
  const frozen = poaAcceptanceParties(poa)
  const { provenance, ...parties } = frozen ? frozenPoaParties(poa, frozen) : await legacyPoaParties(poa, scope)
  const representative = poaSignedRepresentative(poa)
  const input: FullmaktPdfInput = {
    powerOfAttorneyId: scope.powerOfAttorneyId, reference: proof.reference, ...parties, provenance,
    legalTextTitle: proof.legalTextTitle, legalTextVersion: proof.legalTextVersion, legalTextVersionId: clean(poa.legal_text_version_id),
    legalText: proof.legalText, signedScopes: proof.signedScopes, verificationReference: proof.verificationReference,
    signerIpAddress: proof.signerIpAddress, bankidVerified: proof.bankidVerified, bankidReference: proof.bankidReference,
    acceptedAt: clean(poa.accepted_at) ?? clean(poa.signed_at), signerName: clean(poa.signer_name),
    signerIdentityNumber: clean(poa.signer_identity_number), method: clean(poa.method), source: clean(poa.source),
    signerRoleLabel: representative?.roleLabel ?? null, signerSignsFor: representative?.signsFor ?? null,
    signerSignsForOrganizationNumber: representative?.signsForOrganizationNumber ?? null, agreement,
  }
  // No I/O in the loop: one render per requested layout (at most four).
  const rendered: Buffer[] = []
  for (const layout of layouts) rendered.push(await renderFullmaktPdf({ ...input, layout }))
  const unfrozen = Object.entries(provenance).filter(([, value]) => value === 'registry').map(([key]) => key).sort()
  return { pdf: rendered[0], identity: { source: frozen ? 'acceptance_parties' : 'legacy_capture', unfrozen }, layouts: rendered }
}

export type PoaOriginalRead =
  | { status: 'verified'; archived: true; path: string; sha256: string; pdf: Buffer; evidence: 'current' | 'changed_since_archive' }
  | { status: 'original_upload'; archived: false; path: string; sha256: string; pdf: Buffer }
  | { status: 'missing'; reason: 'not_archived' | 'stored_object_missing' }
  | { status: 'integrity_failed'; reason: 'archive_pointer_missing' | 'archive_record_mismatch' | 'checksum_mismatch' | 'unreadable_pdf' | 'foreign_path' }

/** Storage read only. A missing object is null; any other storage error is thrown. */
async function readStoredObject(path: string): Promise<Buffer | null> {
  const { data, error } = await supabaseService.storage.from(BUCKET).download(path)
  if (error) {
    const status = String((error as { statusCode?: unknown; status?: unknown }).statusCode ?? (error as { status?: unknown }).status ?? '')
    if (['400', '404'].includes(status) || /not.?found/i.test(String((error as { message?: unknown }).message ?? ''))) return null
    throw error
  }
  return data ? Buffer.from(await data.arrayBuffer()) : null
}

/** View the original: no evidence completion, rendering, upload, reservation or
 * archive write. A missing original is reported as missing, never created. */
export async function readPoaOriginal(scope: PoaDocumentScope): Promise<PoaOriginalRead> {
  const poa = await readPoa(scope)
  const path = clean(poa.document_path)
  const archive = record(record(poa.metadata).document_archive)
  if (!path) return clean(archive.path) || clean(archive.sha256)
    ? { status: 'integrity_failed', reason: 'archive_pointer_missing' } : { status: 'missing', reason: 'not_archived' }
  const ownPrefix = `companies/${scope.companyId}/customers/${scope.customerId}/powers-of-attorney/${scope.powerOfAttorneyId}/`
  const owner = archiveOwner(path, scope)
  if (path.startsWith(ownPrefix) || owner) {
    const sha256 = clean(archive.sha256)
    if (!owner || !sha256 || owner.sha256 !== sha256 || archive.path !== path || archive.storage_bucket !== BUCKET) {
      return { status: 'integrity_failed', reason: 'archive_record_mismatch' }
    }
    if (owner.customerId !== scope.customerId && !(await verifiedMergedArchive(path, scope, poa))) return { status: 'integrity_failed', reason: 'foreign_path' }
    const pdf = await readStoredObject(path)
    if (!pdf) return { status: 'missing', reason: 'stored_object_missing' }
    if (createHash('sha256').update(pdf).digest('hex') !== sha256) return { status: 'integrity_failed', reason: 'checksum_mismatch' }
    if (!inspectPdfStructure(pdf).ok) return { status: 'integrity_failed', reason: 'unreadable_pdf' }
    // The original stays as archived; staff are told when the record has since changed.
    const current = archive.original_upload === true
      || poaEvidenceFingerprintMatches(poa, { sha256: archive.evidence_sha256, version: archive.evidence_fingerprint_version })
    return { status: 'verified', archived: true, path, sha256, pdf, evidence: current ? 'current' : 'changed_since_archive' }
  }
  // An uploaded original not yet copied into the archive is shown as it is.
  const partnerOriginal = poa.source === 'partner_api' && path.startsWith(`partner-api/${scope.companyId}/`) && /^partner-api\/[^/]+\/[A-Za-z0-9_-]+\.pdf$/.test(path)
  if (!partnerOriginal) {
    try { assertPoaDocumentPath(path, scope) } catch { return { status: 'integrity_failed', reason: 'foreign_path' } }
  }
  const pdf = await readStoredObject(path)
  if (!pdf) return { status: 'missing', reason: 'stored_object_missing' }
  if (!inspectPdfStructure(pdf).ok) return { status: 'integrity_failed', reason: 'unreadable_pdf' }
  return { status: 'original_upload', archived: false, path, sha256: createHash('sha256').update(pdf).digest('hex'), pdf }
}

export type PoaOriginalVersionRead = Omit<PoaArchiveVersion, 'source_path'> & {
  current: boolean
  status: 'verified' | 'missing' | 'integrity_failed'
  reason: 'stored_object_missing' | 'checksum_mismatch' | 'unreadable_pdf' | 'foreign_path' | null
}

/** AVT-069: every archived original of the fullmakt, the first upload and each
 * supplement, assessed by the same rule as readPoaOriginal: an archive path of
 * this company, fullmakt and checksum, the stored bytes present, the checksum
 * matching and a readable PDF. Reads only; writes nothing. */
export async function readPoaOriginalVersions(scope: PoaDocumentScope): Promise<PoaOriginalVersionRead[]> {
  const poa = await readPoa(scope)
  const archive = record(record(poa.metadata).document_archive)
  const currentPath = clean(poa.document_path)
  const reads: PoaOriginalVersionRead[] = []
  // query-loop-budget: one storage read per archived version of one fullmakt
  for (const version of poaArchiveVersions(archive)) {
    const entry = { version: version.version, path: version.path, sha256: version.sha256, saved_at: version.saved_at,
      original_upload: version.original_upload, evidence_sha256: version.evidence_sha256, evidence_fingerprint_version: version.evidence_fingerprint_version }
    const base = { ...entry, current: entry.path === currentPath }
    const owner = archiveOwner(entry.path, scope)
    // A version under a merged customer's prefix is accepted only as the current
    // archive with the archive writer's merge evidence (verifiedMergedArchive).
    if (!owner || owner.sha256 !== entry.sha256 || (owner.customerId !== scope.customerId
      && !(entry.path === clean(archive.path) && await verifiedMergedArchive(entry.path, scope, poa)))) {
      reads.push({ ...base, status: 'integrity_failed', reason: 'foreign_path' })
      continue
    }
    const pdf = await readStoredObject(entry.path)
    if (!pdf) reads.push({ ...base, status: 'missing', reason: 'stored_object_missing' })
    else if (createHash('sha256').update(pdf).digest('hex') !== entry.sha256) reads.push({ ...base, status: 'integrity_failed', reason: 'checksum_mismatch' })
    else if (!inspectPdfStructure(pdf).ok) reads.push({ ...base, status: 'integrity_failed', reason: 'unreadable_pdf' })
    else reads.push({ ...base, status: 'verified', reason: null })
  }
  return reads
}

/** The archived original renders the same bytes, but the approval record bound
 * to it changed afterwards. The original is kept and must be investigated. */
export class PoaEvidenceChangedSinceArchiveError extends Error {
  readonly code = 'poa_evidence_changed_since_archive'
  constructor() {
    super('Fullmaktens godkännandeunderlag har ändrats efter arkiveringen. Originalet behålls och måste utredas innan det används.')
    this.name = 'PoaEvidenceChangedSinceArchiveError'
  }
}

/** Create or restore the archive as an explicit, audited staff action. The
 * caller authorizes the role; the reason and before/after state are recorded
 * before and after the write. An existing original is never replaced. */
export async function restorePoaPdfArchive(scope: PoaDocumentScope, input: { actorUserId: string; reason: string }) {
  const reason = input.reason.trim()
  if (reason.length < 10 || reason.length > 1000) throw new Error('Ange ett skäl på 10–1000 tecken för att skapa eller återställa fullmaktens arkiv.')
  const before = await readPoa(scope)
  const beforeArchive = record(record(before.metadata).document_archive)
  const audit = { companyId: scope.companyId, actorUserId: input.actorUserId, customerId: scope.customerId,
    entityType: 'power_of_attorney', entityId: scope.powerOfAttorneyId, source: 'admin_api' }
  const previous = { document_path: clean(before.document_path), archive_sha256: clean(beforeArchive.sha256) }
  await logAdminActionAndUsage({ ...audit, action: 'power_of_attorney_archive_restore_requested', label: 'Fullmaktsarkiv begärt',
    oldValues: previous, metadata: { reason } })
  const archived = await ensurePoaPdfArchive(scope)
  const sha256 = createHash('sha256').update(archived.pdf).digest('hex')
  // Identical bytes keep the existing original, but its record may still bind an
  // approval that has since changed. That is reported, never declared restored.
  const after = await readPoa(scope)
  const afterArchive = record(record(after.metadata).document_archive)
  if (afterArchive.original_upload !== true
    && !poaEvidenceFingerprintMatches(after, { sha256: afterArchive.evidence_sha256, version: afterArchive.evidence_fingerprint_version })) {
    await logAdminActionAndUsage({ ...audit, action: 'power_of_attorney_archive_restore_refused', label: 'Fullmaktsarkiv ej återställt',
      oldValues: previous, newValues: { document_path: archived.path, archive_sha256: sha256, outcome: 'evidence_changed_since_archive' }, metadata: { reason } })
    throw new PoaEvidenceChangedSinceArchiveError()
  }
  const outcome = previous.document_path === archived.path && previous.archive_sha256 === sha256 ? 'already_archived' as const : 'archived' as const
  await logAdminActionAndUsage({ ...audit, action: 'power_of_attorney_archive_restored', label: 'Fullmaktsarkiv skapat eller återställt',
    oldValues: previous, newValues: { document_path: archived.path, archive_sha256: sha256, outcome }, metadata: { reason } })
  return { outcome, path: archived.path, sha256 }
}

export type PoaArchiveRebindRefusal = 'not_archived' | 'original_upload' | 'integrity_failed' | 'already_current' | 'printed_content_changed'
  | 'concurrent_change'

/** The archive cannot be rebound. Nothing was written; the original is unchanged. */
export class PoaArchiveRebindRefusedError extends Error {
  readonly code = 'poa_archive_rebind_refused'
  constructor(readonly reason: PoaArchiveRebindRefusal) {
    super({
      not_archived: 'Fullmakten har inget arkiverat original att koppla om. Skapa arkivet först.',
      original_upload: 'Ett uppladdat original är alltid kopplat till sitt godkännande och kopplas inte om.',
      integrity_failed: 'Det arkiverade originalet kunde inte verifieras och kan inte kopplas om.',
      already_current: 'Arkivet är redan kopplat till det aktuella godkännandeunderlaget.',
      printed_content_changed: 'Ändringen syns i PDF:en. Originalet kopplas inte om; skapa eller återställ arkivet så sparas en ny version och originalet behålls.',
      concurrent_change: 'Fullmakten ändrades samtidigt. Läs om underlaget och försök igen.',
    }[reason])
    this.name = 'PoaArchiveRebindRefusedError'
  }
}

/**
 * Explicit staff decision (owner decision D16): the approval record changed only
 * in fields the PDF does not print, so the archived original is bound to the
 * current record. Allowed only when the current record renders byte for byte
 * the same document as the verified stored original. The original object is
 * never replaced or moved; the archive record gets a new revision and keeps the
 * earlier binding in previous_bindings. The caller authorizes the role; the
 * reason and before/after state are audited.
 */
export async function rebindPoaPdfArchive(scope: PoaDocumentScope, input: { actorUserId: string; reason: string }) {
  const reason = input.reason.trim()
  if (reason.length < 10 || reason.length > 1000) throw new Error('Ange ett skäl på 10–1000 tecken för att koppla om fullmaktens arkiv.')
  const before = await readPoa(scope)
  const metadata = record(before.metadata), archive = record(metadata.document_archive)
  const path = clean(before.document_path), sha256 = clean(archive.sha256)
  const audit = { companyId: scope.companyId, actorUserId: input.actorUserId, customerId: scope.customerId,
    entityType: 'power_of_attorney', entityId: scope.powerOfAttorneyId, source: 'admin_api' }
  const previous = { document_path: path, archive_sha256: sha256, evidence_sha256: clean(archive.evidence_sha256),
    evidence_fingerprint_version: archive.evidence_fingerprint_version ?? null, revision: archive.revision ?? 1 }
  await logAdminActionAndUsage({ ...audit, action: 'power_of_attorney_archive_rebind_requested', label: 'Omkoppling av fullmaktsarkiv begärd',
    oldValues: previous, metadata: { reason } })
  const refuse = async (refusal: PoaArchiveRebindRefusal): Promise<never> => {
    await logAdminActionAndUsage({ ...audit, action: 'power_of_attorney_archive_rebind_refused', label: 'Fullmaktsarkiv ej omkopplat',
      oldValues: previous, newValues: { outcome: refusal }, metadata: { reason } })
    throw new PoaArchiveRebindRefusedError(refusal)
  }

  const original = await readPoaOriginal(scope)
  if (original.status === 'missing') return refuse('not_archived')
  if (original.status === 'original_upload' || archive.original_upload === true) return refuse('original_upload')
  if (original.status !== 'verified' || original.path !== path || original.sha256 !== sha256) return refuse('integrity_failed')
  if (original.evidence === 'current') return refuse('already_current')

  // An archive made with an earlier layout is compared with that layout: the
  // original is never re-rendered into new text.
  const rendered = await renderPoaPdf(scope, before, undefined, FULLMAKT_PDF_LAYOUTS)
  if (!rendered.layouts.some((pdf) => createHash('sha256').update(pdf).digest('hex') === sha256)) return refuse('printed_content_changed')

  const binding = poaEvidenceBinding(before)
  const reboundAt = new Date().toISOString()
  const previousBindings = Array.isArray(archive.previous_bindings) ? [...archive.previous_bindings] : []
  const nextArchive = {
    ...archive,
    evidence_sha256: binding.sha256, evidence_fingerprint_version: binding.version, evidence_customer_id: binding.customerId,
    revision: Number(previous.revision) + 1, rebound_at: reboundAt, rebound_by: input.actorUserId, rebind_reason: reason,
    previous_bindings: [...previousBindings, { path, sha256, evidence_sha256: previous.evidence_sha256,
      evidence_fingerprint_version: previous.evidence_fingerprint_version, evidence_customer_id: archive.evidence_customer_id ?? null,
      saved_at: archive.saved_at ?? null, rebound_at: archive.rebound_at ?? null, revision: previous.revision }],
  }
  let update = tenantUpdate(scope.companyId, 'powers_of_attorney', { metadata: { ...metadata, document_archive: nextArchive }, updated_at: reboundAt })
    .eq('customer_id', scope.customerId).eq('id', scope.powerOfAttorneyId).eq('document_path', path!)
  update = before.updated_at ? update.eq('updated_at', String(before.updated_at)) : update.is('updated_at', null)
  const saved = await update.select('id').maybeSingle()
  if (saved.error) throw saved.error
  if (!saved.data) return refuse('concurrent_change')
  const after = { document_path: path, archive_sha256: sha256, evidence_sha256: binding.sha256, evidence_fingerprint_version: binding.version,
    revision: nextArchive.revision }
  await logAdminActionAndUsage({ ...audit, action: 'power_of_attorney_archive_rebound', label: 'Fullmaktsarkiv omkopplat',
    oldValues: previous, newValues: after, metadata: { reason } })
  return { outcome: 'rebound' as const, path: path!, sha256: sha256!, revision: nextArchive.revision }
}
