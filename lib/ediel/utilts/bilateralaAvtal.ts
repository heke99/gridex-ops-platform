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
import { parseSourceReceiptInstant } from './receivedSourceInventory'
import { startaAvtalslasning, type BilateraltMeddelande } from '@/lib/ediel/utilts/bilateralaAvtalCache'

type Meddelande = BilateraltMeddelande & {
  readonly created_at?: string | null
}

type Klient = Pick<typeof supabaseService, 'from'>

export const utiltsBilateralKapabilitet = (kod: string) => `utilts_${kod.trim().toLowerCase()}`

/** Läser om bolaget har en gällande bilateral överenskommelse med avsändaren för meddelandetypen. */
export async function forhamtaUtiltsBilateraltAvtal(message: Meddelande, klient: Klient = supabaseService): Promise<boolean | null> {
  const registrera = startaAvtalslasning(message)
  const kod = String(message.message_code ?? '').trim().toUpperCase()
  const avsandare = String(message.sender_ediel_id ?? '').trim()
  if (!message.company_id || !message.environment || !kod || !avsandare) return null
  const tid = parseSourceReceiptInstant(message.message_received_at)
  if (!message.id || tid === null) return null
  const aktorer = await klient.from('platform_actor_identifiers').select('actor_id')
    .in('identifier_type', ['EdielId', 'ediel_id', 'edielid']).eq('identifier_value', avsandare).eq('is_verified', true)
  if (aktorer.error) throw aktorer.error
  const ids = [...new Set(((aktorer.data ?? []) as { actor_id: string }[]).map((rad) => rad.actor_id))]
  // A verified identifier shared by distinct actors cannot identify the contracting party.
  if (ids.length > 1 || ids.some(id => typeof id !== 'string' || !id.trim())) return null
  let finns = false
  if (ids.length) {
    const avtal = await klient.from('tenant_bilateral_agreements').select('valid_from,valid_to')
      .eq('company_id', message.company_id).eq('environment', message.environment)
      .eq('capability_code', utiltsBilateralKapabilitet(kod)).eq('is_enabled', true).in('counterparty_actor_id', ids)
    if (avtal.error) throw avtal.error
    finns = ((avtal.data ?? []) as { valid_from: string; valid_to: string | null }[])
      .some((rad) => {
        const start = parseSourceReceiptInstant(rad.valid_from)
        const slut = parseSourceReceiptInstant(rad.valid_to)
        return start !== null && start <= tid && (rad.valid_to === null || (slut !== null && tid < slut))
      })
  }
  return registrera(finns)
}
