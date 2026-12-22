import { chosenSupplyStartType, parseSupplyStartType, supplyStartFieldsFromEntry } from '@/lib/operations/supplyStartType'
import { createHash, randomUUID } from 'node:crypto'
import { attemptWebhookFanoutFastPath, emitDomainEvent, replayScopedDomainEvent } from '@/lib/events/domainEvents'
import { createOrUpdateCustomerSiteFromAddress } from '@/lib/customer-sites/addressIntake'
import { enqueueCustomerDataRequestAutomation } from '@/lib/customer-operations/automation'
import { soleSiteContractId } from '@/lib/customer-operations/siteBoundContract'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import type { LinkedPortalIdentity } from '@/lib/customer-portal/externalApi'
import { isMissingPortalSchemaError } from '@/lib/customer-portal/customerResolver'
import { publicReference } from '@/lib/integrations/publicReferences'
import { ApiInputError } from '@/lib/api/strictRequest'
import {
  buildCustomerLegalDocuments,
  customerLegalAcceptanceCategoryForModule,
  customerLegalAssignmentForScopes,
  type CustomerLegalAssignment,
  type CustomerLegalDocument,
  type CustomerLegalModuleVersion,
} from '@/lib/legal/customerDocumentPackage'
import { ensureAuthorizationDocumentFromPowerOfAttorney } from '@/lib/legal/authorizationChain'
import { powerOfAttorneyCoverageFromScopes } from '@/lib/operations/powerOfAttorneyWorkflow'
import { ensurePoaPdfArchive } from '@/lib/customers/poaDocuments'
import { poaArchiveFailureIssue } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { completePoaCaptureEvidence } from '@/lib/customers/poaEvidenceCompletion'
import { defaultPowerOfAttorneyLastValidDay, powerOfAttorneyHasEnded } from '@/lib/customers/poaReadiness'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import type { PoaApiValidity } from '@/lib/customers/poaApiValidity'
import { resolveSyncPoaValidity } from '@/lib/customer-portal/syncPoaValidity'
import { transferMeteringPointToNewCustomer } from '@/lib/metering/meteringPointTransfer'

type JsonRecord = Record<string, unknown>

type TenantDocumentInput = {
  document_reference?: string
  document_type?: string
  title?: string
  status?: string
  secure_url?: string
  file_name?: string
  mime_type?: string
  file_size_bytes?: number
  storage_key?: string
  storage_path?: string
  storage_bucket?: string
  accepted_at?: string
  metadata?: JsonRecord
}

type TenantLegalAcceptanceInput = {
  document_reference: string
  document_code: string
  document_version: string
  document_hash: string
  accepted: true
  accepted_at: string
  metadata?: JsonRecord
}

type TenantPowerOfAttorneyInput = {
  power_of_attorney_reference?: string
  document_reference: string
  scope: string[]
  accepted: true
  accepted_at: string
  signer_name?: string
  signer_identity_number?: string
  method?: string
  ip_address?: string
  user_agent?: string
  valid_from?: string
  valid_to?: string
  /** The website/partner validity choice (syncPoaValidity.ts); null or absent: none. */
  validity?: unknown
  metadata?: JsonRecord
}

type TenantFacilityAddressInput = {
  street?: string
  postal_code?: string
  postalCode?: string
  city?: string
  country?: string
  care_of?: string
  careOf?: string
  apartment_number?: string
  apartmentNumber?: string
}

type TenantFacilityDataInput = {
  facility_reference?: string
  facility_id?: string
  metering_point_id?: string
  meter_point_id?: string
  grid_owner_id?: string
  grid_area_code?: string
  price_area_code?: string
  move_in_date?: string
  start_type?: 'switch' | 'move_in' | 'takeover'
  requested_start_date?: string
  verified_at?: string
  address?: TenantFacilityAddressInput
  street?: string
  postal_code?: string
  postalCode?: string
  city?: string
  country?: string
  care_of?: string
  apartment_number?: string
  claimed_grid_owner_id?: string
  metadata?: JsonRecord
}

export type TenantCustomerSyncPayload = {
  email?: string
  customer_number?: string
  external_customer_id?: string
  authenticated_user_reference?: string
  profile?: {
    first_name?: string
    last_name?: string
    full_name?: string
    company_name?: string
    phone?: string
    invoice_email?: string
    language_code?: string
    timezone?: string
  }
  documents?: TenantDocumentInput[]
  legal_acceptances?: TenantLegalAcceptanceInput[]
  power_of_attorney?: TenantPowerOfAttorneyInput
  facility_data?: TenantFacilityDataInput[]
  metadata?: JsonRecord
}

type SyncRefs = {
  contractId: string | null
  siteId: string | null
  meteringPointId: string | null
  applicationId: string | null
  contractApplicationId: string | null
  legalBundleVersionId: string | null
}

type SyncSummary = {
  documents: { created: number; updated: number; skipped: number }
  legal_acceptances: { created: number; existing: number; skipped: number }
  powers_of_attorney: { created: number; updated: number; skipped: number }
  profile: { updated: boolean; skipped: boolean }
  facility_data: { processed: number; updated: number; metering_point_created: number; skipped: number }
  events: string[]
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

type StoredLegalAcceptanceType =
  | 'terms'
  | 'privacy_policy'
  | 'withdrawal_info'
  | 'price_snapshot'
  | 'power_of_attorney'

function normalizeAcceptanceType(value: unknown): StoredLegalAcceptanceType | null {
  const moduleKey = clean(value)?.toLowerCase()
  if (!moduleKey) return null
  const category = customerLegalAcceptanceCategoryForModule(moduleKey)
  if (category === 'withdrawal') return 'withdrawal_info'
  if (category === 'price_terms') return 'price_snapshot'
  return category
}

function nonNull<T extends JsonRecord>(input: T): JsonRecord {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined))
}

async function getLatestRefs(client: IntegrationApiClient, identity: LinkedPortalIdentity): Promise<SyncRefs> {
  let contractId: string | null = null
  let siteId: string | null = null
  let meteringPointId: string | null = null
  let applicationId: string | null = null
  let contractApplicationId: string | null = null
  let legalBundleVersionId: string | null = null

  {
    const contract = await supabaseService
      .from('customer_contracts')
      .select('id,customer_site_id,site_id,metering_point_id,website_application_id,legal_bundle_version_id')
      .eq('company_id', client.company_id)
      .eq('customer_id', identity.customer_id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!contract.error && contract.data) {
      contractId = contractId ?? clean(contract.data.id)
      siteId = siteId ?? clean(contract.data.customer_site_id) ?? clean(contract.data.site_id)
      meteringPointId = meteringPointId ?? clean(contract.data.metering_point_id)
      contractApplicationId = clean(contract.data.website_application_id)
      applicationId = contractApplicationId
      legalBundleVersionId = clean(contract.data.legal_bundle_version_id)
    } else if (contract.error && !isMissingPortalSchemaError(contract.error)) {
      throw contract.error
    }
  }

  if (!applicationId) {
    const application = await supabaseService
      .from('website_customer_applications')
      .select('id,customer_site_id,metering_point_id,contract_id')
      .eq('company_id', client.company_id)
      .eq('customer_id', identity.customer_id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!application.error && application.data) {
      applicationId = clean(application.data.id)
      contractId = contractId ?? clean(application.data.contract_id)
      siteId = siteId ?? clean(application.data.customer_site_id)
      meteringPointId = meteringPointId ?? clean(application.data.metering_point_id)
    } else if (application.error && !isMissingPortalSchemaError(application.error)) {
      throw application.error
    }
  }

  return { contractId, siteId, meteringPointId, applicationId, contractApplicationId, legalBundleVersionId }
}

async function resolveLegalAcceptanceApplicationId(
  client: IntegrationApiClient,
  identity: LinkedPortalIdentity,
  refs: Pick<SyncRefs, 'contractId' | 'contractApplicationId'>,
): Promise<string | null> {
  if (!refs.contractId) return null

  let query = supabaseService
    .from('website_customer_applications')
    .select('id')
    .eq('company_id', client.company_id)
    .eq('customer_id', identity.customer_id)
    .eq('contract_id', refs.contractId)
  if (refs.contractApplicationId) query = query.eq('id', refs.contractApplicationId)

  const result = await query.limit(2)
  if (result.error) {
    if (isMissingPortalSchemaError(result.error)) return null
    throw result.error
  }
  const applications = result.data ?? []
  return applications.length === 1 ? clean(applications[0].id) : null
}

type ResolvedLegalModule = {
  id: string
  acceptanceType: StoredLegalAcceptanceType
  legalTextVersionId: string | null
  moduleKey: string
  version: string
  hash: string
  title: string | null
  body: string | null
}

type ResolvedLegalDocument = {
  documentCode: string
  documentVersion: string
  documentHash: string
  title: string | null
  legalBundleVersionId: string
  referenceKind: 'module' | 'customer_document'
  modules: ResolvedLegalModule[]
}

