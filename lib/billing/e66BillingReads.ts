import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { instantMicros } from './underlayIntervals'

type Meter = { id: string; normalizedId: string; point: string; periodStart: string; periodEnd: string }
type Row = Record<string, unknown>
type Match = { period: Row; contract: Row }

// One group, one guarded writer. A missing, ambiguous or partial match uses the ordinary
// per-value queries, including their diagnostics, planned endings and replacement handling.
async function commonMatch(company: string, meters: readonly Meter[]): Promise<Match | undefined> {
  const point = meters[0].point
  const ids = new Map(meters.map(m => [m.id, m.normalizedId]))
  if (ids.size !== meters.length || meters.some(m => m.point !== point)) return
  const current = await tenantSelect(company, 'normalized_metering_values', 'id,source_metering_value_id', { count: 'exact' })
    .in('source_metering_value_id', [...ids.keys()]).eq('revision_status', 'current').limit(ids.size + 1)
  if (current.error) throw current.error
  if (current.count !== ids.size || current.data?.length !== ids.size) return
  for (const row of current.data as unknown as { id: string; source_metering_value_id: string }[]) {
    if (ids.get(row.source_metering_value_id) !== row.id || !ids.delete(row.source_metering_value_id)) return
  }

  // Fetch a superset for every interval. Only one candidate in the entire set
  // can be shared, and only if it covers every interval at microsecond precision.
  const lastStartDay = meters.map(m => stockholmDateForInstant(m.periodStart)).sort().at(-1)!
  const firstEndDay = meters.map(m => new Date(Date.parse(m.periodEnd) - 1 + 3600000).toISOString().slice(0, 10)).sort()[0]
  const periods = await tenantSelect(company, 'customer_supply_periods', '*', { count: 'exact' })
    .eq('metering_point_id', point)
    .in('status', ['active', 'confirmed_by_grid_owner', 'ending', 'ended'])
    .lte('start_date', lastStartDay).or(`end_date.is.null,end_date.gte.${firstEndDay}`).limit(2)
  if (periods.error) throw periods.error
  if (periods.count !== 1 || periods.data?.length !== 1) return
  const period = periods.data[0] as unknown as Row
  if (period.company_id !== company || period.metering_point_id !== point ||
      typeof period.customer_id !== 'string' || typeof period.contract_id !== 'string' ||
      typeof period.market_start_at !== 'string' || typeof period.start_date !== 'string' ||
      (period.status === 'ending' && (!period.market_end_at || !period.source_end_message_id || !period.end_date))) return
  const from = instantMicros(period.market_start_at)
  const to = typeof period.market_end_at === 'string' ? instantMicros(period.market_end_at) : null
  if (from === null || (period.market_end_at !== null && to === null)) return
  for (const { periodStart, periodEnd } of meters) {
    const start = instantMicros(periodStart), end = instantMicros(periodEnd)
    if (start === null || end === null || start < from || (to !== null && end > to) ||
        period.start_date > stockholmDateForInstant(periodStart)) return
    const last = Date.parse(periodEnd) - 1
    if (period.end_date !== null && (typeof period.end_date !== 'string' ||
        period.end_date < stockholmDateForInstant(new Date(last)) ||
        period.end_date < new Date(last + 3600000).toISOString().slice(0, 10))) return
  }
  const contracts = await tenantSelect(company, 'customer_contracts')
    .eq('id', period.contract_id).eq('customer_id', period.customer_id).eq('metering_point_id', point).limit(2)
  if (contracts.error) throw contracts.error
  if (contracts.data?.length !== 1) return
  return { period, contract: contracts.data[0] as unknown as Row }
}

export function e66BillingReads(company: string, meters: readonly Meter[]) {
  let shared: Promise<Match | undefined> | undefined
  return async (companyId: string, id: string, point: string, start: string, end: string) => {
    if (companyId !== company || meters.length < 2) return
    const meter = meters.find(m => m.id === id && m.point === point && m.periodStart === start && m.periodEnd === end)
    if (!meter) return
    const match = await (shared ??= commonMatch(company, meters))
    return match && { ...match, normalizedId: meter.normalizedId }
  }
}
