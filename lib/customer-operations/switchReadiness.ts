import { ONGOING_SUPPLY_BLOCKER_CODE, ONGOING_SUPPLY_CONTRACT_MESSAGE, findOngoingOwnSupply } from '@/lib/customer-operations/ongoingOwnSupply'
import { requestTypeChosenByStaff, supplyStartTypeConflict } from '@/lib/operations/supplyStartType'
import { supabaseService } from '@/lib/supabase/service'
import {
  findCustomerSiteById,
  listMeteringPointsForSite,
  listPowersOfAttorneyByCustomerId,
  findOpenSupplierSwitchRequestForSite,
} from '@/lib/operations/db'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import { evaluateSupplierSwitchSchedule } from '@/lib/operations/supplierSwitchScheduler'
import { findActiveSwitchLifecycleBlock } from '@/lib/operations/switchLifecycleBlocks'
import { evaluateCustomerProcessRouteReadiness } from '@/lib/customer-operations/customerProcessRouteReadiness'
import { getGridOwnerVerification } from '@/lib/grid-owners/verification'
import { verifyAuthorizationScopeCoverage } from '@/lib/legal/authorizationChain'
import { evaluateManualSupplierReadiness } from '@/lib/customer-operations/manualSupplierReadiness'
import type { SupplierSwitchRequestRow, SwitchReadinessResult } from '@/lib/operations/types'
import type { EdielEnvironment } from '@/lib/ediel/types'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import { isUuid } from '@/lib/validation/uuid'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { customerIdentityChecksumValid } from '@/lib/ediel/prodat/customerIdentity'
import {
  resolveSupplyStartWithdrawalFloor,
  supplyStartInsideWithdrawalPeriod,
  supplyStartWithdrawalEvidence,
  supplyStartWithdrawalRefusal,
  SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD,
  SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE,
} from '@/lib/customer-operations/supplyStartWithdrawalHold'

/**
 * Unified supplier switch readiness.
 *
 * This is the single readiness gate that aggregates the previously separate
 * systems:
 *  1. Site readiness (POA, metering point, grid owner/area, price area, current
 *     supplier, move-in date) — lib/operations/readiness.ts
 *  2. EDIEL route readiness (PRODAT Z03 route/certificate/production approval)
 *     — lib/customer-operations/customerProcessRouteReadiness.ts
 *  3. Grid owner verification (gridex_verified_grid_owners_v) —
 *     lib/grid-owners/verification.ts
 *  4. Lifecycle blocks (withdrawal, rejection, blocking cases/tasks) —
 *     lib/operations/switchLifecycleBlocks.ts
 *  5. Scheduler guards (send window, duplicate active switch, unresolved
 *     negative ACK) — lib/operations/supplierSwitchScheduler.ts
 *  6. The signed sources the Z03 builder requires, when a request is checked
 *     for a named user — lib/operations/switchSignedSources.ts
 *
 * Both the automated customer-process engine and the manual/admin dispatch path
 * must call this before creating or dispatching a supplier switch.
 */

export type SupplierSwitchReadinessBlocker = {
  code: string
  message: string
  source:
    | 'site_readiness'
    | 'contract'
    | 'legal'
    | 'grid_owner_verification'
    | 'route_readiness'
    | 'lifecycle'
    | 'scheduler'
    | 'input'
}

export type SupplierSwitchReadinessInput = {
  companyId: string
  customerId: string
  siteId: string
  contractId?: string | null
  /** Existing switch request when re-validating before dispatch. */
  switchRequestId?: string | null
  requestedStartDate?: string | null
  /** Explicit dispatch environment; ordinary customer readiness defaults to production. */
  environment?: EdielEnvironment | null
  /**
   * The user the Z03 will be built for. With an existing request, the signed
   * sources the Z03 requires are then checked with that user's authority.
   */
  actorUserId?: string | null
  /**
   * When true (default) low-priority site issues (missing current supplier,
   * missing move-in date) block the switch, matching the historical behavior
   * of the automated engine. Set false to treat them as warnings only.
   */
  treatNormalIssuesAsBlockers?: boolean
  /** Clock for readiness and scheduler evaluation; no gates are skipped. */
  now?: Date
}

