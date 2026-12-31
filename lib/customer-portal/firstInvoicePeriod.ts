import 'server-only'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmDateForInstant, strictIsoDate } from '@/lib/time/stockholm'

const longDate = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** Marknadens stopptid är exklusiv. En exakt midnatt hör till nästa dygn. */
function supplyDay(instant: unknown, date: unknown, isEnd = false) {
  if (instant == null) return strictIsoDate(date)
  if (typeof instant !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(instant)) throw new Error('market_time_invalid')
  const millis = Date.parse(instant)
  const fraction = instant.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/i)?.[1] ?? ''
  const exactMillisecond = !/[1-9]/.test(fraction.slice(3))
  // Exakt 23 UTC är marknadens midnatt även när Stockholm har sommartid.
  if (isEnd && exactMillisecond && millis % 86_400_000 === 23 * 3_600_000) {
    return new Date(millis).toISOString().slice(0, 10)
  }
  return stockholmDateForInstant(new Date(isEnd && exactMillisecond ? millis - 1 : millis))
}

/** Första leveransmånaden i portalen. En kortare leverans visas bara fram till sista leveransdagen. */
export async function readPortalFirstInvoicePeriod(
  companyId: string | null,
  customerIds: readonly string[],
): Promise<{ start: string; end: string } | null> {
  if (!companyId || customerIds.length === 0) return null
  const { data, error } = await supabaseService
    .from('customer_supply_periods')
    .select('start_date,end_date,actual_start_date,actual_end_date,market_start_at,market_end_at,status,company_id,customer_id')
    .eq('company_id', companyId)
    .in('customer_id', [...customerIds])
    .in('status', ['active', 'confirmed_by_grid_owner', 'ending'])
    .order('start_date', { ascending: true })
    .limit(1)
  if (error || !Array.isArray(data)) return null
  const row = data[0] as Record<string, unknown> | undefined
  if (!row || row.company_id !== companyId || !customerIds.includes(String(row.customer_id))) return null
  try {
    const start = supplyDay(row.market_start_at, row.actual_start_date ?? row.start_date)
    const [year, month] = start.split('-').map(Number)
    const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
    const end = supplyDay(row.market_end_at, row.actual_end_date ?? row.end_date ?? monthEnd, true)
    if (end < start) return null
    return {
      start: longDate.format(new Date(start)),
      end: longDate.format(new Date(end < monthEnd ? end : monthEnd)),
    }
  } catch {
    return null
  }
}