function resolvedLegalModule(row: Record<string, unknown>): ResolvedLegalModule {
  const moduleKey = clean(row.module_key)
  const version = clean(row.template_version) ?? clean(row.created_at)
  const hash = clean(row.content_sha256)?.toLowerCase()
  const acceptanceType = normalizeAcceptanceType(moduleKey)
  if (!moduleKey || !version || !hash || !acceptanceType) {
    throw new Error('LEGAL_DOCUMENT_NOT_ACCEPTABLE')
  }
  return {
    id: String(row.id),
    acceptanceType,
    legalTextVersionId: clean(row.legacy_legal_text_version_id),
    moduleKey,
    version,
    hash,
    title: clean(row.title),
    body: clean(row.rendered_body),
  }
}

function assertAcceptedDocumentEvidence(input: {
  expectedCode?: string
  expectedVersion?: string
  expectedHash?: string
  actualCode: string
  actualVersion: string
  actualHash: string
}) {
  if (
    (input.expectedCode && input.expectedCode !== input.actualCode) ||
    (input.expectedVersion && input.expectedVersion !== input.actualVersion) ||
    (input.expectedHash && input.expectedHash.toLowerCase() !== input.actualHash)
  ) {
    throw new Error('LEGAL_DOCUMENT_EVIDENCE_MISMATCH')
  }
}

type LegalDocumentInput = {
  companyId: string
  documentReference: string
  expectedCode?: string
  expectedVersion?: string
  expectedHash?: string
  /**
   * Plan row 23v: the assignment (switch, move-out, information-only) and the
   * scopes, when the caller knows them, so the grouped package is built for
   * that assignment. Omitted: the earlier (switch) package, unchanged.
   */
  assignment?: CustomerLegalAssignment
  scopes?: readonly string[]
}

async function resolveLegalDocument(input: LegalDocumentInput & {
  refs: Pick<SyncRefs, 'legalBundleVersionId'>
}): Promise<ResolvedLegalDocument> {
  if (!input.refs.legalBundleVersionId) throw new Error('LEGAL_BUNDLE_NOT_RESOLVED')
  const result = await supabaseService
    .from('legal_bundle_version_documents')
    .select('id,legal_bundle_version_id,module_key,legacy_legal_text_version_id,title,rendered_body,content_sha256,template_version,created_at,origin')
    .eq('legal_bundle_version_id', input.refs.legalBundleVersionId)
  if (result.error) throw result.error

  return resolveLoadedLegalDocument(
    { ...input, legalBundleVersionId: input.refs.legalBundleVersionId },
    result.data ?? [],
  )
}

function groupedLegalDocuments(
  companyId: string,
  legalBundleVersionId: string,
  rows: JsonRecord[],
  assignmentInput: Pick<LegalDocumentInput, 'assignment' | 'scopes'> = {},
) {
  const modules = rows.map((row) => ({
    id: String(row.id),
    module_key: String(row.module_key),
    version: clean(row.template_version) ?? clean(row.created_at) ?? String(row.id),
    title: clean(row.title) ?? String(row.module_key),
    published_at: clean(row.created_at),
    content_sha256: clean(row.content_sha256),
    legal_bundle_version_id: clean(row.legal_bundle_version_id),
    origin: clean(row.origin),
  })) satisfies CustomerLegalModuleVersion[]
  return buildCustomerLegalDocuments({
    companyId,
    legalBundleVersionId,
    modules,
    ...(assignmentInput.assignment ? { assignment: assignmentInput.assignment } : {}),
    ...(assignmentInput.scopes ? { scopes: assignmentInput.scopes } : {}),
  })
}

function resolveLoadedLegalDocument(
  input: LegalDocumentInput & { legalBundleVersionId: string },
  rows: JsonRecord[],
  groups?: CustomerLegalDocument[],
): ResolvedLegalDocument {
  const exactRow = rows.find((row) =>
    publicReference('legal_document', input.companyId, String(row.id)) === input.documentReference)

  if (exactRow) {
    const legalModule = resolvedLegalModule(exactRow)
    assertAcceptedDocumentEvidence({
      expectedCode: input.expectedCode,
      expectedVersion: input.expectedVersion,
      expectedHash: input.expectedHash,
      actualCode: legalModule.moduleKey,
      actualVersion: legalModule.version,
      actualHash: legalModule.hash,
    })
    return {
      documentCode: legalModule.moduleKey,
      documentVersion: legalModule.version,
      documentHash: legalModule.hash,
      title: legalModule.title,
      legalBundleVersionId: input.legalBundleVersionId,
      referenceKind: 'module',
      modules: [legalModule],
    }
  }

  const customerDocument = (groups ?? groupedLegalDocuments(input.companyId, input.legalBundleVersionId, rows, input))
    .find((candidate) => candidate.document_reference === input.documentReference)
  if (!customerDocument) throw new Error('LEGAL_DOCUMENT_REFERENCE_INVALID')

  assertAcceptedDocumentEvidence({
    expectedCode: input.expectedCode,
    expectedVersion: input.expectedVersion,
    expectedHash: input.expectedHash,
    actualCode: customerDocument.requirement_code,
    actualVersion: customerDocument.document_version,
    actualHash: customerDocument.document_hash.toLowerCase(),
  })

  const sourceIds = new Set(customerDocument.source_document_ids)
  const sourceRows = rows.filter((row) => sourceIds.has(String(row.id)))
  if (sourceRows.length !== sourceIds.size) {
    throw new Error('LEGAL_DOCUMENT_SOURCE_MISMATCH')
  }

  return {
    documentCode: customerDocument.requirement_code,
    documentVersion: customerDocument.document_version,
    documentHash: customerDocument.document_hash.toLowerCase(),
    title: customerDocument.title,
    legalBundleVersionId: input.legalBundleVersionId,
    referenceKind: 'customer_document',
    modules: sourceRows.map(resolvedLegalModule),
  }
}

const LEGAL_DISCOVERY_PAGE_SIZE = 100
const LEGAL_DISCOVERY_MAX_READS = 40
const LEGAL_DISCOVERY_BATCH_SIZE = 50

async function readLegalDiscoveryRows(
  budget: { remaining: number },
  readPage: (after: string | null) => PromiseLike<{ data: JsonRecord[] | null; error: unknown }>,
): Promise<JsonRecord[]> {
  const rows: JsonRecord[] = []
  let after: string | null = null
  while (budget.remaining > 0) {
    budget.remaining--
    const { data, error } = await readPage(after)
    if (error && !isMissingPortalSchemaError(error)) throw error
    if (!Array.isArray(data) || data.length > LEGAL_DISCOVERY_PAGE_SIZE || error) throw new Error('LEGAL_BUNDLE_NOT_RESOLVED')
    // A short response may reflect a transport cap. Only an empty page proves exhaustion.
    if (data.length === 0) return rows
    for (const row of data) {
      const id = clean(row.id)
      if (!id || (after && id <= after)) throw new Error('LEGAL_BUNDLE_NOT_RESOLVED')
      rows.push(row)
      after = id
    }
  }
  throw new Error('LEGAL_BUNDLE_NOT_RESOLVED')
}

async function readVerifiedLegalBundles(
  companyId: string,
  bundleIds: string[],
  budget: { remaining: number },
): Promise<Map<string, JsonRecord[]>> {
  const verified = new Map<string, JsonRecord[]>()
  // query-loop-budget: bounded-legal-discovery max=40
  // Contracts, bundles and documents share this budget, including empty pages.
  // Each batch contains up to 50 bundle IDs and each read returns up to 100 rows.
  for (let offset = 0; offset < bundleIds.length; offset += LEGAL_DISCOVERY_BATCH_SIZE) {
    const batch = bundleIds.slice(offset, offset + LEGAL_DISCOVERY_BATCH_SIZE)
    const bundles = await readLegalDiscoveryRows(budget, (after) => {
      let query = supabaseService.from('legal_bundle_versions').select('id')
        .eq('company_id', companyId)
        .in('id', batch)
        .in('status', ['published', 'replaced', 'archived'])
        .not('locked_at', 'is', null)
      if (after) query = query.gt('id', after)
      return query.order('id', { ascending: true }).limit(LEGAL_DISCOVERY_PAGE_SIZE)
    })
    const verifiedIds = bundles.map((row) => String(row.id))
    if (verifiedIds.length === 0) continue
    for (const id of verifiedIds) verified.set(id, [])

    const documents = await readLegalDiscoveryRows(budget, (after) => {
      let query = supabaseService.from('legal_bundle_version_documents')
        .select('id,legal_bundle_version_id,module_key,legacy_legal_text_version_id,title,content_sha256,template_version,created_at,origin,unresolved_variables')
        .in('legal_bundle_version_id', verifiedIds)
      if (after) query = query.gt('id', after)
      return query.order('id', { ascending: true }).limit(LEGAL_DISCOVERY_PAGE_SIZE)
    })
    for (const document of documents) {
      const packageRows = verified.get(String(document.legal_bundle_version_id))
      if (!packageRows) throw new Error('LEGAL_BUNDLE_NOT_RESOLVED')
      packageRows.push(document)
    }
  }
  return verified
}

