export type PortalStatusIssue =
  | 'contract_is_draft'
  | 'missing_contract'
  | 'missing_metering_point'
  | 'missing_facility_id'
  | 'missing_grid_owner'
  | 'facility_not_verified'
  | 'missing_power_of_attorney'
  | 'missing_legal_acceptance'
  | 'missing_price_plan'

export type PortalCustomerStatus = {
  code:
    | 'application_received'
    | 'needs_facility_data'
    | 'needs_grid_owner_review'
    | 'pending_supplier_switch'
    | 'active'
    | 'needs_review'
  label: string
  message: string
  supplier_switch: {
    can_create_request: boolean
    can_dispatch: boolean
    blockers: PortalStatusIssue[]
    next_action: 'complete_application' | 'create_request' | 'dispatch_request' | 'await_response' | null
  }
  /** @deprecated Use supplier_switch.can_dispatch. */
  can_start_switch: boolean
  severity: 'info' | 'warning' | 'blocking' | 'success'
  issues: PortalStatusIssue[]
}

type Row = Record<string, unknown>

type StatusInput = {
  customer?: Row | null
  contracts?: Row[] | null
  hasActiveContract?: boolean
  sites?: Row[] | null
  meteringPoints?: Row[] | null
  powersOfAttorney?: Row[] | null
  legalAcceptances?: Row[] | null
  applications?: Row[] | null
  /** Europe/Stockholm calendar date (YYYY-MM-DD); defaults to the current Swedish date. */
  today?: string
}

const PRICE_BLOCKER_FIELD = 'price_plan'
const ACTIVE_CONTRACT_STATUSES = new Set(['active'])
const READY_CONTRACT_STATUSES = new Set(['signed', 'pending_supplier_switch', 'pending_switch', 'pending_start'])

