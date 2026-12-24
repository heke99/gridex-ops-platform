import { getWebsiteEarlyStartOffer } from '@/lib/customer-legal/earlyStartRequest'
import { calculatedEarliestStartDate } from './customerApplicationShared'

export type WebsiteEarlyStartRequest = { requested: true; version: number }

async function offerFor(customerType?: string | null, start?: string | null) {
  if (customerType !== 'private' || !start) return null
  try {
    const offer = await getWebsiteEarlyStartOffer({ customerType, start })
    return offer?.text.trim() && Number.isSafeInteger(offer.version) && offer.version > 0
      ? { text: offer.text, version: offer.version, start }
      : null
  } catch {
    // Utan godkänd text fortsätter ansökan utan tillvalet.
    return null
  }
}

export function websiteEarlyStartOffer(query: URLSearchParams) {
  if (query.get('include_early_start_offer') !== 'true' || query.get('customer_type') !== 'private') return null
  try {
    const mode = query.get('requested_start_mode')
    const start = mode === 'earliest_possible' ? query.get('move_in_date') ?? calculatedEarliestStartDate()
      : mode === 'specific_date' ? query.get('requested_start_date') : null
    return offerFor('private', start)
  } catch { return null }
}

export async function verifiedWebsiteEarlyStartRequest(
  value: unknown, customerType: string | undefined, start: string | null,
): Promise<WebsiteEarlyStartRequest | undefined> {
  if (!value || typeof value !== 'object' || !('requested' in value) || value.requested !== true ||
      !('version' in value) || !Number.isSafeInteger(value.version)) return
  const offer = await offerFor(customerType, start)
  if (offer && value.version === offer.version) return { requested: true, version: offer.version }
}
