import { resolveSupplyStartType, siteRequestedStartDate, storedSupplyProcessType } from '@/lib/operations/supplyStartType'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { requireUuid } from '@/lib/validation/uuid'
import { powerOfAttorneyIsWithinValidity } from '@/lib/customers/poaReadiness'
import { poaCoversFacility } from '@/lib/customer-operations/poaFacilityCoverage'

export type CustomerProcessType =
  | 'supplier_switch_existing_site'
  | 'move_in'
  | 'move_out'
  | 'takeover'
  | 'unknown'

export type RequiredAuthorizationOperation =
  | 'facility_information'
  | 'supplier_switch'
  | 'metering_data'
  | 'billing_underlay'

export type ProcessBlocker = {
  code: string
  message: string
  source: string
}

export type AuthorizationResolution = {
  allowed: boolean
  authorizationId: string | null
  powerOfAttorneyId: string | null
  scope: RequiredAuthorizationOperation
  validFrom: string | null
  validUntil: string | null
  evidence: Record<string, unknown>
  blockers: ProcessBlocker[]
}

export type ContractOperationalReadiness = {
  ready: boolean
  contractId: string | null
  status: string | null
  requestedStartDate: string | null
  blockers: ProcessBlocker[]
  evidence: Record<string, unknown>
}

export type ProdatCustomerProcessVariant = {
  processType: CustomerProcessType
  z01Variant: 'L' | 'LK' | null
  z01Reason: 'Z22' | 'Z23' | null
  expectedZ02Variant: 'L' | 'LK' | null
  z03Variant: 'L' | 'LK' | null
  supported: boolean
  blockerCode: string | null
}

export type CustomerSiteProcessContext = {
  companyId: string
  customerId: string
  siteId: string
  contractId: string | null
  meteringPointId: string | null
  processType: CustomerProcessType
  gridOwnerId: string | null
  gridAreaCode: string | null
  priceAreaCode: string | null
  facilityId: string | null
  meteringPointExternalId: string | null
  contractReady: boolean
  authorizationReady: boolean
  facilityReady: boolean
  gridOwnerReady: boolean
  routeReady: boolean
  /** False when case, metering point or grid owner cannot be chosen unambiguously for the contract. */
  selectionReady: boolean
  currentSupplier: {
    id: string | null
    name: string | null
    orgNumber: string | null
    edielId: string | null
    explicitlyUnknown: boolean
  }
  requestedStartDate: string | null
  blockers: ProcessBlocker[]
  warnings: ProcessBlocker[]
  evidence: Record<string, unknown>
}

type JsonRecord = Record<string, unknown>

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function missingSchema(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

function normalizeProcessType(value: unknown): CustomerProcessType | null {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (['supplier_switch_existing_site', 'supplier_switch', 'switch', 'existing_site'].includes(normalized)) return 'supplier_switch_existing_site'
  if (['move_in', 'move-in', 'inflytt'].includes(normalized)) return 'move_in'
  if (['move_out', 'move-out', 'utflytt'].includes(normalized)) return 'move_out'
  if (['takeover', 'overtagande', 'övertagande'].includes(normalized)) return 'takeover'
  if (normalized === 'unknown') return 'unknown'
  return null
}

function explicitProcessType(...sources: unknown[]): CustomerProcessType | null {
  for (const source of sources) {
    const value = record(source)
    const candidate = normalizeProcessType(
      value.process_type ?? value.processType ?? value.customer_process_type ?? value.customerProcessType,
    )
    if (candidate) return candidate
  }
  return null
}

// A selection query never truncates silently: above this many rows the
// caller gets a review blocker instead of a choice made on a partial list.
export const SELECTION_ROW_CAP = 1000

// Rows that have not been signed yet do not end a pre-contract chain.
const PRE_SIGNATURE_POA_STATUSES = new Set([
  'draft', 'created', 'pending', 'pending_signature', 'awaiting_signature', 'sent', 'pending_verification',
])

type LinkedValue = { value: string | null; values: string[]; fields: string[]; conflict: boolean }

/** All present link fields must agree; a single agreed value is the link. */
export function linkedValue(row: JsonRecord, fields: readonly string[]): LinkedValue {
  const present = fields
    .map((field) => [field, clean(row[field])?.toLowerCase() ?? null] as const)
    .filter((entry): entry is readonly [string, string] => entry[1] !== null)
  const values = [...new Set(present.map(([, value]) => value))]
  return {
    value: values.length === 1 ? values[0] : null,
    values,
    fields: present.map(([field]) => field),
    conflict: values.length > 1,
  }
}

/** Tenant columns are compared when the row carries them (defence in depth). */
function sameScopeValue(actual: unknown, expected: string): boolean {
  const value = clean(actual)
  return value === null || value.toLowerCase() === expected
}

function createdAtMs(row: JsonRecord): number {
  const parsed = Date.parse(String(row.created_at ?? ''))
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY
}

/** created_at desc, id desc: deterministic on equal timestamps, as in SQL. */
export function newestFirst(a: JsonRecord, b: JsonRecord): number {
  const leftAt = createdAtMs(a)
  const rightAt = createdAtMs(b)
  if (leftAt !== rightAt) return rightAt > leftAt ? 1 : -1
  const left = String(a.id ?? '').toLowerCase()
  const right = String(b.id ?? '').toLowerCase()
  return left === right ? 0 : left < right ? 1 : -1
}

function governingRejection(row: JsonRecord, now: Date, contractBound: boolean): string | null {
  const status = String(row.status ?? '').trim().toLowerCase()
  if (clean(row.revoked_at)) return 'revoked'
  if (status !== 'signed') return `status_${status || 'missing'}`
  if (contractBound) {
    const acceptedAt = Date.parse(String(clean(row.accepted_at) ?? clean(row.signed_at) ?? ''))
    if (!Number.isFinite(acceptedAt) || acceptedAt > now.getTime()) return 'not_accepted_at_check_time'
  }
  // One validity rule with read paths and SQL: Stockholm calendar days, earliest end wins.
  if (!powerOfAttorneyIsWithinValidity(row, now)) return 'outside_validity'
  return null
}

async function meteringPointsOnSite(input: {
  companyId: string
  customerId: string
  siteId: string
  ids: string[]
}): Promise<Set<string> | null> {
  const result = await tenantSelect(input.companyId, 'metering_points', 'id,company_id,customer_id,site_id,customer_site_id')
    .eq('customer_id', input.customerId)
    .in('id', input.ids)
  if (result.error) {
    if (missingSchema(result.error)) return null
    throw result.error
  }
  const onSite = new Set<string>()
  for (const row of (result.data ?? []) as JsonRecord[]) {
    if (!sameScopeValue(row.company_id, input.companyId) || !sameScopeValue(row.customer_id, input.customerId)) continue
    const sites = [clean(row.site_id)?.toLowerCase(), clean(row.customer_site_id)?.toLowerCase()]
    if (sites.includes(input.siteId)) onSite.add(String(row.id).toLowerCase())
  }
  return onSite
}

function poaAllowsOperation(row: JsonRecord, required: RequiredAuthorizationOperation): boolean {
  const values = new Set<string>()
  const add = (value: unknown) => {
    if (typeof value === 'string') values.add(value.trim().toLowerCase())
    if (Array.isArray(value)) value.forEach(add)
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.entries(value as JsonRecord).forEach(([key, nested]) => {
        if (nested === true) values.add(key.trim().toLowerCase())
        add(nested)
      })
    }
  }
  add(row.scope)
  add(row.scope_summary)
  add(row.signed_scope_snapshot)
  add(row.fullmakt_snapshot)

  // The shared rule (lib/customers/poaPurposes): a move-out fullmakt gives grid-owner
  // information like a switch (owner decision 2026-12-19) but never the switch; a
  // stated facility lookup gives metering data (plan row 20v).
  if (required === 'supplier_switch') {
    // As the Z03 gate (gridex_supplier_switch_power_of_attorney_v1): a non-empty
    // signed list must name the switch itself; the scope text alone is not enough.
    const signed = Array.isArray(row.signed_scope_snapshot) ? row.signed_scope_snapshot : []
    if (signed.length > 0 && !signed.includes('supplier_switch')) return false
    return values.has('supplier_switch')
  }
  if (required === 'facility_information') {
    return values.has('facility_information_lookup') || values.has('grid_owner_data') || values.has('supplier_switch') || values.has('move_out')
  }
  if (required === 'metering_data') return values.has('meter_data') || values.has('metering_data') || values.has('facility_information_lookup')
  return values.has('billing_handoff') || values.has('billing_underlay')
}

