import { supabaseService } from '@/lib/supabase/service'
import type { PriceArea } from '@/lib/pricing/types'
import { refreshSpotPriceMonth } from '@/lib/pricing/spot/spotPriceImporter'

const PROVIDER = 'elprisetjustnu'

export type LockedSpotSettlement = {
  id: string
  source: string
  price_area: PriceArea
  billing_month: string
  status: 'locked'
  average_sek_per_kwh: number
  verified_at: string
  locked_at: string
  source_checksum: string | null
}

/**
 * Final settlement locking is deliberately separate from import and preview.
 * The database RPC verifies complete coverage and is the only supported path
 * from verified evidence to immutable locked billing evidence.
 *
 * Förkontrollen bygger upp en saknad månad och ger importfel till jobbet. Databasen räknar
 * därefter om underlaget under skrivspärr när den låser. En redan låst månad ändras aldrig.
 */
export async function lockSpotSettlementMonth(input: {
  provider?: string
  priceArea: PriceArea
  billingMonth: string
  actorUserId?: string | null
  reason?: string | null
}): Promise<LockedSpotSettlement> {
  if (!/^\d{4}-\d{2}$/.test(input.billingMonth)) {
    throw new Error('billing_month måste anges som YYYY-MM.')
  }
  const provider = input.provider ?? PROVIDER
  if (provider === PROVIDER) {
    const month = await refreshSpotPriceMonth(input.priceArea, input.billingMonth)
    if (month.status !== 'verified' && month.status !== 'locked') {
      throw month.imported === 0
        ? Object.assign(new Error('market_price_unavailable'), { code: 'P0002' })
        : Object.assign(new Error('market_price_incomplete'), { code: '23514' })
    }
  }
  const { data, error } = await supabaseService.rpc('gridex_lock_spot_price_month', {
    p_provider: provider,
    p_price_area: input.priceArea,
    p_billing_month: input.billingMonth,
    p_actor_user_id: input.actorUserId ?? null,
    p_reason: input.reason ?? null,
  })
  if (error) throw error
  const row = data as Record<string, unknown> | null
  if (!row || row.status !== 'locked') throw new Error('Spotprisperioden kunde inte låsas.')
  return {
    id: String(row.id),
    source: String(row.source),
    price_area: String(row.price_area) as PriceArea,
    billing_month: String(row.billing_month),
    status: 'locked',
    average_sek_per_kwh: Number(row.average_sek_per_kwh),
    verified_at: String(row.verified_at),
    locked_at: String(row.locked_at),
    source_checksum: typeof row.source_checksum === 'string' ? row.source_checksum : null,
  }
}
