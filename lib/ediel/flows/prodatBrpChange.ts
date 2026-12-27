import { reviewedSourceStop, type ReviewedSource } from '@/lib/ediel/production/reviewedSource'
import { instant } from '@/lib/ediel/rules/tid'
import { matchesInitialSupplySource, provisionalBrpNotice } from '@/lib/ediel/operations/switchDeadlines'
import { generateEdielInterchangeReference, generateEdielTransactionReference } from '@/lib/ediel/core/referenceGenerator'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>
import { createOutboundRequest } from '@/lib/cis/db'
import { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import { resolveApplicationReference } from '@/lib/ediel/core/applicationReferenceResolver'
import { createEdielMessageIntent } from '@/lib/ediel/intent/intentEngine'
import { renderAndQueueBrpChange } from '@/lib/ediel/intent/brpChangeGateway'
import { type BrpChangeBasis, readBrpChangeSource, assertBrpChangeCanonicalRoute } from '@/lib/ediel/production/brpChangeSource'
import { isStockholmMonthStart } from '@/lib/ediel/rulebook/brpMonthStart'

/** Undantaget prövas i databasen för bolagets egen händelse; fel stoppar. */
async function brpChangeNoticeExemption(companyId: string, eventId: string) {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'ediel_brp_change_notice_exemption_v1', args: { p_company_id: string; p_event_id: string }) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('ediel_brp_change_notice_exemption_v1', { p_company_id: companyId, p_event_id: eventId })
  if (error) throw error
  return data === 'brp_loss_restoration' || data === 'late_z04_same_start' || data === 'z04_supply_start' || data === 'plan_notice_passed' ? data : null
}

// The late-Z04 RPC checks this supply source against the event's company
// and environment. Neither IMAP nor polling establishes legal receipt.
async function technicalReceipt(companyId: string, sourceMessageId: string) {
  const { data, error } = await supabaseService.rpc('gridex_read_ediel_inbound_receipt_clock_v1', {
    p_company_id: companyId, p_source_message_id: sourceMessageId,
  })
  if (error) throw error
  if (!data || typeof data !== 'object' || !('receivedAt' in data) || !('source' in data)
    || typeof data.receivedAt !== 'string'
    || (data.source !== 'imap_internal_date' && data.source !== 'poll_observed_at')) return null
  instant(data.receivedAt)
  return { source: data.source, receivedAt: data.receivedAt }
}

async function lateSupplyEvidence(basis: BrpChangeBasis, actorUserId: string) {
  const receipt = await technicalReceipt(basis.companyId, basis.supplySourceMessageId)
  const { data, error } = await supabaseService.rpc('ediel_read_source_supply_at_v1', {
    p_company_id: basis.companyId, p_actor_user_id: actorUserId,
    p_period_id: basis.supplyPeriodId, p_at: basis.effectiveAt,
  })
  if (error) throw error
  return { technicalReceipt: receipt, matchesInitialSource: matchesInitialSupplySource(basis, data) }
}

/** Source-approved Z09B preserves each actual supply relation. Company BRP
 * defaults, AI data and caller role/contract claims are never origin evidence. */