function authorizationCoverageColumn(required: RequiredAuthorizationOperation):
  | 'covers_grid_owner_data'
  | 'covers_current_supplier_contract'
  | 'covers_metering_data'
  | null {
  if (required === 'facility_information') return 'covers_grid_owner_data'
  if (required === 'supplier_switch') return 'covers_current_supplier_contract'
  if (required === 'metering_data') return 'covers_metering_data'
  return null
}

export function resolveProdatCustomerProcessVariant(processType: CustomerProcessType): ProdatCustomerProcessVariant {
  if (processType === 'supplier_switch_existing_site') {
    return {
      processType,
      z01Variant: 'L',
      z01Reason: 'Z22',
      expectedZ02Variant: 'L',
      z03Variant: 'L',
      supported: true,
      blockerCode: null,
    }
  }
  if (processType === 'move_in') {
    return {
      processType,
      z01Variant: 'LK',
      z01Reason: 'Z23',
      expectedZ02Variant: 'LK',
      z03Variant: 'LK',
      supported: true,
      blockerCode: null,
    }
  }
  return {
    processType,
    z01Variant: null,
    z01Reason: null,
    expectedZ02Variant: null,
    z03Variant: null,
    supported: false,
    blockerCode: processType === 'unknown' ? 'process_type_unknown' : 'process_type_not_supported_for_z01_z03',
  }
}

export async function isContractOperationallyReadyForSite(input: {
  companyId: string
  customerId: string
  siteId: string
  contractId?: string | null
}): Promise<ContractOperationalReadiness> {
  const companyId = requireUuid(input.companyId, 'company_id')
  const customerId = requireUuid(input.customerId, 'customer_id')
  const siteId = requireUuid(input.siteId, 'customer_site_id')
  const blockers: ProcessBlocker[] = []

  const requestedContractId = clean(input.contractId) ? requireUuid(input.contractId, 'customer_contract_id') : null
  let query = supabaseService
    .from('customer_contracts')
    .select('id,status,signed_at,requested_start_date,starts_at,customer_site_id,site_id,legal_readiness_status,metadata')
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
    .or(`customer_site_id.eq.${siteId},site_id.eq.${siteId}`)
    .in('status', ['signed', 'active'])
  if (requestedContractId) query = query.eq('id', requestedContractId)
  // Without a caller-given contract, read two rows: a second signed/active
  // contract on the same facility makes the choice ambiguous.
  const candidate = await query
    .order('signed_at', { ascending: false, nullsFirst: false })
    .order('id', { ascending: false })
    .limit(requestedContractId ? 1 : 2)
  if (candidate.error) {
    if (missingSchema(candidate.error)) {
      return {
        ready: false,
        contractId: null,
        status: null,
        requestedStartDate: null,
        blockers: [{ code: 'contract_readiness_unavailable', message: 'Avtalsreadiness kunde inte verifieras.', source: 'contract' }],
        evidence: { schema_available: false },
      }
    }
    throw candidate.error
  }

  const candidates = (candidate.data ?? []) as JsonRecord[]
  const contract = candidates[0] ?? null
  const contractId = clean(contract?.id)
  if (!contractId) {
    return {
      ready: false,
      contractId: null,
      status: null,
      requestedStartDate: null,
      blockers: [{ code: 'contract_missing', message: 'Inget signerat avtal är kopplat till exakt denna anläggning.', source: 'contract' }],
      evidence: { company_id: companyId, customer_id: customerId, site_id: siteId },
    }
  }

  if (!requestedContractId && candidates.length > 1) {
    // The newest id is kept only as evidence/process input; the result is not ready.
    blockers.push({ code: 'contract_ambiguous_for_site', message: 'Flera signerade/aktiva avtal finns på anläggningen. Ange vilket avtal ärendet gäller.', source: 'contract' })
  }
  const contractSite = linkedValue(contract ?? {}, ['customer_site_id', 'site_id'])
  if (contractSite.conflict || contractSite.value !== siteId) {
    blockers.push({ code: 'contract_site_link_conflict', message: 'Avtalets anläggningsfält är motstridiga.', source: 'contract' })
  }

  if (!clean(contract?.signed_at)) {
    blockers.push({ code: 'contract_signature_missing', message: 'Avtalet saknar verifierad server-side signeringstid.', source: 'contract' })
  }

  const readiness = await supabaseService
    .from('customer_contract_lifecycle_readiness_v')
    .select('customer_contract_id,agreement_ready,agreement_signed,active,lifecycle_stage,blockers')
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
    .eq('customer_site_id', siteId)
    .eq('customer_contract_id', contractId)
    .maybeSingle()
  if (readiness.error) {
    if (missingSchema(readiness.error)) {
      blockers.push({ code: 'contract_readiness_unavailable', message: 'Canonical avtalsreadiness saknas.', source: 'contract' })
    } else {
      throw readiness.error
    }
  } else if (!readiness.data) {
    blockers.push({ code: 'contract_site_mismatch', message: 'Avtalsreadiness saknar exakt tenant/kund/site-koppling.', source: 'contract' })
  } else {
    const row = readiness.data as JsonRecord
    if (row.agreement_ready !== true || row.agreement_signed !== true) {
      blockers.push({ code: 'agreement_not_operationally_ready', message: 'Avtalet är inte juridiskt/signaturmässigt redo för anläggningen.', source: 'contract' })
    }
  }

  return {
    ready: blockers.length === 0,
    contractId,
    status: clean(contract?.status),
    requestedStartDate: clean(contract?.requested_start_date) ?? clean(contract?.starts_at)?.slice(0, 10) ?? null,
    blockers,
    evidence: {
      contract_id: contractId,
      candidate_contract_ids: candidates.map((row) => clean(row.id)),
      contract_status: clean(contract?.status),
      site_id: siteId,
      agreement_ready: readiness.data ? (readiness.data as JsonRecord).agreement_ready === true : false,
      agreement_signed: readiness.data ? (readiness.data as JsonRecord).agreement_signed === true : false,
    },
  }
}

