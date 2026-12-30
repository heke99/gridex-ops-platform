import { registeredSenderMatches, senderProfileMatches } from '@/lib/ediel/core/registeredSenderSubaddress'
import { processActorRole, routeActorBinding } from '@/lib/ediel/core/marketRole'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import type { EdielMessageRow, EdielRouteProfileRow } from '@/lib/ediel/types'

type SenderProfile = Partial<Pick<EdielRouteProfileRow, 'sender_sub_address' | 'sender_subaddress' | 'own_subaddress'>>
type SenderMessage = Pick<EdielMessageRow, 'environment' | 'direction' | 'message_standard' | 'message_family' |
  'message_code' | 'sender_sub_address' | 'unb_sender_subaddress' | 'raw_payload'>

const address = (value: string | null | undefined) => value?.trim() || null

/** Compare UNB S002/0008 only. Sender identity and representation are checked
 * independently. Never infer the subaddress from the legal party in NAD. */
export function outboundSenderSubaddressMatches(message: SenderMessage, profile: SenderProfile | null): boolean {
  if (!checksBusinessSender(message)) return true

  if (!profile) return false
  const expected = address(message.sender_sub_address)
  // Generella tekniska regler 24.A rev. 7 §4.2.1 and §5.2.3.
  if (message.message_family === 'UTILTS' && expected !== null) return false
  if (message.unb_sender_subaddress !== undefined && address(message.unb_sender_subaddress) !== expected) return false

  if (!senderProfileMatches(profile, expected)) return false

  try {
    const { segments, una } = tokenizeEdifact(message.raw_payload)
    const headers = segments.filter(segment => segment.tag === 'UNB')
    return headers.length === 1 && address(segmentComposite(headers[0], 2, una)[2]) === expected
  } catch {
    // No reliable S002/0008 can be read from malformed interchange data.
    return false
  }
}

export function checksBusinessSender(message: SenderMessage) {
  return message.environment === 'production' && message.direction === 'outbound' && message.message_standard === 'edifact' &&
    (message.message_family === 'PRODAT' || (message.message_family === 'UTILTS' && message.message_code !== 'ERR'))
}

/** Verify the current tenant/role/transport binding independently of the
 * selected route. For represented tenants the UNB belongs to the agent. */
export async function activeSenderMatches(message: EdielMessageRow, profile: (SenderProfile & {
  company_id?: string | null; actor_setting_id?: string | null; metadata?: unknown
}) | null) {
  if (!checksBusinessSender(message)) return true
  if (!profile || !message.company_id || profile.company_id !== message.company_id ||
      !outboundSenderSubaddressMatches(message, profile)) return false
  const role = processActorRole(message.application_reference)
  if (!role) return false
  const family = message.message_family === 'UTILTS' ? 'UTILTS' : 'PRODAT'
  const { resolveCanonicalActorContext } = await import('@/lib/ediel/core/actorRegistry')
  const current = await resolveCanonicalActorContext('production', message.company_id, role, family)
  const binding = routeActorBinding(profile)
  if (current.actor.company_id !== message.company_id || (binding !== null && binding !== current.actor.id) ||
      current.senderEdielId !== message.sender_ediel_id || (message.unb_sender_id != null && message.unb_sender_id !== current.senderEdielId) ||
      !registeredSenderMatches(family, current.actor, profile)) return false
  const { segments, una } = tokenizeEdifact(message.raw_payload)
  const sender = segmentComposite(segments.find(segment => segment.tag === 'UNB'), 2, una)
  return sender[0] === current.senderEdielId
}