function ambiguousLegalContract(): ApiInputError {
  return new ApiInputError('Dokumenten hör till flera möjliga avtal för kunden.', 'LEGAL_CONTRACT_AMBIGUOUS', 422, 'legal_acceptances')
}

async function preflightLegalAcceptances(input: {
  client: IntegrationApiClient
  identity: LinkedPortalIdentity
  acceptances: TenantLegalAcceptanceInput[]
}) {
  const { client, identity, acceptances } = input
  const references = acceptances.map((acceptance) => acceptance.document_reference)
  const seenReferences = new Set<string>()
  for (const [index, reference] of references.entries()) {
    if (seenReferences.has(reference)) {
      throw new ApiInputError(
        'Dokumentreferensen får bara anges en gång i samma kundsynk.',
        'LEGAL_ACCEPTANCE_DUPLICATE',
        422,
        `legal_acceptances.${index}.document_reference`,
      )
    }
    seenReferences.add(reference)
  }

  const budget = { remaining: LEGAL_DISCOVERY_MAX_READS }
  const contracts = await readLegalDiscoveryRows(budget, (after) => {
    let query = supabaseService.from('customer_contracts').select('id,legal_bundle_version_id,website_application_id')
      .eq('company_id', client.company_id)
      .eq('customer_id', identity.customer_id)
      .not('legal_bundle_version_id', 'is', null)
    if (after) query = query.gt('id', after)
    return query.order('id', { ascending: true }).limit(LEGAL_DISCOVERY_PAGE_SIZE)
  })
  const contractsByBundle = new Map<string, JsonRecord[]>()
  for (const contract of contracts) {
    const bundleId = clean(contract.legal_bundle_version_id)
    if (!bundleId) throw new Error('LEGAL_BUNDLE_NOT_RESOLVED')
    const group = contractsByBundle.get(bundleId) ?? []
    group.push(contract)
    contractsByBundle.set(bundleId, group)
  }
  const bundles = await readVerifiedLegalBundles(client.company_id, [...contractsByBundle.keys()], budget)
  if (bundles.size === 0) throw new Error('LEGAL_BUNDLE_NOT_RESOLVED')

  const needsGroups = references.some((reference) => reference.startsWith('legal_customer_document_'))
  let match: { bundleId: string; rows: JsonRecord[]; groups: CustomerLegalDocument[] } | null = null
  for (const [bundleId, documents] of bundles) {
    const rows = documents.filter((row) => row.unresolved_variables == null ||
      (Array.isArray(row.unresolved_variables) && row.unresolved_variables.length === 0))
    const groups = needsGroups && rows.length === documents.length ? groupedLegalDocuments(client.company_id, bundleId, rows) : []
    const available = new Set([
      ...rows.map((row) => publicReference('legal_document', client.company_id, String(row.id))),
      ...groups.map((group) => group.document_reference),
    ])
    if (!references.every((reference) => available.has(reference))) continue
    if (match) throw ambiguousLegalContract()
    match = { bundleId, rows, groups }
  }
  if (!match) throw new Error('LEGAL_DOCUMENT_REFERENCE_INVALID')
  const { bundleId, rows, groups } = match
  const resolvedAcceptances = acceptances.map((acceptance) => ({
    acceptance,
    legalDocument: resolveLoadedLegalDocument({
      companyId: client.company_id,
      legalBundleVersionId: bundleId,
      documentReference: acceptance.document_reference,
      expectedCode: acceptance.document_code,
      expectedVersion: acceptance.document_version,
      expectedHash: acceptance.document_hash,
    }, rows, groups),
  }))
  if (new Set(resolvedAcceptances.map(({ legalDocument }) => legalDocument.referenceKind)).size > 1) {
    throw new Error('LEGAL_ACCEPTANCE_FORMAT_MIXED')
  }
  const matchingContracts = contractsByBundle.get(bundleId) ?? []
  if (matchingContracts.length !== 1) throw ambiguousLegalContract()
  const refs = {
    contractId: String(matchingContracts[0].id),
    contractApplicationId: clean(matchingContracts[0].website_application_id),
    legalBundleVersionId: bundleId,
  }
  return {
    acceptances: resolvedAcceptances,
    refs: { ...refs, applicationId: await resolveLegalAcceptanceApplicationId(client, identity, refs) },
  }
}

async function existingLegalAcceptanceDocumentIds(input: {
  companyId: string
  customerId: string
  contractId: string | null
  moduleIds: string[]
}): Promise<Set<string>> {
  if (input.moduleIds.length === 0) return new Set()
  let query = supabaseService
    .from('customer_legal_acceptances')
    .select('legal_bundle_version_document_id')
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .in('legal_bundle_version_document_id', input.moduleIds)
  query = input.contractId ? query.eq('contract_id', input.contractId) : query.is('contract_id', null)
  const result = await query
  if (result.error) {
    if (isMissingPortalSchemaError(result.error)) return new Set()
    throw result.error
  }
  return new Set(
    (result.data ?? [])
      .map((row) => clean(row.legal_bundle_version_document_id))
      .filter((value): value is string => Boolean(value)),
  )
}

async function syncLegalAcceptance(input: {
  client: IntegrationApiClient
  identity: LinkedPortalIdentity
  refs: Pick<SyncRefs, 'contractId' | 'applicationId' | 'legalBundleVersionId'>
  acceptance: TenantLegalAcceptanceInput
  baseMetadata: JsonRecord
  legalDocument?: ResolvedLegalDocument
}): Promise<'created' | 'existing' | 'skipped'> {
  if (input.acceptance.accepted !== true) return 'skipped'
  const legalDocument =
    input.legalDocument ??
    (await resolveLegalDocument({
      companyId: input.client.company_id,
      refs: input.refs,
      documentReference: input.acceptance.document_reference,
      expectedCode: input.acceptance.document_code,
      expectedVersion: input.acceptance.document_version,
      expectedHash: input.acceptance.document_hash,
    }))
  const contractId = input.refs.contractId
  const existingIds = await existingLegalAcceptanceDocumentIds({
    companyId: input.client.company_id,
    customerId: input.identity.customer_id,
    contractId,
    moduleIds: legalDocument.modules.map((module) => module.id),
  })
  const missingModules = legalDocument.modules.filter((module) => !existingIds.has(module.id))
  if (missingModules.length === 0) return 'existing'

  const rows = missingModules.map((module) => nonNull({
    company_id: input.client.company_id,
    customer_id: input.identity.customer_id,
    contract_id: contractId,
    contract_application_id: input.refs.applicationId,
    acceptance_type: module.acceptanceType,
    legal_bundle_version_document_id: module.id,
    legal_module_key: module.moduleKey,
    legal_document_version: module.version,
    legal_document_sha256: module.hash,
    accepted_at: input.acceptance.accepted_at,
    source: 'customer_portal',
    snapshot: {
      accepted_document: {
        document_code: legalDocument.documentCode,
        document_version: legalDocument.documentVersion,
        document_hash: legalDocument.documentHash,
        document_title: legalDocument.title,
        document_reference: input.acceptance.document_reference,
        reference_kind: legalDocument.referenceKind,
      },
      source_module: {
        id: module.id,
        module_key: module.moduleKey,
        version: module.version,
        hash: module.hash,
        title: module.title,
      },
    },
    metadata: {
      ...input.baseMetadata,
      ...asRecord(input.acceptance.metadata),
      document_reference: input.acceptance.document_reference,
      accepted_document_code: legalDocument.documentCode,
      legal_bundle_version_id: input.refs.legalBundleVersionId,
      legal_bundle_document_id: module.id,
      legal_reference_kind: legalDocument.referenceKind,
      grouped_source_document_count: legalDocument.modules.length,
    },
  }))

  const result = await supabaseService
    .from('customer_legal_acceptances')
    .insert(rows)
    .select('id')
  if (result.error) {
    if (isMissingPortalSchemaError(result.error)) {
      throw new Error('LEGAL_ACCEPTANCE_SCHEMA_MISMATCH')
    }
    // API-86: a concurrent sync stored the same exact evidence after our read.
    // The unique index is the authority; the insert is atomic, so nothing was written.
    // Only report "existing" when every module is now stored; otherwise fail closed.
    if (result.error.code === '23505') {
      const stored = await existingLegalAcceptanceDocumentIds({
        companyId: input.client.company_id,
        customerId: input.identity.customer_id,
        contractId,
        moduleIds: missingModules.map((module) => module.id),
      })
      if (missingModules.every((module) => stored.has(module.id))) return 'existing'
    }
    throw result.error
  }
  return 'created'
}