type AuthorizationResolutionInput = {
  companyId: string
  customerId: string
  siteId: string
  contractId?: string | null
  requiredScope: RequiredAuthorizationOperation
}

/** The contract has no usable fullmakt of its own; nothing contradictory was found. */
const NO_USABLE_CONTRACT_POA_CODES = new Set([
  'valid_site_authorization_missing', 'authorization_document_missing_for_site', 'authorization_scope_missing',
])

export async function resolveAuthorizationForOperation(input: AuthorizationResolutionInput): Promise<AuthorizationResolution> {
  const resolution = await resolveAuthorizationCandidate(input)
  if (resolution.allowed || !clean(input.contractId) || input.requiredScope !== 'facility_information'
    || !resolution.blockers.every((blocker) => NO_USABLE_CONTRACT_POA_CODES.has(blocker.code))) return resolution
  // Owner decision 2026-12-19 (plan 8.1): a fullmakt of the same company and customer
  // covers all the customer's facilities. Getting facility information does not need a
  // fullmakt linked to the contract; the rule without a contract then decides. The
  // supplier switch keeps the contract-bound Z03 gate rule and never comes here.
  const facilityWide = await resolveAuthorizationCandidate({ ...input, contractId: null })
  if (!facilityWide.allowed) return resolution
  return { ...facilityWide, evidence: { ...facilityWide.evidence, contract_id: clean(input.contractId)?.toLowerCase() ?? null, contract_bound: false } }
}

