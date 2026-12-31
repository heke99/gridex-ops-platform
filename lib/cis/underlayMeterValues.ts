import type { BillingUnderlayRow, MeteringValueRow } from '@/lib/cis/types'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

const PAGE = 1000
const GROUP = 50
// Det exportkontrollen läser. Källans hela meddelande behövs inte.
const COLUMNS = 'id,company_id,customer_id,metering_point_id,source_request_id,quality_code,read_at,period_start,period_end,is_current,previous_value_id,revision_number,value_status,created_at'

/** Mätvärdena för just de här underlagen och månaden, så att andra kunders volym inte kan tränga undan dem. */
export async function loadUnderlayMeterValues(input: {
  companyId: string
  billingMonth: string
  underlays: BillingUnderlayRow[]
}): Promise<MeteringValueRow[]> {
  const { start, end } = stockholmMonthBounds(input.billingMonth)
  // Samma val av tidpunkt som exportkontrollen: periodens start, annars dess slut, annars avläsningen.
  const inMonth = [
    `and(period_start.gte.${start},period_start.lt.${end})`,
    `and(period_start.is.null,period_end.gt.${start},period_end.lte.${end})`,
    `and(period_start.is.null,period_end.is.null,read_at.gte.${start},read_at.lt.${end})`,
  ].join(',')
  const requests = new Set<string>(), points = new Set<string>(), customers = new Set<string>()
  for (const row of input.underlays) {
    // Ett svar från nätägaren har egna, bundna perioder och söks på sitt ärende.
    if (row.source_system === 'ediel_utilts' && row.source_request_id) requests.add(row.source_request_id)
    if (row.metering_point_id) points.add(row.metering_point_id)
    else if (row.customer_id) customers.add(row.customer_id)
  }
  const found = new Map<string, MeteringValueRow>()
  for (const [column, ids, scoped] of [['source_request_id', requests, false], ['metering_point_id', points, true], ['customer_id', customers, true]] as const) {
    const all = [...ids]
    for (let index = 0; index < all.length; index += GROUP) {
      let after: string | null = null
      for (;;) {
        let query = supabaseService.from('metering_values_list_readable_v1').select(COLUMNS)
          .eq('company_id', input.companyId).in(column, all.slice(index, index + GROUP))
        if (scoped) query = query.or(inMonth)
        if (after) query = query.gt('id', after)
        const { data, error } = await query.order('id', { ascending: true }).limit(PAGE)
        if (error) throw error
        const rows = (data ?? []) as unknown as MeteringValueRow[]
        for (const row of rows) found.set(row.id, row)
        // En lägre servergräns kan korta sidan. Därför slutar läsningen först när inget nytt kommer.
        const last = rows.at(-1)?.id
        if (!last || last === after) break
        after = last
      }
    }
  }
  return [...found.values()]
}
