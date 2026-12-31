import type { Tables } from '@/supabase/database.types'
import { stockholmMonthBounds } from '@/lib/time/stockholm'
import { evaluateMeteringResolutionRequirement, type MeteringResolutionRequirement } from '@/lib/metering/contractMeteringResolution'
import { readByIds } from '@/lib/db/completeRead'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { loadBillingCivilMonthAuthority } from './civilMonthAuthority'
import { loadSupplyPeriods } from './underlayEngine'
import { addDays, edielNormalTimeMonth, instantMicros, ongoingReceivedSupplyStart, plannedMarketWindow, segmentBounds, text, object, type JsonRecord } from './underlayIntervals'

type Point = { id: string; customer_id: string | null; product_direction: string | null; measurement_type: string | null; reading_frequency?: string | null }
type Delivery = { customerId: string; expectedPeriod: { start: string; end: string }; requirement?: MeteringResolutionRequirement }
type Contract = Pick<Tables<'customer_contracts'>, 'id' | 'customer_id' | 'metering_point_id' | 'contract_type' | 'price_snapshot' | 'contract_price_snapshot_id'>
type Price = Pick<Tables<'contract_price_snapshots'>, 'id' | 'customer_id' | 'contract_id' | 'snapshot_json'>

const exactInstant = (value: unknown) => {
  const raw = text(value)
  return raw !== null && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) && instantMicros(raw) !== null
}

/** Leveransens eget avtal avgör upplösningen, även när det började i månaden eller har upphört. Annars gäller den vanliga läsningen. */
async function bindDeliveryContracts(companyId: string, points: Map<string, Point>, deliveries: { period: JsonRecord; delivery: Delivery }[]) {
  const ids = deliveries.flatMap(({ period }) => text(period.contract_id) ?? [])
  if (!ids.length) return
  const contracts = await readByIds<Contract>(ids, (chunk, from, to) => tenantSelect(companyId, 'customer_contracts',
    'id,customer_id,metering_point_id,contract_type,price_snapshot,contract_price_snapshot_id')
    .in('status', ['active', 'signed', 'terminated']).in('id', chunk).order('id').range(from, to))
  const prices = await readByIds<Price>(contracts.flatMap(row => row.contract_price_snapshot_id ?? []), (chunk, from, to) =>
    tenantSelect(companyId, 'contract_price_snapshots', 'id,customer_id,contract_id,snapshot_json').in('id', chunk).order('id').range(from, to))
  const contractById = new Map(contracts.map(row => [row.id, row]))
  const priceById = new Map(prices.map(row => [row.id, row]))
  for (const { period, delivery } of deliveries) {
    const point = points.get(String(period.metering_point_id))!
    const contract = contractById.get(String(period.contract_id))
    if (!contract || contract.customer_id !== delivery.customerId || contract.metering_point_id !== point.id) continue
    const price = contract.contract_price_snapshot_id ? priceById.get(contract.contract_price_snapshot_id) : null
    if (price === undefined || (price && (price.contract_id !== contract.id || price.customer_id !== contract.customer_id))) continue
    const locked = object(price?.snapshot_json)
    const interval = text(locked.interval_resolution) ?? text(object(locked.pricing).interval_resolution)
    delivery.requirement = evaluateMeteringResolutionRequirement({
      meteringPointId: point.id, readingFrequency: point.reading_frequency,
      contract: { id: contract.id, contract_type: text(locked.contract_type) ?? contract.contract_type,
        price_snapshot: interval || text(locked.contract_type) ? locked : contract.price_snapshot },
    })
  }
}

function exactChangeAtMonthEnd(periods: JsonRecord[], nextDay: JsonRecord[], point: Point, companyId: string,
  civil: ReturnType<typeof stockholmMonthBounds>, normal: ReturnType<typeof edielNormalTimeMonth>, civilIds: Set<string>) {
  const [next] = nextDay
  if (nextDay.length !== 1 || next.company_id !== companyId || next.customer_id !== point.customer_id
    || ongoingReceivedSupplyStart(next) === null) return null
  const change = instantMicros(String(next.market_start_at))
  const previous = periods.filter(period => (period.status === 'ended' || period.status === 'ending')
    && instantMicros(String(period.market_end_at)) === change)
  if (previous.length !== 1) return null
  const [period] = previous
  const lastDay = addDays(civil.endDateExclusive, -1)
  if ([period.end_date, period.actual_end_date].some(date => text(date) && String(date) < lastDay)) return null

  // Samma stöd för normaltid som i marknadens täckningskontroll (680300).
  // När klockorna sammanfaller den 1 mars räcker inte starttiden ensam.
  const day = text(period.actual_start_date) ?? text(period.start_date)
  const market = day && day <= civil.startDate
    && instantMicros(String(period.market_start_at)) === instantMicros(day + 'T00:00:00+01:00')
    && ((day === civil.startDate && normal.start !== civil.start)
      || (period.source === 'ediel_qualified_source' && text(period.source_message_id)))
  const frame = market && !civilIds.has(String(period.id)) ? normal : civil
  return change === instantMicros(frame.end) ? { period, frame } : null
}