async function resolveAuthorizationCandidate(input: AuthorizationResolutionInput): Promise<AuthorizationResolution> {
  const companyId = requireUuid(input.companyId, 'company_id')
  const customerId = requireUuid(input.customerId, 'customer_id')
  const siteId = requireUuid(input.siteId, 'customer_site_id')
  const contractId = clean(input.contractId) ? requireUuid(input.contractId, 'customer_contract_id') : null
  // With a target contract every check is contract-bound and must agree with
  // the Z03 send gate (gridex_supplier_switch_power_of_attorney_v1): the
  // fullmakt itself carries a proven link to the contract, every present link
  // field agrees, and the newest relevant version governs.
  const contractBound = contractId !== null
  const blockers: ProcessBlocker[] = []
  const now = new Date()
  const denied = (code: string, message: string, evidence: JsonRecord): AuthorizationResolution => ({
    allowed: false,
    authorizationId: null,
    powerOfAttorneyId: null,
    scope: input.requiredScope,
    validFrom: null,
    validUntil: null,
    evidence: { exact_site_only: true, site_id: siteId, contract_id: contractId, contract_bound: contractBound, required_scope: input.requiredScope, ...evidence },
    blockers: [{ code, message, source: 'authorization' }],
  })
  const schemaUnavailable = () => ({
    allowed: false,
    authorizationId: null,
    powerOfAttorneyId: null,
    scope: input.requiredScope,
    validFrom: null,
    validUntil: null,
    evidence: { schema_available: false },
    blockers: [{ code: 'authorization_schema_unavailable', message: 'Fullmaktskedjan kan inte verifieras.', source: 'authorization' }],
  })

  let contractMeteringPointId: string | null = null
  if (contractId) {
    const contractQuery = await tenantSelect(companyId, 'customer_contracts', 'id,customer_site_id,site_id,metering_point_id')
      .eq('customer_id', customerId)
      .eq('id', contractId)
      .maybeSingle()
    if (contractQuery.error) {
      if (missingSchema(contractQuery.error)) return schemaUnavailable()
      throw contractQuery.error
    }
    const contractRow = contractQuery.data as JsonRecord | null
    const contractSite = linkedValue(contractRow ?? {}, ['customer_site_id', 'site_id'])
    if (!contractRow || contractSite.conflict || contractSite.value !== siteId) {
      return denied('authorization_contract_not_found_for_site', 'Avtalet finns inte för exakt denna tenant, kund och anläggning.', {})
    }
    contractMeteringPointId = clean(contractRow.metering_point_id)?.toLowerCase() ?? null
  }

  // Filter before choosing: no row cap may hide an older relevant fullmakt
  // behind newer rows for other contracts or purposes. Every status is read
  // so a newer revoked/replaced/expired version governs a contract-bound chain.
  // The contract link is decided below in code (both contract fields, conflict
  // detection), so the query only narrows to company, customer and site; the
  // row cap with an explicit stop still prevents choosing from a partial list.
  // Owner decision 2026-12-19: rows without any facility link (customer-wide
  // fullmakt) are read too; the facility rule is decided in code below.
  const poaQuery = await supabaseService
    .from('powers_of_attorney')
    .select('id,company_id,customer_id,site_id,customer_site_id,contract_id,customer_contract_id,metering_point_id,scope,status,signed_at,accepted_at,valid_from,valid_to,valid_until,expires_at,revoked_at,document_id,scope_summary,signed_scope_snapshot,fullmakt_snapshot,evidence_payload,created_at')
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
    .or(`site_id.eq.${siteId},customer_site_id.eq.${siteId},and(site_id.is.null,customer_site_id.is.null)`)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(SELECTION_ROW_CAP + 1)
  if (poaQuery.error) {
    if (missingSchema(poaQuery.error)) return schemaUnavailable()
    throw poaQuery.error
  }
  const poaRows = (poaQuery.data ?? []) as JsonRecord[]
  if (poaRows.length > SELECTION_ROW_CAP) {
    return denied('authorization_candidates_truncated', 'För många fullmaktsrader för att säkert avgöra styrande version.', { candidate_count: poaRows.length })
  }

  // The facility rule (poaFacilityCoverage.ts): a facility-bound row covers
  // only its facility; a customer-wide row of this company and customer covers
  // the chosen facility, which was proven to belong to them by the caller's
  // scoped read or the contract check above. Contradictory and point-only rows
  // never count. A contract-bound operation keeps the Z03 gate rule
  // (gridex_supplier_switch_power_of_attorney_v1): the fullmakt must be bound
  // to the contract's facility, so a customer-wide row does not count there.
  const facilityCoverage = (row: JsonRecord) => {
    const coverage = poaCoversFacility(row, { companyId, customerId, siteId })
    return coverage.ok ? coverage.coverage : null
  }
  const inScope = poaRows.filter((row) => {
    if (!sameScopeValue(row.company_id, companyId) || !sameScopeValue(row.customer_id, customerId)) return false
    const coverage = facilityCoverage(row)
    if (!coverage || (contractBound && coverage !== 'site')) return false
    return poaAllowsOperation(row, input.requiredScope)
  })

  let relevant = inScope
  if (contractId) {
    const conflicting = inScope.filter((row) => {
      const link = linkedValue(row, ['customer_contract_id', 'contract_id'])
      return link.conflict && link.values.includes(contractId)
    })
    if (conflicting.length > 0) {
      return denied('authorization_contract_link_conflict', 'Fullmaktens avtalsfält är motstridiga. Inget avtalsbundet steg får fortsätta.', {
        conflicting_power_of_attorney_ids: conflicting.map((row) => clean(row.id)),
      })
    }
    const meteringPointIds = new Set<string>()
    relevant = inScope.filter((row) => {
      const link = linkedValue(row, ['customer_contract_id', 'contract_id'])
      if (link.value !== contractId) return false
      const rowMeteringPoint = clean(row.metering_point_id)?.toLowerCase() ?? null
      if (rowMeteringPoint) {
        if (contractMeteringPointId && rowMeteringPoint !== contractMeteringPointId) return false
        meteringPointIds.add(rowMeteringPoint)
      }
      return true
    })
    if (meteringPointIds.size > 0) {
      const siteMeteringPoints = await meteringPointsOnSite({ companyId, customerId, siteId, ids: [...meteringPointIds] })
      if (siteMeteringPoints === null) return schemaUnavailable()
      relevant = relevant.filter((row) => {
        const rowMeteringPoint = clean(row.metering_point_id)?.toLowerCase() ?? null
        return !rowMeteringPoint || siteMeteringPoints.has(rowMeteringPoint)
      })
    }
  }
  relevant = [...relevant].sort(newestFirst)

  // Contract-bound: the newest relevant row governs whatever its status, as in
  // the Z03 gate. Without a contract the newest usable row governs, as in the
  // readiness view (sitePoaReadiness.server.ts, plan row 3v): a revoked,
  // expired or unsigned version never decides. When no row is usable, the
  // newest signed-or-later row is kept only to record why the chain stops.
  const afterSignature = (row: JsonRecord) => !PRE_SIGNATURE_POA_STATUSES.has(String(row.status ?? '').trim().toLowerCase())
  const governing = (contractBound
    ? relevant[0]
    : relevant.find((row) => afterSignature(row) && governingRejection(row, now, false) === null)
      ?? relevant.find(afterSignature)) ?? null
  const governingId = clean(governing?.id)
  const rejection = governing ? governingRejection(governing, now, contractBound) : 'no_relevant_power_of_attorney'
  if (!governing || !governingId || rejection) {
    // Staff must see why a valid fullmakt does not help and what to do about it.
    const unlinked = contractBound && input.requiredScope === 'supplier_switch' && poaRows.some((row) => facilityCoverage(row) !== null
      && governingRejection(row, now, false) === null && poaAllowsOperation(row, 'supplier_switch'))
    return denied('valid_site_authorization_missing', unlinked
      ? 'Kunden har en giltig fullmakt för anläggningen, men den är inte kopplad till avtalet och kan inte användas för leverantörsbytet. Skicka en fullmaktslänk för avtalet från kundkortet.'
      : 'Giltig site-specifik fullmakt med rätt scope saknas.', {
      governing_power_of_attorney_id: governingId,
      governing_rejection: rejection,
    })
  }
  const poaLink = contractId
    ? (['customer_contract_id', 'contract_id'] as const).filter((field) => clean(governing[field]))
    : []
  const governingCoverage = facilityCoverage(governing)
  const customerWide = governingCoverage === 'customer_wide'

  // A customer-wide fullmakt may carry one document for the whole customer
  // (no site) or a document for this facility; never one for another facility.
  let docsQuery = supabaseService
    .from('customer_authorization_documents')
    .select('id,company_id,customer_id,site_id,power_of_attorney_id,customer_contract_id,status')
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
  docsQuery = customerWide ? docsQuery.or(`site_id.eq.${siteId},site_id.is.null`) : docsQuery.eq('site_id', siteId)
  const docs = await docsQuery
    .eq('power_of_attorney_id', governingId)
    .in('status', ['active', 'signed'])
    .order('id', { ascending: true })
  if (docs.error) {
    if (missingSchema(docs.error)) {
      blockers.push({ code: 'authorization_document_schema_unavailable', message: 'Authorization document kan inte verifieras.', source: 'authorization' })
    } else {
      throw docs.error
    }
  }
  const documentRows = ((docs.data ?? []) as JsonRecord[]).filter((row) => {
    const documentSite = clean(row.site_id)?.toLowerCase() ?? null
    return sameScopeValue(row.company_id, companyId) && sameScopeValue(row.customer_id, customerId)
      && (documentSite === siteId || (customerWide && documentSite === null))
  })
    // A document for exactly this facility is preferred over a customer-wide one.
    .sort((a, b) => Number(clean(a.site_id) === null) - Number(clean(b.site_id) === null))
  let document: JsonRecord | null
  if (contractId) {
    const conflictingDocuments = documentRows.filter((row) => {
      const rowContract = clean(row.customer_contract_id)?.toLowerCase()
      return rowContract && rowContract !== contractId
    })
    if (conflictingDocuments.length > 0) {
      return denied('authorization_contract_link_conflict', 'Fullmakten och dess authorization-document pekar på olika avtal. Inget avtalsbundet steg får fortsätta.', {
        governing_power_of_attorney_id: governingId,
        conflicting_authorization_document_ids: conflictingDocuments.map((row) => clean(row.id)),
      })
    }
    document = documentRows.find((row) => clean(row.customer_contract_id)?.toLowerCase() === contractId)
      ?? documentRows.find((row) => !clean(row.customer_contract_id))
      ?? null
  } else {
    document = documentRows[0] ?? null
  }
  const authorizationId = clean(document?.id)
  if (!authorizationId) {
    blockers.push({ code: 'authorization_document_missing_for_site', message: 'Fullmakten saknar canonical authorization-document för exakt denna site.', source: 'authorization' })
  }

  const coverageColumn = authorizationCoverageColumn(input.requiredScope)
  if (coverageColumn && authorizationId) {
    const scopes = await supabaseService
      .from('authorization_scopes')
      .select('id,status,revoked_at,valid_from,valid_to,covers_grid_owner_data,covers_current_supplier_contract,covers_metering_data')
      .eq('company_id', companyId)
      .eq('customer_id', customerId)
      .eq('authorization_document_id', authorizationId)
      .eq('status', 'active')
      .is('revoked_at', null)
    if (scopes.error) {
      if (missingSchema(scopes.error)) {
        blockers.push({ code: 'authorization_scope_schema_unavailable', message: 'Authorization scope kan inte verifieras.', source: 'authorization' })
      } else {
        throw scopes.error
      }
    } else {
      const covered = ((scopes.data ?? []) as JsonRecord[]).some((row) => {
        // Scope dates are copied from the POA and follow the same boundary.
        if (!powerOfAttorneyIsWithinValidity({ valid_from: row.valid_from, valid_to: row.valid_to }, now)) return false
        return row[coverageColumn] === true
      })
      if (!covered) {
        blockers.push({ code: 'authorization_scope_missing', message: `Fullmaktens canonical scope täcker inte ${input.requiredScope} för denna site.`, source: 'authorization' })
      }
    }
  }

  return {
    allowed: blockers.length === 0,
    authorizationId,
    powerOfAttorneyId: governingId,
    scope: input.requiredScope,
    validFrom: clean(governing.valid_from),
    validUntil: clean(governing.valid_until) ?? clean(governing.valid_to),
    evidence: {
      exact_site_only: !customerWide,
      facility_coverage: governingCoverage,
      site_id: siteId,
      power_of_attorney_id: governingId,
      governing_power_of_attorney_id: governingId,
      authorization_document_id: authorizationId,
      contract_id: contractId,
      contract_bound: contractBound,
      contract_link: contractId
        ? {
            contract_id: contractId,
            power_of_attorney_fields: poaLink,
            authorization_document_field: clean(document?.customer_contract_id) ? 'customer_contract_id' : null,
          }
        : null,
      required_scope: input.requiredScope,
    },
    blockers,
  }
}

