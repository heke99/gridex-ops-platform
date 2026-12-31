import type { SupabaseClient } from '@supabase/supabase-js'
import type { OutboundRequestRow } from '@/lib/cis/types'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import { evaluateSiteSwitchReadiness } from './readiness'
import { checkedSwitchStart, InvalidSwitchStart, planSwitchStart, signedSwitchStart, type SwitchAgreement } from './switchStartIntent'
import type { PowerOfAttorneyRow, SupplierSwitchRequestRow, SwitchReadinessIssue, SwitchReadinessResult } from './types'

export type SwitchRequest = Omit<SupplierSwitchRequestRow, 'metering_point_id'> & { metering_point_id: string | null }
/** The scoped columns used when deciding whether the signed switch may be prepared. */
export type ReadinessSwitchRequest = Pick<SwitchRequest,
  'id' | 'company_id' | 'customer_id' | 'site_id' | 'customer_site_id' | 'metering_point_id' | 'power_of_attorney_id' |
  'requested_start_date' | 'status' | 'request_type' | 'metadata' | 'prodat_variant' | 'z03_variant' | 'prodat_reason' |
  'contract_id' | 'customer_contract_id' | 'outbound_z03_message_id' | 'submitted_at' | 'completed_at' | 'confirmed_start_date'>
type Evidence = {
  site: CustomerSiteRow
  meteringPoints: MeteringPointRow[]
  powersOfAttorney: PowerOfAttorneyRow[]
  now?: Date
}
type Intent = ReturnType<typeof checkedSwitchStart>

export function isNormalSwitchRequest(request: Pick<SwitchRequest, 'request_type' | 'prodat_variant' | 'z03_variant' | 'prodat_reason'>) {
  return request.request_type === 'switch' && (request.prodat_variant ?? 'L') === 'L'
    && (request.z03_variant ?? 'L') === 'L' && (request.prodat_reason ?? 'Z22') === 'Z22'
}

function normalSwitchReadiness(input: Evidence, pointId: string | null, contractId: string | null, contractPoint: string | null) {
  const { site, meteringPoints, powersOfAttorney, now = new Date() } = input
  const exact = meteringPoints.filter(point => point.id === pointId && point.company_id === site.company_id
    && point.customer_id === site.customer_id && point.site_id === site.id
    && (point.customer_site_id == null || point.customer_site_id === site.id))
  const result = evaluateSiteSwitchReadiness({
    site, now, meteringPoints: exact, poaMeteringPoints: meteringPoints,
    powersOfAttorney: contractId ? powersOfAttorney : [], contractId: contractId ?? undefined,
    meteringPointId: contractPoint,
  })
  // A normal switch never requires or populates a move-in date. Its own signed
  // date is checked separately, including when a historical move-in date exists.
  const issues = result.issues.filter(issue => issue.code !== 'move_in_date_missing')
  const selected = powersOfAttorney.find(power => power.id === result.latestPowerOfAttorneyId)
  if (selected && !issues.some(issue => issue.code === 'power_of_attorney_not_signed')) {
    // Match the database's acceptance time check, including accepted_at precedence.
    const accepted = Date.parse(selected.accepted_at ?? selected.signed_at ?? '')
    if (!Number.isFinite(accepted) || accepted > now.getTime()) {
      issues.push({
        code: 'power_of_attorney_not_signed', title: 'Fullmaktens godkännande kan inte styrkas',
        description: 'Kontrollera tidpunkten för kundens godkännande av fullmakten.',
        priority: 'critical', taskType: 'power_of_attorney_not_signed',
      })
    }
  }
  return { ...result, issues, isReady: issues.length === 0 }
}

/** Shared with intake, which has already read the signed agreement for the selected point. */
export function evaluateSignedSwitchReadiness(input: Evidence & { intent: Intent; pointId: string }) {
  const { contract } = input.intent
  return normalSwitchReadiness(input, input.pointId, contract.id, contract.metering_point_id ?? null)
}

function blocked(readiness: SwitchReadinessResult, error: InvalidSwitchStart): SwitchReadinessResult {
  const issue: SwitchReadinessIssue = {
    code: error.field === 'contract' ? 'switch_contract_missing' : 'switch_start_date_invalid',
    title: error.field === 'contract' ? 'Kontrollera bytets signerade avtal' : 'Kontrollera bytets startdatum',
    description: error.message, taskType: 'customer_data_review', priority: 'high',
  }
  return { ...readiness, issues: [issue, ...readiness.issues], isReady: false }
}

