import type { EdielActorSettingsRow, EdielRouteProfileRow } from '@/lib/ediel/types'

type Sender = Partial<Pick<EdielActorSettingsRow, 'sender_subaddress_prodat' | 'sender_subaddress_utilts' |
  'sender_subaddress' | 'sender_sub_address'>>
type Profile = Partial<Pick<EdielRouteProfileRow, 'sender_sub_address' | 'sender_subaddress' | 'own_subaddress'>>
const value = (input?: string | null) => input?.trim() || null

export function senderProfileMatches(profile: Profile, expected: string | null) {
  const aliases = [profile.sender_subaddress, profile.sender_sub_address, profile.own_subaddress]
    .map(value).filter(item => item !== null)
  return aliases.length ? aliases.every(item => item === expected) : expected === null
}

/** Use the same family-specific setting and fallback as actorRegistry. Never
 * let the route supply an address missing from the company's role profile. */
export function registeredSenderMatches(family: 'PRODAT' | 'UTILTS', actor: Sender, profile: Profile) {
  const common = value(actor.sender_subaddress)
  const legacy = value(actor.sender_sub_address)
  if (common && legacy && common !== legacy) return false
  const selected = value(family === 'UTILTS' ? actor.sender_subaddress_utilts : actor.sender_subaddress_prodat)
    ?? common ?? legacy
  return (family !== 'UTILTS' || selected === null) && senderProfileMatches(profile, selected)
}
