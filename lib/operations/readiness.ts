import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import { hasMeteringPointIdentity } from '@/lib/customers/meteringIdentity'
import { derivePowerOfAttorneyLifecycleStatus } from '@/lib/customers/poaReadiness'
import { resolveSupplyStartType } from '@/lib/operations/supplyStartType'
import type {
  PowerOfAttorneyRow,
  SwitchReadinessIssue,
  SwitchReadinessResult,
} from '@/lib/operations/types'

function poaExtraString(poa: PowerOfAttorneyRow, key: string): string | null {
  const value = (poa as unknown as Record<string, unknown>)[key]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isSignedAndValidPowerOfAttorney(
  poa: PowerOfAttorneyRow,
  now: Date
): boolean {
  if (poa.status !== 'signed') return false
  const expiresAt = poaExtraString(poa, 'expires_at')
  if (expiresAt && (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) < now.getTime())) return false
  return derivePowerOfAttorneyLifecycleStatus(poa as unknown as Record<string, unknown>, { now }) === 'valid'
}

function selectCandidateMeteringPoint(
  meteringPoints: MeteringPointRow[]
): MeteringPointRow | null {
  const active = meteringPoints.find((point) => point.status === 'active')
  if (active) return active

  const pending = meteringPoints.find(
    (point) => point.status === 'pending_validation'
  )
  if (pending) return pending

  return meteringPoints[0] ?? null
}

/** The scope column defaults to supplier_switch; the signed scope snapshot is
 * the customer's exact grant. Only an empty array (no recorded grant beyond the
 * column) or an array that includes the exact string 'supplier_switch' covers
 * a Z03, like jsonb `?` in gridex_supplier_switch_power_of_attorney_v1: no
 * trimming or case folding, so 'Supplier_Switch' does not cover. Any other
 * value, including a missing or non-array snapshot, blocks. */
function coversSupplierSwitch(poa: PowerOfAttorneyRow): boolean {
  if (poa.scope !== 'supplier_switch') return false
  const signed = poa.signed_scope_snapshot as unknown
  if (!Array.isArray(signed)) return false
  return signed.length === 0 || signed.some((scope) => scope === 'supplier_switch')
}

/** Two references to the same object must agree when both are present. */
function consistent(a: string | null, b: string | null): boolean {
  return !a || !b || a === b
}

/**
 * The governing fullmakt, chosen like gridex_supplier_switch_power_of_attorney_v1:
 * the newest row (created_at, then id) for the same company, customer, site
 * and, when given, contract, whose signed scope covers supplier_switch.
 * Metering point rule, the same as SQL: a fullmakt bound to a point covers the
 * switch only when that point belongs to the customer at this site and, when
 * the target point is known, is that point. The target is the contract's
 * metering point (customer_contracts.metering_point_id): the Z03 is sent for
 * the contract, and the database gate compares with the contract. Validity is
 * checked on the governing row only, so a newer revoked or pending fullmakt is
 * not bypassed by an older one.
 */
function getRelevantPowerOfAttorney(
  site: CustomerSiteRow,
  sitePointIds: ReadonlySet<string>,
  meteringPointId: string | null,
  contractId: string | undefined,
  powersOfAttorney: PowerOfAttorneyRow[]
): PowerOfAttorneyRow | null {
  // Site is an operational identity boundary. A POA for Site A (or a legacy
  // site-less POA) must never silently authorize Site B. If a future product
  // supports a true multi-site mandate it needs an explicit, typed scope model;
  // null site is not such evidence. A POA bound to one metering point likewise
  // never authorizes another point at the same site.
  const exactSite = powersOfAttorney
    .filter(coversSupplierSwitch)
    .filter((poa) => {
      const siteId = poa.site_id, customerSiteId = poaExtraString(poa, 'customer_site_id')
      const rowContract = poaExtraString(poa, 'contract_id'), rowCustomerContract = poaExtraString(poa, 'customer_contract_id')
      const rowPoint = poaExtraString(poa, 'metering_point_id')
      return (siteId ?? customerSiteId) === site.id && consistent(siteId, customerSiteId)
        && poa.customer_id === site.customer_id
        && (!site.company_id || poa.company_id === site.company_id)
        && (contractId === undefined || ((rowContract === contractId || rowCustomerContract === contractId)
          && consistent(rowContract, rowCustomerContract)))
        && (!rowPoint || (sitePointIds.has(rowPoint) && (!meteringPointId || rowPoint === meteringPointId)))
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))

  return exactSite[0] ?? null
}