/**
 * Leveransperioderna inom månaden för bolag med fakturafil, med samma gränser som fakturaunderlaget.
 * En mätpunkt kan byta kund under månaden och har då en period för varje kund. Punkten saknas i svaret
 * när något start eller slut inte är säkert känt, eller när perioderna överlappar. Då kontrolleras hela månaden.
 */
export async function deliveryMeteringPeriods(companyId: string, month: string, points: Point[]): Promise<Map<string, Delivery[]>> {
  const result = new Map<string, Delivery[]>()
  const consumers = new Map(points.filter(point => point.customer_id
    && (point.product_direction ?? point.measurement_type ?? 'consumption') === 'consumption').map(point => [point.id, point]))
  if (!consumers.size) return result
  const civil = stockholmMonthBounds(month)
  const normal = edielNormalTimeMonth(month)
  const byPoint = new Map<string, JsonRecord[]>()
  // Första dagen efter månaden får styrka ett kundbyte, aldrig lägga timmar på den nya kunden.
  const nextDay = new Map<string, JsonRecord[]>()
  for (const period of await loadSupplyPeriods(companyId, civil.start.slice(0, 10), civil.endDateExclusive)) {
    const id = String(period.metering_point_id)
    if (!consumers.has(id)) continue
    const target = period.start_date === civil.endDateExclusive ? nextDay : byPoint
    target.set(id, [...target.get(id) ?? [], period])
  }
  const certain = [...byPoint].filter(([id, periods]) =>
    (nextDay.has(id) || periods.some(period => period.customer_id === consumers.get(id)!.customer_id))
    && periods.every(period => period.company_id === companyId && text(period.customer_id) !== null && exactInstant(period.market_start_at)
      && (ongoingReceivedSupplyStart(period) !== null || plannedMarketWindow(period) !== null
        || ((period.status === 'ended' || period.status === 'ending') && exactInstant(period.market_end_at)))))
  const received = certain.flatMap(([id, periods]) => periods.filter(period => ongoingReceivedSupplyStart(period) !== null
    || (nextDay.has(id) && (period.status === 'ended' || period.status === 'ending')
      && period.source === 'ediel_qualified_source' && text(period.source_message_id))))
  const civilIds = !received.length || (civil.start === normal.start && civil.end === normal.end) ? new Set<string>()
    : await loadBillingCivilMonthAuthority(companyId, month, received)
  const bound: { period: JsonRecord; delivery: Delivery }[] = []
  for (const [id, periods] of certain) {
    const point = consumers.get(id)!
    const current = periods.some(period => period.customer_id === point.customer_id)
    const change = current ? null : exactChangeAtMonthEnd(periods, nextDay.get(id) ?? [], point, companyId, civil, normal, civilIds)
    if (!current && !change) continue
    const rows = periods.map(period => {
      const frame = change?.period === period ? change.frame : civil
      const segment = segmentBounds(period, frame.start, frame.end, civilIds.has(String(period.id)) ? civil : normal)
      const { start, missingMarketEnd } = segment
      // Vid styrkt byte är slutet exakt. Ett inkluderande datum vid civil midnatt
      // skulle annars kapa sista timmen av ett marknadsdygn under sommartid.
      const end = change?.period === period ? frame.end : segment.end
      const delivery: Delivery = { customerId: String(period.customer_id), expectedPeriod: { start, end } }
      return { period, delivery, missingMarketEnd, from: instantMicros(start), to: instantMicros(end) }
    })
    if (rows.some(row => row.missingMarketEnd || row.from === null || row.to === null)) continue
    // En leverans som slutade före månaden eller börjar efter den har inga timmar här.
    const inside = rows.filter(row => row.to! > row.from!).sort((a, b) => a.from! < b.from! ? -1 : a.from! > b.from! ? 1 : 0)
    if (!inside.length || inside.some((row, index) => index > 0 && row.from! < inside[index - 1].to!)) continue
    result.set(id, inside.map(row => row.delivery))
    bound.push(...inside)
  }
  await bindDeliveryContracts(companyId, consumers, bound)
  return result
}
