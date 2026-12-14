import 'server-only'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

export type ForecastProgress = {
  forecastRunId: string
  lastConfirmedPhase: 'run_created' | 'items_persisted' | 'forecast_completed'
  persistedItems?: number
}

// An acknowledged run can be completed even when the subsequent metrics build failed.
// Read only that run after errors. Its state never proves the entire step succeeded.
export async function confirmedForecastProgress(companyId: string, forecastRunId: string): Promise<ForecastProgress> {
  const created: ForecastProgress = { forecastRunId, lastConfirmedPhase: 'run_created' }
  try {
    const { data, error } = await tenantSelect(companyId, 'forecast_runs', 'id,status,forecast_run_items(count)')
      .eq('id', forecastRunId)
      .eq('forecast_run_items.company_id', companyId)
      .maybeSingle<{ id: string; status: string; forecast_run_items: { count: number }[] }>()
    if (error || data?.id !== forecastRunId) return created
    const count = data.forecast_run_items?.[0]?.count
    const persistedItems = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined
    return {
      forecastRunId,
      persistedItems,
      lastConfirmedPhase: data.status === 'completed' ? 'forecast_completed' : persistedItems ? 'items_persisted' : 'run_created',
    }
  } catch {
    return created
  }
}