export function evaluateSiteSwitchReadiness(params: {
  site: CustomerSiteRow
  meteringPoints: MeteringPointRow[]
  powersOfAttorney: PowerOfAttorneyRow[]
  /** The Z03's target metering point: the contract's metering point when a
   * contract is given (null when the contract has none). Defaults to the
   * site's candidate point when omitted. */
  meteringPointId?: string | null
  /** The contract the Z03 is for. When given, the fullmakt must be bound to it. */
  contractId?: string
  /** Further metering points of the site, also those linked only by
   * customer_site_id, for the fullmakt's point rule. */
  poaMeteringPoints?: MeteringPointRow[]
  /** True unless a person has already chosen the type on the request itself:
   * the type must then be readable from the site before anything is started. */
  requireSupplyStartType?: boolean
  now?: Date
}): SwitchReadinessResult {
  const { site, meteringPoints, powersOfAttorney } = params
  const now = params.now ?? new Date()

  const issues: SwitchReadinessIssue[] = []
  const sitePoints = meteringPoints.filter(point => point.site_id === site.id
    && (!site.company_id || point.company_id === site.company_id)
    && (!point.customer_id || point.customer_id === site.customer_id))
  const candidateMeteringPoint = selectCandidateMeteringPoint(sitePoints)
  // The fullmakt's point, exactly as gridex_supplier_switch_power_of_attorney_v1:
  // same company, the customer's point (a NULL customer_id does not qualify),
  // linked to the site by site_id or customer_site_id.
  const poaPointIds = new Set([...meteringPoints, ...(params.poaMeteringPoints ?? [])]
    .filter(point => (!site.company_id || point.company_id === site.company_id)
      && point.customer_id === site.customer_id
      && (point.site_id === site.id || point.customer_site_id === site.id))
    .map(point => point.id))
  const latestPowerOfAttorney = getRelevantPowerOfAttorney(site, poaPointIds,
    params.meteringPointId !== undefined ? params.meteringPointId : candidateMeteringPoint?.id ?? null,
    params.contractId, powersOfAttorney)

  if (!latestPowerOfAttorney) {
    issues.push({
      code: 'power_of_attorney_missing',
      title: 'Fullmakt saknas',
      description:
        'Ingen site-specifik fullmakt för leverantörsbyte finns registrerad för anläggningen.',
      priority: 'critical',
      taskType: 'power_of_attorney_missing',
    })
  } else if (!isSignedAndValidPowerOfAttorney(latestPowerOfAttorney, now)) {
    issues.push({
      code: 'power_of_attorney_not_signed',
      title: 'Fullmakt inte giltig',
      description: String(latestPowerOfAttorney.status) === 'pending_verification'
        ? 'Fullmakten väntar på verifiering av signatur och undertecknare. Den låser inte upp leverantörsbyte förrän den är verifierad.'
        : 'Det finns en fullmakt registrerad för anläggningen, men den är inte signerad eller inte längre giltig.',
      priority: 'critical',
      taskType: 'power_of_attorney_not_signed',
    })
  }

  if (!candidateMeteringPoint) {
    issues.push({
      code: 'metering_point_missing',
      title: 'Mätpunkt saknas',
      description:
        'Ingen mätpunkt är kopplad till anläggningen. Leverantörsbyte kan inte startas utan mätpunkt.',
      priority: 'critical',
      taskType: 'metering_point_missing',
    })
  } else {
    if (!hasMeteringPointIdentity(candidateMeteringPoint)) {
      issues.push({
        code: 'meter_point_id_missing',
        title: 'Mätpunkts-ID saknas',
        description:
          'Den valda mätpunkten saknar ett mätpunkts-ID eller en verifierad Ediel-referens.',
        priority: 'critical',
        taskType: 'meter_point_id_missing',
      })
    }

    if (!candidateMeteringPoint.grid_owner_id && !site.grid_owner_id) {
      issues.push({
        code: 'grid_owner_missing',
        title: 'Nätägare saknas',
        description:
          'Varken anläggningen eller mätpunkten har nätägare angiven.',
        priority: 'high',
        taskType: 'grid_owner_missing',
      })
    }

    if (!candidateMeteringPoint.grid_area_code && !site.grid_area_code) {
      issues.push({
        code: 'grid_area_missing',
        title: 'Nätområde saknas',
        description:
          'Varken anläggningen eller mätpunkten har nätområdeskod angiven. Ediel får inte skickas innan nätområdet är verifierat.',
        priority: 'high',
        taskType: 'grid_area_missing',
      })
    }

    if (!candidateMeteringPoint.price_area_code && !site.price_area_code) {
      issues.push({
        code: 'price_area_missing',
        title: 'Elområde saknas',
        description:
          'Varken anläggningen eller mätpunkten har elområde angivet.',
        priority: 'high',
        taskType: 'price_area_missing',
      })
    }
  }

  // The current supplier is not needed to address a Z03 supplier-switch
  // notification to the grid owner. Persisted rows explicitly marked unknown
  // therefore continue without a switch blocker. If the row is not marked
  // unknown, keep the existing data-quality issue so contradictory/legacy
  // states remain visible and fail closed until normalized by master data.
  if (!site.current_supplier_name?.trim() && !site.current_supplier_unknown) {
    issues.push({
      code: 'current_supplier_missing',
      title: 'Nuvarande leverantör saknas',
      description:
        'Nuvarande elleverantör saknas och anläggningen är inte markerad med okänd nuvarande leverantör.',
      priority: 'normal',
      taskType: 'current_supplier_missing',
    })
  }

  // The type of start decides the market message. A switch needs no move-in
  // date; a move cannot be sent without one; an unclear older row is chosen by
  // staff and never guessed.
  const supplyStart = resolveSupplyStartType(site)
  if (supplyStart.type === null) {
    if (params.requireSupplyStartType) issues.push({
      code: 'supply_start_type_unclear',
      title: 'Välj byte, inflyttning eller övertagande',
      description:
        'Anläggningen har ett inflyttningsdatum men det framgår inte om kunden flyttar in eller byter elleverantör. Öppna anläggningen på kundkortet, välj typ och spara.',
      priority: 'high',
      taskType: 'supply_start_type_unclear',
    })
  } else if (supplyStart.type !== 'switch' && !site.move_in_date) {
    issues.push({
      code: 'move_in_date_missing',
      title: 'Inflyttningsdatum saknas',
      description:
        'Kunden flyttar in eller tar över anläggningen, men datumet saknas. Fyll i det under anläggningen på kundkortet.',
      priority: 'high',
      taskType: 'move_in_date_missing',
    })
  }

  return {
    customerId: site.customer_id,
    siteId: site.id,
    siteName: site.site_name,
    candidateMeteringPointId: candidateMeteringPoint?.id ?? null,
    latestPowerOfAttorneyId: latestPowerOfAttorney?.id ?? null,
    // Only blocking issues stop a start. 'normal' issues are shown but do not
    // hold it (the same split as checkSupplierSwitchReadiness).
    isReady: !issues.some((issue) => issue.priority !== 'normal'),
    issues,
  }
}

export function evaluateCustomerSwitchReadiness(params: {
  sites: CustomerSiteRow[]
  meteringPoints: MeteringPointRow[]
  powersOfAttorney: PowerOfAttorneyRow[]
}): SwitchReadinessResult[] {
  const { sites, meteringPoints, powersOfAttorney } = params

  return sites.map((site) =>
    evaluateSiteSwitchReadiness({
      site,
      meteringPoints: meteringPoints.filter((point) => point.site_id === site.id),
      powersOfAttorney,
      requireSupplyStartType: true,
    })
  )
}
