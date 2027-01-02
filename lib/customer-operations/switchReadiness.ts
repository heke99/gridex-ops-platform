import { manualSwitchOwner } from '@/lib/grid-owners/manualSwitchOwner'
import { gridOwnerSwitchBlockerLabel, UNVERIFIED_GRID_OWNER } from '@/lib/grid-owners/switchBlockerLabel'
import { readEarlyStartContracts } from '@/lib/customer-legal/earlyStartRequest'
import { supabaseService } from '@/lib/supabase/service'
import {
  findCustomerSiteById,
  listMeteringPointsForSite,
  listPowersOfAttorneyByCustomerId,
  findOpenSupplierSwitchRequestForSite,
} from '@/lib/operations/db'
import { evaluateSwitchRequestReadiness, isNormalSwitchRequest, type ReadinessSwitchRequest } from '@/lib/operations/switchRequestReadiness'
import { switchAgreementColumns, type SwitchAgreement } from '@/lib/operations/switchStartIntent'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import { evaluateSupplierSwitchSchedule } from '@/lib/operations/supplierSwitchScheduler'
import { findActiveSwitchLifecycleBlock } from '@/lib/operations/switchLifecycleBlocks'
import { evaluateCustomerProcessRouteReadiness } from '@/lib/customer-operations/customerProcessRouteReadiness'
import { normalSupplierSwitch } from '@/lib/grid-owners/verifiedSupplierSwitch'
import { getGridOwnerVerification } from '@/lib/grid-owners/verification'
import { verifyAuthorizationScopeCoverage } from '@/lib/legal/authorizationChain'
import { evaluateManualSupplierReadiness } from '@/lib/customer-operations/manualSupplierReadiness'
import type { SwitchReadinessResult } from '@/lib/operations/types'
import type { EdielEnvironment } from '@/lib/ediel/types'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import { isUuid } from '@/lib/validation/uuid'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { assessSwitchWithdrawal, withdrawalWarningsForAssessment, type SwitchWithdrawalContract } from './switchWithdrawal'
import { customerIdentityChecksumValid } from '@/lib/ediel/prodat/customerIdentity'