async function findExistingDocument(input: {
  companyId: string
  customerId: string
  documentReference: string | null
  publicUrl: string | null
}): Promise<string | null> {
  if (input.documentReference) {
    const byExternal = await supabaseService
      .from('customer_documents')
      .select('id')
      .eq('company_id', input.companyId)
      .eq('customer_id', input.customerId)
      .contains('metadata', { document_reference: input.documentReference })
      .limit(1)
      .maybeSingle()
    if (!byExternal.error && byExternal.data?.id) return clean(byExternal.data.id)
    if (byExternal.error && !isMissingPortalSchemaError(byExternal.error)) throw byExternal.error
  }

  if (input.publicUrl) {
    const byUrl = await supabaseService
      .from('customer_documents')
      .select('id')
      .eq('company_id', input.companyId)
      .eq('customer_id', input.customerId)
      .eq('public_url', input.publicUrl)
      .limit(1)
      .maybeSingle()
    if (!byUrl.error && byUrl.data?.id) return clean(byUrl.data.id)
    if (byUrl.error && !isMissingPortalSchemaError(byUrl.error)) throw byUrl.error
  }

  return null
}

const POSTGRES_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

async function createSyncedDocument(input: {
  client: IntegrationApiClient
  identity: LinkedPortalIdentity
  document: JsonRecord
}): Promise<{ result: 'created' | 'existing'; documentId: string }> {
  const documentId = randomUUID()
  const companyId = input.client.company_id
  const customerId = input.identity.customer_id
  const { data, error } = await supabaseService.rpc('gridex_create_customer_sync_document_v1', {
    p_company_id: companyId,
    p_customer_id: customerId,
    p_api_client_id: input.client.id,
    p_document_id: documentId,
    p_document: input.document,
    p_customer_number: input.identity.customer_number,
    p_external_customer_id: input.identity.external_customer_id,
  })
  // This authority is required for new rows. An older schema cannot safely
  // substitute separate document, event and outbox mutations.
  if (error) throw error
  const receipt = asRecord(data)
  const receiptDocumentId = clean(receipt.documentId)
  if (receipt.companyId !== companyId || receipt.customerId !== customerId ||
      !receiptDocumentId || !POSTGRES_UUID.test(receiptDocumentId)) {
    throw new Error('TENANT_SYNC_DOCUMENT_CREATION_RECEIPT_REQUIRED')
  }
  if (receipt.kind === 'existing') return { result: 'existing', documentId: receiptDocumentId }

  const eventId = clean(receipt.eventId)
  if (receipt.kind !== 'created' || receiptDocumentId !== documentId ||
      typeof receipt.replayed !== 'boolean' || !eventId || !POSTGRES_UUID.test(eventId) ||
      typeof receipt.outboxId !== 'string' || !POSTGRES_UUID.test(receipt.outboxId)) {
    throw new Error('TENANT_SYNC_DOCUMENT_CREATION_RECEIPT_REQUIRED')
  }
  await attemptWebhookFanoutFastPath(eventId)
  return { result: 'created', documentId }
}

type DocumentWriteResult =
  | { result: 'created' | 'updated'; documentId: string }
  | { result: 'skipped' }

async function writeDocument(input: {
  client: IntegrationApiClient
  identity: LinkedPortalIdentity
  refs: SyncRefs
  document: TenantDocumentInput
  baseMetadata: JsonRecord
}): Promise<DocumentWriteResult> {
  const documentType = clean(input.document.document_type) ?? 'customer_document'
  const publicUrl = clean(input.document.secure_url)
  const documentReference = clean(input.document.document_reference)
  let existingId = await findExistingDocument({ companyId: input.client.company_id, customerId: input.identity.customer_id, documentReference, publicUrl })
  const now = new Date().toISOString()
  const metadata = {
    ...input.baseMetadata,
    ...asRecord(input.document.metadata),
    document_reference: documentReference,
  }

  const documentPayload = nonNull({
    contract_id: input.refs.contractId,
    customer_site_id: input.refs.siteId,
    metering_point_id: input.refs.meteringPointId,
    document_type: documentType,
    title: clean(input.document.title) ?? documentType,
    status: clean(input.document.status) ?? 'uploaded',
    public_url: publicUrl,
    file_name: clean(input.document.file_name),
    mime_type: clean(input.document.mime_type),
    file_size_bytes: input.document.file_size_bytes,
    metadata,
    raw_payload: input.document,
  })
  if (!existingId) {
    const created = await createSyncedDocument({
      client: input.client, identity: input.identity, document: documentPayload,
    })
    if (created.result === 'created') return { result: 'created', documentId: created.documentId }
    existingId = created.documentId
  }

  const fullPayload = {
    ...documentPayload,
    company_id: input.client.company_id,
    customer_id: input.identity.customer_id,
    source: 'tenant_api',
    source_system: 'tenant_api',
    audit: { received_at: now, api_client_id: input.client.id },
    updated_at: now,
  }

  const fallbackPayload = nonNull({
    company_id: input.client.company_id,
    customer_id: input.identity.customer_id,
    document_type: documentType,
    title: clean(input.document.title) ?? documentType,
    status: clean(input.document.status) ?? 'uploaded',
    public_url: publicUrl,
    file_name: clean(input.document.file_name),
    mime_type: clean(input.document.mime_type),
    file_size_bytes: input.document.file_size_bytes,
    source_system: 'tenant_api',
    raw_payload: { ...input.document, metadata },
    updated_at: now,
  })

  const minimalPayload = nonNull({
    company_id: input.client.company_id,
    customer_id: input.identity.customer_id,
    document_type: documentType,
    title: clean(input.document.title) ?? documentType,
    file_name: clean(input.document.file_name),
    public_url: publicUrl,
    source_system: 'tenant_api',
    raw_payload: { ...input.document, metadata },
    updated_at: now,
  })

  for (const payload of [fullPayload, fallbackPayload, minimalPayload]) {
    const { data, error } = await supabaseService
      .from('customer_documents')
      .update(payload)
      .eq('id', existingId)
      .eq('company_id', input.client.company_id)
      .eq('customer_id', input.identity.customer_id)
      .select('id,company_id,customer_id')
      .maybeSingle()
    if (!error) {
      if (data?.id !== existingId || data.company_id !== input.client.company_id || data.customer_id !== input.identity.customer_id) {
        throw new Error('TENANT_SYNC_DOCUMENT_RECEIPT_REQUIRED')
      }
      return { result: 'updated', documentId: existingId }
    }
    if (!isMissingPortalSchemaError(error)) throw error
  }

  return { result: 'skipped' }
}

const TENANT_POWER_OF_ATTORNEY_SCOPES = new Set([
  'supplier_switch',
  'facility_information_lookup',
])

type ExistingTenantPowerOfAttorney = {
  id: string
  reference?: string | null
  legal_text_version_id?: string | null
  signed_scope_snapshot?: unknown
  scope_summary?: unknown
  fullmakt_snapshot?: unknown
  evidence_payload?: unknown
  signer_name?: string | null
  signer_identity_number?: string | null
  method?: string | null
  metadata?: unknown
  status?: string | null
  revoked_at?: string | null
  valid_from?: string | null
  valid_to?: string | null
}

function normalizeTenantPowerOfAttorneyScopes(scopes: string[]): string[] {
  const normalized = Array.from(
    new Set(scopes.map((scope) => scope.trim().toLowerCase()).filter(Boolean)),
  ).sort()
  if (
    normalized.length === 0 ||
    !normalized.includes('supplier_switch') ||
    normalized.some((scope) => !TENANT_POWER_OF_ATTORNEY_SCOPES.has(scope))
  ) {
    throw new Error('POWER_OF_ATTORNEY_SCOPE_INVALID')
  }
  return normalized
}

function existingPowerOfAttorneyScopes(row: ExistingTenantPowerOfAttorney): string[] {
  const evidence = asRecord(row.evidence_payload)
  const snapshot = asRecord(row.fullmakt_snapshot)
  const summary = asRecord(row.scope_summary)
  const raw = Array.isArray(row.signed_scope_snapshot)
    ? row.signed_scope_snapshot
    : Array.isArray(evidence.scopes)
      ? evidence.scopes
      : Array.isArray(snapshot.scopes)
        ? snapshot.scopes
        : Array.isArray(summary.scopes)
          ? summary.scopes
          : []
  return Array.from(
    new Set(
      raw
        .map((scope) => String(scope).trim().toLowerCase())
        .filter(Boolean),
    ),
  ).sort()
}

function existingPowerOfAttorneyDocumentId(
  row: ExistingTenantPowerOfAttorney,
): string | null {
  const evidence = asRecord(row.evidence_payload)
  const snapshot = asRecord(row.fullmakt_snapshot)
  const metadata = asRecord(row.metadata)
  return (
    clean(evidence.legal_bundle_version_document_id) ??
    clean(snapshot.legal_bundle_version_document_id) ??
    clean(metadata.legal_bundle_document_id) ??
    clean(row.legal_text_version_id) ??
    null
  )
}

/**
 * A revoked, replaced, expired or rejected fullmakt has ended and stays ended:
 * the sync never updates it back into force. The shared rule in poaReadiness
 * is the one savePowerOfAttorney and document activation use as well.
 */
function existingPowerOfAttorneyHasEnded(row: ExistingTenantPowerOfAttorney): boolean {
  return powerOfAttorneyHasEnded(row)
}

