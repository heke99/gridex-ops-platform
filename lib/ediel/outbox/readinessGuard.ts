import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { getProductionSendApprovalBlocker } from '@/lib/ediel/productionSendApproval'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

// LIMITED_PILOT och övriga beredskapslägen spärrar aldrig föreskrivna
// kvittenser: UTILTS-ERR går ut även när bolaget inte är live.
function isProtectedOutboundFamily(message: EdielMessageRow): boolean {
  return message.direction === 'outbound' && (message.message_family === 'PRODAT' || message.message_family === 'UTILTS')
    && !isPrescribedEdielResponse(message)
}

export const REPLACED_RESCISSION_BLOCKER = 'Ersatt av en senare Z08H för samma avtal. Den här sänds aldrig.'

/** NY.47: ett avtal får bara en Z08H. En som har ersatts stoppas här för gott, utan att hindra resten av kön. */
async function isReplacedRescission(message: EdielMessageRow): Promise<boolean> {
  if (message.message_family !== 'PRODAT' || message.message_code !== 'Z08' || !message.company_id) return false
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'ediel_supply_rescission_replaced_v1', args: { p_company_id: string; p_message_id: string }) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('ediel_supply_rescission_replaced_v1', { p_company_id: message.company_id, p_message_id: message.id })
  if (error) throw error
  return data === true
}

const PRODUCTION_ROUTE_REASONS = new Set(['missing_prodat_route', 'unsafe_or_missing_subaddress', 'missing_contact_path', 'missing_or_invalid_certificate'])

/** Samma krav som vyn ställer i produktion, men på testmiljöns väg. Certifikatet är redan prövat för meddelandets egen väg. */
async function hasTestRoute(companyId: string, actorId: string, family: string): Promise<boolean> {
  // service-role-undantag PLATTFORMSTABELL_UTAN_COMPANY_ID: aktörernas vägar är ett gemensamt register utan bolagskolumn.
  const { data, error } = await tenantDb(companyId).unscoped().from('platform_actor_routes')
    .select('subaddress,communication_address,metadata')
    .eq('actor_id', actorId).eq('message_family', family).eq('environment', 'test').eq('status', 'active').eq('is_verified', true)
  if (error) throw error
  return (data ?? []).some(route => clean(route.communication_address) !== null && (clean(route.subaddress) !== null ||
    (route.metadata as { subaddress_status?: unknown } | null)?.subaddress_status === 'not_required_confirmed'))
}

export async function getEdielOutboundReadinessBlocker(message: EdielMessageRow): Promise<string | null> {
  if (!isProtectedOutboundFamily(message)) return null
  if (await isReplacedRescission(message)) return REPLACED_RESCISSION_BLOCKER

  const productionApprovalBlocker = await getProductionSendApprovalBlocker({
    companyId: message.company_id ?? null,
    environment: message.environment ?? null,
    senderEdielId: message.sender_ediel_id ?? message.unb_sender_id ?? null,
    messageFamily: message.message_family ?? null,
    ...(message.message_code === 'Z03' ? { messageCode: message.message_code, messageId: message.id } : {}),
  })
  if (productionApprovalBlocker) return productionApprovalBlocker

  const routeContract = await evaluateEdielRouteContract(message)
  if (!routeContract.ok) return routeContract.blocker ?? 'route_contract_not_ready'

  const receiverEdielId = clean(message.receiver_ediel_id) ?? clean(message.unb_receiver_id) ?? routeContract.receiverEdielId
  if (!receiverEdielId) return 'receiver_ediel_id_missing'

  const { data, error } = await supabaseService
    .from('actor_readiness_status')
    .select('platform_market_actor_id,actor_name,ediel_id,can_use_for_prodat,can_use_for_utilts,can_start_supplier_switch,blocking_reasons')
    .eq('ediel_id', receiverEdielId)
    .limit(2)

  if (error) throw error

  const rows = (data ?? []) as Array<{
    platform_market_actor_id?: string | null
    can_use_for_prodat?: boolean | null
    can_use_for_utilts?: boolean | null
    blocking_reasons?: string[] | null
  }>

  if (rows.length === 0) return 'receiver_actor_not_verified'
  if (rows.length > 1) return 'receiver_actor_duplicate_match'

  const row = rows[0]
  const ready = message.message_family === 'PRODAT' ? row.can_use_for_prodat === true : row.can_use_for_utilts === true
  if (ready) return null

  // TR.12: a missing certificate is already decided above. Every other reason still holds the message.
  if (message.message_family === 'PRODAT' && routeContract.certificatePlaintext && row.blocking_reasons?.length === 1 && row.blocking_reasons[0] === 'missing_or_invalid_certificate') return null

  // Vyn räknar bara produktionens vägar och certifikat. Ett meddelande i testmiljön prövas mot testmiljöns väg.
  if (message.environment === 'test' && message.company_id && row.platform_market_actor_id
    && (row.blocking_reasons ?? []).every(reason => PRODUCTION_ROUTE_REASONS.has(reason))
    && await hasTestRoute(message.company_id, row.platform_market_actor_id, message.message_family)) return null

  const reasons = Array.isArray(row.blocking_reasons) && row.blocking_reasons.length > 0
    ? row.blocking_reasons.join(',')
    : 'actor_readiness_not_ok'
  return `${message.message_family.toLowerCase()}_receiver_not_ready:${reasons}`
}