// NY.12: ångerrätten ska varna handläggaren utan att stoppa bytet.
const WITHDRAWAL_REVIEW_BLOCKS: boolean = false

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
  /** Initial preparation of a queued request, as opposed to a preliminary site review. */
  dispatchQueuedSwitch?: boolean
  /** Explicit dispatch environment; ordinary customer readiness defaults to production. */
  environment?: EdielEnvironment | null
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
  site_not_found: 'Kontrollera att anläggningen finns och tillhör rätt kund/bolag.',
  power_of_attorney_missing: 'Registrera och signera fullmakt för leverantörsbyte.',
  power_of_attorney_not_signed: 'Signera eller förnya fullmakten.',
  metering_point_missing: 'Komplettera mätpunkt via anläggningsuppslag.',
  meter_point_id_missing: 'Komplettera mätpunkts-ID via anläggningsuppslag.',
  grid_owner_missing: 'Fastställ nätägare för anläggningen.',
  grid_area_missing: 'Fastställ nätområde för anläggningen.',
  price_area_missing: 'Fastställ elområde (SE1–SE4) för anläggningen.',
  current_supplier_missing: 'Registrera nuvarande elleverantör.',
  move_in_date_missing: 'Registrera inflyttnings-/startdatum.',
  contract_cancelled: 'Avtalet är avslutat/annullerat – skapa nytt avtal innan byte.',
  contract_start_date_missing: 'Komplettera avtalets startdatum.',
  contract_missing: 'Koppla ett signerat canonical-avtal till anläggningen.',
  contract_scope_unverified: 'Granska vilket avtal leverantörsbytesärendet hör till.',
  agreement_not_signed_with_exact_evidence: 'Slutför signering och samtliga exakta juridikaccepter.',
  signed_pdf_not_archived_or_hash_mismatch: 'Arkivera och verifiera den signerade PDF-filen.',
  valid_power_of_attorney_missing: 'Registrera en giltig signerad fullmakt för avtalet och anläggningen.',
  authorization_scope_missing: 'Komplettera fullmaktens behörighetsomfattning (authorization scope) innan byte.',
  contract_readiness_unavailable: 'Installera senaste readiness-migration innan leverantörsbyte.',
  grid_owner_not_verified: 'Verifiera nätägaren (sändningsväg/certifikat/Ediel-ID) innan byte.',
  grid_owner_no_electronic_switch: 'Följ mejlet i ärendet vid vanligt leverantörsbyte. Bolagets ägare måste godkänna det första mejlet. Därefter skickas mejl automatiskt när alla kontroller är klara.',
  duplicate_open_supplier_switch: 'Invänta eller hantera det befintliga leverantörsbytet.',
  supplier_switch_send_window_not_open: 'Invänta att sändfönstret öppnar.',
  unresolved_negative_ack: 'Hantera den negativa kvittensen innan nytt utskick.',
  lifecycle_blocked: 'Hantera kundens ånger/blockering innan byte.',
  route_not_ready: 'Färdigställ Ediel-sändningsvägen (bytesanmälan Z03) för nätägaren.',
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
      message: 'Anläggningen kunde inte hittas i rätt bolag/kund.',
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
  let selectedSwitch: (ReadinessSwitchRequest & { process_type: string | null }) | null = null
  if (input.switchRequestId) {
    const selected = await supabaseService
      .from('supplier_switch_requests')
      .select('id,company_id,customer_id,site_id,customer_site_id,metering_point_id,power_of_attorney_id,requested_start_date,status,request_type,process_type,metadata,prodat_variant,z03_variant,prodat_reason,contract_id,customer_contract_id,outbound_z03_message_id,submitted_at,completed_at,confirmed_start_date')
      .eq('id', input.switchRequestId)
      .eq('company_id', input.companyId)
      .eq('customer_id', input.customerId)
      .eq('site_id', input.siteId)
      .maybeSingle()
    if (selected.error || !selected.data) {
      const blocker: SupplierSwitchReadinessBlocker = {
        code: 'supplier_switch_request_missing_or_out_of_scope',
        message: 'Leverantörsbytesärendet kunde inte verifieras för rätt bolag, kund och anläggning.',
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

  const queued = input.dispatchQueuedSwitch && selectedSwitch?.status === 'queued' && isNormalSwitchRequest(selectedSwitch)
    ? selectedSwitch : null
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
  if (!queued && !effectiveContractId && !contractScopeUnverified) {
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
  let withdrawalContract: SwitchWithdrawalContract | null = null
  const agreements = new Map<string, SwitchAgreement>()
  if (effectiveContractId) {
    const contractPoint = await tenantSelect(input.companyId, 'customer_contracts', queued
      ? switchAgreementColumns
      : 'id,metering_point_id,is_distance_agreement,signed_at,signature_snapshot_sha256,withdrawal_information_sent_at,withdrawal_deadline_at,metadata')
      .eq('customer_id', input.customerId)
      .eq('id', effectiveContractId)
      .maybeSingle()
    if (queued && contractPoint.error) throw contractPoint.error
    const contractRow = contractPoint.data as SwitchWithdrawalContract & { id?: unknown; metering_point_id?: unknown } | null
    if (!contractPoint.error && contractRow?.id) {
      if (queued) agreements.set(effectiveContractId, contractRow as SwitchAgreement)
      withdrawalContract = contractRow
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
  const prepared = queued
    ? await evaluateSwitchRequestReadiness(supabaseService, {
        request: queued, site, meteringPoints, powersOfAttorney, now: input.now,
      }, agreements)
    : null
  const siteReadiness = prepared?.readiness ?? evaluateSiteSwitchReadiness({
    site, meteringPoints, powersOfAttorney, meteringPointId: targetMeteringPointId,
    contractId: effectiveContractId ?? undefined, poaMeteringPoints, now: input.now,
  })
  // The initial preparation has already attempted the permitted 14.4
  // recalculation. A different persisted date is not the selected start.
  if (prepared?.plan && prepared.plan.date !== queued?.requested_start_date &&
      !siteReadiness.issues.some(issue => issue.code === 'switch_start_date_invalid')) {
    blockers.push({
      code: 'switch_start_date_invalid', source: 'contract',
      message: 'Bytets sparade datum stämmer inte med den beräknade starten. Kontrollera avtalet och startdatumet.',
    })
  }

  for (const issue of siteReadiness.issues) {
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
    (queued ? null : meteringPoints[0] ?? null)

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
  let customerType: string | undefined
  try {
    const { data: customerIdentity } = await tenantSelect(input.companyId, 'customers', 'org_number,personal_number,customer_type')
      .eq('id', input.customerId)
      .maybeSingle()
    customerType = (customerIdentity as { customer_type?: string } | null)?.customer_type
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
        message: 'Kontrollera att avtalet är klart för rätt bolag, kund och anläggning.',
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

  const start = selectedSwitch ? selectedSwitch.requested_start_date : input.requestedStartDate ?? null
  const withdrawal = effectiveContractId && manualSupplierReadiness.snapshot?.applies !== false
    ? assessSwitchWithdrawal(withdrawalContract, start, customerType)
    : null
  if (withdrawal?.blocked) {
    const recorded = effectiveContractId && start && withdrawal.lastWithdrawalDay && start <= withdrawal.lastWithdrawalDay
      ? (await readEarlyStartContracts(input.companyId, [effectiveContractId])).has(effectiveContractId) : false
    ;(WITHDRAWAL_REVIEW_BLOCKS ? blockers : warnings).push(...withdrawalWarningsForAssessment(withdrawal, start, recorded))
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

  // 5. Grid owner verification ---------------------------------------------------
  const gridOwnerId = candidateMeteringPoint?.grid_owner_id ?? site.grid_owner_id ?? null
  const normalSwitch = withdrawalContract !== null && normalSupplierSwitch(selectedSwitch, site, withdrawalContract)
  const environment = input.environment ?? 'production'
  let gridOwnerVerification: Record<string, unknown> | null = null
  if (gridOwnerId) {
    try {
      const verification = await getGridOwnerVerification(gridOwnerId, input.companyId, { normalSwitch, environment })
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
        // Registret har bara vägen för mätvärden. Då finns inget att verifiera, och bytet får ordnas med nätägaren.
        if (manualSwitchOwner(verification, gridOwnerId)) {
          blockers.push({
            code: 'grid_owner_no_electronic_switch',
            message: 'Nätägaren tar inte emot leverantörsbyten elektroniskt enligt registret. Bytet behöver ordnas direkt med nätägaren.',
            source: 'grid_owner_verification',
          })
        } else if (!allowed) {
          const missing = await gridOwnerSwitchBlockerLabel(verification, input.companyId, gridOwnerId)
          blockers.push({
            code: 'grid_owner_not_verified',
            message: missing !== UNVERIFIED_GRID_OWNER ? `Saknas: ${missing}.` : `Nätägaren är inte verifierad för leverantörsbyte (${verification.verificationStatus}). ${verification.nextAction ?? ''}`.trim(),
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
      environment,
      normalSwitch,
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
          message: 'Ediel-sändningsvägen för leverantörsbyte (bytesanmälan Z03) är inte klar.',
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
    requested_start_date: start,
    switch_withdrawal: withdrawal,
    legal_acceptance_count: legalAcceptanceCount,
    lifecycle_block: lifecycleBlock
      ? { source: lifecycleBlock.source, id: lifecycleBlock.id, decision_type: lifecycleBlock.decisionType }
      : null,
    grid_owner_verification: gridOwnerVerification,
    route_readiness: routeReadinessSnapshot,
    schedule: scheduleSnapshot,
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