function existingPowerOfAttorneyIsExternallySendable(
  row: ExistingTenantPowerOfAttorney,
): boolean {
  const evidence = asRecord(row.evidence_payload)
  const metadata = asRecord(row.metadata)
  return Boolean(
    clean(row.signer_name) &&
      clean(row.signer_identity_number) &&
      clean(row.method) &&
      (evidence.externally_sendable_at_capture === true ||
        evidence.capture_type === 'structured_complete' ||
        metadata.externally_sendable === true),
  )
}

async function listExistingPowerOfAttorneys(input: {
  companyId: string
  customerId: string
  reference: string | null
  contractId: string | null
}): Promise<ExistingTenantPowerOfAttorney[]> {
  const selection =
    'id,reference,legal_text_version_id,signed_scope_snapshot,scope_summary,fullmakt_snapshot,evidence_payload,signer_name,signer_identity_number,method,metadata,status,revoked_at,valid_from,valid_to'
  if (input.reference) {
    const byRef = await supabaseService
      .from('powers_of_attorney')
      .select(selection)
      .eq('company_id', input.companyId)
      .eq('customer_id', input.customerId)
      .eq('reference', input.reference)
      .order('created_at', { ascending: false })
      .limit(5)
    if (byRef.error) {
      if (isMissingPortalSchemaError(byRef.error)) return []
      throw byRef.error
    }
    return (byRef.data ?? []) as ExistingTenantPowerOfAttorney[]
  }

  let query = supabaseService
    .from('powers_of_attorney')
    .select(selection)
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .eq('scope', 'supplier_switch')
    .order('created_at', { ascending: false })
    .limit(25)
  query = input.contractId
    ? query.eq('contract_id', input.contractId)
    : query.is('contract_id', null)
  const result = await query
  if (result.error) {
    if (isMissingPortalSchemaError(result.error)) return []
    throw result.error
  }
  return (result.data ?? []) as ExistingTenantPowerOfAttorney[]
}

async function writePowerOfAttorney(input: {
  client: IntegrationApiClient
  identity: LinkedPortalIdentity
  refs: SyncRefs
  poa: TenantPowerOfAttorneyInput
  /** The resolved validity choice, checked before any write of the sync. */
  validity: PoaApiValidity | null
  baseMetadata: JsonRecord
}): Promise<{ result: 'created' | 'updated' | 'skipped'; signed: boolean }> {
  if (input.poa.accepted !== true) return { result: 'skipped', signed: false }

  const scopes = normalizeTenantPowerOfAttorneyScopes(input.poa.scope)
  const contractId = input.refs.contractId
  const siteId = input.refs.siteId
  const meteringPointId = input.refs.meteringPointId
  const reference = clean(input.poa.power_of_attorney_reference)
  // The fullmakt's own scopes decide the assignment of its package (23v).
  const legalDocument = await resolveLegalDocument({
    companyId: input.client.company_id,
    refs: input.refs,
    documentReference: input.poa.document_reference,
    assignment: customerLegalAssignmentForScopes(scopes),
    scopes,
  })
  const poaModule =
    legalDocument.modules.length === 1 ? legalDocument.modules[0] : null
  if (!poaModule || poaModule.acceptanceType !== 'power_of_attorney') {
    throw new Error('POWER_OF_ATTORNEY_DOCUMENT_REQUIRED')
  }

  const signerName = clean(input.poa.signer_name)
  const signerIdentityNumber = clean(input.poa.signer_identity_number)
  const method = clean(input.poa.method)
  const externallySendable = Boolean(
    signerName && signerIdentityNumber && method,
  )
  const acceptedAt = input.poa.accepted_at
  const now = new Date().toISOString()
  const status = externallySendable ? 'signed' : 'draft'
  // A validity choice gives the period resolved from the Stockholm acceptance
  // day (it agrees with any valid_from/valid_to sent); otherwise the sent dates,
  // and without them the Stockholm acceptance day (not the UTC date of
  // accepted_at). A fullmakt row without a last day gets it from the database
  // default rule (gridex_power_of_attorney_default_validity_v1, which records
  // its marker); the authorization scope gets the same day from the same rule.
  const validity = input.validity
  const validFrom = validity?.validFrom ?? clean(input.poa.valid_from) ?? stockholmDateForInstant(acceptedAt)
  const validTo = validity?.validTo ?? clean(input.poa.valid_to)
  const scopeValidTo = validTo ?? defaultPowerOfAttorneyLastValidDay(acceptedAt)
  const validityColumns = validity ? { valid_until: validity.validTo } : {}
  const captureType = externallySendable
    ? 'structured_complete'
    : 'legacy_weak_consent'
  const metadata = {
    ...input.baseMetadata,
    ...asRecord(input.poa.metadata),
    contract_application_id: input.refs.applicationId,
    document_reference: input.poa.document_reference,
    legal_bundle_version_id: legalDocument.legalBundleVersionId,
    legal_bundle_document_id: poaModule.id,
    legal_reference_kind: legalDocument.referenceKind,
    external_customer_id: input.identity.external_customer_id,
    externally_sendable: externallySendable,
    poa_capture_type: captureType,
    requires_completion: !externallySendable,
  }
  const fullmaktSnapshot = {
    ...asRecord(input.poa.metadata),
    legal_text: { id: poaModule.id, title: poaModule.title, version: poaModule.version, body: poaModule.body },
    document_reference: input.poa.document_reference,
    document_code: poaModule.moduleKey,
    document_version: poaModule.version,
    document_hash: poaModule.hash,
    accepted_document_reference: input.poa.document_reference,
    accepted_document_version: legalDocument.documentVersion,
    accepted_document_hash: legalDocument.documentHash,
    legal_bundle_version_id: legalDocument.legalBundleVersionId,
    legal_bundle_version_document_id: poaModule.id,
    scopes,
    accepted_at: acceptedAt,
    ...(validity ? { validity: validity.choice, valid_from: validity.validFrom, valid_to: validity.validTo } : {}),
  }
  const evidencePayload = {
    accepted: true,
    accepted_at: acceptedAt,
    verification_reference: publicReference('poa_verification', input.client.company_id, `${input.identity.customer_id}:${poaModule.id}:${acceptedAt}`),
    signature_verification_status: 'not_verified',
    method,
    scopes,
    signer_name: signerName,
    signer_identity_number: signerIdentityNumber,
    ip_address: clean(input.poa.ip_address),
    ip_address_source: clean(input.poa.ip_address) ? 'signer_reported' : null,
    user_agent: clean(input.poa.user_agent),
    legal_bundle_version_id: legalDocument.legalBundleVersionId,
    legal_bundle_version_document_id: poaModule.id,
    legal_text_version_id: poaModule.legalTextVersionId,
    legal_document_version: poaModule.version,
    legal_document_sha256: poaModule.hash,
    accepted_document_reference: input.poa.document_reference,
    accepted_document_version: legalDocument.documentVersion,
    accepted_document_sha256: legalDocument.documentHash,
    source: 'customer_portal_api',
    externally_sendable_at_capture: externallySendable,
    requires_completion: !externallySendable,
    capture_type: captureType,
    // Read by gridex_poa_portal_sync_validity_v1 (20261222510000), which repeats the check.
    ...(validity ? { validity_choice: validity.choice } : {}),
  }

  const existingRows = await listExistingPowerOfAttorneys({
    companyId: input.client.company_id,
    customerId: input.identity.customer_id,
    reference,
    contractId,
  })
  if (reference && existingRows.some(existingPowerOfAttorneyHasEnded)) {
    // The reference belongs to a fullmakt that has ended. It is never put back
    // into force, and the reference is unique per company, so a new fullmakt
    // needs a new reference.
    throw new Error('POWER_OF_ATTORNEY_REFERENCE_CONFLICT')
  }
  // Without a reference, an ended fullmakt with the same scope and document is
  // left as it is and the resend is recorded as a new fullmakt.
  const exactExisting = existingRows.filter((row) => !existingPowerOfAttorneyHasEnded(row)).find((row) => {
    const existingScopes = existingPowerOfAttorneyScopes(row)
    const exactScopes =
      existingScopes.length === scopes.length &&
      existingScopes.every((scope, index) => scope === scopes[index])
    return (
      exactScopes &&
      existingPowerOfAttorneyDocumentId(row) === poaModule.id
    )
  })
  if (reference && existingRows.length > 0 && !exactExisting) {
    // A reference is an immutable signer-facing identity. Reusing it with a
    // different legal document or scope would silently widen/rebind the POA.
    throw new Error('POWER_OF_ATTORNEY_REFERENCE_CONFLICT')
  }

  const fullPayload = nonNull({
    company_id: input.client.company_id,
    customer_id: input.identity.customer_id,
    contract_id: contractId,
    customer_site_id: siteId,
    site_id: siteId,
    metering_point_id: meteringPointId,
    scope: 'supplier_switch',
    status,
    signed_at: externallySendable ? acceptedAt : null,
    accepted_at: acceptedAt,
    valid_from: validFrom,
    valid_to: validTo,
    ...validityColumns,
    legal_text_version_id: poaModule.legalTextVersionId,
    signed_scope_snapshot: scopes,
    fullmakt_snapshot: fullmaktSnapshot,
    signer_name: signerName,
    signer_identity_number: signerIdentityNumber,
    method,
    evidence_payload: evidencePayload,
    accepted_ip: clean(input.poa.ip_address),
    accepted_user_agent: clean(input.poa.user_agent),
    accepted_source: 'customer_portal',
    reference,
    scope_summary: {
      scopes,
      supplier_switch: true,
      facility_information_lookup: scopes.includes(
        'facility_information_lookup',
      ),
      contract_id: contractId,
      customer_site_id: siteId,
      metering_point_id: meteringPointId,
    },
    metadata,
    updated_at: now,
  })

  const fallbackPayload = nonNull({
    company_id: input.client.company_id,
    customer_id: input.identity.customer_id,
    site_id: siteId,
    metering_point_id: meteringPointId,
    scope: 'supplier_switch',
    // A legacy schema that cannot persist the complete signer/evidence snapshot
    // must never surface the POA as signed. It remains fail-closed until the
    // canonical schema is available and the same exact authorization is completed.
    status: 'draft',
    signed_at: null,
    valid_from: validFrom,
    valid_to: validTo,
    ...validityColumns,
    reference,
    scope_summary: { scopes },
    fullmakt_snapshot: fullmaktSnapshot,
    metadata: {
      ...metadata,
      desired_status: status,
      legacy_schema_fallback: true,
      externally_sendable: false,
      requires_completion: true,
    },
    updated_at: now,
  })

  let powerOfAttorneyId: string | null = exactExisting?.id ?? null
  const resultKind: 'created' | 'updated' = exactExisting ? 'updated' : 'created'
  let persistedAsSigned =
    exactExisting?.status === 'signed' &&
    existingPowerOfAttorneyIsExternallySendable(exactExisting)

  if (!exactExisting || (externallySendable && !persistedAsSigned)) {
    // Update only the row as it was read: if it was revoked or otherwise changed
    // meanwhile, nothing is updated and the sync fails without persisting.
    const stillOpen: JsonRecord = exactExisting?.status ? { status: exactExisting.status } : {}
    for (const payload of [fullPayload, fallbackPayload]) {
      const updatePayload = exactExisting ? { ...payload } : payload
      if (
        exactExisting &&
        Array.isArray(exactExisting.signed_scope_snapshot) &&
        exactExisting.signed_scope_snapshot.length === 0
      ) {
        // The database protects an already-created POA scope snapshot from any
        // mutation. Legacy rows may still be completed without rewriting that
        // column because the same exact scopes are already present in their
        // captured scope_summary/fullmakt evidence.
        delete updatePayload.signed_scope_snapshot
      }
      const result = exactExisting
        ? await supabaseService
            .from('powers_of_attorney')
            .update(updatePayload)
            .eq('id', exactExisting.id)
            .eq('company_id', input.client.company_id)
            .match(stillOpen)
            .is('revoked_at', null)
            .select('id,status')
            .maybeSingle()
        : await supabaseService
            .from('powers_of_attorney')
            .insert({ ...payload, created_at: now })
            .select('id,status')
            .maybeSingle()
      if (!result.error) {
        powerOfAttorneyId = clean(result.data?.id)
        persistedAsSigned = result.data?.status === 'signed'
        break
      }
      if (!isMissingPortalSchemaError(result.error)) {
        if (result.error.code === '23514' && payload.status === 'signed') {
          const retry = {
            ...updatePayload,
            status: 'draft',
            signed_at: null,
            metadata: {
              ...metadata,
              desired_status: 'signed',
              status_constraint_retry: true,
            },
          }
          const retryResult = exactExisting
            ? await supabaseService
                .from('powers_of_attorney')
                .update(retry)
                .eq('id', exactExisting.id)
                .eq('company_id', input.client.company_id)
                .match(stillOpen)
                .is('revoked_at', null)
                .select('id,status')
                .maybeSingle()
            : await supabaseService
                .from('powers_of_attorney')
                .insert({ ...retry, created_at: now })
                .select('id,status')
                .maybeSingle()
          if (!retryResult.error) {
            powerOfAttorneyId = clean(retryResult.data?.id)
            persistedAsSigned = false
            break
          }
        }
        throw result.error
      }
    }
  }

  if (!powerOfAttorneyId) {
    // An explicitly accepted POA may never disappear into a successful sync
    // summary. Missing/old schema must fail the request so the tenant retries
    // after OPS has been upgraded instead of starting a switch without proof.
    throw new Error('POWER_OF_ATTORNEY_PERSISTENCE_FAILED')
  }

  if (externallySendable && persistedAsSigned) {
    await completePoaCaptureEvidence({ companyId: input.client.company_id, customerId: input.identity.customer_id, powerOfAttorneyId }, {
      signerName, signerIdentity: signerIdentityNumber, method, acceptedAt, signerIp: clean(input.poa.ip_address),
    })
    await ensureAuthorizationDocumentFromPowerOfAttorney({
      companyId: input.client.company_id,
      customerId: input.identity.customer_id,
      powerOfAttorneyId,
      actorUserId: null,
      siteId,
      meteringPointId,
      contractId,
      reference,
      source: 'customer_portal_api',
      validFrom,
      validTo: scopeValidTo,
      coverage: powerOfAttorneyCoverageFromScopes(scopes),
      signedScopes: scopes,
      metadata: {
        application_id: input.refs.applicationId,
        legal_bundle_version_id: legalDocument.legalBundleVersionId,
        legal_bundle_version_document_id: poaModule.id,
        document_reference: input.poa.document_reference,
      },
    })
    try {
      await ensurePoaPdfArchive({ companyId: input.client.company_id, customerId: input.identity.customer_id, powerOfAttorneyId })
    } catch (error) {
      // A known cause keeps its own code: the signed fullmakt stays, but no PDF
      // can be made until staff resolve it, so an identical retry cannot succeed.
      const issue = poaArchiveFailureIssue(error)
      if (issue) throw new ApiInputError(issue.message, issue.code.toUpperCase(), 409, 'power_of_attorney')
      throw error
    }
  }

  return { result: resultKind, signed: externallySendable && persistedAsSigned }
}

