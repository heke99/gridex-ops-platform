import { isSendWindowNotOpen } from '@/lib/operations/switchHoldCodes'
import { ONGOING_SUPPLY_BLOCKER_CODE, ONGOING_SUPPLY_CONTRACT_MESSAGE, findOngoingOwnSupply, takeOverOngoingOwnSupply } from '@/lib/customer-operations/ongoingOwnSupply'
import { openSwitchProgress } from '@/lib/operations/openSwitchProgress'
import { FACILITY_WAITING_CODE, FACILITY_WAITING_CUSTOMER_MESSAGE, FACILITY_WAITING_MESSAGE } from '@/lib/customers/facilityHolder'
import { prepareSiteForSwitch, type SitePreparationBlocker } from '@/lib/customer-operations/siteSwitchPreparation'
import { supabaseService } from '@/lib/supabase/service'
import { requestMissingFacilityInformation } from '@/lib/customer-operations/requestMissingFacilityInformation'
import {
  OPEN_SWITCH_REQUEST_STATUSES,
  SELECTION_ROW_CAP,
  resolveCustomerSiteProcessContext,
  selectContractBoundSwitchRequest,
  selectContractMeteringPoint,
  type ProcessBlocker,
} from '@/lib/customer-operations/customerSiteProcessContext'
import { checkSupplierSwitchReadiness } from '@/lib/customer-operations/switchReadiness'
import { tenantDb } from '@/lib/supabase/tenantDb'

export type CustomerIntakeState =
  | 'application_received'
  | 'needs_contract_or_poa'
  | 'needs_grid_owner_resolution'
  | 'needs_facility_lookup'
  | 'facility_lookup_ready_to_send'
  | 'facility_lookup_waiting_response'
  | 'ready_for_supplier_switch'
  | 'supplier_switch_waiting_response'
  | 'active_supply'
  | 'needs_admin_review'

export type CustomerIntakeNextAction =
  | 'none'
  | 'resolve_grid_owner'
  | 'request_facility_data'
  | 'send_facility_lookup'
  | 'wait_for_grid_owner'
  | 'complete_facility_data'
  | 'start_supplier_switch'
  | 'wait_for_switch_ack'
  | 'review_blocker'

export type CustomerIntakeDecision = {
  state: CustomerIntakeState
  nextAction: CustomerIntakeNextAction
  customerMessage: string
  adminMessage: string
  blockers: Array<{ code: string; message: string; source?: string }>
  warnings: Array<{ code: string; message: string; source?: string }>
  references: {
    customerId: string
    siteId: string | null
    contractId: string | null
    meteringPointId: string | null
    gridOwnerInformationRequestId: string | null
    supplierSwitchRequestId: string | null
    communicationRouteId: string | null
    edielRouteProfileId: string | null
  }
}