/** An existing switch is bound to one agreement. Never look up the newest one for the site. */
export async function evaluateSwitchRequestReadiness(
  db: SupabaseClient,
  input: Evidence & { request: ReadinessSwitchRequest },
  agreements?: ReadonlyMap<string, SwitchAgreement>,
) {
  const { request, site, now } = input
  if (!isNormalSwitchRequest(request)) {
    return { readiness: evaluateSiteSwitchReadiness(input), contractId: null, plan: null }
  }
  const companyId = request.company_id
  const pointId = request.metering_point_id
  const contractId = request.contract_id ?? request.customer_contract_id
  let intent
  try {
    if (!companyId || companyId !== site.company_id || request.customer_id !== site.customer_id
      || request.site_id !== site.id || (request.customer_site_id != null && request.customer_site_id !== site.id)
      || !pointId || !contractId || (request.customer_contract_id != null && request.customer_contract_id !== contractId)) {
      throw new InvalidSwitchStart('contract', 'Kontrollera bytets avtal, kund, anläggning och mätpunkt.')
    }
    const scope = { companyId, customerId: request.customer_id, siteId: site.id, pointId, contractId }
    intent = agreements ? checkedSwitchStart(agreements.get(contractId) ?? null, scope) : await signedSwitchStart(db, scope)
    if (!intent) throw new InvalidSwitchStart('contract', 'Bytets signerade avtal saknas.')
  } catch (error) {
    if (!(error instanceof InvalidSwitchStart)) throw error
    const base = normalSwitchReadiness(input, pointId, contractId ?? null, pointId)
    return { readiness: blocked(base, error), plan: null, contractId: null }
  }

  let readiness = evaluateSignedSwitchReadiness({ ...input, intent, pointId })
  if (request.power_of_attorney_id && request.power_of_attorney_id !== readiness.latestPowerOfAttorneyId
    && !readiness.issues.some(issue => issue.code === 'power_of_attorney_missing' || issue.code === 'power_of_attorney_not_signed')) {
    // The prepared message carries the request's reference. A different valid
    // mandate cannot silently replace it.
    readiness.issues.push({
      code: 'power_of_attorney_missing', title: 'Kontrollera ärendets fullmakt',
      description: 'Ärendets fullmakt stämmer inte med den gällande fullmakten för avtalet.',
      priority: 'critical', taskType: 'power_of_attorney_missing',
    })
    readiness.isReady = false
  }
  // A past start is not a new problem once the original has been prepared.
  const beforePreparation = ['queued', 'draft', 'manual_followup_required'].includes(request.status)
    && !request.outbound_z03_message_id && !request.submitted_at && !request.completed_at && !request.confirmed_start_date
  const plan = beforePreparation ? planSwitchStart({
    requestType: request.request_type, requestedStartDate: request.requested_start_date, today: now,
  }, intent) : null
  // Only an expired "as soon as possible" date can be revised automatically,
  // and only to the first open day, as in gridex_retry_switch_start_v1.
  const stored = request.requested_start_date
  const canRecalculate = plan && intent.mode === 'earliest_possible' && stored && stored < plan.date
    && plan.date === plan.calculation.earliestValidStartDate
  // En handläggare har valt en senare dag när ett nekat byte skickades igen.
  const chosenLater = plan && intent.mode === 'earliest_possible' && stored && stored > plan.date
    && (request.metadata as Record<string, unknown> | null | undefined)?.chosen_start_date === stored
  if (plan?.review) {
    readiness = blocked(readiness, new InvalidSwitchStart('date', plan.review.message))
  } else if (!stored || (plan && stored !== plan.date && !canRecalculate && !chosenLater)
    || (intent.mode === 'specific_date' && stored !== intent.date)) {
    readiness = blocked(readiness, new InvalidSwitchStart('date', 'Kontrollera att ärendets startdatum stämmer med det signerade avtalet.'))
  }
  return { readiness, plan, contractId }
}

/** A queue row is created at intake, before a message exists. It is not proof
 * of preparation. Never offer an initial preparation after a delivery attempt. */
export function switchPreparation(request: SwitchRequest, outbound: OutboundRequestRow | null, linkedOriginal = false) {
  const normal = isNormalSwitchRequest(request)
  const hasMessage = Boolean(request.outbound_z03_message_id || linkedOriginal
    || (outbound?.message_code === 'Z03' && outbound.response_payload?.edielMessageId))
  const queuedOnly = normal && request.status === 'queued' && !hasMessage && outbound?.status === 'queued'
    && !outbound.response_payload?.edielMessageId && !outbound.prepared_at && !outbound.sent_at
    && !outbound.acknowledged_at && !outbound.failed_at && outbound.attempts_count === 0
    && outbound.company_id === request.company_id && outbound.customer_id === request.customer_id
    && outbound.site_id === request.site_id && outbound.metering_point_id === request.metering_point_id
    && outbound.source_id === request.id && outbound.source_type === 'supplier_switch_request'
    && outbound.request_type === 'supplier_switch'
  const initial = normal && request.status === 'queued' && !hasMessage && (!outbound || queuedOnly)
    && !request.paused_at && !request.lifecycle_blocked && !request.submitted_at && !request.completed_at
    && !request.confirmed_start_date && !request.inbound_z04_message_id
  return { normal, hasMessage, queuedOnly, initial }
}
