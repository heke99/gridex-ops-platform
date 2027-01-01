// lib/customer-operations/manualFacilityResponseParser.ts
//
// Parses a grid-owner manual e-mail reply and, when it is safe to do so,
// applies the facility data to the customer site / metering point and runs the
// next-step engine. When anything is uncertain (low confidence, invalid format,
// conflict with existing data, protected identity, cross-tenant ambiguity) the
// request is routed to needs_review and NOTHING is applied automatically.

import { supabaseService } from '@/lib/supabase/service'
import { currentGridRegistryDate, selectTenantUsableGridOwners } from '@/lib/grid-owners/platformGridOwnerResolver'
import { emitCustomerOperationEvent } from '@/lib/customers/customerOperationEvents'
import { completeFacilityLookupAndRunNextSteps } from '@/lib/customer-operations/facilityResponseOrchestrator'
import { hasWrongCheckDigit } from '@/lib/metering/edielMeteringPointId'
import { FacilityLookupPostCommitError } from '@/lib/facility/facilityLookupWorkflow'

type JsonRecord = Record<string, unknown>

export type ManualFacilityExtractedPayload = {
  personal_number?: string | null
  org_number?: string | null
  customer_identity_number?: string | null
  facility_id?: string | null
  metering_point_id?: string | null
  grid_area_code?: string | null
  price_area_code?: string | null
  annual_consumption?: string | null
  current_supplier?: string | null
  notice_period?: string | null
  current_contract_end_date?: string | null
  binding_period?: string | null
  earliest_supplier_start_date?: string | null
  cancellation_deadline?: string | null
  cancellation_registered?: string | null
  termination_fee?: string | null
  contract_status?: string | null
  metering_method?: string | null
  reporting_frequency?: string | null
}

export type ManualFacilityParseResult = {
  outcome: 'applied' | 'needs_review'
  confidence: number
  extracted: ManualFacilityExtractedPayload
  reasons: string[]
  nextStepDecision?: string | null
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

const PRICE_AREAS = new Set(['SE1', 'SE2', 'SE3', 'SE4'])

// Swedish facility/metering identifiers are accepted only in canonical
// 18-digit form. Short aliases are never safe enough for automatic apply.
function isValidFacilityId(value: string | null): boolean {
  if (!value) return false
  return /^\d{18}$/.test(value.replace(/\s/g, '')) && !hasWrongCheckDigit(value)
}

function isValidGridAreaCode(value: string | null): boolean {
  if (!value) return false
  return /^[A-Z0-9]{3,8}$/.test(value.toUpperCase())
}

function matchAfterLabel(text: string, labels: string[]): string | null {
  for (const label of labels) {
    const re = new RegExp(`${label}\\s*[:\\-]?\\s*([^\\n\\r]+)`, 'i')
    const match = text.match(re)
    if (match && match[1]) {
      let end = match[1].length
      while (end > 0 && /[.;\s]/.test(match[1][end - 1])) end -= 1
      const cleaned = match[1].slice(0, end).trim()
      if (cleaned) return cleaned
    }
  }
  return null
}

// Heuristic extraction from a (Swedish) e-mail body. Pure + deterministic.
export function extractManualFacilityFields(bodyText: string): ManualFacilityExtractedPayload {
  const text = String(bodyText ?? '')
  const facilityRaw =
    matchAfterLabel(text, ['anläggnings-?id', 'anlaggnings-?id', 'facility[\\s_-]*id', 'gsrn']) ?? null
  const facilityDigits = facilityRaw ? facilityRaw.replace(/[^\d]/g, '') : null

  const meteringRaw = matchAfterLabel(text, ['mätpunkts-?id', 'matpunkts-?id', 'metering[\\s_-]*point[\\s_-]*id', 'mätpunkt'])
  const meteringDigits = meteringRaw ? meteringRaw.replace(/[^\d]/g, '') : null

  const gridAreaRaw = matchAfterLabel(text, ['nätområde', 'natomrade', 'nätavräkningsområde', 'områdes-?id', 'grid[\\s_-]*area'])
  const gridArea = gridAreaRaw ? gridAreaRaw.toUpperCase().replace(/[^A-Z0-9]/g, '') : null

  const priceAreaRaw = matchAfterLabel(text, ['elområde', 'elomrade', 'price[\\s_-]*area', 'budområde'])
  const priceArea = priceAreaRaw ? priceAreaRaw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) : null

  const annual = matchAfterLabel(text, ['årsenergi', 'arsenergi', 'årsförbrukning', 'annual[\\s_-]*consumption'])
  const currentSupplier = matchAfterLabel(text, ['befintligt elhandelsföretag', 'nuvarande leverantör', 'current[\\s_-]*supplier', 'elhandelsföretag'])
  const noticePeriod = matchAfterLabel(text, ['uppsägningstid', 'uppsagningstid', 'notice[\\s_-]*period'])
  const contractEnd = matchAfterLabel(text, ['avtalets slutdatum', 'slutdatum', 'avtalsslut', 'contract[\\s_-]*end'])
  const meteringMethod = matchAfterLabel(text, ['mätmetod', 'matmetod', 'metering[\\s_-]*method'])
  const reportingFrequency = matchAfterLabel(text, ['rapporteringsfrekvens', 'reporting[\\s_-]*frequency'])

  return {
    facility_id: facilityDigits && facilityDigits.length === 18 ? facilityDigits : null,
    metering_point_id: meteringDigits && meteringDigits.length === 18 ? meteringDigits : null,
    grid_area_code: gridArea || null,
    price_area_code: priceArea && PRICE_AREAS.has(priceArea) ? priceArea : null,
    annual_consumption: annual,
    current_supplier: currentSupplier,
    notice_period: noticePeriod,
    current_contract_end_date: contractEnd,
    binding_period: matchAfterLabel(text, ['bindningstid', 'binding[\\s_-]*period']),
    earliest_supplier_start_date: matchAfterLabel(text, ['tidigaste (?:leveransstart|start(?:datum)?(?: hos ny leverantör)?)', 'kunden kan (?:tidigast )?starta(?: hos (?:en )?ny leverantör)?', 'earliest[\\s_-]*start']),
    cancellation_deadline: matchAfterLabel(text, ['sista uppsägnings(?:datum|dag)', 'senaste uppsägningsdatum', 'avtalet måste (?:senast )?sägas upp', 'cancellation[\\s_-]*deadline']),
    cancellation_registered: matchAfterLabel(text, ['uppsägning registrerad', 'registrerad uppsägning']),
    termination_fee: matchAfterLabel(text, ['brytavgift', 'termination[\\s_-]*fee']),
    contract_status: matchAfterLabel(text, ['avtalsstatus', 'contract[\\s_-]*status']),
    metering_method: meteringMethod,
    reporting_frequency: reportingFrequency,
  }
}