function isRecord(value: unknown): value is Row {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function valueAt(row: Row | null | undefined, path: string): unknown {
  if (!row) return null
  let current: unknown = row
  for (const key of path.split('.')) {
    if (!isRecord(current)) return null
    current = current[key]
  }
  return current
}

function textAt(row: Row | null | undefined, paths: string[]): string | null {
  for (const path of paths) {
    const value = str(valueAt(row, path))
    if (value) return value
  }
  return null
}

function hasText(row: Row | null | undefined, paths: string[]): boolean {
  return Boolean(textAt(row, paths))
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function uniqueIssues(issues: Array<PortalStatusIssue | null | false | undefined>): PortalStatusIssue[] {
  return Array.from(new Set(issues.filter(Boolean) as PortalStatusIssue[]))
}

function fieldName(issue: unknown): string | null {
  if (typeof issue === 'string') return issue
  if (isRecord(issue)) return str(issue.field) ?? str(issue.code) ?? str(issue.key)
  return null
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const stockholmDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Stockholm',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** Swedish calendar date (YYYY-MM-DD) for a date or timestamp; null when unparseable. */
function swedishDate(value: unknown): string | null {
  const text = str(value)
  if (!text) return null
  if (ISO_DATE.test(text)) return Number.isNaN(Date.parse(`${text}T00:00:00Z`)) ? null : text
  const time = Date.parse(text)
  return Number.isNaN(time) ? null : stockholmDate.format(new Date(time))
}

function swedishToday(today?: string): string {
  return (today && ISO_DATE.test(today) ? today : null) ?? stockholmDate.format(new Date())
}

type PowerOfAttorneyScope = { today: string; siteIds: Set<string>; meteringPointIds: Set<string> }

function powerScope(input: StatusInput): PowerOfAttorneyScope {
  const ids = (rows: Row[] | null | undefined) => new Set((rows ?? []).map((row) => textAt(row, ['id'])).filter(Boolean) as string[])
  return { today: swedishToday(input.today), siteIds: ids(input.sites), meteringPointIds: ids(input.meteringPoints) }
}

/**
 * Customer-facing summary only: a signed power counts when it is valid today and,
 * if bound to a site or metering point, that object belongs to this customer.
 * The switch dispatch path keeps its own stricter evidence gate.
 */
function hasSignedPowerOfAttorney(rows: Row[], scope: PowerOfAttorneyScope): boolean {
  return rows.some((row) => {
    const status = textAt(row, ['status'])?.toLowerCase()
    const kind = textAt(row, ['scope'])?.toLowerCase()
    if (status !== 'signed' || (kind && !['supplier_switch', 'meter_data', 'billing_handoff'].includes(kind))) return false
    const siteId = textAt(row, ['site_id'])
    if (siteId && !scope.siteIds.has(siteId)) return false
    const pointId = textAt(row, ['metering_point_id'])
    if (pointId && !scope.meteringPointIds.has(pointId)) return false
    for (const [key, valid] of [
      ['valid_from', (date: string) => date <= scope.today],
      ['valid_to', (date: string) => date >= scope.today],
    ] as const) {
      if (valueAt(row, key) == null) continue
      const date = swedishDate(valueAt(row, key))
      if (!date || !valid(date)) return false
    }
    return true
  })
}

/** OPS-1711-37: the facts of one contract, read only from its own site, metering point and evidence. */
type SwitchBinding = {
  contract: Row | null
  hasMeteringPoint: boolean
  hasFacilityId: boolean
  hasGridOwner: boolean
  facilityVerified: boolean
  hasPricePlan: boolean
  hasPower: boolean
  hasLegal: boolean
  contractStatus: string | null
  isReady: boolean
}

const SITE_REFERENCES = ['site_id', 'customer_site_id']

function references(row: Row | null | undefined, paths: string[]): string[] {
  return paths.map((path) => textAt(row, [path])).filter(Boolean) as string[]
}

function belongsTo(row: Row, paths: string[], allowed: Set<string>): boolean {
  const refs = references(row, paths)
  return refs.length === 0 || refs.every((ref) => allowed.has(ref))
}

/** A supplier-switch power valid today whose site/point/contract binding, if any, is this binding. */
function hasBoundSwitchPower(rows: Row[], input: { today: string; contractId: string | null; siteIds: Set<string>; pointIds: Set<string> }): boolean {
  const contractIds = new Set(input.contractId ? [input.contractId] : [])
  return rows.some((row) => {
    if (textAt(row, ['status'])?.toLowerCase() !== 'signed') return false
    const kind = textAt(row, ['scope'])?.toLowerCase()
    if (kind && kind !== 'supplier_switch') return false
    if (!belongsTo(row, SITE_REFERENCES, input.siteIds) || !belongsTo(row, ['metering_point_id'], input.pointIds)
      || !belongsTo(row, ['contract_id', 'customer_contract_id'], contractIds)) return false
    for (const [key, valid] of [
      ['valid_from', (date: string) => date <= input.today],
      ['valid_to', (date: string) => date >= input.today],
      ['valid_until', (date: string) => date >= input.today],
    ] as const) {
      if (valueAt(row, key) == null) continue
      const date = swedishDate(valueAt(row, key))
      if (!date || !valid(date)) return false
    }
    return true
  })
}

function evaluateSwitchBinding(contract: Row | null, input: StatusInput): SwitchBinding {
  const sites = input.sites ?? []
  const meteringPoints = input.meteringPoints ?? []
  const applications = input.applications ?? []
  const legalAcceptances = input.legalAcceptances ?? []
  const contractStatus = textAt(contract, ['status'])?.toLowerCase() ?? null
  if (!contract) {
    // Without a contract the summary stays customer-wide; nothing can be created or dispatched.
    const hasMeteringPoint = meteringPoints.some((point) => hasText(point, ['meter_point_id', 'metering_point_id', 'ediel_reference', 'site_facility_id', 'facility_id']))
    const hasGridOwner = sites.some((site) => hasText(site, ['grid_owner_id', 'grid_owner_ediel_id']))
      || meteringPoints.some((point) => hasText(point, ['grid_owner_id', 'grid_owner_ediel_id']))
    return {
      contract, contractStatus, isReady: false, hasMeteringPoint, hasGridOwner,
      hasFacilityId: sites.some((site) => hasText(site, ['facility_id', 'normalized_facility_id', 'site_facility_id'])),
      facilityVerified: applications.some((application) => hasText(application, ['facility_data_verified_at']))
        || sites.some((site) => textAt(site, ['resolution_status']) === 'facility_verified') || (hasMeteringPoint && hasGridOwner),
      hasPricePlan: applications.some(hasApplicationPricePlan),
      hasPower: hasSignedPowerOfAttorney(input.powersOfAttorney ?? [], powerScope(input)),
      hasLegal: hasLegalAcceptance(legalAcceptances),
    }
  }
  const contractId = textAt(contract, ['id'])
  // The contract's own site; an unbound contract is unambiguous only for a customer with one site.
  const contractSiteIds = references(contract, SITE_REFERENCES)
  const boundSites = contractSiteIds.length > 0
    ? sites.filter((site) => contractSiteIds.includes(textAt(site, ['id']) ?? ''))
    : sites.length === 1 ? sites : []
  const siteIds = new Set([...contractSiteIds, ...boundSites.map((site) => textAt(site, ['id'])).filter(Boolean) as string[]])
  const contractPointId = textAt(contract, ['metering_point_id'])
  const boundPoints = meteringPoints.filter((point) => contractPointId
    ? textAt(point, ['id']) === contractPointId
    : boundSites.length > 0 && belongsTo(point, SITE_REFERENCES, siteIds))
  const pointIds = new Set([...(contractPointId ? [contractPointId] : []), ...boundPoints.map((point) => textAt(point, ['id'])).filter(Boolean) as string[]])
  const sameContract = (row: Row) => {
    const linked = textAt(row, ['contract_id', 'customer_contract_id'])
    return !linked || linked === contractId
  }
  const boundApplications = applications.filter(sameContract)
  const hasMeteringPoint = boundPoints.some((point) => hasText(point, ['meter_point_id', 'metering_point_id', 'ediel_reference', 'site_facility_id', 'facility_id']))
    || Boolean(contractPointId)
  const hasGridOwner = boundSites.some((site) => hasText(site, ['grid_owner_id', 'grid_owner_ediel_id']))
    || boundPoints.some((point) => hasText(point, ['grid_owner_id', 'grid_owner_ediel_id']))
  return {
    contract, contractStatus, hasMeteringPoint, hasGridOwner,
    isReady: READY_CONTRACT_STATUSES.has(contractStatus ?? ''),
    hasFacilityId: boundSites.some((site) => hasText(site, ['facility_id', 'normalized_facility_id', 'site_facility_id'])),
    facilityVerified: boundApplications.some((application) => hasText(application, ['facility_data_verified_at']))
      || boundSites.some((site) => textAt(site, ['resolution_status']) === 'facility_verified')
      || (hasMeteringPoint && hasGridOwner),
    hasPricePlan: hasContractPricePlan(contract) || boundApplications.some(hasApplicationPricePlan),
    hasPower: hasBoundSwitchPower(input.powersOfAttorney ?? [], { today: swedishToday(input.today), contractId, siteIds, pointIds }),
    hasLegal: hasLegalAcceptance(legalAcceptances.filter(sameContract)),
  }
}

function hasLegalAcceptance(rows: Row[]): boolean {
  if (rows.length === 0) return false
  const accepted = new Set(rows.map((row) => textAt(row, ['acceptance_type', 'type'])?.toLowerCase()).filter(Boolean))
  return accepted.has('terms') && accepted.has('privacy_policy') && (accepted.has('withdrawal_info') || accepted.has('withdrawal'))
}

export function displayNameFromCustomer(customer: Row | null | undefined, fallbackEmail?: string | null): string | null {
  const fullName = textAt(customer, ['full_name', 'name', 'company_name'])
  if (fullName) return fullName
  const combined = [textAt(customer, ['first_name']), textAt(customer, ['last_name'])].filter(Boolean).join(' ').trim()
  if (combined) return combined
  return fallbackEmail?.trim() || textAt(customer, ['email'])
}

export function hasContractPricePlan(contract: Row | null | undefined): boolean {
  if (!contract) return false
  return hasText(contract, [
    'price_plan_id',
    'price_plan_version_id',
    'contract_price_snapshot_id',
    'contract_offer_id',
    'metadata.price_plan_id',
    'metadata.price_plan_version_id',
    'metadata.contract_offer_id',
    'metadata.contract_number',
    'metadata.public_offer.price_plan_id',
    'metadata.public_offer.price_plan_version_id',
    'metadata.public_offer.offer_code',
    'metadata.source_metadata.price_plan_id',
    'metadata.source_metadata.price_plan_version_id',
    'metadata.source_metadata.contract_display_snapshot.price_plan_id',
    'metadata.source_metadata.contract_display_snapshot.price_plan_version_id',
    'metadata.source_metadata.contract_display_snapshot.offer_reference',
    'metadata.source_metadata.pricing_preview_snapshot.contract.price_plan_id',
    'metadata.source_metadata.pricing_preview_snapshot.contract.price_plan_version_id',
    'metadata.source_metadata.pricing_preview_snapshot.contract.offer_reference',
  ]) || hasText(contract, ['contract_name', 'contract_type'])
}

function hasApplicationPricePlan(application: Row | null | undefined): boolean {
  if (!application) return false
  return hasText(application, [
    'price_plan_id',
    'price_plan_version_id',
    'contract_id',
    'payload.contract.offer_reference',
    'payload.metadata.price_plan_id',
    'payload.metadata.price_plan_version_id',
    'payload.metadata.contract_display_snapshot.price_plan_id',
    'payload.metadata.contract_display_snapshot.price_plan_version_id',
    'payload.metadata.contract_display_snapshot.offer_reference',
    'payload.metadata.pricing_preview_snapshot.contract.price_plan_id',
    'payload.metadata.pricing_preview_snapshot.contract.price_plan_version_id',
    'payload.metadata.pricing_preview_snapshot.contract.offer_reference',
    'response_payload.price_plan_id',
    'response_payload.price_plan_version_id',
    'response_payload.offer_reference',
  ])
}

export function removeFalsePricePlanBlockers<T extends Row>(row: T, hasPricePlan: boolean): T {
  if (!hasPricePlan) return row
  const clone: Row = { ...row }
  for (const key of ['missing_fields', 'blocking_reasons']) {
    const values = asArray(clone[key]).filter((item) => fieldName(item) !== PRICE_BLOCKER_FIELD)
    if (Array.isArray(clone[key])) clone[key] = values
  }

  const metadata = isRecord(clone.metadata) ? { ...clone.metadata } : null
  if (metadata) {
    for (const key of ['missing_fields', 'blocking_reasons']) {
      const values = asArray(metadata[key]).filter((item) => fieldName(item) !== PRICE_BLOCKER_FIELD)
      if (Array.isArray(metadata[key])) metadata[key] = values
    }
    clone.metadata = metadata
  }

  const responsePayload = isRecord(clone.response_payload) ? { ...clone.response_payload } : null
  if (responsePayload) {
    for (const key of ['missing_fields', 'blocking_reasons']) {
      const values = asArray(responsePayload[key]).filter((item) => fieldName(item) !== PRICE_BLOCKER_FIELD)
      if (Array.isArray(responsePayload[key])) responsePayload[key] = values
    }
    clone.response_payload = responsePayload
  }
  return clone as T
}

export function buildPortalCustomerStatus(input: StatusInput): PortalCustomerStatus {
  const contracts = input.contracts ?? []

  const hasContract = contracts.length > 0
  // OPS-1711-37: evaluate each contract within its own site/point/evidence and report the most
  // advanced binding, never a combination of facts from different contracts or sites.
  const canCreate = (binding: SwitchBinding) => hasContract && binding.contractStatus !== 'draft' && binding.hasMeteringPoint
    && binding.hasGridOwner && binding.facilityVerified && binding.hasPricePlan
  const canDispatch = (binding: SwitchBinding) => canCreate(binding) && binding.hasPower && binding.hasLegal && binding.isReady
  const bindings = hasContract ? contracts.map((contract) => evaluateSwitchBinding(contract, input)) : [evaluateSwitchBinding(null, input)]
  const selected = bindings.find(canDispatch) ?? bindings.find(canCreate) ?? bindings.find((binding) => binding.isReady) ?? bindings[0]
  const { contractStatus, hasPricePlan, hasFacilityId, hasMeteringPoint, hasGridOwner, facilityVerified, hasPower, hasLegal, isReady } = selected
  const isActive = input.hasActiveContract
    ?? contracts.some((contract) => ACTIVE_CONTRACT_STATUSES.has(textAt(contract, ['status'])?.toLowerCase() ?? ''))

  const issues = uniqueIssues([
    hasContract ? null : 'missing_contract',
    contractStatus === 'draft' ? 'contract_is_draft' : null,
    hasMeteringPoint ? null : 'missing_metering_point',
    hasFacilityId ? null : 'missing_facility_id',
    hasGridOwner ? null : 'missing_grid_owner',
    facilityVerified ? null : 'facility_not_verified',
    hasPower ? null : 'missing_power_of_attorney',
    hasLegal ? null : 'missing_legal_acceptance',
    hasPricePlan ? null : 'missing_price_plan',
  ])

  const canCreateSwitchRequest = !isActive && canCreate(selected)
  const canDispatchSwitchRequest = canCreateSwitchRequest && canDispatch(selected)

  function status(
    value: Omit<PortalCustomerStatus, 'supplier_switch' | 'can_start_switch'>,
  ): PortalCustomerStatus {
    const awaitingResponse = value.code === 'pending_supplier_switch' && !canDispatchSwitchRequest
    return {
      ...value,
      supplier_switch: {
        can_create_request: canCreateSwitchRequest,
        can_dispatch: canDispatchSwitchRequest,
        blockers: issues,
        next_action: isActive
          ? null
          : canDispatchSwitchRequest
            ? 'dispatch_request'
            : canCreateSwitchRequest
              ? 'create_request'
              : awaitingResponse
                ? 'await_response'
                : 'complete_application',
      },
      can_start_switch: canDispatchSwitchRequest,
    }
  }

  if (isActive) {
    return status({
      code: 'active',
      label: 'Aktivt avtal',
      message: 'Ditt avtal är aktivt och dina uppgifter är kontrollerade.',
      severity: 'success',
      issues,
    })
  }

  if (canCreateSwitchRequest || isReady) {
    return status({
      code: 'pending_supplier_switch',
      label: 'Vi förbereder bytet till oss',
      message: 'Vi förbereder bytet till oss. Du behöver inte göra något.',
      severity: 'info',
      issues,
    })
  }

  if (!hasMeteringPoint || !hasFacilityId || !facilityVerified) {
    return status({
      code: 'needs_facility_data',
      label: 'Ansökan behandlas',
      message: hasPower
        ? 'Vi har registrerat ansökan och fullmakten. Vi kontrollerar uppgifterna om din anläggning och hör av oss om vi behöver något från dig.'
        : 'Ansökan är mottagen. Fullmakt och anläggningsuppgifter behöver kompletteras innan bytet av elavtal kan starta.',
      severity: 'blocking',
      issues,
    })
  }

  if (!hasGridOwner) {
    return status({
      code: 'needs_grid_owner_review',
      label: 'Vi kontrollerar ditt nätbolag',
      message: 'Vi kontrollerar vilket nätbolag du har. Du behöver inte göra något.',
      severity: 'blocking',
      issues,
    })
  }

  if (!hasPower || !hasLegal || !hasPricePlan || !hasContract) {
    return status({
      code: 'needs_review',
      label: 'Behöver granskas',
      message: 'Vi kontrollerar några uppgifter. Vi hör av oss om något saknas.',
      severity: 'warning',
      issues,
    })
  }

  return status({
    code: 'application_received',
    label: 'Ansökan mottagen',
    message: 'Ansökan är mottagen och behandlas.',
    severity: 'info',
    issues,
  })
}

export function buildAdminDataChain(input: StatusInput) {
  const status = buildPortalCustomerStatus(input)
  const contracts = input.contracts ?? []
  const sites = input.sites ?? []
  const meteringPoints = input.meteringPoints ?? []
  const powersOfAttorney = input.powersOfAttorney ?? []
  const legalAcceptances = input.legalAcceptances ?? []
  const applications = input.applications ?? []
  const hasPricePlan = contracts.some(hasContractPricePlan) || applications.some(hasApplicationPricePlan)
  const hasPower = hasSignedPowerOfAttorney(powersOfAttorney, powerScope(input))

  return {
    status,
    rows: [
      { label: 'Kund', ok: Boolean(input.customer), detail: input.customer ? 'Kundprofil finns' : 'Kund saknas' },
      { label: 'Portal', ok: Boolean(input.customer), detail: input.customer ? 'Kund kan kopplas mot portal via kund-ID' : 'Saknar portalunderlag' },
      { label: 'Ansökan', ok: applications.length > 0, detail: applications.length > 0 ? `${applications.length} ansökan/ansökningar` : 'Ingen webbansökan kopplad' },
      { label: 'Avtal', ok: contracts.length > 0, detail: contracts.length > 0 ? `${contracts.length} kundavtal` : 'Saknas' },
      { label: 'Prisplan', ok: hasPricePlan, detail: hasPricePlan ? 'Prisplan/snapshot finns' : 'Saknas eller behöver granskas' },
      { label: 'Fullmakt', ok: hasPower, detail: hasPower ? 'Signerad' : 'Saknas' },
      { label: 'Juridik', ok: hasLegalAcceptance(legalAcceptances), detail: hasLegalAcceptance(legalAcceptances) ? 'Villkor sparade' : 'Godkännanden saknas' },
      { label: 'Adress', ok: sites.length > 0, detail: sites.length > 0 ? `${sites.length} anläggningsplats` : 'Saknas' },
      { label: 'Mätpunkt', ok: meteringPoints.length > 0, detail: meteringPoints.length > 0 ? `${meteringPoints.length} mätpunkt(er)` : 'Saknas' },
    ],
  }
}

export type PortalSiteSupplyState =
  | 'preparing'
  | 'waiting_grid_owner'
  | 'confirmed'
  | 'started'
  | 'ending'
  | 'ended'
  | 'rejected'
  | 'needs_followup'
  | 'processing_power_of_attorney'
  | 'on_hold'
  | 'move_cancelled'
  | 'combined_switch'

/** Customer-facing supply state of one site, from its switch request and supply period. */
export type PortalSiteSupplyStatus = {
  site_id: string
  address: string
  state: PortalSiteSupplyState
  label: string
  message: string
  /** Who has the next step: the electricity company, the grid owner, the customer, or nobody. */
  responsible: 'company' | 'grid_owner' | 'customer' | null
  /** Date the customer asked for (signed request). */
  requested_start_date: string | null
  /** Date confirmed by the grid owner; not an actual start. */
  confirmed_start_date: string | null
  /** Verified start of an activated delivery on or before today. */
  actual_start_date: string | null
  /** Recorded actual delivery end on or before today. */
  actual_end_date: string | null
  dates_differ: boolean
}

type SiteSupplyInput = {
  companyId: string | null
  customerIds: readonly string[]
  sites: Row[]
  meteringPoints: Row[]
  switchRequests: Row[]
  supplyPeriods: Row[]
  /** Signed powers of attorney; one without an archived original is still being processed. */
  powersOfAttorney?: Row[]
  today?: string
}

const MOVE_PROCESS_TYPES = new Set(['move_in', 'takeover'])
const HELD_REQUEST_STATUSES = new Set(['paused', 'blocked'])
const CANCELLED_REQUEST_STATUSES = new Set(['cancelled', 'cancelled_before_start'])

const SUPPLY_PERIOD_STATUSES = new Set(['active', 'confirmed_by_grid_owner', 'ending', 'ended'])
const VISIBLE_NEW_REQUEST_STATUSES = new Set([
  'draft', 'queued', 'submitted', 'accepted', 'paused', 'blocked', 'rejected', 'failed', 'manual_followup_required',
])

type SupplyPeriod = {
  state: 'started' | 'ending' | 'ended' | 'confirmed'
  start: string | null
  plannedEnd: string | null
  actualStart: string | null
  actualEnd: string | null
  createdDate: string | null
}

function supplyPeriod(row: Row, today: string): SupplyPeriod | null {
  const status = textAt(row, ['status'])?.toLowerCase() ?? ''
  if (!SUPPLY_PERIOD_STATUSES.has(status)) return null

  const actualStart = swedishDate(valueAt(row, 'actual_start_date'))
  const actualEnd = swedishDate(valueAt(row, 'actual_end_date'))
  const start = actualStart ?? swedishDate(valueAt(row, 'start_date'))
  const plannedEnd = swedishDate(valueAt(row, 'end_date'))
  // A move-out can advance the planned end while the grid owner's actual outcome is still pending.
  if ((status === 'active' || status === 'confirmed_by_grid_owner') && !actualEnd && plannedEnd && plannedEnd < today) return null

  let state: SupplyPeriod['state'] = 'confirmed'
  if (actualEnd) {
    // Delivery includes the last calendar day, even when its end has already been confirmed.
    state = actualEnd < today ? 'ended' : 'ending'
  } else if (status === 'ended') {
    state = plannedEnd && plannedEnd >= today ? 'ending' : 'ended'
  } else if (status === 'ending') {
    state = 'ending'
  } else if (status === 'active' && start && start <= today) {
    state = 'started'
  }

  return {
    state,
    start,
    plannedEnd,
    actualStart: actualStart && actualStart <= today && state !== 'confirmed' ? actualStart : null,
    actualEnd,
    createdDate: swedishDate(valueAt(row, 'created_at')),
  }
}

function requestFollowsDelivery(request: Row | null, ended: SupplyPeriod, today: string): boolean {
  const status = textAt(request, ['status'])?.toLowerCase() ?? ''
  const cancelled = CANCELLED_REQUEST_STATUSES.has(status)
  const cancelledMove = cancelled && MOVE_PROCESS_TYPES.has(textAt(request, ['process_type']) ?? '')
  const held = request?.lifecycle_blocked === true && !cancelled && status !== 'completed'
  if (!VISIBLE_NEW_REQUEST_STATUSES.has(status) && !cancelledMove && !held) return false
  const previousEnd = ended.actualEnd ?? ended.plannedEnd
  const received = swedishDate(valueAt(request, 'created_at'))
  if (previousEnd && received && received > previousEnd) return true

  // For a legacy period without an end date, require both a later request and a future start.
  const previousBoundary = previousEnd ?? ended.start
  const proposed = swedishDate(valueAt(request, 'confirmed_start_date')) ?? swedishDate(valueAt(request, 'requested_start_date'))
  return Boolean(received && ended.createdDate && received > ended.createdDate
    && previousBoundary && proposed && proposed > previousBoundary && proposed >= today)
}

const longSwedishDate = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

function dateLabel(date: string): string {
  return longSwedishDate.format(new Date(`${date}T00:00:00Z`))
}

function siteAddress(site: Row): string {
  const place = [textAt(site, ['postal_code']), textAt(site, ['city'])].filter(Boolean).join(' ')
  return [textAt(site, ['street']), place].filter(Boolean).join(', ')
    || textAt(site, ['site_name'])
    || 'din anläggning'
}

function newestFirst(a: Row, b: Row): number {
  return (textAt(b, ['created_at']) ?? '').localeCompare(textAt(a, ['created_at']) ?? '')
}

/**
 * Per-site supply status for the portal. Only rows of the portal tenant and its
 * linked customers, bound to the customer's own sites/metering points, are used.
 * States without an agreed customer text (cancellation flows) are omitted.
 */
export function buildPortalSiteSupplyStatuses(input: SiteSupplyInput): PortalSiteSupplyStatus[] {
  const { companyId } = input
  if (!companyId || input.customerIds.length === 0) return []
  const customers = new Set(input.customerIds)
  const today = swedishToday(input.today)
  const owned = (row: Row) => textAt(row, ['company_id']) === companyId && customers.has(textAt(row, ['customer_id']) ?? '')

  const sites = input.sites.filter((site) => {
    const siteCompany = textAt(site, ['company_id'])
    return textAt(site, ['id']) && customers.has(textAt(site, ['customer_id']) ?? '') && (!siteCompany || siteCompany === companyId)
  })
  const siteCustomers = new Map(sites.map((site) => [textAt(site, ['id']) as string, textAt(site, ['customer_id'])]))
  const pointSite = new Map<string, string>()
  for (const point of input.meteringPoints) {
    const pointId = textAt(point, ['id'])
    const siteId = textAt(point, ['site_id'])
    if (pointId && siteId && siteCustomers.has(siteId)) pointSite.set(pointId, siteId)
  }

  function requestSite(row: Row): string | null {
    const direct = textAt(row, ['site_id'])
    const linked = textAt(row, ['customer_site_id'])
    if (direct && linked && direct !== linked) return null
    const declared = direct ?? linked
    const pointId = textAt(row, ['metering_point_id'])
    const viaPoint = pointId ? pointSite.get(pointId) ?? null : null
    if (pointId && !viaPoint) return null
    if (declared && (!siteCustomers.has(declared) || (viaPoint && viaPoint !== declared))) return null
    return declared ?? viaPoint
  }

  const requests = new Map<string, Row>()
  for (const row of input.switchRequests.filter(owned).sort(newestFirst)) {
    const siteId = requestSite(row)
    if (siteId && siteCustomers.get(siteId) === textAt(row, ['customer_id']) && !requests.has(siteId)) requests.set(siteId, row)
  }

  const periods = new Map<string, SupplyPeriod[]>()
  for (const row of input.supplyPeriods.filter(owned)) {
    const siteId = pointSite.get(textAt(row, ['metering_point_id']) ?? '')
    if (!siteId || siteCustomers.get(siteId) !== textAt(row, ['customer_id'])) continue
    const period = supplyPeriod(row, today)
    if (!period) continue
    periods.set(siteId, [...(periods.get(siteId) ?? []), period])
  }

  // A signed, unrevoked power of attorney whose original is not archived yet.
  const poaPendingSites = new Set<string>()
  for (const row of (input.powersOfAttorney ?? []).filter(owned)) {
    const signed = textAt(row, ['status']) === 'signed' && textAt(row, ['signed_at'])
    const archived = textAt(row, ['document_id']) || textAt(row, ['document_path'])
    if (!signed || archived || textAt(row, ['revoked_at'])) continue
    const siteId = requestSite(row)
    const customer = textAt(row, ['customer_id'])
    if (siteId && siteCustomers.get(siteId) === customer) poaPendingSites.add(siteId)
    // Bara en obunden fullmakt kan knytas till kundens enda anläggning.
    if (!hasText(row, ['site_id', 'customer_site_id', 'metering_point_id']) && sites.length === 1
      && textAt(sites[0], ['customer_id']) === customer) poaPendingSites.add(textAt(sites[0], ['id']) as string)
  }

  const result: PortalSiteSupplyStatus[] = []
  for (const site of sites) {
    const siteId = textAt(site, ['id']) as string
    const address = siteAddress(site)
    const latestRequest = requests.get(siteId) ?? null
    const sitePeriods = periods.get(siteId) ?? []
    const started = sitePeriods.filter((row) => row.state === 'started').sort((a, b) => (b.start ?? '').localeCompare(a.start ?? ''))[0]
    const ending = sitePeriods.filter((row) => row.state === 'ending').sort((a, b) => (b.start ?? '').localeCompare(a.start ?? ''))[0]
    const ended = sitePeriods.filter((row) => row.state === 'ended').sort((a, b) =>
      (b.actualEnd ?? b.plannedEnd ?? b.start ?? '').localeCompare(a.actualEnd ?? a.plannedEnd ?? a.start ?? ''))[0]
    const previousBoundary = ended?.actualEnd ?? ended?.plannedEnd ?? ended?.start
    const pending = sitePeriods.filter((row) => row.state === 'confirmed'
      && (!ended || Boolean(previousBoundary && row.start && row.start > previousBoundary)))
    const newerRequest = ended && requestFollowsDelivery(latestRequest, ended, today)
    const request = ended && !newerRequest ? null : latestRequest
    const requested = swedishDate(valueAt(request, 'requested_start_date'))
    const base = {
      site_id: siteId, address, requested_start_date: requested, confirmed_start_date: null,
      actual_start_date: null, actual_end_date: null, dates_differ: false,
    }

    if (started) {
      result.push({
        ...base,
        state: 'started',
        label: 'Din elhandel har startat',
        message: started.actualStart
          ? `Leveransen till ${address} startade ${dateLabel(started.actualStart)}.`
          : `Leveransen till ${address} är aktiv.`,
        responsible: null,
        actual_start_date: started.actualStart,
      })
      continue
    }

    const terminalPeriod = ending ?? (pending.length === 0 && !newerRequest ? ended : undefined)
    if (terminalPeriod) {
      const isEnding = terminalPeriod.state === 'ending'
      const actualStart = terminalPeriod.actualStart ? ` Leveransen startade ${dateLabel(terminalPeriod.actualStart)}.` : ''
      const { actualEnd, plannedEnd } = terminalPeriod
      let end = ''
      if (actualEnd) {
        end = isEnding ? ` Sista leveransdag är ${dateLabel(actualEnd)}.` : ` Slutdatum var ${dateLabel(actualEnd)}.`
      } else if (isEnding && plannedEnd) {
        end = ` Planerat slutdatum ${plannedEnd < today ? 'var' : 'är'} ${dateLabel(plannedEnd)}.`
      }
      const historicalRequest = requestFollowsDelivery(latestRequest, terminalPeriod, today) ? null : latestRequest
      const historicalRequested = swedishDate(valueAt(historicalRequest, 'requested_start_date'))
      const historicalConfirmed = swedishDate(valueAt(historicalRequest, 'confirmed_start_date'))
      result.push({
        ...base,
        requested_start_date: historicalRequested,
        confirmed_start_date: historicalConfirmed,
        dates_differ: Boolean(historicalRequested && historicalConfirmed && historicalRequested !== historicalConfirmed),
        state: isEnding ? 'ending' : 'ended',
        label: isEnding ? 'Din elhandel avslutas' : 'Din elhandel har avslutats',
        message: `Leveransen till ${address} ${isEnding ? 'håller på att avslutas' : 'har avslutats'}.${actualStart}${end}`,
        responsible: null,
        actual_start_date: terminalPeriod.actualStart,
        actual_end_date: isEnding ? null : actualEnd,
      })
      continue
    }

    const requestStatus = textAt(request, ['status'])?.toLowerCase() ?? null
    const periodDate = pending.map((row) => row.start).filter((date): date is string => date !== null).sort().pop() ?? null
    if (pending.length > 0 || requestStatus === 'accepted' || requestStatus === 'completed') {
      const confirmed = swedishDate(valueAt(request, 'confirmed_start_date')) ?? periodDate
      const differ = Boolean(requested && confirmed && requested !== confirmed)
      result.push({
        ...base,
        state: 'confirmed',
        label: 'Bytet är godkänt',
        message: (confirmed
          ? confirmed < today
            ? `Nätbolaget bekräftade ${dateLabel(confirmed)} som planerat startdatum för ${address}. Vi väntar på besked om leveransstarten.`
            : `Nätbolaget har bekräftat att leveransen till ${address} startar ${dateLabel(confirmed)}.`
          : `Nätbolaget har godkänt bytet för ${address}. Startdatumet visas här när det är bekräftat.`)
          + (differ && requested ? ` Du önskade ${dateLabel(requested)}.` : '')
          + ' Du behöver inte göra något.',
        responsible: null,
        confirmed_start_date: confirmed,
        dates_differ: differ,
      })
      continue
    }

    const moveProcess = MOVE_PROCESS_TYPES.has(textAt(request, ['process_type']) ?? '')
    const desired = requested ? ` Önskat startdatum: ${dateLabel(requested)}.` : ''
    if (request && CANCELLED_REQUEST_STATUSES.has(requestStatus ?? '') && moveProcess) {
      result.push({
        ...base,
        state: 'move_cancelled',
        label: 'Flytten avbröts',
        message: `Anmälan om flytt till ${address} har avbrutits och skickas inte vidare. Kontakta oss om du vill göra en ny anmälan.`,
        responsible: 'customer',
      })
      continue
    }
    if (request && (HELD_REQUEST_STATUSES.has(requestStatus ?? '') || request.lifecycle_blocked === true)
      && !CANCELLED_REQUEST_STATUSES.has(requestStatus ?? '')) {
      result.push({
        ...base,
        state: 'on_hold',
        label: 'Bytet väntar på en kontroll hos oss',
        message: `Vi behöver kontrollera några uppgifter innan anmälan för ${address} kan skickas. Vi kontaktar dig om vi behöver något från dig.`,
        responsible: 'company',
      })
      continue
    }
    if ((requestStatus === 'draft' || requestStatus === 'queued') && poaPendingSites.has(siteId)) {
      result.push({
        ...base,
        state: 'processing_power_of_attorney',
        label: 'Vi behandlar din fullmakt',
        message: `Din fullmakt för ${address} är signerad. Vi sparar och kontrollerar den innan anmälan skickas. Du behöver inte göra något.`,
        responsible: 'company',
      })
      continue
    }
    if (moveProcess && ['draft', 'queued', 'submitted'].includes(requestStatus ?? '')) {
      const sent = requestStatus === 'submitted'
      result.push({
        ...base,
        state: 'combined_switch',
        label: 'Flytt och byte av elavtal pågår',
        message: (sent
          ? `Anmälan om flytt och byte av elavtal för ${address} är skickad till nätbolaget. Du behöver inte göra något just nu.`
          : `Vi förbereder anmälan om flytt och byte av elavtal för ${address}. Du behöver inte göra något just nu.`) + desired,
        responsible: sent ? 'grid_owner' : 'company',
      })
      continue
    }

    if (requestStatus === 'submitted') {
      result.push({
        ...base,
        state: 'waiting_grid_owner',
        label: 'Vi väntar på nätbolaget',
        message: `Anmälan om byte av elavtal för ${address} är skickad till nätbolaget. Du behöver inte göra något just nu.`
          + (requested ? ` Önskat startdatum: ${dateLabel(requested)}.` : ''),
        responsible: 'grid_owner',
      })
    } else if (requestStatus === 'draft' || requestStatus === 'queued') {
      result.push({
        ...base,
        state: 'preparing',
        label: 'Bytet av elavtal förbereds',
        message: `Vi förbereder anmälan om byte av elavtal för ${address}. Du behöver inte göra något just nu.`
          + (requested ? ` Önskat startdatum: ${dateLabel(requested)}.` : ''),
        responsible: 'company',
      })
    } else if (requestStatus === 'rejected') {
      result.push({
        ...base,
        state: 'rejected',
        label: 'Bytet kunde inte genomföras – vi utreder',
        message: `Nätbolaget kunde inte genomföra bytet av elavtal för ${address}. Vi går igenom orsaken och kontaktar dig om vi behöver fler uppgifter från dig.`,
        responsible: 'company',
      })
    } else if (requestStatus === 'failed' || requestStatus === 'manual_followup_required') {
      result.push({
        ...base,
        state: 'needs_followup',
        label: 'Vi följer upp ditt byte',
        message: `Bytet av elavtal för ${address} behöver en kontroll hos oss. Vi kontaktar dig om vi behöver något från dig.`,
        responsible: 'company',
      })
    }
  }
  return result
}