export type SupplierSwitchReadinessResult = {
  ready: boolean
  blockers: SupplierSwitchReadinessBlocker[]
  warnings: SupplierSwitchReadinessBlocker[]
  nextRequiredAction: string
  readinessSnapshot: Record<string, unknown>
  siteReadiness: SwitchReadinessResult | null
  site: CustomerSiteRow | null
  candidateMeteringPoint: MeteringPointRow | null
  openSwitchRequestId: string | null
}

const NEXT_ACTION_BY_CODE: Record<string, string> = {
  site_not_found: 'Kontrollera att anläggningen finns och tillhör rätt kund/tenant.',
  power_of_attorney_missing: 'Registrera och signera fullmakt för leverantörsbyte.',
  power_of_attorney_not_signed: 'Signera eller förnya fullmakten.',
  metering_point_missing: 'Komplettera mätpunkt via anläggningsuppslag.',
  meter_point_id_missing: 'Komplettera mätpunkts-ID via anläggningsuppslag.',
  grid_owner_missing: 'Fastställ nätägare för anläggningen.',
  grid_area_missing: 'Fastställ nätområde för anläggningen.',
  price_area_missing: 'Fastställ elområde (SE1–SE4) för anläggningen.',
  current_supplier_missing: 'Registrera nuvarande elleverantör.',
  move_in_date_missing: 'Registrera inflyttningsdatum på anläggningen.',
  supply_start_type_conflict: 'Avbryt ärendet och starta ett nytt med den typ som är vald på anläggningen.',
  supply_start_type_unclear: 'Välj byte, inflyttning eller övertagande på anläggningen och spara.',
  contract_cancelled: 'Avtalet är avslutat/annullerat – skapa nytt avtal innan byte.',
  contract_start_date_missing: 'Komplettera avtalets startdatum.',
  contract_missing: 'Koppla ett signerat canonical-avtal till anläggningen.',
  contract_scope_unverified: 'Granska vilket avtal leverantörsbytesärendet hör till.',
  agreement_not_signed_with_exact_evidence: 'Slutför signering och samtliga exakta juridikaccepter.',
  signed_pdf_not_archived_or_hash_mismatch: 'Arkivera och verifiera den signerade PDF-filen.',
  valid_power_of_attorney_missing: 'Registrera en giltig signerad fullmakt för avtalet och anläggningen.',
  authorization_scope_missing: 'Komplettera fullmaktens behörighetsomfattning (authorization scope) innan byte.',
  contract_readiness_unavailable: 'Installera senaste readiness-migration innan leverantörsbyte.',
  grid_owner_not_verified: 'Verifiera nätägaren (rutt/certifikat/Ediel-ID) innan byte.',
  duplicate_open_supplier_switch: 'Invänta eller hantera det befintliga leverantörsbytet.',
  supplier_switch_send_window_not_open: 'Invänta att sändfönstret öppnar.',
  supplier_switch_send_window_too_early: 'Invänta att sändfönstret öppnar.',
  supplier_switch_send_window_expired: 'Ange ett nytt startdatum på anläggningen.',
  unresolved_negative_ack: 'Hantera den negativa kvittensen innan nytt utskick.',
  supplier_switch_on_hold: 'Åtgärda orsaken till pausen. Bytet fortsätter sedan av sig självt.',
  requested_method_source_missing: 'Lämna uppgiften om mätmetod för avtalet under Bolagsinställningar, Underlag för leverantörsbyten.',
  brp_source_missing: 'Lämna och granska uppgiften om balansansvarig för avtalet under Bolagsinställningar, Underlag för leverantörsbyten.',
  customer_masterdata_source_missing: 'Lämna kundens uppgifter för startdagen under Bolagsinställningar, Underlag för leverantörsbyten.',
  signed_sources_check_unavailable: 'Kontrollera behörigheten och försök igen.',
  lifecycle_blocked: 'Hantera kundens ånger/blockering innan byte.',
  route_not_ready: 'Färdigställ Ediel-rutten (PRODAT Z03) för nätägaren.',
  [SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD]: 'Flytta startdatumet till efter kundens ångerfrist, eller registrera kundens uttryckliga begäran om tidig start.',
  [SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE]: 'Kontrollera kundens ångerrätt och begäran om tidig start innan bytet skickas.',
}

function nextActionForBlockers(blockers: SupplierSwitchReadinessBlocker[]): string {
  const first = blockers[0]
  if (!first) return 'Redo för leverantörsbyte.'
  return NEXT_ACTION_BY_CODE[first.code] ?? first.message
}

