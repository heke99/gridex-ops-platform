import type { Tables } from '@/supabase/database.types'
import { stockholmDateForInstant, stockholmMonthBounds } from '@/lib/time/stockholm'
import { evaluateMeteringResolutionRequirement, type MeteringResolutionRequirement } from '@/lib/metering/contractMeteringResolution'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { contractCoversSegment, lastIncludedBillingDate } from './underlayContractCoverage'
import { loadBillingCivilMonthAuthority } from './civilMonthAuthority'
import { loadSupplyPeriods } from './underlayEngine'
import { addDays, edielNormalTimeMonth, instantMicros, ongoingReceivedSupplyStart, segmentBounds, text, object, type JsonRecord } from './underlayIntervals'

type Contract = Pick<Tables<'customer_contracts'>,
  'id' | 'customer_id' | 'metering_point_id' | 'contract_type' | 'price_snapshot' | 'contract_price_snapshot_id' |
  'status' | 'energy_direction' | 'actual_start_date' | 'actual_start_at' | 'confirmed_start_date' | 'confirmed_start_at' |
  'grid_owner_confirmed_start_at' | 'ediel_confirmed_start_at' | 'ends_at'>
type Price = Pick<Tables<'contract_price_snapshots'>, 'id' | 'customer_id' | 'contract_id' | 'snapshot_json' | 'valid_from' | 'valid_to'>

type Point = {
  id: string
  customer_id: string | null
  product_direction: string | null
  measurement_type: string | null
  reading_frequency?: string | null
}
type Window = { start: string; end: string }
type Check = { expectedPeriod: Window; requirement: MeteringResolutionRequirement }
type Candidate = { period: JsonRecord; window: Window; point: Point }

async function bindContracts(companyId: string, batch: Candidate[], result: Map<string, Check | null>) {
  const contracts = await tenantSelect(companyId, 'customer_contracts',
    'id,customer_id,metering_point_id,contract_type,price_snapshot,contract_price_snapshot_id,status,energy_direction,' +
    'actual_start_date,actual_start_at,confirmed_start_date,confirmed_start_at,grid_owner_confirmed_start_at,ediel_confirmed_start_at,ends_at')
    .in('status', ['active', 'signed'])
    .in('id', batch.map(item => String(item.period.contract_id)))
  if (contracts.error) throw contracts.error
  const rows = contracts.data as Contract[] | null ?? []
  const ids = rows.flatMap(row => row.contract_price_snapshot_id ? [row.contract_price_snapshot_id] : [])
  if (!ids.length) return
  const snapshots = await tenantSelect(companyId, 'contract_price_snapshots',
    'id,customer_id,contract_id,snapshot_json,valid_from,valid_to').in('id', ids)
  if (snapshots.error) throw snapshots.error

  for (const { period, point, window } of batch) {
    const contract = rows.find(row => row.id === period.contract_id)
    if (!contract || contract.customer_id !== point.customer_id || contract.metering_point_id !== point.id) continue
    if (contract.energy_direction !== 'consumption' || !contractCoversSegment(contract, window.start, window.end)) continue
    const snapshot = (snapshots.data as Price[] | null)?.find(row => row.id === contract.contract_price_snapshot_id)
    const start = stockholmDateForInstant(window.start)
    if (!snapshot || snapshot.contract_id !== contract.id || snapshot.customer_id !== point.customer_id ||
        !snapshot.valid_from || snapshot.valid_from > start || (snapshot.valid_to && snapshot.valid_to < lastIncludedBillingDate(window.end))) continue
    const locked = object(snapshot.snapshot_json)
    const interval = text(locked.interval_resolution) ?? text(object(locked.pricing).interval_resolution)
    const requirement = evaluateMeteringResolutionRequirement({
      meteringPointId: point.id, readingFrequency: point.reading_frequency,
      contract: {
        id: contract.id, contract_type: text(locked.contract_type) ?? contract.contract_type,
        price_snapshot: interval || text(locked.contract_type) ? locked : contract.price_snapshot,
      },
    })
    result.set(point.id, { expectedPeriod: window, requirement })
  }
}

// Undefined keeps the existing monthly check. Null requires review. Only a
// single confirmed consumption switch may narrow the checked period.
export async function internalMeteringWindows(companyId: string, month: string, points: Point[]) {
  const result = new Map<string, Check | null>()
  const consumers = new Map(points.filter(p => p.measurement_type === 'consumption' &&
    (p.product_direction === null || p.product_direction === 'consumption')).map(p => [p.id, p]))
  if (!consumers.size) return result
  const civil = stockholmMonthBounds(month)
  const normal = edielNormalTimeMonth(month)
  const lastDay = addDays(civil.endDateExclusive, -1)
  const periods = (await loadSupplyPeriods(companyId, civil.start.slice(0, 10), lastDay))
    .filter(row => consumers.has(String(row.metering_point_id)))
  const received = periods.filter(p => ongoingReceivedSupplyStart(p) !== null)
  const switches = new Set(received.filter(p => p.source_process === 'supplier_switch_confirmation')
    .map(p => String(p.metering_point_id)))
  if (!switches.size) return result
  const civilIds = civil.start === normal.start && civil.end === normal.end ? new Set<string>()
    : await loadBillingCivilMonthAuthority(companyId, month, received.filter(row => switches.has(String(row.metering_point_id))))
  const candidates = new Map<string, Candidate[]>()
  for (const period of periods) {
    const id = String(period.metering_point_id)
    if (!switches.has(id)) continue
    const { start, end, missingMarketEnd } = segmentBounds(period, civil.start, civil.end,
      civilIds.has(String(period.id)) ? civil : normal)
    const from = instantMicros(start), to = instantMicros(end)
    if (from === null || to === null || period.company_id !== companyId) {
      result.set(id, null)
      continue
    }
    if (to <= from) continue
    if (missingMarketEnd) {
      result.set(id, null)
      continue
    }
    const list = candidates.get(id) ?? []
    list.push({ period, window: { start, end }, point: consumers.get(id)! })
    candidates.set(id, list)
  }

  const qualified: Candidate[] = []
  for (const [id, list] of candidates) {
    if (result.has(id)) continue
    const { period, point } = list[0]
    if (!list.some(item => item.period.source_process === 'supplier_switch_confirmation'
        && ongoingReceivedSupplyStart(item.period) !== null)) continue
    result.set(id, null)
    if (list.length !== 1 || !point.customer_id || point.customer_id !== period.customer_id ||
        !text(period.contract_id) || (period.customer_contract_id && period.customer_contract_id !== period.contract_id)) continue
    qualified.push(list[0])
  }
  for (let offset = 0; offset < qualified.length; offset += 100) {
    await bindContracts(companyId, qualified.slice(offset, offset + 100), result)
  }
  return result
}
