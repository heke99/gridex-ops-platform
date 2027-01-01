import { supabaseService } from '@/lib/supabase/service'
import { edielMeteringPointId } from '@/lib/metering/edielMeteringPointId'

/** Fyller bara ett tomt fält på bolagets egen mätpunkt. Ett sparat värde rörs aldrig. */
export async function fillEdielMeteringPointId(input: {
  companyId: string
  meteringPointId: string | null | undefined
  meterPointId: string | null | undefined
  facilityId?: string | null
}): Promise<void> {
  const value = edielMeteringPointId(input.meterPointId, input.facilityId)
  if (!value || !input.meteringPointId) return
  const { error } = await supabaseService.from('metering_points').update({ ediel_metering_point_id: value })
    .eq('id', input.meteringPointId).eq('company_id', input.companyId).is('ediel_metering_point_id', null)
  if (error) throw error
}