export async function prepareAndQueueBrpChangeZ09(input: { companyId: string; eventId: string; actorUserId: string; preferredRouteId?: string | null;
  /** Stanna som utkast, och bara när underlaget är det granskade. */ draftFor?: ReviewedSource }) {
  const basis = await readBrpChangeSource(input)
  if (basis.status === 'held') return basis
  if (basis.companyId !== input.companyId || basis.eventId !== input.eventId) {
    throw new Error('brp_change_source_result_invalid')
  }
  const changed = reviewedSourceStop(input.draftFor, basis)
  if (changed) return changed
  // G2-Z09B-MANADSSTART: fristående BRP-byte bara den första i månaden (R-ALLM-X-043).
  // Samma undantag som månadsspärren i steg 3 (20261208710000): återställning efter
  // bortfall inom fristen och Z09B efter sen Z04 med leveransens start.
  const monthStart = isStockholmMonthStart(basis.effectiveAt)
  const reason = monthStart ? null : await brpChangeNoticeExemption(basis.companyId, basis.eventId)
  // Z04 kom i tid, men sista dagen räknat från det planerade bytet har passerat.
  if (reason === 'plan_notice_passed') return { status: 'held' as const, missing: ['z09b_plan_notice_passed'] }
  if (!monthStart && !reason) {
    return { status: 'held' as const, missing: ['z09b_month_start_required'] }
  }
  const applicationReference = resolveApplicationReference({ messageFamily: 'PRODAT', businessCode: 'Z09', actorRole: 'supplier', market: 'electricity' })
  const route = await resolveCanonicalOutboundContext({ companyId: basis.companyId, environment: basis.environment, requestType: 'customer_masterdata',
    receiverEdielId: basis.legalReceiverId, preferredRouteId: input.preferredRouteId, applicationReference })
  assertBrpChangeCanonicalRoute(basis, route)
  const routeProfileId = route.routeRuntime?.route_profile_id
  if (!routeProfileId) throw new Error('brp_change_canonical_route_profile_required')
  const ref = generateEdielInterchangeReference()
  const transactionReference = generateEdielTransactionReference('Z09')
  const intent = await createEdielMessageIntent({ companyId: basis.companyId, environment: basis.environment, market: 'electricity', messageFamily: 'PRODAT', messageCode: 'Z09',
    businessProcess: 'customer_masterdata', direction: 'outbound', senderEdielId: route.senderEdielId, senderSubaddress: route.senderSubAddress,
    receiverEdielId: route.receiverEdielId, receiverSubaddress: route.receiverMessageSubAddress ?? route.receiverSubAddress, applicationReference, routeProfileId,
    communicationRouteId: route.route.id, customerId: basis.customerId, customerSiteId: basis.siteId, meteringPointId: basis.pointId, gridAreaCode: basis.gridArea, operationId: basis.eventId,
    interchangeReference: ref, messageReference: '1', transactionReference, idempotencyKey: `brp-change:${basis.eventId}`,
    payload: { actorRole: 'supplier', brpChangeEventId: basis.eventId }, actorUserId: input.actorUserId,
    routeProfile: { applicationReference: route.applicationReference, actorRole: 'supplier' }, z09InsertOnly: true })
  const { data, error } = await (tenantDb(basis.companyId).from('outbound_requests').select('id') as ScopedSelect).eq('source_type', 'manual').eq('source_id', intent.id)
    .eq('request_type', 'customer_masterdata').limit(2).returns<Array<{ id: string }>>()
  if (error) throw error
  if (data && data.length > 1) throw new Error('brp_change_outbound_request_ambiguous')
  // Request evidence only. The current supply source need not be the initial
  // Z04. This records neither a T27/T28 determination nor dispatch authority.
  const notice = reason ? {
    brpMonthStartException: {
      ...(!data?.length && reason === 'late_z04_same_start'
        ? await lateSupplyEvidence(basis, input.actorUserId) : {}),
      reason, effectiveAt: basis.effectiveAt, supplyPeriodId: basis.supplyPeriodId,
      supplySourceMessageId: basis.supplySourceMessageId, supplyStateVersion: basis.supplyStateVersion,
    },
  } : provisionalBrpNotice(basis.effectiveAt)
  const requestId = data?.[0]?.id ?? (await createOutboundRequest({ actorUserId: input.actorUserId, customerId: basis.customerId, siteId: basis.siteId, meteringPointId: basis.meteringPointId,
    requestType: 'customer_masterdata', sourceType: 'manual', sourceId: intent.id, communicationRouteId: route.route.id, operationId: basis.eventId,
    environment: basis.environment, failOnMissingEnvironment: true, payload: { brpChangeEventId: basis.eventId, intentId: intent.id, ...notice } })).id
  return renderAndQueueBrpChange({ intentId: intent.id, actorUserId: input.actorUserId, companyId: basis.companyId, eventId: basis.eventId, routeContext: route, outboundRequestId: requestId, draftFor: input.draftFor })
}