const SELECTION_SOURCE = 'site_process_selection'

export const OPEN_SWITCH_REQUEST_STATUSES = [
  'draft', 'queued', 'validated', 'ready_to_send', 'submitted', 'waiting_response', 'manual_followup_required',
] as const

const RETIRED_METERING_POINT_STATUSES = new Set(['closed', 'inactive', 'archived', 'ended', 'terminated', 'removed', 'cancelled'])

export type SwitchRequestSelection = {
  /** The contract's own open request, or (without a contract) the newest open request. */
  request: JsonRecord | null
  /** Newest open request on the site, whatever contract it belongs to. */
  newestOpen: JsonRecord | null
  blockers: ProcessBlocker[]
  evidence: JsonRecord
}

/**
 * Selects the open supplier-switch request that belongs to the proven
 * contract. Requests for another contract, without a contract link or with
 * contradictory link fields are never used; their presence, or more than one
 * own request, is a review blocker.
 */
export function selectContractBoundSwitchRequest(rows: JsonRecord[], contractId: string | null): SwitchRequestSelection {
  const sorted = [...rows].sort(newestFirst)
  const newestOpen = sorted[0] ?? null
  const ids = (list: JsonRecord[]) => list.map((row) => clean(row.id))
  if (!contractId) {
    return { request: newestOpen, newestOpen, blockers: [], evidence: { mode: 'site_without_contract', open_request_ids: ids(sorted) } }
  }
  const target = contractId.toLowerCase()
  const own: JsonRecord[] = []
  const foreign: JsonRecord[] = []
  const unlinked: JsonRecord[] = []
  const conflicting: JsonRecord[] = []
  for (const row of sorted) {
    const link = linkedValue(row, ['customer_contract_id', 'contract_id'])
    if (link.conflict) conflicting.push(row)
    else if (!link.value) unlinked.push(row)
    else if (link.value === target) own.push(row)
    else foreign.push(row)
  }
  const blockers: ProcessBlocker[] = []
  if (own.length > 1) {
    blockers.push({ code: 'switch_request_ambiguous_for_contract', message: 'Flera öppna ärenden finns för samma avtal och anläggning.', source: SELECTION_SOURCE })
  }
  if (foreign.length > 0) {
    blockers.push({ code: 'other_contract_open_case_on_site', message: 'Ett öppet ärende för ett annat avtal finns på samma anläggning. Granskning krävs.', source: SELECTION_SOURCE })
  }
  if (conflicting.length > 0) {
    blockers.push({ code: 'switch_request_contract_link_conflict', message: 'Ett öppet ärende på anläggningen har motstridiga avtalsfält.', source: SELECTION_SOURCE })
  }
  if (unlinked.length > 0) {
    blockers.push({ code: 'switch_request_contract_link_missing', message: 'Ett öppet ärende på anläggningen saknar avtalslänk och kan inte knytas till avtalet.', source: SELECTION_SOURCE })
  }
  return {
    request: own.length === 1 ? own[0] : null,
    newestOpen,
    blockers,
    evidence: {
      mode: 'contract_bound',
      contract_id: target,
      own_request_ids: ids(own),
      other_contract_request_ids: ids(foreign),
      unlinked_request_ids: ids(unlinked),
      conflicting_request_ids: ids(conflicting),
    },
  }
}