export async function checkSupplierSwitchReadiness(
  input: SupplierSwitchReadinessInput
): Promise<SupplierSwitchReadinessResult> {
  const blockers: SupplierSwitchReadinessBlocker[] = []
  const warnings: SupplierSwitchReadinessBlocker[] = []
  const treatNormalAsBlockers = input.treatNormalIssuesAsBlockers !== false
  const evaluatedAt = new Date().toISOString()

  // 1. Site + tenant validation ------------------------------------------------
  const site = await findCustomerSiteById(supabaseService, input.siteId)
  if (!site || site.company_id !== input.companyId || site.customer_id !== input.customerId) {
    const blocker: SupplierSwitchReadinessBlocker = {
      code: 'site_not_found',
      message: 'Anläggningen kunde inte hittas i rätt tenant/kund.',
      source: 'input',
    }
    return {
      ready: false,
      blockers: [blocker],
      warnings: [],
      nextRequiredAction: nextActionForBlockers([blocker]),
      readinessSnapshot: {
        evaluated_at: evaluatedAt,
        company_id: input.companyId,
        customer_id: input.customerId,
        site_id: input.siteId,
        blockers: [blocker],
        warnings: [],
      },
      siteReadiness: null,
      site: null,
      candidateMeteringPoint: null,
      openSwitchRequestId: null,
    }
  }

  // A latest-open duplicate probe is not the selected request's authority.
  // Qualify this exact durable scope before any authorization healing.
  let selectedSwitch: Pick<SupplierSwitchRequestRow,
    'id' | 'company_id' | 'customer_id' | 'site_id' | 'metering_point_id' |
    'requested_start_date' | 'status' | 'request_type' | 'prodat_variant' | 'prodat_reason' |
    'contract_id' | 'customer_contract_id'> & { automation_origin?: string | null } | null = null
  if (input.switchRequestId) {
    const selected = await supabaseService
      .from('supplier_switch_requests')
      .select('id,company_id,customer_id,site_id,metering_point_id,requested_start_date,status,request_type,prodat_variant,prodat_reason,contract_id,customer_contract_id,automation_origin')
      .eq('id', input.switchRequestId)
      .eq('company_id', input.companyId)
      .eq('customer_id', input.customerId)
      .eq('site_id', input.siteId)
      .maybeSingle()
    if (selected.error || !selected.data) {
      const blocker: SupplierSwitchReadinessBlocker = {
        code: 'supplier_switch_request_missing_or_out_of_scope',
        message: 'Leverantörsbytesärendet kunde inte verifieras för rätt tenant, kund och anläggning.',
        source: 'input',
      }
      return {
        ready: false, blockers: [blocker], warnings: [],
        nextRequiredAction: nextActionForBlockers([blocker]),
        readinessSnapshot: {
          evaluated_at: evaluatedAt, company_id: input.companyId,
          customer_id: input.customerId, site_id: input.siteId,
          switch_request_id: input.switchRequestId, ready: false,
          blockers: [blocker], warnings: [],
        },
        siteReadiness: null, site, candidateMeteringPoint: null, openSwitchRequestId: null,
      }
    }
    selectedSwitch = selected.data
  }

  const requestContracts = [selectedSwitch?.contract_id, selectedSwitch?.customer_contract_id]
    .filter((id): id is string => id != null)
  const exactRequestContractId = requestContracts.length > 0 && requestContracts.every(isUuid)
    && requestContracts.every(id => id.toLowerCase() === requestContracts[0].toLowerCase())
    ? requestContracts[0].toLowerCase()
    : null
  const contractScopeUnverified = requestContracts.length > 0 &&
    (!exactRequestContractId || Boolean(input.contractId && input.contractId.toLowerCase() !== exactRequestContractId))

  const manualSupplierReadiness = await evaluateManualSupplierReadiness({
    companyId: input.companyId,
    customerId: input.customerId,
    siteId: input.siteId,
    site,
    requestType: selectedSwitch?.request_type ?? 'switch',
    requestStatus: selectedSwitch?.status,
    transactionSubtype: selectedSwitch?.prodat_variant ?? selectedSwitch?.prodat_reason ?? null,
    requestedStartDate: selectedSwitch ? selectedSwitch.requested_start_date : input.requestedStartDate,
    requireRequestedStartDate: Boolean(selectedSwitch),
  })
  for (const blocker of manualSupplierReadiness.blockers) {
    blockers.push({ ...blocker, source: 'contract' })
  }

  // The contract the switch is for: the request's exact contract, the caller's,
  // or the latest signed contract for the site. Resolved before the POA gate,
  // which (like gridex_supplier_switch_power_of_attorney_v1) binds to it.
  let effectiveContractId = contractScopeUnverified ? null : exactRequestContractId ?? input.contractId ?? null
  if (!effectiveContractId && !contractScopeUnverified) {
    let contractQuery = supabaseService
      .from('customer_contracts')
      .select('id')
      .eq('company_id', input.companyId)
      .eq('customer_id', input.customerId)
      .eq('status', 'signed')
      .order('signed_at', { ascending: false })
      .limit(1)
    contractQuery = contractQuery.or(`customer_site_id.eq.${input.siteId},site_id.eq.${input.siteId}`)
    const candidate = await contractQuery.maybeSingle()
    if (!candidate.error && candidate.data?.id) effectiveContractId = String(candidate.data.id)
  }

  // The fullmakt's metering point is compared with the contract's point, as in
  // gridex_supplier_switch_power_of_attorney_v1 (the Z03 is sent for the
  // contract). Without a readable contract the selected switch's point is used.
  let targetMeteringPointId: string | null | undefined = selectedSwitch?.metering_point_id ?? undefined
  if (effectiveContractId) {
    const contractPoint = await tenantSelect(input.companyId, 'customer_contracts', 'id,metering_point_id')
      .eq('id', effectiveContractId)
      .maybeSingle()
    const contractRow = contractPoint.data as { id?: unknown; metering_point_id?: unknown } | null
    if (!contractPoint.error && contractRow?.id) {
      targetMeteringPointId = typeof contractRow.metering_point_id === 'string' ? contractRow.metering_point_id : null
    }
  }

  const meteringPoints = await listMeteringPointsForSite(supabaseService, site.id)
  const powersOfAttorney = await listPowersOfAttorneyByCustomerId(supabaseService, input.customerId, {
    companyId: input.companyId,
  })
  // The fullmakt's point may be linked to the site by customer_site_id only,
  // which the SQL gate accepts; a failed read only narrows the accepted points.
  let poaMeteringPoints: MeteringPointRow[] = []
  try {
    const linked = await tenantSelect(input.companyId, 'metering_points', 'id,company_id,customer_id,site_id,customer_site_id')
      .or(`site_id.eq.${site.id},customer_site_id.eq.${site.id}`)
    if (!linked.error && Array.isArray(linked.data)) poaMeteringPoints = linked.data as unknown as MeteringPointRow[]
  } catch {
    poaMeteringPoints = []
  }

  // The POA must cover the contract and its metering point at evaluation time.
  const siteReadiness = evaluateSiteSwitchReadiness({
    site,
    meteringPoints,
    powersOfAttorney,
    meteringPointId: targetMeteringPointId,
    contractId: effectiveContractId ?? undefined,
    poaMeteringPoints,
    requireSupplyStartType: !requestTypeChosenByStaff(selectedSwitch),
    now: input.now,
  })

  // A cancellation takes the start back, so how the supply was to start is no
  // longer a question. An unsent request of another type than the one chosen on
  // the site would carry the wrong reason and is stopped.
  const cancelling = selectedSwitch?.status === 'cancellation_requested' || selectedSwitch?.prodat_variant === 'C'
  if (selectedSwitch && ['draft', 'queued', 'manual_followup_required'].includes(String(selectedSwitch.status))) {
    const conflict = supplyStartTypeConflict(site, selectedSwitch)
    if (conflict) blockers.push({ ...conflict, source: 'site_readiness' })
  }

  for (const issue of siteReadiness.issues) {
    if (cancelling && (issue.code === 'supply_start_type_unclear' || issue.code === 'move_in_date_missing')) continue
    const entry: SupplierSwitchReadinessBlocker = {
      code: issue.code,
      message: issue.description,
      source: 'site_readiness',
    }
    if (issue.priority === 'normal' && !treatNormalAsBlockers) warnings.push(entry)
    else blockers.push(entry)
  }

  const candidateMeteringPoint =
    meteringPoints.find((point) => point.id === siteReadiness.candidateMeteringPointId) ??
    meteringPoints[0] ??
    null

  // 1b. Canonical authorization-scope coverage. A signed POA alone is not
  // enough: the operational chain (POA -> customer_authorization_documents ->
  // authorization_scopes) must cover the current-supplier-contract operation,
  // exactly like the customer-info request pipeline enforces. A valid POA
  // whose chain was never materialized is healed idempotently first.
  let authorizationScopeSnapshot: Record<string, unknown> | null = null
  const poaIssueCodes = new Set(['power_of_attorney_missing', 'power_of_attorney_not_signed'])
  const hasValidPoa =
    Boolean(siteReadiness.latestPowerOfAttorneyId) &&
    !siteReadiness.issues.some((issue) => poaIssueCodes.has(issue.code))
  if (hasValidPoa && !contractScopeUnverified) {
    try {
      const coverage = await verifyAuthorizationScopeCoverage({
        companyId: input.companyId,
        customerId: input.customerId,
        required: ['current_supplier_contract'],
        powerOfAttorneyId: siteReadiness.latestPowerOfAttorneyId,
        healFromPowerOfAttorney: true,
        siteId: input.siteId,
      })
      authorizationScopeSnapshot = {
        covered: coverage.covered,
        missing: coverage.missing,
        healed: coverage.healed,
        schema_available: coverage.schemaAvailable,
      }
      if (!coverage.covered) {
        blockers.push({
          code: 'authorization_scope_missing',
          message: coverage.schemaAvailable
            ? `Fullmaktens behörighetsomfattning täcker inte: ${coverage.missing.join(', ')}.`
            : 'Authorization scopes kan inte verifieras (schema saknas) – leverantörsbyte är blockerat tills migrationen har körts.',
          source: 'legal',
        })
      }
    } catch (scopeError) {
      blockers.push({
        code: 'authorization_scope_missing',
        message: `Fullmaktens behörighetsomfattning kunde inte verifieras: ${scopeError instanceof Error ? scopeError.message : 'okänt fel'}.`,
        source: 'legal',
      })
    }
  }

  // 1c. Customer legal identity. PRODAT sends the stored identity whenever its
  // format is valid; a wrong check digit is a warning, not a blocker, until the
  // identity backfill corrects stored data. The read is advisory: on failure no
  // warning is added and the PRODAT build still enforces the format.
  try {
    const { data: customerIdentity } = await tenantSelect(input.companyId, 'customers', 'org_number,personal_number,status')
      .eq('id', input.customerId)
      .maybeSingle()
    if ((customerIdentity as Record<string, unknown> | null)?.status === 'blocked' && !cancelling) {
      blockers.push({ code: 'customer_blocked', message: 'Kunden är markerad som blockerad. Ändra status på kundkortet när uppgifterna är granskade.', source: 'legal' })
    }
    if (customerIdentityChecksumValid(customerIdentity as Record<string, unknown> | null, input.now) === false) {
      warnings.push({
        code: 'customer_identity_checksum_invalid',
        message: 'Kundens person- eller organisationsnummer har fel kontrollsiffra. Kontrollera identiteten mot kundens underlag; bytet skickas med det lagrade numret.',
        source: 'legal',
      })
    }
  } catch {
    // Advisory only; see above.
  }

  // 2. Exact agreement chain. Missing schema is fail-closed: neither service
  // role nor a direct Ediel call may turn an unverifiable contract into a send.
  let contractSnapshot: Record<string, unknown> | null = null
  if (contractScopeUnverified) {
    blockers.push({
      code: 'contract_scope_unverified',
      message: 'Leverantörsbytesärendet har motstridiga eller ogiltiga avtalsreferenser.',
      source: 'contract',
    })
  }

  let legalAcceptanceCount = 0
  if (!effectiveContractId && !contractScopeUnverified) {
    blockers.push({
      code: 'contract_missing',
      message: 'Inget signerat canonical-avtal är kopplat till kunden och anläggningen.',
      source: 'contract',
    })
  } else if (effectiveContractId) {
    const exact = await supabaseService
      .from('customer_contract_lifecycle_readiness_v')
      .select('*')
      .eq('company_id', input.companyId)
      .eq('customer_id', input.customerId)
      .eq('customer_site_id', input.siteId)
      .eq('customer_contract_id', effectiveContractId)
      .maybeSingle()
    if (exact.error) {
      blockers.push({
        code: 'contract_readiness_unavailable',
        message: 'Den canonicala avtals-/switch-readinessen kunde inte verifieras.',
        source: 'contract',
      })
      contractSnapshot = { id: effectiveContractId, error: exact.error.message }
    } else if (!exact.data) {
      blockers.push({
        code: 'contract_missing',
        message: 'Avtalet saknar readiness för rätt tenant, kund eller anläggning.',
        source: 'contract',
      })
    } else {
      const row = exact.data as Record<string, unknown>
      contractSnapshot = row
      legalAcceptanceCount = Number(row.accepted_document_count ?? 0)
      const exactBlockers = Array.isArray(row.blockers) ? row.blockers : []
      for (const codeValue of exactBlockers) {
        const code = String(codeValue)
        blockers.push({
          code,
          message: `Avtalets switch-gate blockerades: ${code}.`,
          source: code.includes('legal') ? 'legal' : 'contract',
        })
      }
      if (row.switch_ready !== true && exactBlockers.length === 0) {
        blockers.push({
          code: 'contract_not_switch_ready',
          message: 'Avtalet är inte markerat som switch-ready i den canonicala livscykeln.',
          source: 'contract',
        })
      }
    }
  }

  // 4. Lifecycle blocks ---------------------------------------------------------
  const checkedContractId = typeof contractSnapshot?.customer_contract_id === 'string'
    && contractSnapshot.customer_contract_id.toLowerCase() === effectiveContractId?.toLowerCase()
    ? effectiveContractId
    : null
  const lifecycleBlock = await findActiveSwitchLifecycleBlock(supabaseService, {
    companyId: input.companyId,
    customerId: input.customerId,
    siteId: input.siteId,
    meteringPointId: candidateMeteringPoint?.id ?? null,
    contractId: selectedSwitch ? exactRequestContractId : checkedContractId,
  })
  if (lifecycleBlock) {
    blockers.push({
      code: 'lifecycle_blocked',
      message: `${lifecycleBlock.title}: ${lifecycleBlock.reason}`,
      source: 'lifecycle',
    })
  }

  // 4b. Withdrawal period (ägarbeslut 2026-12-19, samlad åtgärdsplan 8.1) ------
  // An existing request is checked before it is sent: without an explicit
  // early-start request at signing, a consumer's or sole trader's supply may
  // not start inside the withdrawal period. Creation moves the date
  // (createSupplierSwitchRequest); here, at dispatch, it is refused instead.
  let supplyStartWithdrawalSnapshot: Record<string, unknown> | null = null
  if (selectedSwitch) {
    const floor = await resolveSupplyStartWithdrawalFloor({
      companyId: input.companyId,
      customerId: input.customerId,
      siteId: input.siteId,
      contractId: contractScopeUnverified ? null : exactRequestContractId ?? effectiveContractId,
      now: input.now,
    })
    supplyStartWithdrawalSnapshot = supplyStartWithdrawalEvidence({
      floor,
      requestedStartDate: selectedSwitch.requested_start_date,
      effectiveStartDate: selectedSwitch.requested_start_date,
    })
    if (floor.unavailable) {
      blockers.push({ code: SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE, message: floor.reason, source: 'legal' })
    } else if (supplyStartInsideWithdrawalPeriod(selectedSwitch.requested_start_date, floor)) {
      blockers.push({
        code: SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD,
        message: supplyStartWithdrawalRefusal(selectedSwitch.requested_start_date, floor),
        source: 'legal',
      })
    }
  }

  // 4c. Own ongoing supply (N7) --------------------------------------------------
  // The last stop for every path, also a request created before the supply was
  // known: a new contract takes over the supply and never sends a switch.
  if (effectiveContractId && !contractScopeUnverified && !cancelling) {
    try {
      const supply = await findOngoingOwnSupply({ companyId: input.companyId, customerId: input.customerId, siteId: input.siteId, contractId: effectiveContractId })
      if (supply && !supply.periods.some((period) => period.contractId === effectiveContractId)) {
        blockers.push({ code: ONGOING_SUPPLY_BLOCKER_CODE, message: ONGOING_SUPPLY_CONTRACT_MESSAGE, source: 'contract' })
      }
    } catch {
      blockers.push({ code: 'ongoing_supply_check_unavailable', message: 'Det gick inte att kontrollera om vi redan levererar till anläggningen. Inget har skickats. Försök igen om en stund.', source: 'contract' })
    }
  }

  // 5. Grid owner verification ---------------------------------------------------
  const gridOwnerId = candidateMeteringPoint?.grid_owner_id ?? site.grid_owner_id ?? null
  let gridOwnerVerification: Record<string, unknown> | null = null
  if (gridOwnerId) {
    try {
      const verification = await getGridOwnerVerification(gridOwnerId)
      if (verification) {
        gridOwnerVerification = {
          grid_owner_id: verification.gridOwnerId,
          verification_status: verification.verificationStatus,
          can_start_supplier_switch: verification.canStartSupplierSwitch,
          can_use_for_prodat: verification.canUseForProdat,
        }
        const allowed =
          verification.canStartSupplierSwitch ||
          (verification.verifiedForCustomerFlow && verification.verificationStatus === 'verified')
        if (!allowed) {
          blockers.push({
            code: 'grid_owner_not_verified',
            message: `Nätägaren är inte verifierad för leverantörsbyte (${verification.verificationStatus}). ${verification.nextAction ?? ''}`.trim(),
            source: 'grid_owner_verification',
          })
        }
      }
    } catch {
      warnings.push({
        code: 'grid_owner_verification_unavailable',
        message: 'Nätägarverifieringen kunde inte läsas – kontrollera manuellt.',
        source: 'grid_owner_verification',
      })
    }
  }

  // 6. EDIEL route readiness ------------------------------------------------------
  let routeReadinessSnapshot: Record<string, unknown> | null = null
  if (gridOwnerId) {
    const routeReadiness = await evaluateCustomerProcessRouteReadiness({
      companyId: input.companyId,
      customerId: input.customerId,
      siteId: input.siteId,
      gridOwnerId,
      process: 'supplier_switch',
      environment: input.environment,
      emitEvents: false,
    })
    routeReadinessSnapshot = {
      ready: routeReadiness.ready,
      route_profile_id: routeReadiness.routeProfileId,
      communication_route_id: routeReadiness.communicationRouteId,
      family: routeReadiness.family,
      code: routeReadiness.code,
      blockers: routeReadiness.blockers,
      warnings: routeReadiness.warnings,
    }
    if (!routeReadiness.ready) {
      if (routeReadiness.blockers.length === 0) {
        blockers.push({
          code: 'route_not_ready',
          message: 'Ediel-rutten för leverantörsbyte (PRODAT Z03) är inte klar.',
          source: 'route_readiness',
        })
      }
      for (const blocker of routeReadiness.blockers) {
        blockers.push({
          code: blocker.code || 'route_not_ready',
          message: blocker.message,
          source: 'route_readiness',
        })
      }
    }
    for (const warning of routeReadiness.warnings) {
      warnings.push({ code: warning.code, message: warning.message, source: 'route_readiness' })
    }
  }

  // 7. Duplicate open switch + scheduler guards -----------------------------------
  let openSwitchRequestId: string | null = null
  const openSwitch = await findOpenSupplierSwitchRequestForSite(supabaseService, {
    companyId: input.companyId,
    customerId: input.customerId,
    siteId: input.siteId,
  })
  if (openSwitch && openSwitch.id !== input.switchRequestId) {
    openSwitchRequestId = openSwitch.id
    blockers.push({
      code: 'duplicate_open_supplier_switch',
      message: `Det finns redan ett öppet leverantörsbyte (${openSwitch.status}) för anläggningen.`,
      source: 'scheduler',
    })
  } else if (openSwitch) {
    openSwitchRequestId = openSwitch.id
  }

  let scheduleSnapshot: Record<string, unknown> | null = null
  if (selectedSwitch) {
    const schedule = await evaluateSupplierSwitchSchedule({
      switchRequestId: selectedSwitch.id,
      companyId: input.companyId,
      requestedStartDate: selectedSwitch.requested_start_date ?? null,
      status: selectedSwitch.status,
      requestType: selectedSwitch.request_type,
      transactionSubtype: selectedSwitch.prodat_variant ?? selectedSwitch.prodat_reason ?? null,
      environment: input.environment ?? undefined,
      siteId: input.siteId,
      meteringPointId: selectedSwitch.metering_point_id ?? null,
      now: input.now,
    })
    scheduleSnapshot = {
      ok: schedule.ok,
      window: schedule.window,
      blockers: schedule.blockers,
    }
    for (const blocker of schedule.blockers) {
      blockers.push({ code: blocker.code, message: blocker.message, source: 'scheduler' })
    }
  }

  // 8. The signed sources the Z03 builder requires -----------------------------------
  // Checked last and only when nothing else stops the switch: the reads lock the
  // permission tables, and a hold here must show as itself instead of as "ready".
  let signedSourcesSnapshot: Record<string, unknown> | null = null
  if (selectedSwitch && input.actorUserId && !cancelling && blockers.length === 0 && effectiveContractId && selectedSwitch.metering_point_id) {
    try {
      // Loaded here: only a check for a named user reads Ediel's source readers.
      const { missingSwitchSignedSources } = await import('@/lib/operations/switchSignedSources')
      const missing = await missingSwitchSignedSources({
        companyId: input.companyId, customerId: input.customerId, siteId: input.siteId, contractId: effectiveContractId,
        meteringPointId: selectedSwitch.metering_point_id, requestedStartDate: selectedSwitch.requested_start_date,
        actorUserId: input.actorUserId, environment: input.environment ?? 'production',
      })
      signedSourcesSnapshot = { checked: true, missing: missing.map((entry) => entry.code) }
      for (const entry of missing) blockers.push({ ...entry, source: 'contract' })
    } catch (error) {
      signedSourcesSnapshot = { checked: false, error: error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? 'unknown') }
      blockers.push({
        code: 'signed_sources_check_unavailable',
        message: 'Det gick inte att kontrollera avtalets undertecknade underlag för Ediel. Inget har skickats. Försök igen, och kontrollera annars att användaren får arbeta med bolagets kommunikation.',
        source: 'contract',
      })
    }
  }

  const ready = blockers.length === 0

  const readinessSnapshot: Record<string, unknown> = {
    version: 'supplier_switch_readiness_v1',
    evaluated_at: evaluatedAt,
    company_id: input.companyId,
    customer_id: input.customerId,
    site_id: input.siteId,
    contract_id: effectiveContractId,
    switch_request_id: input.switchRequestId ?? null,
    ready,
    blockers,
    warnings,
    site_readiness: {
      is_ready: siteReadiness.isReady,
      issues: siteReadiness.issues,
      candidate_metering_point_id: siteReadiness.candidateMeteringPointId,
      latest_power_of_attorney_id: siteReadiness.latestPowerOfAttorneyId,
    },
    authorization_scope: authorizationScopeSnapshot,
    manual_supplier_commercial: manualSupplierReadiness.snapshot,
    contract: contractSnapshot,
    legal_acceptance_count: legalAcceptanceCount,
    lifecycle_block: lifecycleBlock
      ? { source: lifecycleBlock.source, id: lifecycleBlock.id, decision_type: lifecycleBlock.decisionType }
      : null,
    grid_owner_verification: gridOwnerVerification,
    route_readiness: routeReadinessSnapshot,
    schedule: scheduleSnapshot,
    signed_sources: signedSourcesSnapshot,
    supply_start_withdrawal_hold: supplyStartWithdrawalSnapshot,
    open_switch_request_id: openSwitchRequestId,
  }

  return {
    ready,
    blockers,
    warnings,
    nextRequiredAction: nextActionForBlockers(blockers),
    readinessSnapshot,
    siteReadiness,
    site,
    candidateMeteringPoint,
    openSwitchRequestId,
  }
}

/**
 * Persist a readiness snapshot on the supplier switch request. Tolerates
 * databases where the snapshot column has not been migrated yet.
 */
export async function persistSwitchReadinessSnapshot(input: {
  switchRequestId: string
  companyId: string
  snapshot: Record<string, unknown>
}): Promise<void> {
  const { error } = await supabaseService
    .from('supplier_switch_requests')
    .update({
      readiness_snapshot: input.snapshot,
      readiness_checked_at: new Date().toISOString(),
    })
    .eq('id', input.switchRequestId)
    .eq('company_id', input.companyId)

  if (error) {
    const code = (error as { code?: string }).code ?? ''
    if (['42703', '42P01', 'PGRST204', 'PGRST205'].includes(code)) return
    throw error
  }
}
