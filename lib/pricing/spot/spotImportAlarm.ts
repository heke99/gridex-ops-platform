import { supabaseService } from '@/lib/supabase/service'

export type SpotImportFailure = { calendar_date: string | null; price_area: string; status: string }

/** Svarar om något fel är nytt i dag. Varje fel larmar högst en gång per svenskt dygn. */
export async function claimSpotImportAlarm(failures: SpotImportFailure[]): Promise<boolean> {
  // Samma fel kan växla mellan väntan och misslyckat under dagen. Statusen ingår därför inte.
  const keys = [...new Set(failures.map(failure => `${failure.price_area}:${failure.calendar_date ?? 'preview'}`))]
  const { data, error } = await supabaseService.rpc('gridex_claim_spot_import_alarm_v1' as never, {
    p_source: 'elprisetjustnu', p_keys: keys, p_failures: failures,
  } as never)
  if (error) throw error
  return (data as unknown) !== false
}
