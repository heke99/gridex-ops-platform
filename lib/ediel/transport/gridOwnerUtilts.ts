import { getEdielRouteRuntimeByCommunicationRouteId } from '@/lib/ediel/config'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import { gridOwnerReceiptTlsAllowed, gridOwnerUtiltsMatches, gridOwnerUtiltsProtection } from '@/lib/ediel/gridOwnerTransport'
import type { EdielMessageRow, EdielRouteProfileRow } from '@/lib/ediel/types'

// A persisted ERR reply can also be represented as UTILTS with code ERR.
// Keep the original family and payload for all business and wire checks.
export function receiptTransportFamily(message: EdielMessageRow) {
  return message.message_family === 'UTILTS' && message.message_code === 'ERR'
    ? 'UTILTS_ERR' : message.message_family
}

export function gridOwnerReceiptBlocked(
  message: EdielMessageRow, profile: EdielRouteProfileRow | null, mode: string | null,
) {
  if (message.environment !== 'production' || !isPrescribedEdielResponse(message)) return false
  if (!message.grid_owner_id && profile?.message_family !== 'EDIEL_ACK' &&
    profile?.metadata?.materialized_from !== 'ediel_reply_routes') return false
  return mode !== 'none' || !profile || !gridOwnerReceiptTlsAllowed(profile)
}

// Resolve the active company-scoped route, not a flag supplied by a caller.
// Binding this path never grants an E73 business right.
export async function resolveGridOwnerUtiltsTransport(
  message: EdielMessageRow, profile: EdielRouteProfileRow | null,
) {
  if (message.environment !== 'production' || receiptTransportFamily(message) !== 'UTILTS') return null
  if (!message.grid_owner_id) {
    if (profile?.metadata && Object.hasOwn(profile.metadata, 'bilateral_utilts_smime')) {
      throw new Error('grid_owner_utilts_tls_required')
    }
    return null
  }
  if (!message.company_id || !message.communication_route_id || !profile) throw new Error('grid_owner_utilts_tls_required')
  const runtime = await getEdielRouteRuntimeByCommunicationRouteId(message.communication_route_id, {
    companyId: message.company_id,
  })
  const role = message.application_reference?.split('-')[1]
  const legal = runtime?.sender_ediel_id
  const transport = message.sender_ediel_id
  if (!runtime || !legal || !transport || (role !== 'DDQ' && role !== 'DGI') || message.message_code !== 'E73') {
    throw new Error('grid_owner_utilts_tls_required')
  }
  const { verifyE73TransportSender } = await import('@/lib/ediel/utilts/e73LocationReview')
  const identity = await verifyE73TransportSender({
    companyId: message.company_id, legalSender: legal, transportSender: transport, role,
  })
  const sender = { ...identity, companyId: message.company_id, legal, transport }
  if (!gridOwnerUtiltsMatches(runtime, profile, message, sender)) throw new Error('grid_owner_utilts_tls_required')
  const protection = gridOwnerUtiltsProtection(runtime, runtime.grid_owner_id)
  if (!protection) throw new Error('grid_owner_utilts_tls_required')
  return { runtime, sender, protection }
}