type JsonRecord = Record<string, unknown>
type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function missingSchema(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

function decision(
  input: Omit<CustomerIntakeDecision, 'warnings'> & { warnings?: CustomerIntakeDecision['warnings'] },
): CustomerIntakeDecision {
  return { ...input, warnings: input.warnings ?? [] }
}

function intakeBlockers(blockers: ProcessBlocker[]): CustomerIntakeDecision['blockers'] {
  return blockers.map((item) => ({ code: item.code, message: item.message, source: item.source }))
}

async function exactSite(input: { companyId: string; customerId: string; siteId: string }) {
  const { data, error } = await supabaseService
    .from('customer_sites')
    .select('*')
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .eq('id', input.siteId)
    .maybeSingle()
  if (error) {
    if (missingSchema(error)) return null
    throw error
  }
  return (data as JsonRecord | null) ?? null
}

async function latestGridOwnerInformationRequest(input: {
  companyId: string
  customerId: string
  siteId: string
}) {
  const { data, error } = await supabaseService
    .from('grid_owner_information_requests')
    .select('*')
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .eq('customer_site_id', input.siteId)
    .in('request_type', ['facility_lookup', 'facility_identifier_lookup'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    if (missingSchema(error)) return null
    throw error
  }
  return (data as JsonRecord | null) ?? null
}

async function openSupplierSwitch(input: {
  companyId: string
  customerId: string
  siteId: string
  contractId: string | null
}) {
  const { data, error } = await supabaseService
    .from('supplier_switch_requests')
    .select('id,status,communication_route_id,ediel_route_profile_id,contract_id,customer_contract_id,created_at,submitted_at,outbound_z03_message_id,lifecycle_blocked,lifecycle_block_source,pause_reason,metadata')
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .or(`site_id.eq.${input.siteId},customer_site_id.eq.${input.siteId}`)
    .in('status', [...OPEN_SWITCH_REQUEST_STATUSES])
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(SELECTION_ROW_CAP + 1)
  if (error) {
    if (missingSchema(error)) return null
    throw error
  }
  // Same contract-bound choice as the site process context: another
  // contract's open case on the shared facility is never this contract's.
  return selectContractBoundSwitchRequest((data ?? []) as JsonRecord[], input.contractId).request
}

async function persistDecision(input: {
  companyId: string
  customerId: string
  siteId: string
  decision: CustomerIntakeDecision
}) {
  const now = new Date().toISOString()
  const { error } = await supabaseService
    .from('customer_sites')
    .update({
      onboarding_status: input.decision.state,
      next_action: input.decision.nextAction,
      updated_at: now,
    })
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .eq('id', input.siteId)
  if (error && !missingSchema(error)) throw error

  // Customer-level state is a derived summary only. It must never overwrite
  // the truth for another site just because this site progressed last.
  const rpcClient = supabaseService as unknown as {
    rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{
      data: unknown
      error: { code?: string; message?: string } | null
    }>
  }
  const summary = await rpcClient.rpc('gridex_refresh_customer_process_summary', {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_latest_action: `${input.siteId}:${input.decision.state}:${input.decision.nextAction}`,
  })
  if (summary.error && !missingSchema(summary.error)) {
    throw new Error(`customer_process_summary_failed:${summary.error.code ?? 'unknown'}:${summary.error.message ?? 'unknown'}`)
  }
}

export type SiteFacilityIdentity = {
  siteId: string | null
  siteExists: boolean
  facilityReady: boolean
  facilityId: string | null
  meteringPointIdentity: string | null
  /** The metering point row whose identity counted (contract-bound check only). */
  meteringPointId?: string | null
}

function meteringIdentity(row: JsonRecord | null): string | null {
  return clean(row?.ediel_reference) ?? clean(row?.ediel_metering_point_id) ?? clean(row?.metering_point_id) ?? clean(row?.meter_point_id)
}

/**
 * The contract's own metering point on the site, chosen by the same rule as the
 * site process context (selectContractMeteringPoint). A contract of another
 * company, customer or site lends no metering point.
 */
async function contractMeteringPoint(input: {
  companyId: string
  customerId: string
  siteId: string
  contractId: string
  meters: JsonRecord[]
}): Promise<JsonRecord | null> {
  const { data, error } = await (tenantDb(input.companyId)
    .from('customer_contracts')
    .select('id,customer_id,customer_site_id,site_id,metering_point_id,energy_direction') as ScopedSelect)
    .eq('customer_id', input.customerId)
    .eq('id', input.contractId)
    .maybeSingle()
  if (error) {
    if (missingSchema(error)) return null
    throw error
  }
  const contract = (data as JsonRecord | null) ?? null
  if (!contract) return null
  const sites = [clean(contract.customer_site_id), clean(contract.site_id)].filter((value): value is string => value !== null)
  if (sites.length === 0 || sites.some((value) => value !== input.siteId)) return null
  return selectContractMeteringPoint({ meters: input.meters, contract, switchRequest: null }).meteringPoint
}

/**
 * Strict facility identity gate. The caller must identify the site. We never
 * choose the newest site or newest metering point from the customer as a
 * fallback because customer identity is not installation identity.
 *
 * With a contract, only that contract's own metering point counts (another
 * contract's point on a shared site never makes this contract ready). Without
 * one, any metering point identity on the site counts, as before; callers that
 * know the contract must pass it.
 */
export async function evaluateSiteFacilityIdentity(input: {
  companyId: string
  customerId: string
  siteId?: string | null
  contractId?: string | null
}): Promise<SiteFacilityIdentity> {
  const siteId = clean(input.siteId)
  if (!siteId) {
    return {
      siteId: null,
      siteExists: false,
      facilityReady: false,
      facilityId: null,
      meteringPointIdentity: null,
    }
  }

  const site = await exactSite({ companyId: input.companyId, customerId: input.customerId, siteId })
  if (!site) {
    return {
      siteId,
      siteExists: false,
      facilityReady: false,
      facilityId: null,
      meteringPointIdentity: null,
    }
  }

  const contractId = clean(input.contractId)
  const meter = await supabaseService
    .from('metering_points')
    .select(contractId ? '*' : 'id,metering_point_id,ediel_metering_point_id,meter_point_id,ediel_reference')
    .eq('company_id', input.companyId)
    .eq('customer_id', input.customerId)
    .or(`site_id.eq.${siteId},customer_site_id.eq.${siteId}`)
    .order('created_at', { ascending: false })
    .limit(20)
  if (meter.error && !missingSchema(meter.error)) throw meter.error
  const rows = (meter.data ?? []) as unknown as JsonRecord[]
  const candidate = contractId
    ? await contractMeteringPoint({ companyId: input.companyId, customerId: input.customerId, siteId, contractId, meters: rows })
    : rows.find((row) => meteringIdentity(row)) ?? null
  const facilityId = clean(site.normalized_facility_id) ?? clean(site.facility_id)
  const meteringPointIdentity = meteringIdentity(candidate)

  return {
    siteId,
    siteExists: true,
    facilityReady: Boolean(facilityId || meteringPointIdentity),
    facilityId,
    meteringPointIdentity,
    ...(contractId ? { meteringPointId: meteringPointIdentity ? clean(candidate?.id) : null } : {}),
  }
}

export async function evaluateCustomerIntake(input: {
  companyId: string
  customerId: string
  siteId?: string | null
  contractId?: string | null
  actorUserId?: string | null
  apply?: boolean
  autoEnsureFacilityLookup?: boolean
  /** The caller has just run prepareSiteForSwitch for this site. */
  sitePrepared?: boolean
}): Promise<CustomerIntakeDecision> {
  const siteId = clean(input.siteId)
  const emptyReferences: CustomerIntakeDecision['references'] = {
    customerId: input.customerId,
    siteId,
    contractId: clean(input.contractId),
    meteringPointId: null,
    gridOwnerInformationRequestId: null,
    supplierSwitchRequestId: null,
    communicationRouteId: null,
    edielRouteProfileId: null,
  }

  if (!siteId) {
    return decision({
      state: 'needs_admin_review',
      nextAction: 'review_blocker',
      customerMessage: 'Vi behöver identifiera exakt anläggning innan ärendet kan fortsätta.',
      adminMessage: 'SiteId saknas. Kundnivå får inte användas som fallback för en anläggningsprocess.',
      blockers: [{ code: 'customer_site_required', message: 'Exakt customer_site_id krävs.', source: 'customer_intake_orchestrator' }],
      references: emptyReferences,
    })
  }

  // Every entry fills in what the system can find itself before judging the site.
  let preparationBlockers: SitePreparationBlocker[] = []
  if (input.apply && !input.sitePrepared) {
    try {
      preparationBlockers = (await prepareSiteForSwitch({ companyId: input.companyId, customerId: input.customerId, siteId, actorUserId: input.actorUserId ?? null })).blockers
    } catch (error) {
      console.error('[customer-intake] site preparation failed', {
        companyId: input.companyId, siteId, error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  let context: Awaited<ReturnType<typeof resolveCustomerSiteProcessContext>>
  try {
    context = await resolveCustomerSiteProcessContext({
      companyId: input.companyId,
      customerId: input.customerId,
      siteId,
      contractId: input.contractId ?? null,
    })
  } catch (error) {
    const result = decision({
      state: 'needs_admin_review',
      nextAction: 'review_blocker',
      customerMessage: 'Vi behöver kontrollera kopplingen till anläggningen innan ärendet kan fortsätta.',
      adminMessage: error instanceof Error ? error.message : 'Anläggningen kunde inte verifieras.',
      blockers: [{ code: 'customer_site_context_failed', message: error instanceof Error ? error.message : 'Canonical site context kunde inte lösas.', source: 'customer_intake_orchestrator' }],
      references: emptyReferences,
    })
    return result
  }

  const [gridOwnerInformationRequest, supplierSwitch] = await Promise.all([
    latestGridOwnerInformationRequest({ companyId: input.companyId, customerId: input.customerId, siteId }),
    openSupplierSwitch({ companyId: input.companyId, customerId: input.customerId, siteId, contractId: context.contractId }),
  ])

  const referencesBase: CustomerIntakeDecision['references'] = {
    customerId: input.customerId,
    siteId,
    contractId: context.contractId,
    meteringPointId: context.meteringPointId,
    gridOwnerInformationRequestId: clean(gridOwnerInformationRequest?.id),
    supplierSwitchRequestId: clean(supplierSwitch?.id),
    communicationRouteId: clean(supplierSwitch?.communication_route_id),
    edielRouteProfileId: clean(supplierSwitch?.ediel_route_profile_id),
  }

  // Asks the grid owner, with the customer's fullmakt, for what is missing on the
  // site and reports exactly how far that request got.
  const askGridOwner = async (gridFactsRequired: boolean): Promise<CustomerIntakeDecision> => {
    const manual = await requestMissingFacilityInformation({
      companyId: input.companyId,
      customerId: input.customerId,
      siteId,
      contractId: context.contractId,
      actorUserId: input.actorUserId ?? null,
      source: 'customer_intake_orchestrator',
      ...(gridFactsRequired ? { gridFactsRequired: true } : {}),
    })
    referencesBase.gridOwnerInformationRequestId = manual.requestId
    const waiting = ['manual_email_queued', 'manual_email_sent', 'waiting_manual_response', 'waiting_response', 'sent'].includes(manual.status)
    const blocked = manual.blockers.length > 0 || manual.status.startsWith('blocked') || manual.status === 'needs_review'
    const result = decision({
      state: waiting
        ? 'facility_lookup_waiting_response'
        : blocked
          ? 'needs_admin_review'
          : manual.status === 'not_needed'
            ? 'ready_for_supplier_switch'
            : 'needs_facility_lookup',
      nextAction: waiting
        ? 'wait_for_grid_owner'
        : blocked
          ? 'review_blocker'
          : manual.status === 'not_needed'
            ? 'start_supplier_switch'
            : 'request_facility_data',
      customerMessage: waiting
        ? 'Vi har begärt uppgifter om anläggningen från nätägaren och fortsätter när svaret har kommit.'
        : blocked
          ? 'Ärendet behöver hanteras av oss innan leverantörsbytet kan fortsätta.'
          : 'Vi hanterar nästa steg och kontaktar dig endast om vi behöver något från dig.',
      adminMessage: manual.nextAction.message,
      blockers: manual.blockers.map((item) => ({ ...item, source: 'manual_facility_information_request' })),
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  if (!context.contractReady) {
    const blockers = context.blockers.filter((item) => item.source === 'contract')
    const result = decision({
      state: 'needs_contract_or_poa',
      nextAction: 'review_blocker',
      customerMessage: 'Avtalet behöver vara signerat och kopplat till rätt anläggning innan processen kan fortsätta.',
      adminMessage: 'Canonical site-specifikt avtal är inte operationellt redo.',
      blockers: intakeBlockers(blockers.length ? blockers : context.blockers),
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  // N7: the company already supplies the customer here. The new contract takes
  // over the supply; no fullmakt, facility data or supplier switch is needed.
  const ownSupplyScope = { companyId: input.companyId, customerId: input.customerId, siteId, contractId: context.contractId }
  const ownSupply = input.apply
    ? await takeOverOngoingOwnSupply({ ...ownSupplyScope, actorUserId: input.actorUserId ?? null, origin: 'automation', source: 'customer_intake_orchestrator' })
    : await findOngoingOwnSupply(ownSupplyScope).then((supply) => supply && {
        status: 'contract_change' as const, code: ONGOING_SUPPLY_BLOCKER_CODE, message: ONGOING_SUPPLY_CONTRACT_MESSAGE,
      })
  if (ownSupply) {
    const staff = ownSupply.status === 'needs_staff'
    const result = decision({
      state: staff ? 'needs_admin_review' : 'active_supply',
      nextAction: staff ? 'review_blocker' : 'none',
      customerMessage: staff
        ? 'Vi levererar redan el till anläggningen och behöver kontrollera när det nya avtalet kan börja gälla.'
        : 'Vi levererar redan el till anläggningen. Leveransen fortsätter utan avbrott.',
      adminMessage: ownSupply.message,
      blockers: staff ? [{ code: ownSupply.code, message: ownSupply.message, source: 'ongoing_supply' }] : [],
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  // Another customer still has the facility: staff decide in the review task. Neither
  // the grid owner nor the customer is asked for an ID we already have.
  if (clean((await exactSite({ companyId: input.companyId, customerId: input.customerId, siteId }))?.claimed_facility_id)) {
    const result = decision({
      state: 'needs_admin_review',
      nextAction: 'review_blocker',
      customerMessage: FACILITY_WAITING_CUSTOMER_MESSAGE,
      adminMessage: FACILITY_WAITING_MESSAGE,
      blockers: [{ code: FACILITY_WAITING_CODE, message: FACILITY_WAITING_MESSAGE, source: 'facility_claim' }],
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  // Case, metering point or grid owner could not be chosen unambiguously for
  // the proven contract: nothing contract-bound may proceed on a guess.
  if (!context.selectionReady) {
    const blockers = context.blockers.filter((item) => item.source === 'site_process_selection')
    const result = decision({
      state: 'needs_admin_review',
      nextAction: 'review_blocker',
      customerMessage: 'Vi behöver kontrollera kopplingen mellan avtalet och anläggningen innan ärendet kan fortsätta.',
      adminMessage: 'Ärende, mätpunkt eller nätägare kan inte väljas entydigt för avtalet. Granska källorna i site-processkontexten.',
      blockers: intakeBlockers(blockers.length ? blockers : context.blockers),
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  if (!context.authorizationReady) {
    const blockers = context.blockers.filter((item) => item.source === 'authorization')
    const result = decision({
      state: 'needs_contract_or_poa',
      nextAction: 'review_blocker',
      customerMessage: 'En giltig fullmakt för just den här anläggningen behöver vara klar innan processen kan fortsätta.',
      adminMessage: 'Site-specifik authorization med rätt scope saknas eller kan inte verifieras.',
      blockers: intakeBlockers(blockers.length ? blockers : context.blockers),
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  if (!context.gridOwnerId) {
    // The signed customer waits for this: staff get a task with the choice.
    if (input.apply && !context.facilityReady) {
      const { ensureGridOwnerChoiceTask } = await import('@/lib/customer-operations/siteGridOwnerChoice')
      await ensureGridOwnerChoiceTask({ companyId: input.companyId, customerId: input.customerId, siteId, actorUserId: input.actorUserId ?? null })
    }
    const result = decision({
      state: 'needs_grid_owner_resolution',
      nextAction: 'resolve_grid_owner',
      customerMessage: 'Vi hanterar de uppgifter som behövs för att föra ärendet vidare.',
      adminMessage: 'Nätägaren kunde inte avgöras från adressen. Välj nätägare på kundkortet.',
      blockers: [{ code: 'grid_owner_missing', message: 'Nätägare saknas för anläggningen.', source: 'grid_owner' }],
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  // Missing facility identity is an information-gathering step, not a supplier
  // switch. A safely selected provisional grid owner may therefore be used to
  // route the facility-information request. The request pipeline separately
  // requires a verified contact channel and valid site-specific POA. Canonical
  // grid-owner verification remains mandatory below before any switch starts.
  if (!context.facilityReady) {
    if (input.autoEnsureFacilityLookup) return askGridOwner(false)

    const requestStatus = clean(gridOwnerInformationRequest?.status)
    const result = decision({
      state: ['waiting_response', 'sent', 'manual_email_sent', 'waiting_manual_response'].includes(requestStatus ?? '')
        ? 'facility_lookup_waiting_response'
        : ['ready_to_send', 'ready_to_send_manual_email', 'manual_email_queued'].includes(requestStatus ?? '')
          ? 'facility_lookup_ready_to_send'
          : 'needs_facility_lookup',
      nextAction: ['waiting_response', 'sent', 'manual_email_sent', 'waiting_manual_response'].includes(requestStatus ?? '')
        ? 'wait_for_grid_owner'
        : ['ready_to_send', 'ready_to_send_manual_email', 'manual_email_queued'].includes(requestStatus ?? '')
          ? 'send_facility_lookup'
          : 'request_facility_data',
      customerMessage: 'Vi hanterar nästa steg och kontaktar dig endast om vi behöver något från dig.',
      adminMessage: requestStatus ? 'Nätägarbegäran finns för exakt site. Fortsätt eller invänta svar.' : 'Skapa nätägarbegäran för exakt customer_site_id.',
      blockers: [],
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  // From this point onward the flow can reach supplier-switch operations. A
  // provisional routing choice is never sufficient here: the owner must be
  // canonically verified for customer flow before OPS can create/send a switch.
  if (!context.gridOwnerReady) {
    const blockers = context.blockers.filter((item) => item.source === 'grid_owner')
    const result = decision({
      state: 'needs_admin_review',
      nextAction: 'review_blocker',
      customerMessage: 'Vi hanterar nästa steg och kontaktar dig endast om vi behöver något från dig.',
      adminMessage: 'Nätägaren är mappad men inte verifierad för kundflöde.',
      blockers: intakeBlockers(blockers.length ? blockers : context.blockers),
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  // N3: the anläggnings-ID is known but the address lookup did not give the grid
  // area or price area. The grid owner is asked; nothing is guessed.
  if (input.autoEnsureFacilityLookup && !supplierSwitch?.id && (!context.gridAreaCode || !context.priceAreaCode)) return askGridOwner(true)

  const switchProgress = supplierSwitch?.id ? openSwitchProgress(supplierSwitch) : null
  if (switchProgress && switchProgress.state !== 'not_sent') {
    const held = switchProgress.state === 'held'
    const result = decision({
      state: held ? 'needs_admin_review' : 'supplier_switch_waiting_response',
      nextAction: held ? 'review_blocker' : 'wait_for_switch_ack',
      customerMessage: held
        ? 'Leverantörsbytet är inte skickat vidare ännu. Vi behöver hantera en uppgift först.'
        : 'Leverantörsbytet för anläggningen är startat och vi inväntar nästa svar.',
      adminMessage: held
        ? `Leverantörsbytet är stoppat: ${switchProgress.blockers.map((item) => item.message).join(' ')}`
        : 'Det finns redan ett öppet leverantörsbyte för exakt site.',
      blockers: switchProgress.blockers.map((item) => ({ ...item, source: 'supplier_switch_request' })),
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  const processBlockers = context.blockers.filter((item) => item.source === 'process_type')
  if (processBlockers.length > 0) {
    const result = decision({
      state: 'needs_admin_review',
      nextAction: 'review_blocker',
      customerMessage: 'Vi behöver bekräfta vilken marknadsprocess som gäller för anläggningen.',
      adminMessage: 'Process-typen måste vara entydig innan Z01/Z02/Z03-variant kan väljas.',
      blockers: intakeBlockers(processBlockers),
      warnings: intakeBlockers(context.warnings),
      references: referencesBase,
    })
    if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
    return result
  }

  const readiness = await checkSupplierSwitchReadiness({
    companyId: input.companyId,
    customerId: input.customerId,
    siteId,
    contractId: context.contractId,
    ...(supplierSwitch?.id ? { switchRequestId: String(supplierSwitch.id) } : {}),
    requestedStartDate: context.requestedStartDate,
    treatNormalIssuesAsBlockers: false,
  })
  // A window that has not opened yet is a schedule, not an obstacle.
  const scheduledOnly = readiness.blockers.length > 0 && readiness.blockers.every((item) => isSendWindowNotOpen(item.code))
  const switchReady = readiness.ready || scheduledOnly
  referencesBase.communicationRouteId = clean((readiness.readinessSnapshot as JsonRecord).communication_route_id) ?? referencesBase.communicationRouteId
  referencesBase.edielRouteProfileId = clean((readiness.readinessSnapshot as JsonRecord).ediel_route_profile_id) ?? referencesBase.edielRouteProfileId

  const result = decision({
    state: switchReady ? 'ready_for_supplier_switch' : 'needs_admin_review',
    nextAction: switchReady ? 'start_supplier_switch' : 'review_blocker',
    customerMessage: switchReady
      ? supplierSwitch?.id
        ? 'Leverantörsbytet är förberett men har inte skickats ännu.'
        : 'Anläggningsuppgifter, avtal och fullmakt är verifierade. Nästa steg är leverantörsbyte.'
      : 'Ärendet behöver granskas innan leverantörsbytet kan startas.',
    adminMessage: switchReady
      ? supplierSwitch?.id
        ? scheduledOnly ? readiness.blockers[0].message : 'Leverantörsbytet är skapat och klart att skickas, men inget har skickats till nätägaren ännu.'
        : `Site är redo för ${context.processType}.`
      : readiness.nextRequiredAction,
    blockers: [...(switchReady ? [] : readiness.blockers),
      ...preparationBlockers.filter((item) => !readiness.blockers.some((other) => other.code === item.code)).map((item) => ({ ...item, source: 'site_preparation' }))],
    warnings: [...(scheduledOnly ? readiness.blockers : []), ...readiness.warnings, ...intakeBlockers(context.warnings)],
    references: referencesBase,
  })
  if (input.apply) await persistDecision({ companyId: input.companyId, customerId: input.customerId, siteId, decision: result })
  return result
}

export async function processWebsiteApplicationIntake(input: {
  companyId: string
  customerId: string
  siteId?: string | null
  contractId?: string | null
  actorUserId?: string | null
}): Promise<CustomerIntakeDecision> {
  return evaluateCustomerIntake({ ...input, apply: true, autoEnsureFacilityLookup: true })
}

export async function processManualCustomerIntake(input: {
  companyId: string
  customerId: string
  siteId?: string | null
  contractId?: string | null
  actorUserId?: string | null
}): Promise<CustomerIntakeDecision> {
  return evaluateCustomerIntake({ ...input, apply: true, autoEnsureFacilityLookup: true })
}

export async function processPdfCustomerIntake(input: {
  companyId: string
  customerId: string
  siteId?: string | null
  contractId?: string | null
  actorUserId?: string | null
}): Promise<CustomerIntakeDecision> {
  return evaluateCustomerIntake({ ...input, apply: true, autoEnsureFacilityLookup: true })
}

export async function resumeCustomerIntake(input: {
  companyId: string
  customerId: string
  siteId?: string | null
  contractId?: string | null
  actorUserId?: string | null
  sitePrepared?: boolean
}): Promise<CustomerIntakeDecision> {
  return evaluateCustomerIntake({ ...input, apply: true, autoEnsureFacilityLookup: true })
}