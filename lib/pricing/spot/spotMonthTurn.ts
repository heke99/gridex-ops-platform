import { setTimeout as pause } from 'node:timers/promises'
import { supabaseService } from '@/lib/supabase/service'
import type { PriceArea } from '@/lib/pricing/types'
import { refreshSpotPriceMonth } from '@/lib/pricing/spot/spotPriceImporter'

const PROVIDER = 'elprisetjustnu'
// Samma gräns som databasen har innan ett avbrutet importjobb får tas över.
const ABANDONED_AFTER_MS = 15 * 60_000
const WAIT_MS = 1_000
const MAX_WAITS = 60

/** Väntetiden delas av alla elområden i samma anrop. */
export type SpotMonthWait = { left: number }
export const newSpotMonthWait = (): SpotMonthWait => ({ left: MAX_WAITS })

/** Körningen gäller hela månaden. Dygnsjobbet täcker även importer som inte har en månadskörning. */
async function anotherImportIsActive(priceArea: PriceArea, billingMonth: string): Promise<boolean> {
  const since = new Date(Date.now() - ABANDONED_AFTER_MS).toISOString()
  const [year, month] = billingMonth.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const [runs, jobs] = await Promise.all([
    supabaseService.from('spot_price_import_runs').select('price_areas')
      .eq('source', PROVIDER).eq('billing_month', billingMonth).eq('status', 'running').gt('started_at', since),
    supabaseService.from('spot_price_import_jobs').select('id')
      .eq('provider', PROVIDER).eq('price_area', priceArea).eq('status', 'running').gt('started_at', since)
      .gte('calendar_date', `${billingMonth}-01`).lte('calendar_date', `${billingMonth}-${lastDay}`).limit(1),
  ])
  if (runs.error) throw runs.error
  if (jobs.error) throw jobs.error
  return (jobs.data ?? []).length > 0 || (runs.data ?? []).some((run) => run.price_areas.includes(priceArea))
}

/**
 * En samtidig körning kan hålla de dygn som saknas. Vänta begränsad tid och räkna sedan om månaden från
 * sparade priser. 'busy' betyder att den andra körningen fortfarande arbetar. 'ready' betyder att ingen
 * annan arbetar, så låsningen visar om priser verkligen saknas.
 */
export async function awaitSpotMonthTurn(priceArea: PriceArea, billingMonth: string, wait: SpotMonthWait): Promise<'ready' | 'busy'> {
  // Högst 60 kontroller för hela anropet, en per sekund.
  // query-loop-budget: bounded-wait max=60
  while (await anotherImportIsActive(priceArea, billingMonth)) {
    if (wait.left <= 0) return 'busy'
    wait.left -= 1
    await pause(WAIT_MS)
  }
  await refreshSpotPriceMonth(priceArea, billingMonth)
  return 'ready'
}
