import type { EdielMessageRow } from '@/lib/ediel/types'
import {
  qualifyPersistedBilateralProdatOutboundOriginal,
  requiresNationalSupplyRescissionOwner,
} from '@/lib/ediel/production/bilateralProdatOutboundDraft'

/**
 * Z08H (PRODAT Z08 med CCI Z13/CAV Z25): kontrollen i finalProviderGate, omedelbart före
 * leverantören, på samma sätt som för Z01, Z03 och skyddade kunder. Läser den sparade
 * originalens behörighet på nytt och därmed z08hLegalGaps: öppen prövning, åtgärdsdag,
 * C01–C08, socialnämnden och betalning, kreditering, makulering, bestridande eller ändrat
 * kundärende efter prövningen. Null för alla andra meddelanden (även Z08 LK).
 */
export function z08hSendAuthority(message: EdielMessageRow, actorUserId: string | undefined): (() => Promise<void>) | null {
  if (message.direction !== 'outbound' || message.message_family !== 'PRODAT' || message.message_code !== 'Z08') return null
  if (!requiresNationalSupplyRescissionOwner({ rawPayload: message.raw_payload ?? '' })) return null
  return async () => {
    await qualifyPersistedBilateralProdatOutboundOriginal(message, actorUserId)
  }
}
