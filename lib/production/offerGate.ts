import { supabaseService } from '@/lib/supabase/service'

/** NY.60: the database barrier on customer_contracts is the real stop. These helpers keep a
 * closed offer from being shown and turn the refusal into a reason a person understands. */
export const PRODUCTION_OFFERS_CLOSED = 'production_offers_closed'
export const PRODUCTION_OFFERS_CLOSED_MESSAGE =
  'Nya avtal om elproduktion är avstängda för bolaget. Avtalet kan inte skapas, skickas för signering eller signeras. Löpande avtal påverkas inte.'

/** Whether the company takes new production contracts today. A failed read is an error, never "on". */
export async function productionOffersOpen(companyId: string): Promise<boolean> {
  const { data, error } = await supabaseService.rpc('ediel_production_offer_open_v1' as never, { p_company_id: companyId } as never)
  if (error) throw error
  return (data as unknown) === true
}

type Directed = { energy_direction?: unknown }

/** Hides production offers while they are off. A list without production needs no answer from the database. */
export async function filterProductionOffers<T>(companyId: string, offers: readonly T[],
  direction: (offer: T) => unknown = offer => (offer as Directed).energy_direction): Promise<{ offers: T[]; hidden: number }> {
  const production = offers.filter(offer => direction(offer) === 'production').length
  if (production === 0 || await productionOffersOpen(companyId)) return { offers: [...offers], hidden: 0 }
  return { offers: offers.filter(offer => direction(offer) !== 'production'), hidden: production }
}

export function isProductionOffersClosed(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { message?: unknown }).message === PRODUCTION_OFFERS_CLOSED
}

/** The error staff see. Any other error is returned unchanged. */
export function readableProductionOfferError<T>(error: T): T | Error {
  return isProductionOffersClosed(error) ? new Error(PRODUCTION_OFFERS_CLOSED_MESSAGE, { cause: error }) : error
}