function directionOf(value: unknown): string | null {
  const normalized = clean(value)?.toLowerCase() ?? null
  if (!normalized) return null
  if (normalized.startsWith('consumption')) return 'consumption'
  if (normalized.startsWith('production')) return 'production'
  return normalized
}

function meteringPointRetired(row: JsonRecord): boolean {
  return Boolean(clean(row.archived_at) || clean(row.closed_at) || RETIRED_METERING_POINT_STATUSES.has(String(row.status ?? '').trim().toLowerCase()))
}

export type MeteringPointSelection = {
  meteringPoint: JsonRecord | null
  source: string | null
  blockers: ProcessBlocker[]
  evidence: JsonRecord
}

/**
 * The contract's metering point (or its own request's) decides. Without one,
 * a single open candidate in the contract's direction may be used; several
 * candidates or disagreeing sources are a review blocker. Never "the first
 * active row returned".
 */
export function selectContractMeteringPoint(input: {
  meters: JsonRecord[]
  contract: JsonRecord | null
  switchRequest: JsonRecord | null
}): MeteringPointSelection {
  const blocked = (code: string, message: string, evidence: JsonRecord): MeteringPointSelection => ({
    meteringPoint: null,
    source: null,
    blockers: [{ code, message, source: SELECTION_SOURCE }],
    evidence,
  })
  const contractPoint = clean(input.contract?.metering_point_id)?.toLowerCase() ?? null
  const requestPoint = clean(input.switchRequest?.metering_point_id)?.toLowerCase() ?? null
  const contractDirection = directionOf(input.contract?.energy_direction)
  if (contractPoint && requestPoint && contractPoint !== requestPoint) {
    return blocked('metering_point_source_conflict', 'Avtalet och ärendet pekar på olika mätpunkter.', {
      contract_metering_point_id: contractPoint,
      switch_request_metering_point_id: requestPoint,
    })
  }
  const target = contractPoint ?? requestPoint
  if (target) {
    const source = contractPoint ? 'customer_contracts.metering_point_id' : `supplier_switch_requests.metering_point_id:${clean(input.switchRequest?.id)}`
    const row = input.meters.find((meter) => clean(meter.id)?.toLowerCase() === target) ?? null
    if (!row) {
      return blocked('contract_metering_point_not_on_site', 'Avtalets mätpunkt finns inte på exakt denna anläggning.', { target_metering_point_id: target, source })
    }
    const meterDirection = directionOf(row.product_direction)
    if (meteringPointRetired(row) || (contractDirection && meterDirection && contractDirection !== meterDirection)) {
      return blocked('contract_metering_point_not_usable', 'Avtalets mätpunkt är avslutad eller har fel riktning.', { target_metering_point_id: target, source })
    }
    return { meteringPoint: row, source, blockers: [], evidence: { target_metering_point_id: target, source } }
  }

  const open = input.meters.filter((meter) => {
    if (meteringPointRetired(meter)) return false
    const meterDirection = directionOf(meter.product_direction)
    return !contractDirection || !meterDirection || meterDirection === contractDirection
  })
  const active = open.filter((meter) => meter.status === 'active')
  const pool = active.length > 0 ? active : open
  const candidateIds = pool.map((meter) => clean(meter.id))
  if (pool.length > 1) {
    return blocked('metering_point_ambiguous', 'Flera möjliga mätpunkter finns på anläggningen och avtalet anger ingen.', { candidate_metering_point_ids: candidateIds })
  }
  if (pool.length === 1) {
    const source = active.length === 1 ? 'metering_points.single_active_on_site' : 'metering_points.single_open_on_site'
    return { meteringPoint: pool[0], source, blockers: [], evidence: { candidate_metering_point_ids: candidateIds, source } }
  }
  return { meteringPoint: null, source: null, blockers: [], evidence: { candidate_metering_point_ids: [] } }
}

function deriveProcessType(input: {
  site: JsonRecord
  contract: JsonRecord | null
  switchRequest: JsonRecord | null
}): CustomerProcessType {
  const explicit = explicitProcessType(input.switchRequest?.metadata, input.contract?.metadata, input.site.metadata)
  if (explicit) return explicit

  const requestType = clean(input.switchRequest?.request_type)
  if (requestType === 'switch') return 'supplier_switch_existing_site'
  if (requestType === 'move_in') return 'move_in'
  if (requestType === 'move_out_takeover') return clean(input.site.move_out_date) ? 'move_out' : 'takeover'

  if (clean(input.site.move_out_date)) return 'move_out'
  // Same rule as the switch readiness and the created request, so Z01 and Z03
  // always carry the same reason.
  const { type } = resolveSupplyStartType(input.site)
  return type ? storedSupplyProcessType(type) : 'unknown'
}

