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
type Check = { supplyPeriodId: string | null; contractId: string; expectedPeriod: Window; requirement: MeteringResolutionRequirement }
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
    result.set(point.id, { supplyPeriodId: text(period.id), contractId: contract.id, expectedPeriod: window, requirement })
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

// Kundkortets mätpunkt kan fortfarande vara ett utkast efter en bekräftad
// leveransstart. Ett historikärende täcker inte månadens faktureringsspärr.
// Läs bara spärrade underlag från denna körning. Ändra aldrig punktens status.
export async function reviewDraftPointGaps(companyId: string, month: string, actorUserId: string, ids: string[]) {
  const [year, number] = month.split('-').map(Number)
  const { createCustomerDataTask } = await import('@/lib/customers/dataTasks')
  const seen = new Set<string>()
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100)
    const result = await tenantSelect(companyId, 'billing_underlays',
      'id,company_id,customer_id,site_id,customer_site_id,metering_point_id,supply_period_id,contract_id,customer_contract_id,missing_values_count')
      .in('id', batch).eq('underlay_year', year).eq('underlay_month', number)
      .eq('energy_direction', 'consumption').eq('status', 'pending').eq('readiness_status', 'blocked')
      .eq('source_system', 'normalized_metering_values').gt('missing_values_count', 0)
    if (result.error) throw result.error
    const gaps = (result.data ?? []) as JsonRecord[]
    if (!gaps.length) continue
    const pointIds = [...new Set(gaps.flatMap(row => text(row.metering_point_id) ? [String(row.metering_point_id)] : []))]
    if (!pointIds.length) continue
    const listed = await tenantSelect(companyId, 'metering_points',
      'id,company_id,customer_id,site_id,customer_site_id,grid_owner_id,status,measurement_type,product_direction,reading_frequency')
      .in('id', pointIds).eq('status', 'draft')
    if (listed.error) throw listed.error
    const points = (listed.data ?? []) as (Point & { company_id: string; site_id: string; customer_site_id: string | null; grid_owner_id: string | null })[]
    const siteIds = [...new Set(points.map(point => point.customer_site_id ?? point.site_id).filter(Boolean))]
    if (!siteIds.length) continue
    const sites = await tenantSelect(companyId, 'customer_sites', 'id,company_id,customer_id,grid_owner_id').in('id', siteIds)
    if (sites.error) throw sites.error
    const byId = new Map(((sites.data ?? []) as JsonRecord[]).map(row => [row.id, row]))
    const windows = await internalMeteringWindows(companyId, month, points)
    for (const point of points) {
      const window = windows.get(point.id)
      const site = point.customer_site_id ?? point.site_id
      if (!window?.supplyPeriodId || seen.has(point.id) || point.company_id !== companyId ||
        !point.customer_id || !site || (point.site_id && site !== point.site_id) || !point.grid_owner_id) continue
      const owner = byId.get(site)
      if (!owner || owner.company_id !== companyId || owner.customer_id !== point.customer_id ||
        owner.grid_owner_id !== point.grid_owner_id) continue
      if (!gaps.some(row => row.company_id === companyId && batch.includes(String(row.id)) &&
        row.metering_point_id === point.id && row.customer_id === point.customer_id &&
        (row.customer_site_id ?? row.site_id) === site && (!row.site_id || row.site_id === site) &&
        row.supply_period_id === window.supplyPeriodId && row.contract_id === window.contractId &&
        (row.customer_contract_id === null || row.customer_contract_id === window.contractId))) continue
      await createCustomerDataTask({
        companyId, customerId: point.customer_id, customerSiteId: site, meteringPointId: point.id,
        taskType: 'invoice_review_required', priority: 'high', matchDescription: true, requirePersisted: true, onWriteError: 'stop',
        description: `Mätvärden saknas för leveransperioden för ${month}. Kontrollera mätvärden och avtal på kundkortet innan fakturering.`,
        actorUserId,
      })
      seen.add(point.id)
    }
  }
}