const METERING_POINT_OWNER_CONFLICT_TASK = 'metering_point_owner_conflict'
type ScopedQuery = ReturnType<ReturnType<typeof supabaseService.from>['select']>

/** Same rule as gridex_normalize_metering_point_id (the uniqueness key per company). */
function normalizedMeteringPointId(value: string): string | null {
  return value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || null
}

/** One task per company, claiming customer, held point and current holder. The deterministic
 * primary key makes concurrent syncs create a single task without a new constraint. A closed
 * task stays closed for the same holder; a new holder of the point is a new conflict. */
export function meteringPointOwnerConflictTaskId(companyId: string, customerId: string, pointId: string, holderCustomerId: string): string {
  const hex = createHash('sha256')
    .update(`gridex:metering-point-owner-conflict:v2:${companyId}:${customerId}:${pointId}:${holderCustomerId}`)
    .digest('hex')
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** metering_points has one row per company and point, and a supply period needs the point's
 * customer. A point another customer of the company holds therefore needs a verified move or
 * supplier change before it can be linked: it becomes one operator task, never a silent drop.
 * Time-bound customers per metering point belong to step 9 of the Ediel correction plan.
 * Returns false when the unique violation is not another customer's point. */
async function openMeteringPointOwnerConflictTask(input: {
  companyId: string
  customerId: string
  siteId: string
  meteringPointId: string
  apiClientId: string
}): Promise<boolean> {
  const normalized = normalizedMeteringPointId(input.meteringPointId)
  if (!normalized) return false
  const db = tenantDb(input.companyId)
  const holder = await (db.from('metering_points').select('id,customer_id,customer_site_id,site_id') as ScopedQuery)
    .eq('normalized_metering_point_id', normalized)
    .limit(1)
    .maybeSingle()
  if (holder.error) throw holder.error
  const point = holder.data as JsonRecord | null
  const holderCustomerId = clean(point?.customer_id)
  if (!point?.id || !holderCustomerId || holderCustomerId === input.customerId) return false

  const task = await (db.from('customer_operation_tasks').upsert({
    id: meteringPointOwnerConflictTaskId(input.companyId, input.customerId, String(point.id), holderCustomerId),
    customer_id: input.customerId,
    site_id: input.siteId,
    task_type: METERING_POINT_OWNER_CONFLICT_TASK,
    status: 'open',
    priority: 'high',
    title: 'Mätpunkten finns redan hos annan kund i bolaget',
    description: `Verifiera anspråket. Mätpunkten ${input.meteringPointId} finns redan hos annan kund i bolaget; vid bekräftat byte eller flytt måste mätpunkten föras över till den här kunden innan leveransen kan starta.`,
    metadata: {
      source: 'tenant_api',
      api_client_id: input.apiClientId,
      reason: 'metering_point_owned_by_other_customer',
      metering_point_external_id: input.meteringPointId,
      existing_metering_point_id: point.id,
      existing_customer_id: holderCustomerId,
      existing_site_id: clean(point.customer_site_id) ?? clean(point.site_id),
    },
  }, { onConflict: 'id', ignoreDuplicates: true }) as PromiseLike<{ error: unknown }>)
  if (task.error) throw task.error
  return true
}

/** Free metadata from a tenant can never change how the supply starts; only the stated fields can. */
function supplyStartMetadata(site: unknown, stated: ReturnType<typeof supplyStartFieldsFromEntry> | null): JsonRecord {
  const stored = asRecord(asRecord(site).metadata)
  return {
    process_type: stored.process_type ?? stored.processType,
    processType: undefined,
    requested_start_date: stored.requested_start_date,
    ...stated?.metadata,
  }
}

async function syncFacilityData(input: {
  client: IntegrationApiClient
  identity: LinkedPortalIdentity
  refs: SyncRefs
  facility: TenantFacilityDataInput | undefined
  baseMetadata: JsonRecord
}): Promise<{ updated: boolean; metering_point_created: boolean; skipped: boolean }> {
  const facility = input.facility
  if (!facility) return { updated: false, metering_point_created: false, skipped: true }

  const facilityId = clean(facility.facility_id)
  const meteringPointId = clean(facility.metering_point_id) ?? clean(facility.meter_point_id)
  const facilityReference = clean(facility.facility_reference)
  let requestedSiteId = input.refs.siteId
  if (facilityReference) {
    const siteResult = await supabaseService
      .from('customer_sites')
      .select('id')
      .eq('company_id', input.client.company_id)
      .eq('customer_id', input.identity.customer_id)
      .eq('facility_reference', facilityReference)
      .limit(1)
      .maybeSingle()
    if (siteResult.error) throw siteResult.error
    if (!siteResult.data?.id) throw new Error('FACILITY_REFERENCE_NOT_FOUND')
    requestedSiteId = siteResult.data.id
  }
  const address = asRecord(facility.address)
  const addressStreet = clean(address.street) ?? clean(facility.street)
  const addressPostalCode = clean(address.postal_code) ?? clean(address.postalCode) ?? clean(facility.postal_code) ?? clean(facility.postalCode)
  const addressCity = clean(address.city) ?? clean(facility.city)
  const addressCountry = clean(address.country) ?? clean(facility.country) ?? 'SE'
  const careOf = clean(address.care_of) ?? clean(address.careOf) ?? clean(facility.care_of)
  const apartmentNumber = clean(address.apartment_number) ?? clean(address.apartmentNumber) ?? clean(facility.apartment_number)
  const hasAddressPayload = Boolean(addressStreet || addressPostalCode || addressCity)

  if (!requestedSiteId && !hasAddressPayload && !facilityId && !meteringPointId) {
    return { updated: false, metering_point_created: false, skipped: true }
  }

  const site = hasAddressPayload
    ? await createOrUpdateCustomerSiteFromAddress({
        companyId: input.client.company_id,
        customerId: input.identity.customer_id,
        siteId: requestedSiteId,
        facilityId,
        address: {
          street: addressStreet,
          postalCode: addressPostalCode,
          city: addressCity,
          country: addressCountry,
          careOf,
          apartmentNumber,
          source: 'tenant_api',
          sourceReference: input.identity.external_customer_id ?? input.identity.customer_number,
          claimedGridOwnerId: clean(facility.claimed_grid_owner_id) ?? clean(facility.grid_owner_id),
          metadata: { ...input.baseMetadata, ...asRecord(facility.metadata), supplied_verified_at: clean(facility.verified_at) },
        },
      })
    : requestedSiteId
      ? { siteId: requestedSiteId, address: null }
      : null

  if (!site?.siteId) return { updated: false, metering_point_created: false, skipped: true }
  const siteId = site.siteId
  const now = new Date().toISOString()

  // How the supply starts is only written when the payload says something about it,
  // and a type that is already chosen is kept when the payload states none.
  const currentSite = await (tenantDb(input.client.company_id).from('customer_sites').select('metadata') as ScopedQuery)
    .eq('customer_id', input.identity.customer_id).eq('id', siteId).maybeSingle()
  if (currentSite.error && !isMissingPortalSchemaError(currentSite.error)) throw currentSite.error
  const currentSiteRow = currentSite.data as { metadata?: unknown } | null
  const statesStart = Boolean(clean(facility.start_type) || clean(facility.move_in_date) || clean(facility.requested_start_date))
  const supplyStart = statesStart
    ? supplyStartFieldsFromEntry({
        type: parseSupplyStartType(facility.start_type) ?? chosenSupplyStartType(currentSiteRow),
        moveInDate: clean(facility.move_in_date),
        requestedStartDate: clean(facility.requested_start_date),
      })
    : null

  // Tenant-provided grid-owner/grid-area/verification values are hints only.
  // They never set operational route readiness or verified facility state.
  const sitePayload: JsonRecord = nonNull({
    facility_id: facilityId,
    metadata: {
      ...asRecord(currentSiteRow?.metadata),
      ...input.baseMetadata,
      ...asRecord(facility.metadata),
      ...supplyStartMetadata(currentSiteRow, supplyStart),
      facility_synced_at: now,
      claimed_grid_owner_id: clean(facility.claimed_grid_owner_id) ?? clean(facility.grid_owner_id),
      claimed_grid_area_code: clean(facility.grid_area_code),
      claimed_price_area_code: clean(facility.price_area_code),
      supplied_verified_at: clean(facility.verified_at),
    },
    facility_data_status: 'unverified',
    updated_at: now,
  })
  if (supplyStart) sitePayload.move_in_date = supplyStart.move_in_date

  const siteUpdate = await supabaseService
    .from('customer_sites')
    .update(sitePayload)
    .eq('company_id', input.client.company_id)
    .eq('customer_id', input.identity.customer_id)
    .eq('id', siteId)
    .select('id')
    .maybeSingle()
  if (siteUpdate.error && !isMissingPortalSchemaError(siteUpdate.error)) throw siteUpdate.error

  let created = false
  if (meteringPointId) {
    const existing = await supabaseService
      .from('metering_points')
      .select('id')
      .eq('company_id', input.client.company_id)
      .eq('customer_id', input.identity.customer_id)
      .eq('site_id', siteId)
      .eq('metering_point_id', meteringPointId)
      .limit(1)
      .maybeSingle()
    if (existing.error && !isMissingPortalSchemaError(existing.error)) throw existing.error

    const mpPayload = nonNull({
      company_id: input.client.company_id,
      customer_id: input.identity.customer_id,
      site_id: siteId,
      customer_site_id: siteId,
      metering_point_id: meteringPointId,
      meter_point_id: meteringPointId,
      site_facility_id: facilityId,
      status: 'pending_verification',
      verification_status: 'pending_verification',
      metadata: {
        ...input.baseMetadata,
        ...asRecord(facility.metadata),
        source: 'tenant_api',
        claimed_grid_owner_id: clean(facility.claimed_grid_owner_id) ?? clean(facility.grid_owner_id),
        claimed_grid_area_code: clean(facility.grid_area_code),
        claimed_price_area_code: clean(facility.price_area_code),
      },
      updated_at: now,
    })
    const write = existing.data?.id
      ? await supabaseService.from('metering_points').update(mpPayload).eq('id', existing.data.id).eq('company_id', input.client.company_id)
      : await supabaseService.from('metering_points').insert(mpPayload).select('id').maybeSingle()
    const duplicatePoint = !existing.data?.id && (write.error as { code?: unknown } | null)?.code === '23505'
    // Steg 9: en ny kund på en mätpunkt som bolaget redan har flyttas till den nya
    // kunden när den tidigare kundens leverans har slutat före inflyttningen.
    const transfer = duplicatePoint
      ? await transferMeteringPointToNewCustomer({
        companyId: input.client.company_id, externalMeteringPointId: meteringPointId,
        newCustomerId: input.identity.customer_id, newCustomerSiteId: siteId,
        effectiveDate: clean(facility.move_in_date),
      })
      : null
    if (transfer?.transferred) {
      const moved = await supabaseService.from('metering_points').update(mpPayload)
        .eq('id', transfer.meteringPointId).eq('company_id', input.client.company_id)
      if (moved.error && !isMissingPortalSchemaError(moved.error)) throw moved.error
    }
    const ownerConflict = duplicatePoint && !transfer?.transferred
      && await openMeteringPointOwnerConflictTask({
        companyId: input.client.company_id, customerId: input.identity.customer_id, siteId, meteringPointId,
        apiClientId: input.client.id,
      })
    if (write.error && !ownerConflict && !transfer?.transferred && !isMissingPortalSchemaError(write.error)) throw write.error
    created = Boolean(!ownerConflict && !existing.data?.id && (write.data as { id?: string } | null)?.id)
  }

  if (input.refs.applicationId) {
    const applicationUpdate = await supabaseService
      .from('website_customer_applications')
      .update({
        customer_site_id: siteId,
        metering_point_id: meteringPointId ?? input.refs.meteringPointId,
        status: hasAddressPayload ? 'needs_address_resolution' : undefined,
        updated_at: now,
      })
      .eq('company_id', input.client.company_id)
      .eq('id', input.refs.applicationId)
    if (applicationUpdate.error && !isMissingPortalSchemaError(applicationUpdate.error)) throw applicationUpdate.error
  }

  if (hasAddressPayload && site.address?.status !== 'conflict' && site.address?.status !== 'incomplete') {
    // The facility gate judges a contract's own metering point only when the
    // contract is known: the customer's latest contract counts when it is
    // their sole contract on exactly this site. Otherwise the old gate decides.
    const contractId = await soleSiteContractId({
      companyId: input.client.company_id,
      customerId: input.identity.customer_id,
      siteId,
      expectedContractId: input.refs.contractId,
    })
    await enqueueCustomerDataRequestAutomation({
      companyId: input.client.company_id,
      customerId: input.identity.customer_id,
      siteId,
      meteringPointId: null,
      ...(contractId ? { contractId } : {}),
    })
  }

  return { updated: Boolean(siteUpdate.data?.id) || Boolean(site.address), metering_point_created: created, skipped: false }
}

async function syncCustomerProfile(input: {
  client: IntegrationApiClient
  identity: LinkedPortalIdentity
  profile: TenantCustomerSyncPayload['profile']
}): Promise<{ updated: boolean; skipped: boolean }> {
  if (!input.profile || Object.keys(input.profile).length === 0) {
    return { updated: false, skipped: true }
  }
  const profile = input.profile
  const profileValue = (field: keyof NonNullable<TenantCustomerSyncPayload['profile']>) =>
    Object.hasOwn(profile, field) && profile[field] !== undefined ? clean(profile[field]) : undefined
  const existing = await supabaseService
    .from('customers')
    .select('metadata')
    .eq('company_id', input.client.company_id)
    .eq('id', input.identity.customer_id)
    .maybeSingle()
  if (existing.error) throw existing.error
  const payload = nonNull({
    first_name: profileValue('first_name'),
    last_name: profileValue('last_name'),
    full_name: profileValue('full_name'),
    company_name: profileValue('company_name'),
    phone: profileValue('phone'),
    invoice_email: profileValue('invoice_email'),
    preferred_language: profileValue('language_code'),
    metadata: input.profile.timezone
      ? { ...asRecord(existing.data?.metadata), portal_timezone: input.profile.timezone }
      : undefined,
    updated_at: new Date().toISOString(),
  })
  const result = await supabaseService
    .from('customers')
    .update(payload)
    .eq('company_id', input.client.company_id)
    .eq('id', input.identity.customer_id)
    .select('id')
    .maybeSingle()
  if (result.error) throw result.error
  return { updated: Boolean(result.data?.id), skipped: false }
}

const TENANT_SYNC_EVENT_SOURCE = 'tenant_customer_sync_api'

type SyncEventContext = {
  client: IntegrationApiClient
  identity: LinkedPortalIdentity
  type: string
  refs: SyncRefs
}

function tenantSyncEventKey({ client, identity, type, refs }: SyncEventContext) {
  return `tenant-sync:${client.id}:${identity.customer_id}:${type}:${refs.applicationId ?? refs.contractId ?? 'customer'}`
}

async function emitSyncEvent(input: SyncEventContext & {
  payload?: JsonRecord
  events: string[]
}) {
  await emitDomainEvent({
    companyId: input.client.company_id,
    eventType: input.type,
    aggregateType: 'customer',
    aggregateId: input.identity.customer_id,
    subjectCustomerId: input.identity.customer_id,
    source: TENANT_SYNC_EVENT_SOURCE,
    idempotencyKey: tenantSyncEventKey(input),
    payload: {
      customer_id: input.identity.customer_id,
      customer_number: input.identity.customer_number,
      external_customer_id: input.identity.external_customer_id,
      contract_id: input.refs.contractId,
      customer_site_id: input.refs.siteId,
      metering_point_id: input.refs.meteringPointId,
      ...(input.payload ?? {}),
    },
  })
  input.events.push(input.type)
}

async function replayDocumentSyncEvent(input: Omit<SyncEventContext, 'type'> & {
  documentId: string
  events: string[]
}) {
  const type = 'document.created'
  const companyId = input.client.company_id
  const customerId = input.identity.customer_id
  const idempotencyKey = `tenant-sync:document-created:v1:${companyId}:${customerId}:${input.documentId}`
  const payloadEvidence = { document_id: input.documentId }
  // An update can repair the outbox for a proven prior creation. An aggregate
  // event with no document identity cannot witness this document's creation.
  const existing = await replayScopedDomainEvent({
    companyId, eventType: type, aggregateType: 'customer', aggregateId: customerId,
    subjectCustomerId: customerId, source: TENANT_SYNC_EVENT_SOURCE, idempotencyKey,
    historicalIdempotencyKey: tenantSyncEventKey({ ...input, type }), payloadEvidence,
  })
  if (existing) input.events.push(type)
}

export async function syncTenantCustomerRecords(input: {
  client: IntegrationApiClient
  identity: LinkedPortalIdentity
  payload: TenantCustomerSyncPayload
}) {
  const refs = await getLatestRefs(input.client, input.identity)
  const summary: SyncSummary = {
    documents: { created: 0, updated: 0, skipped: 0 },
    legal_acceptances: { created: 0, existing: 0, skipped: 0 },
    powers_of_attorney: { created: 0, updated: 0, skipped: 0 },
    profile: { updated: false, skipped: true },
    facility_data: { processed: 0, updated: 0, metering_point_created: 0, skipped: 0 },
    events: [],
  }
  const baseMetadata = {
    source: 'tenant_api',
    api_client_id: input.client.id,
    external_customer_id: input.identity.external_customer_id ?? clean(input.payload.external_customer_id),
    customer_number: input.identity.customer_number ?? clean(input.payload.customer_number),
    synced_at: new Date().toISOString(),
    ...(input.payload.metadata ?? {}),
  }

  // The fullmakt validity is judged before anything is written, so a refused
  // choice leaves the profile, acceptances and documents of the request unsaved.
  const poaValidity = input.payload.power_of_attorney ? resolveSyncPoaValidity(input.payload.power_of_attorney) : null

  const acceptances = Array.isArray(input.payload.legal_acceptances) ? input.payload.legal_acceptances : []
  const legalPreflight = acceptances.length > 0
    ? await preflightLegalAcceptances({ client: input.client, identity: input.identity, acceptances })
    : null

  summary.profile = await syncCustomerProfile({
    client: input.client,
    identity: input.identity,
    profile: input.payload.profile,
  })

  if (legalPreflight) {
    for (const { acceptance, legalDocument } of legalPreflight.acceptances) {
      const result = await syncLegalAcceptance({
        client: input.client,
        identity: input.identity,
        refs: legalPreflight.refs,
        acceptance,
        baseMetadata,
        legalDocument,
      })
      summary.legal_acceptances[result === 'created' ? 'created' : result === 'existing' ? 'existing' : 'skipped']++
    }
  }

  if (input.payload.power_of_attorney) {
    const poa = input.payload.power_of_attorney
    const poaResult = await writePowerOfAttorney({ client: input.client, identity: input.identity, refs, poa, validity: poaValidity, baseMetadata })
    summary.powers_of_attorney[poaResult.result === 'created' ? 'created' : poaResult.result === 'updated' ? 'updated' : 'skipped']++
    if (poaResult.signed) {
      await emitSyncEvent({ client: input.client, identity: input.identity, type: 'power_of_attorney.signed', refs, events: summary.events })
    }
  }

  const documents = Array.isArray(input.payload.documents) ? input.payload.documents : []
  for (const document of documents) {
    const write = await writeDocument({ client: input.client, identity: input.identity, refs, document, baseMetadata })
    summary.documents[write.result]++
    if (write.result === 'created') summary.events.push('document.created')
    if (write.result === 'updated') {
      await replayDocumentSyncEvent({
        client: input.client, identity: input.identity, refs, documentId: write.documentId, events: summary.events,
      })
    }
  }

  for (const facility of input.payload.facility_data ?? []) {
    const facilityResult = await syncFacilityData({ client: input.client, identity: input.identity, refs, facility, baseMetadata })
    summary.facility_data.processed += 1
    if (facilityResult.updated) summary.facility_data.updated += 1
    if (facilityResult.metering_point_created) summary.facility_data.metering_point_created += 1
    if (facilityResult.skipped) summary.facility_data.skipped += 1
    if (!facilityResult.skipped) {
      await emitSyncEvent({
        client: input.client,
        identity: input.identity,
        type: facilityResult.metering_point_created ? 'facility_data.verified' : 'facility_data.received',
        refs,
        events: summary.events,
      })
    }
  }

  if (!refs.meteringPointId && !(input.payload.facility_data ?? []).some((item) => item.metering_point_id)) {
    await emitSyncEvent({ client: input.client, identity: input.identity, type: 'contract.needs_facility_data', refs, events: summary.events })
  }

  return {
    customer_id: input.identity.customer_id,
    customer_number: input.identity.customer_number,
    external_customer_id: input.identity.external_customer_id,
    refs,
    summary,
  }
}
