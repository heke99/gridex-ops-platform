// Asynkron förhämtning av bilaterala överenskommelser för UTILTS-mottagningen
// (G2-S02-AVTAL, G2-S02-BILATERAL-DRIFTVAL). Mottagningens registerkontroll är synkron;
// den här modulen läser public.tenant_bilateral_agreements för meddelandets bolag, miljö
// och avsändare innan kontrollen körs, och kontrollen läser bara det förhämtade svaret
// (bilateralaAvtalCache.ts). Utan förhämtning prövas ingen regel som kräver överenskommelsen.
//
// Överenskommelsen identifieras med capability_code `utilts_<meddelandetyp>` (t.ex.
// utilts_s02), aktiverad och giltig vid mottagningen, med en motpart vars verifierade
// Ediel-id är meddelandets avsändare.

import { supabaseService } from '@/lib/supabase/service'
import { sparaUtiltsBilateraltAvtal, type BilateraltMeddelande } from '@/lib/ediel/utilts/bilateralaAvtalCache'

type Meddelande = BilateraltMeddelande & {
  readonly sender_ediel_id?: string | null
  readonly message_code?: string | null
  readonly message_received_at?: string | null
  readonly created_at?: string | null
}

type Klient = Pick<typeof supabaseService, 'from'>

export const utiltsBilateralKapabilitet = (kod: string) => `utilts_${kod.trim().toLowerCase()}`

/** Läser om bolaget har en gällande bilateral överenskommelse med avsändaren för meddelandetypen. */
export async function forhamtaUtiltsBilateraltAvtal(message: Meddelande, klient: Klient = supabaseService): Promise<boolean | null> {
  const kod = String(message.message_code ?? '').trim().toUpperCase()
  const avsandare = String(message.sender_ediel_id ?? '').trim()
  if (!message.company_id || !message.environment || !kod || !avsandare) return null
  const tid = Date.parse(message.message_received_at ?? message.created_at ?? new Date().toISOString())
  const aktorer = await klient.from('platform_actor_identifiers').select('actor_id')
    .in('identifier_type', ['EdielId', 'ediel_id', 'edielid']).eq('identifier_value', avsandare).eq('is_verified', true)
  if (aktorer.error) throw aktorer.error
  const ids = [...new Set(((aktorer.data ?? []) as { actor_id: string }[]).map((rad) => rad.actor_id))]
  let finns = false
  if (ids.length) {
    const avtal = await klient.from('tenant_bilateral_agreements').select('valid_from,valid_to')
      .eq('company_id', message.company_id).eq('environment', message.environment)
      .eq('capability_code', utiltsBilateralKapabilitet(kod)).eq('is_enabled', true).in('counterparty_actor_id', ids)
    if (avtal.error) throw avtal.error
    finns = ((avtal.data ?? []) as { valid_from: string; valid_to: string | null }[])
      .some((rad) => Date.parse(rad.valid_from) <= tid && (rad.valid_to === null || tid < Date.parse(rad.valid_to)))
  }
  sparaUtiltsBilateraltAvtal(message, finns)
  return finns
}

/**
 * SV.05. Produktkoderna i bolagets gällande S05-avtal med avsändaren.
 * Koderna läses ur `terms.productCodes`. Avsändaren måste vara en enda känd aktör,
 * och avtalet måste gälla när meddelandet kom. Annars finns inga avtalade koder.
 */
export async function avtaladeS05Produkter(message: Meddelande, klient: Klient = supabaseService): Promise<ReadonlySet<string>> {
  const avsandare = String(message.sender_ediel_id ?? '').trim()
  const tid = Date.parse(message.message_received_at ?? message.created_at ?? '')
  if (!message.company_id || !message.environment || message.message_code !== 'S05' || !avsandare || !Number.isFinite(tid)) return new Set()
  const galler = (rad: { valid_from: string | null; valid_to: string | null }) =>
    (rad.valid_from === null || Date.parse(rad.valid_from) <= tid) && (rad.valid_to === null || tid < Date.parse(rad.valid_to))
  const aktorer = await klient.from('platform_actor_identifiers').select('actor_id,valid_from,valid_to')
    .in('identifier_type', ['EdielId', 'ediel_id', 'edielid']).eq('identifier_value', avsandare).eq('is_verified', true)
  if (aktorer.error) throw aktorer.error
  const ids = [...new Set(((aktorer.data ?? []) as { actor_id: string; valid_from: string | null; valid_to: string | null }[])
    .filter(galler).map((rad) => rad.actor_id))]
  if (ids.length !== 1) return new Set()
  const avtal = await klient.from('tenant_bilateral_agreements').select('terms,valid_from,valid_to')
    .eq('company_id', message.company_id).eq('environment', message.environment)
    .eq('capability_code', utiltsBilateralKapabilitet('S05')).eq('is_enabled', true).eq('counterparty_actor_id', ids[0])
  if (avtal.error) throw avtal.error
  return new Set(((avtal.data ?? []) as { terms: { productCodes?: unknown } | null; valid_from: string | null; valid_to: string | null }[])
    .filter(galler).flatMap((rad) => Array.isArray(rad.terms?.productCodes)
      ? rad.terms.productCodes.filter((kod): kod is string => typeof kod === 'string') : []))
}