export async function resolveCustomerSiteProcessContext(input: {
  companyId: string
  customerId: string
  siteId: string
  contractId?: string | null
  operationId?: string | null
}): Promise<CustomerSiteProcessContext> {
  const companyId = requireUuid(input.companyId, 'company_id')
  const customerId = requireUuid(input.customerId, 'customer_id')
  const siteId = requireUuid(input.siteId, 'customer_site_id')
  const blockers: ProcessBlocker[] = []
  const warnings: ProcessBlocker[] = []

  const siteResult = await supabaseService
    .from('customer_sites')
    .select('*')
    .eq('id', siteId)
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
    .maybeSingle()
  if (siteResult.error) throw siteResult.error
  const site = siteResult.data as JsonRecord | null
  if (!site) {
    throw new Error('customer_site_not_found_or_wrong_scope')
  }

  const selectionBlockers: ProcessBlocker[] = []
  const meterResult = await supabaseService
    .from('metering_points')
    .select('*')
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
    .or(`site_id.eq.${siteId},customer_site_id.eq.${siteId}`)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(SELECTION_ROW_CAP + 1)
  if (meterResult.error && !missingSchema(meterResult.error)) throw meterResult.error
  const meters = ((meterResult.data ?? []) as JsonRecord[])
  if (meters.length > SELECTION_ROW_CAP) {
    selectionBlockers.push({ code: 'metering_point_candidates_truncated', message: 'För många mätpunkter på anläggningen för ett säkert val.', source: SELECTION_SOURCE })
  }

  const contractReady = await isContractOperationallyReadyForSite({
    companyId,
    customerId,
    siteId,
    contractId: input.contractId ?? null,
  })
  blockers.push(...contractReady.blockers)

  const contractResult = contractReady.contractId
    ? await supabaseService
        .from('customer_contracts')
        .select('id,metadata,requested_start_date,starts_at,metering_point_id,energy_direction')
        .eq('company_id', companyId)
        .eq('customer_id', customerId)
        .eq('id', contractReady.contractId)
        .maybeSingle()
    : { data: null, error: null }
  if (contractResult.error && !missingSchema(contractResult.error)) throw contractResult.error
  const contract = contractResult.data as JsonRecord | null

  const switchResult = await supabaseService
    .from('supplier_switch_requests')
    .select('id,company_id,customer_id,site_id,customer_site_id,request_type,status,requested_start_date,metadata,contract_id,customer_contract_id,metering_point_id,created_at')
    .eq('company_id', companyId)
    .eq('customer_id', customerId)
    .or(`site_id.eq.${siteId},customer_site_id.eq.${siteId}`)
    .in('status', [...OPEN_SWITCH_REQUEST_STATUSES])
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(SELECTION_ROW_CAP + 1)
  if (switchResult.error && !missingSchema(switchResult.error)) throw switchResult.error
  const switchRows = (switchResult.data ?? []) as JsonRecord[]
  if (switchRows.length > SELECTION_ROW_CAP) {
    selectionBlockers.push({ code: 'switch_request_candidates_truncated', message: 'För många öppna ärenden på anläggningen för ett säkert val.', source: SELECTION_SOURCE })
  }
  const switchSelection = selectContractBoundSwitchRequest(switchRows, contractReady.contractId)
  selectionBlockers.push(...switchSelection.blockers)
  // Contract-bound case: only this contract's request may decide date or
  // metering point. Another contract's open case is never reused because the
  // facility is shared.
  const switchRequest = switchSelection.request

  const meterSelection = selectContractMeteringPoint({
    meters,
    contract: contractReady.contractId ? contract : null,
    switchRequest: contractReady.contractId ? switchRequest : null,
  })
  selectionBlockers.push(...meterSelection.blockers)
  const meteringPoint = meterSelection.meteringPoint

  // AVT-096 boundary: the switch-vs-move-in decision keeps its exact input
  // (the newest open request on the site). When that request is not this
  // contract's own, the selection blockers above stop the flow for review
  // instead of silently choosing another market process.
  const processType = deriveProcessType({ site, contract, switchRequest: switchSelection.newestOpen })
  const variant = resolveProdatCustomerProcessVariant(processType)
  if (!variant.supported) {
    blockers.push({
      code: variant.blockerCode ?? 'process_type_unknown',
      message: processType === 'unknown'
        ? 'Det framgår inte om kunden byter elleverantör, flyttar in eller tar över anläggningen. Välj typ på anläggningen och spara.'
        : 'Den valda typen (utflyttning eller övertagande) startas inte automatiskt utan hanteras av handläggare.',
      source: 'process_type',
    })
  }

  const facilityId = clean(site.normalized_facility_id) ?? clean(site.facility_id)
  const meteringPointExternalId =
    clean(meteringPoint?.ediel_reference) ??
    clean(meteringPoint?.ediel_metering_point_id) ??
    clean(meteringPoint?.metering_point_id) ??
    clean(meteringPoint?.meter_point_id)
  const facilityReady = Boolean(facilityId || meteringPointExternalId)

  const requiredAuthorizationScope: RequiredAuthorizationOperation = facilityReady ? 'supplier_switch' : 'facility_information'
  const authorization = await resolveAuthorizationForOperation({
    companyId,
    customerId,
    siteId,
    contractId: contractReady.contractId,
    requiredScope: requiredAuthorizationScope,
  })
  blockers.push(...authorization.blockers)

  // Operational context may trust a facility-verified metering-point owner or
  // the canonical site owner. selected_grid_owner_id is review-only and must
  // never become route/supplier-switch authority.
  // Both trusted sources must agree; a disagreement is a review blocker, not
  // a precedence choice.
  const meteringPointOwner = clean(meteringPoint?.grid_owner_id)
  const siteOwner = clean(site.grid_owner_id)
  const gridOwnerConflict = Boolean(meteringPointOwner && siteOwner && meteringPointOwner.toLowerCase() !== siteOwner.toLowerCase())
  if (gridOwnerConflict) {
    selectionBlockers.push({ code: 'grid_owner_source_conflict', message: 'Mätpunktens och anläggningens nätägare skiljer sig. Granskning krävs.', source: SELECTION_SOURCE })
  }
  const gridOwnerId = gridOwnerConflict ? null : clean(meteringPoint?.grid_owner_id) ?? clean(site.grid_owner_id)
  let gridOwnerReady = false
  let routeReady = false
  let gridOwnerEvidence: JsonRecord = gridOwnerConflict
    ? { metering_point_grid_owner_id: meteringPointOwner, site_grid_owner_id: siteOwner, conflict: true }
    : {}
  if (gridOwnerConflict) {
    // Reported as a selection blocker above; no owner is chosen.
  } else if (!gridOwnerId) {
    blockers.push({ code: 'grid_owner_missing', message: 'Verifierad nätägare saknas för anläggningen.', source: 'grid_owner' })
  } else {
    const owner = await supabaseService
      .from('grid_owners')
      .select('id,verified_for_customer_flow,technical_owner_only,verification_status,prodat_ready_for_customer_flow,supplier_switch_ready,route_status')
      .eq('id', gridOwnerId)
      .maybeSingle()
    if (owner.error && !missingSchema(owner.error)) throw owner.error
    const row = owner.data as JsonRecord | null
    gridOwnerReady = Boolean(row && row.verified_for_customer_flow === true && row.technical_owner_only !== true && clean(row.verification_status) === 'verified')
    if (!gridOwnerReady) {
      blockers.push({ code: 'grid_owner_not_verified', message: 'Nätägaren är mappad men inte verifierad för kundflöde.', source: 'grid_owner' })
    }

    const manual = await supabaseService
      .from('grid_owner_contact_channels')
      .select('id')
      .eq('grid_owner_id', gridOwnerId)
      .eq('channel_type', 'facility_information_request')
      .eq('is_enabled', true)
      .eq('is_verified', true)
      .limit(1)
    if (manual.error && !missingSchema(manual.error)) throw manual.error
    const manualReady = Boolean((manual.data ?? []).length)
    const prodatReady = Boolean(row?.prodat_ready_for_customer_flow === true && row?.supplier_switch_ready === true)
    routeReady = facilityReady ? prodatReady : manualReady || prodatReady
    if (!routeReady) {
      blockers.push({ code: 'route_not_ready', message: 'Nätägaren saknar verifierad route för nästa site-operation.', source: 'route' })
    }
    gridOwnerEvidence = {
      grid_owner_id: gridOwnerId,
      verified_for_customer_flow: row?.verified_for_customer_flow === true,
      technical_owner_only: row?.technical_owner_only === true,
      prodat_ready_for_customer_flow: row?.prodat_ready_for_customer_flow === true,
      supplier_switch_ready: row?.supplier_switch_ready === true,
      manual_facility_route_ready: manualReady,
      route_status: clean(row?.route_status),
    }
  }

  if (!facilityReady) {
    warnings.push({ code: 'facility_information_required', message: 'Anläggnings-/mätpunktsidentitet saknas och måste hämtas för exakt site.', source: 'facility' })
  }

  blockers.push(...selectionBlockers)

  const requestStart = clean(switchRequest?.requested_start_date)
  const contractStart = contractReady.requestedStartDate
  const siteStart = siteRequestedStartDate(site)
  const requestedStartDate = requestStart ?? contractStart ?? siteStart ?? null
  const requestedStartDateSource = requestStart
    ? `supplier_switch_requests.requested_start_date:${clean(switchRequest?.id)}`
    : contractStart
      ? (clean(contract?.requested_start_date) ? 'customer_contracts.requested_start_date' : 'customer_contracts.starts_at')
      : siteStart
        ? (siteStart === clean(site.move_in_date) ? 'customer_sites.move_in_date' : 'customer_sites.metadata.requested_start_date')
        : null
  const gridAreaCode = clean(meteringPoint?.grid_area_code) ?? clean(site.grid_area_code)
  const priceAreaCode = clean(meteringPoint?.price_area_code) ?? clean(site.price_area_code) ?? clean(site.bidding_zone_code)

  return {
    companyId,
    customerId,
    siteId,
    contractId: contractReady.contractId,
    meteringPointId: clean(meteringPoint?.id),
    processType,
    gridOwnerId,
    gridAreaCode,
    priceAreaCode,
    facilityId,
    meteringPointExternalId,
    contractReady: contractReady.ready,
    authorizationReady: authorization.allowed,
    facilityReady,
    gridOwnerReady,
    routeReady,
    selectionReady: selectionBlockers.length === 0,
    currentSupplier: {
      id: clean(site.current_supplier_id),
      name: clean(site.current_supplier_name),
      orgNumber: clean(site.current_supplier_org_number),
      edielId: clean(site.current_supplier_ediel_id),
      explicitlyUnknown: site.current_supplier_unknown === true,
    },
    requestedStartDate,
    blockers,
    warnings,
    evidence: {
      operation_id: clean(input.operationId),
      site_id: siteId,
      contract: contractReady.evidence,
      authorization: authorization.evidence,
      process_variant: variant,
      grid_owner: gridOwnerEvidence,
      facility: {
        facility_id: facilityId,
        metering_point_record_id: clean(meteringPoint?.id),
        metering_point_external_id: meteringPointExternalId,
      },
      selection: {
        switch_request: switchSelection.evidence,
        metering_point: meterSelection.evidence,
      },
      field_sources: {
        contract: input.contractId ? 'caller' : contractReady.contractId ? 'newest_signed_contract_on_site' : null,
        switch_request: switchRequest ? `supplier_switch_requests:${clean(switchRequest.id)}` : null,
        process_type_input: switchSelection.newestOpen ? `supplier_switch_requests:${clean(switchSelection.newestOpen.id)}` : 'contract_or_site',
        metering_point: meterSelection.source,
        grid_owner_id: gridOwnerConflict ? null : meteringPointOwner ? 'metering_points.grid_owner_id' : siteOwner ? 'customer_sites.grid_owner_id' : null,
        grid_area_code: clean(meteringPoint?.grid_area_code) ? 'metering_points.grid_area_code' : gridAreaCode ? 'customer_sites.grid_area_code' : null,
        price_area_code: clean(meteringPoint?.price_area_code) ? 'metering_points.price_area_code' : priceAreaCode ? 'customer_sites' : null,
        requested_start_date: requestedStartDateSource,
      },
    },
  }
}