export function scoreManualFacilityPayload(payload: ManualFacilityExtractedPayload): number {
  let score = 0
  if (isValidFacilityId(clean(payload.facility_id))) score += 0.55
  if (isValidGridAreaCode(clean(payload.grid_area_code))) score += 0.2
  if (clean(payload.price_area_code)) score += 0.1
  if (clean(payload.annual_consumption)) score += 0.05
  if (clean(payload.current_supplier)) score += 0.05
  if (clean(payload.metering_point_id)) score += 0.05
  return Math.min(score, 1)
}

// Applies a parsed grid-owner reply against a request. Tenant ownership is
// derived from the request (company_id), never from the inbound message.
export async function applyManualFacilityResponse(input: {
  companyId: string
  request: JsonRecord
  extracted: ManualFacilityExtractedPayload
  rawPayload?: JsonRecord
  senderCredible: boolean
  actorUserId?: string | null
  source?: string | null
  automaticInbound?: { inboundId: string; sourceHash: string; facts?: Record<string, unknown> }
}): Promise<ManualFacilityParseResult> {
  const reasons: string[] = []
  const registryDate = currentGridRegistryDate()
  const confidence = scoreManualFacilityPayload(input.extracted)
  const requestId = String(input.request.id)
  const siteId = clean(input.request.customer_site_id)
  const customerId = clean(input.request.customer_id)

  const facilityId = clean(input.extracted.facility_id)
  const gridAreaCode = clean(input.extracted.grid_area_code)

  // Load site to check protected identity + conflicts.
  let site: JsonRecord | null = null
  if (siteId) {
    const siteResult = await supabaseService
      .from('customer_sites')
      .select('id,company_id,customer_id,facility_id,grid_area_code,price_area_code,grid_owner_id,protected_identity')
      .eq('company_id', input.companyId)
      .eq('id', siteId)
      .maybeSingle()
    if (siteResult.error) throw siteResult.error
    site = (siteResult.data as JsonRecord | null) ?? null
  }

  const protectedIdentity = site?.protected_identity === true
  const existingFacility = clean(site?.facility_id)
  const conflict = Boolean(existingFacility && facilityId && existingFacility !== facilityId)

  // Grid owners commonly reply with only the anläggnings-ID. When the reply
  // omits the grid area but the site already carries a validated one, merge
  // from site context instead of forcing a manual review of a valid reply.
  const siteGridAreaCode = clean(site?.grid_area_code)
  const effectiveGridAreaCode = isValidGridAreaCode(gridAreaCode) ? gridAreaCode : siteGridAreaCode
  const effectiveConfidence = Math.max(
    confidence,
    scoreManualFacilityPayload({ ...input.extracted, grid_area_code: effectiveGridAreaCode ?? input.extracted.grid_area_code }),
  )

  let verifiedGridArea: JsonRecord | null = null
  if (effectiveGridAreaCode) {
    const areaResult = await supabaseService
      .from('platform_grid_areas')
      .select('id,grid_area_code,grid_owner_id,price_area,is_active,valid_from,valid_to,platform_grid_owners(ops_grid_owner_id,is_active)')
      .eq('grid_area_code', effectiveGridAreaCode.toUpperCase())
      .eq('is_active', true)
      .limit(2)
    if (areaResult.error) throw areaResult.error
    const areas = (areaResult.data ?? []) as JsonRecord[]
    if (areas.length === 1) {
      const area=areas[0]
      const validBound=(value:unknown):value is string|null=>value===null||(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value)
      if(!validBound(area.valid_from)||!validBound(area.valid_to))reasons.push('grid_area_lifecycle_unavailable')
      else if((area.valid_from&&area.valid_from>registryDate)||(area.valid_to&&area.valid_to<registryDate))reasons.push('grid_area_not_current')
      else verifiedGridArea=area
    } else reasons.push(areas.length === 0 ? 'grid_area_not_in_masterdata' : 'grid_area_masterdata_ambiguous')
  }
  const expectedGridOwnerId = clean(input.request.grid_owner_id) ?? clean(site?.grid_owner_id)
  // platform_grid_areas.grid_owner_id is a platform_grid_owners id, while sites (and most requests) carry the OPS
  // grid_owners id; the area's grid owner is either namespace of the same row (FINDINGS F114).
  const areaOwner = verifiedGridArea?.platform_grid_owners as { ops_grid_owner_id?: unknown; is_active?:unknown } | null | undefined
  if(verifiedGridArea) {
    // A namespace bridge is usable only while both owner rows are active and
    // the exact OPS row belongs to this tenant or the shared registry. Missing
    // lifecycle/ownership evidence stays local review before any completion.
    const mappedOpsId=clean(areaOwner?.ops_grid_owner_id)
    const usable=areaOwner?.is_active===true&&mappedOpsId
      ?await selectTenantUsableGridOwners<{id:string}>({companyId:input.companyId,select:'id',match:{id:mappedOpsId,is_active:true}}):[]
    if(usable.length!==1)reasons.push('grid_area_grid_owner_unavailable')
  }
  const areaGridOwnerIds = [clean(verifiedGridArea?.grid_owner_id), clean(areaOwner?.ops_grid_owner_id)].filter(Boolean)
  if (verifiedGridArea && expectedGridOwnerId && !areaGridOwnerIds.includes(expectedGridOwnerId)) {
    reasons.push('grid_area_grid_owner_mismatch')
  }
  const replyPriceArea = clean(input.extracted.price_area_code)
  if (verifiedGridArea && replyPriceArea && clean(verifiedGridArea.price_area) !== replyPriceArea) {
    reasons.push('price_area_grid_area_mismatch')
  }

  if (!input.senderCredible) reasons.push('sender_not_credible')
  if (protectedIdentity) reasons.push('protected_identity')
  if (!isValidFacilityId(facilityId)) reasons.push('facility_id_invalid_or_missing')
  if (hasWrongCheckDigit(input.extracted.metering_point_id)) reasons.push('metering_point_id_check_digit_invalid')
  if (!isValidGridAreaCode(gridAreaCode) && !isValidGridAreaCode(effectiveGridAreaCode)) reasons.push('grid_area_code_unknown')
  if (conflict) reasons.push('facility_id_conflict')
  if (!site) reasons.push('site_not_found')
  if (site && clean(site.customer_id) !== customerId) reasons.push('request_site_customer_mismatch')
  if (effectiveConfidence < 0.7) reasons.push('low_confidence')

  const safe = reasons.length === 0

  if (input.automaticInbound) {
    // Automatic mail owns no separate request writes. The source-aware
    // canonical command validates and locks the inbound/request together,
    // then commits the facility facts and their evidence atomically. A newer
    // hold, completed request or rejected source must retain its existing
    // state even when this adapter's earlier validation was successful.
    if (!safe) {
      return { outcome: 'needs_review', confidence: effectiveConfidence, extracted: input.extracted, reasons }
    }

    const completion = await completeFacilityLookupAndRunNextSteps({
      companyId: input.companyId,
      requestId,
      actorUserId: input.actorUserId ?? null,
      source: 'system',
      facilityId,
      meteringPointId: clean(input.extracted.metering_point_id),
      gridAreaCode: effectiveGridAreaCode,
      priceAreaCode: clean(input.extracted.price_area_code),
      note: 'Automatiskt tolkat svar från nätägarens e-post.',
      rawPayload: { ...(input.rawPayload ?? {}), extracted: input.extracted as unknown as JsonRecord },
      automaticInbound: input.automaticInbound,
    })
    if (!completion.ok) {
      return {
        outcome: 'needs_review',
        confidence: effectiveConfidence,
        extracted: input.extracted,
        reasons: [completion.blockerCode ?? 'data_conflict'],
      }
    }

    // A post-commit continuation failure or transient database error must
    // propagate so ingestion can resume idempotently. It must never rewrite
    // committed source proof or turn a retryable failure into terminal review.
    return {
      outcome: 'applied',
      confidence: effectiveConfidence,
      extracted: input.extracted,
      reasons: [],
      nextStepDecision: completion.supplierSwitchResult?.decision ?? completion.intakeDecision?.state ?? null,
    }
  }

  const now = new Date().toISOString()
  const parsedPayload = { ...input.extracted, confidence: effectiveConfidence, applied: safe, grid_area_code_source: effectiveGridAreaCode && !isValidGridAreaCode(gridAreaCode) ? 'site_context' : 'reply' }

  if (!safe) {
    const reviewUpdate = await supabaseService
      .from('grid_owner_information_requests')
      .update({
        status: 'needs_review',
        received_payload: input.rawPayload ?? {},
        parsed_payload: parsedPayload,
        confidence_score: effectiveConfidence,
        received_at: now,
        updated_at: now,
      })
      .eq('id', requestId)
      .eq('company_id', input.companyId)
      .select('id')
      .maybeSingle()
    if (reviewUpdate.error) throw reviewUpdate.error
    if (!reviewUpdate.data) throw new Error('Nätägarärendet kunde inte markeras för granskning.')

    if (customerId && siteId) {
      // Stable idempotency: keyed on the inbound message identity so repeated
      // parsing of the same reply does not create duplicate timeline events.
      // Falls back to the timestamp only when no message identity exists
      // (e.g. manual admin re-parse without a provider message id).
      const inboundMessageIdentity = clean(input.rawPayload?.provider_message_id)
      await emitCustomerOperationEvent({
        companyId: input.companyId,
        customerId,
        customerSiteId: siteId,
        actorUserId: input.actorUserId ?? null,
        eventType: 'manual_facility_request.needs_review',
        title: 'Svar behöver granskas',
        message: 'Svar från nätägaren har tagits emot men behöver granskas innan uppgifterna kan användas.',
        status: 'needs_review',
        severity: 'warning',
        actionRequired: true,
        source: input.source ?? 'manual_facility_response_parser',
        payload: { request_id: requestId, confidence, reasons },
        idempotencyKey: `manual_facility_request.needs_review:${requestId}:${inboundMessageIdentity ?? now}`,
      })
    }

    return { outcome: 'needs_review', confidence: effectiveConfidence, extracted: input.extracted, reasons }
  }

  // Safe apply: persist parse evidence first (columns the canonical workflow
  // does not manage), then run the ONE facility completion path shared with
  // inbound Z02 and admin manual completion. That path completes the request,
  // updates site + metering point, clears customer_info_requests blockers,
  // refreshes the intake orchestrator and runs the next-step engine.
  const evidenceUpdate = await supabaseService
    .from('grid_owner_information_requests')
    .update({
      parsed_payload: parsedPayload,
      confidence_score: effectiveConfidence,
      facility_verification_status: 'manually_verified_by_grid_owner',
      updated_at: now,
    })
    .eq('id', requestId)
    .eq('company_id', input.companyId)
    .select('id')
    .maybeSingle()
  if (evidenceUpdate.error) throw evidenceUpdate.error
  if (!evidenceUpdate.data) throw new Error('Nätägarärendets tolkningsbevis kunde inte sparas.')

  const meteringPointId = clean(input.extracted.metering_point_id)

  let nextStepDecision: string | null = null
  try {
    const completion = await completeFacilityLookupAndRunNextSteps({
      companyId: input.companyId,
      requestId,
      actorUserId: input.actorUserId ?? null,
      source: 'system',
      facilityId,
      meteringPointId,
      gridAreaCode: effectiveGridAreaCode,
      priceAreaCode: clean(input.extracted.price_area_code),
      note: 'Automatiskt tolkat svar från nätägarens e-post.',
      rawPayload: { ...(input.rawPayload ?? {}), extracted: input.extracted as unknown as JsonRecord },
    })
    if (!completion.ok) {
      const blockerCode = completion.blockerCode ?? 'data_conflict'
      const reviewUpdate = await supabaseService
        .from('grid_owner_information_requests')
        .update({
          status: 'needs_review',
          received_payload: input.rawPayload ?? {},
          parsed_payload: { ...parsedPayload, applied: false, completion_code: blockerCode },
          received_at: now,
          updated_at: new Date().toISOString(),
        })
        .eq('id', requestId)
        .eq('company_id', input.companyId)
        .select('id')
        .maybeSingle()
      if (reviewUpdate.error) throw reviewUpdate.error
      if (!reviewUpdate.data) throw new Error('Nätägarärendet kunde inte säkert återföras till granskning.')
      return { outcome: 'needs_review', confidence: effectiveConfidence, extracted: input.extracted, reasons: [blockerCode] }
    }
    nextStepDecision = completion.supplierSwitchResult?.decision ?? completion.intakeDecision?.state ?? null
  } catch (error) {
    if (error instanceof FacilityLookupPostCommitError
      && error.companyId === input.companyId
      && error.requestId === requestId
      && error.completion.requestId === requestId
      && error.completion.ok === true
      && error.completion.status === 'completed') {
      await emitCustomerOperationEvent({
        companyId: input.companyId,
        customerId: error.completion.customerId,
        customerSiteId: error.completion.customerSiteId,
        actorUserId: input.actorUserId ?? null,
        eventType: 'manual_facility_request.continuation_failed',
        title: 'Nästa steg behöver granskas',
        message: 'Anläggningsuppgifterna är sparade men nästa steg kunde inte slutföras automatiskt.',
        status: 'needs_review',
        severity: 'warning',
        actionRequired: true,
        source: input.source ?? 'manual_facility_response_parser',
        payload: { request_id: requestId, facility_completed: true },
        idempotencyKey: `manual_facility_request.continuation_failed:${requestId}:${clean(input.rawPayload?.provider_message_id) ?? now}`,
      })
      return { outcome: 'needs_review', confidence: effectiveConfidence, extracted: input.extracted, reasons: ['continuation_failed'] }
    }
    // Completion failed (e.g. request/site linkage issue): fall back to
    // needs_review so an operator can finish manually — never half-applied.
    const failedUpdate = await supabaseService
      .from('grid_owner_information_requests')
      .update({
        status: 'needs_review',
        received_payload: input.rawPayload ?? {},
        parsed_payload: { ...parsedPayload, applied: false, completion_error: error instanceof Error ? error.message : 'unknown' },
        received_at: now,
        updated_at: new Date().toISOString(),
      })
      .eq('id', requestId)
      .eq('company_id', input.companyId)
      .select('id')
      .maybeSingle()
    if (failedUpdate.error) throw failedUpdate.error
    if (!failedUpdate.data) throw new Error('Nätägarärendet kunde inte säkert återföras till granskning.')
    return {
      outcome: 'needs_review',
      confidence,
      extracted: input.extracted,
      reasons: ['completion_failed'],
    }
  }

  if (customerId && siteId) {
    await emitCustomerOperationEvent({
      companyId: input.companyId,
      customerId,
      customerSiteId: siteId,
      actorUserId: input.actorUserId ?? null,
      eventType: 'manual_facility_request.applied',
      title: 'Anläggningsuppgifter mottagna',
      message: 'Anläggningsuppgifter från nätägaren är mottagna och har uppdaterats.',
      status: 'completed',
      severity: 'info',
      source: input.source ?? 'manual_facility_response_parser',
      payload: { request_id: requestId, confidence, facility_id: facilityId, grid_area_code: gridAreaCode },
      idempotencyKey: `manual_facility_request.applied:${requestId}`,
    })
  }

  return { outcome: 'applied', confidence: effectiveConfidence, extracted: input.extracted, reasons: [], nextStepDecision }
}
