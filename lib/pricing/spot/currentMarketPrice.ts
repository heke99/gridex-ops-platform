import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { loadPricingEnergyResolution } from '@/lib/energy/resolutionBinding'
import { loadMarketPriceSourcePolicies, policySupports } from '@/lib/pricing/marketPriceSources'
import { supabaseService } from '@/lib/supabase/service'

/** SEK/kWh → öre/kWh without binary float artefacts (0.29 → 29, not 28.999999999999996). */
function sekToOre(sek: number): number {
  return Math.round(sek * 100 * 1e6) / 1e6
}
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export type CurrentMarketPrice = {
  provider: string
  resolution_id: string
  price_area: 'SE1' | 'SE2' | 'SE3' | 'SE4'
  reference_type: 'current_interval'
  /** @deprecated Use selected_resolution. */
  resolution: 'hourly' | 'quarterly'
  selected_resolution: 'hourly' | 'quarterly'
  available_resolutions: Array<'hourly' | 'quarterly'>
  time_start: string
  time_end: string
  price_sek_per_kwh: number
  price_ore_per_kwh: number
  price_ex_vat_sek_per_kwh: number
  price_ex_vat_ore_per_kwh: number
  includes_vat: false
  includes_supplier_fees: false
  includes_grid_fees: false
  is_indicative: false
  is_stale: boolean
  fallback_used: false
  source_as_of: string
  next_update_at: string
}

export class CurrentMarketPriceError extends Error {
  readonly code:
    | 'current_market_price_unavailable'
    | 'market_price_stale'
    | 'price_area_mismatch'
  readonly status: number
  readonly field: string | null
  readonly details: Record<string, unknown>

  constructor(input: {
    message: string
    code: CurrentMarketPriceError['code']
    status?: number
    field?: string | null
    details?: Record<string, unknown>
  }) {
    super(input.message)
    this.name = 'CurrentMarketPriceError'
    this.code = input.code
    this.status = input.status ?? 503
    this.field = input.field ?? null
    this.details = input.details ?? {}
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberValue(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

// API-104: shared market data (interval cover and verified daily summary) is not
// tenant data. It is reused across calls, keyed by source set, price area and
// instant, for at most MARKET_DATA_TTL_MS and never past the cached interval's
// end. Tenant resolution and source policies are still read on every call.
const MARKET_DATA_TTL_MS = 30_000
const MARKET_DATA_MAX_ENTRIES = 256
type CachedMarketData = { value: unknown; fetchedAt: number; expiresAt: number }
const marketDataCache = new Map<string, CachedMarketData>()

function cachedMarketData(key: string, nowMs: number): unknown | undefined {
  const entry = marketDataCache.get(key)
  if (!entry) return undefined
  if (nowMs < entry.fetchedAt || nowMs >= entry.expiresAt) {
    marketDataCache.delete(key)
    return undefined
  }
  return entry.value
}

function storeMarketData(key: string, value: unknown, nowMs: number, notAfterMs: number) {
  const expiresAt = Math.min(nowMs + MARKET_DATA_TTL_MS, notAfterMs)
  if (!(expiresAt > nowMs)) return
  if (marketDataCache.size >= MARKET_DATA_MAX_ENTRIES) marketDataCache.clear()
  marketDataCache.set(key, { value, fetchedAt: nowMs, expiresAt })
}

/** Test hook: drops reused market data. */
export function resetCurrentMarketPriceCache() {
  marketDataCache.clear()
}

export async function loadCurrentMarketPrice(input: {
  client: IntegrationApiClient
  resolutionId: string
  assertedPriceArea?: string | null
  now?: Date
}): Promise<CurrentMarketPrice> {
  const now = input.now ?? new Date()
  const resolution = await loadPricingEnergyResolution({
    client: input.client,
    resolutionId: input.resolutionId,
    now,
  })
  const asserted = input.assertedPriceArea?.trim().toUpperCase() || null
  if (asserted && asserted !== resolution.priceArea) {
    throw new CurrentMarketPriceError({
      message: 'Inskickat price_area motsäger OPS-resolutionen.',
      code: 'price_area_mismatch',
      status: 409,
      field: 'price_area',
      details: { asserted_price_area: asserted, canonical_price_area: resolution.priceArea },
    })
  }

  const policies = (await loadMarketPriceSourcePolicies(input.client.company_id))
    .filter((policy) => policySupports({
      policy,
      priceArea: resolution.priceArea,
      resolution: 'quarterly',
    }) || policySupports({
      policy,
      priceArea: resolution.priceArea,
      resolution: 'hourly',
    }))
    .sort((left, right) => left.priority - right.priority)
  if (policies.length === 0) {
    throw new CurrentMarketPriceError({
      message: `Ingen aktiv marknadspriskälla är konfigurerad för ${resolution.priceArea}.`,
      code: 'current_market_price_unavailable',
      details: { price_area: resolution.priceArea },
    })
  }

  const nowIso = now.toISOString()
  const policyBySource = new Map(policies.map((policy) => [policy.sourceKey, policy]))
  const supportedRows = (data: unknown) => ((data ?? []) as Array<Record<string, unknown>>).filter((row) => {
    const policy = policyBySource.get(String(row.source))
    const rowResolution = text(row.resolution) === 'quarter_hour' ? 'quarterly' : 'hourly'
    return Boolean(policy && policySupports({
      policy,
      priceArea: resolution.priceArea,
      resolution: rowResolution,
    }))
  })
  const nowMs = now.getTime()
  const readIntervals = async (sources: string[]) => {
    const key = `intervals|${resolution.priceArea}|${sources.join(',')}`
    const cached = cachedMarketData(key, nowMs)
    if (cached !== undefined) return supportedRows(cached)
    // API-101: [time_start, time_end) @> now through the range index (max 20 rows).
    const { data, error } = await supabaseService.rpc('gridex_spot_price_intervals_at_v1', {
      p_sources: sources,
      p_price_area: resolution.priceArea,
      p_at: nowIso,
    })
    if (error) throw error
    const fetched = (data ?? []) as Array<Record<string, unknown>>
    const ends = fetched.map((row) => Date.parse(String(row.time_end)))
    if (fetched.length > 0 && ends.every(Number.isFinite)) storeMarketData(key, fetched, nowMs, Math.min(...ends))
    return supportedRows(fetched)
  }
  // API-100: read the highest-priority source first so lower-priority rows can
  // never push it past the row limit. A fallback makes at most one extra read.
  const [preferred, ...fallbacks] = policies.map((policy) => policy.sourceKey)
  let candidates = await readIntervals([preferred])
  if (candidates.length === 0 && fallbacks.length > 0) candidates = await readIntervals(fallbacks)

  candidates.sort((left, right) => {
    const leftPolicy = policyBySource.get(String(left.source))
    const rightPolicy = policyBySource.get(String(right.source))
    const priority = (leftPolicy?.priority ?? Number.MAX_SAFE_INTEGER) -
      (rightPolicy?.priority ?? Number.MAX_SAFE_INTEGER)
    if (priority !== 0) return priority
    const leftRank = text(left.resolution) === 'quarter_hour' ? 0 : 1
    const rightRank = text(right.resolution) === 'quarter_hour' ? 0 : 1
    return leftRank - rightRank
  })
  // available_resolutions describes the selected source only.
  const rows = candidates.filter((row) => String(row.source) === String(candidates[0]?.source))
  const selected = rows[0]
  if (!selected) {
    throw new CurrentMarketPriceError({
      message: `Aktuellt spotpris saknas för ${resolution.priceArea}.`,
      code: 'current_market_price_unavailable',
      status: 503,
      details: { price_area: resolution.priceArea, instant: nowIso },
    })
  }

  const provider = String(selected.source)
  const policy = policyBySource.get(provider)
  if (!policy) {
    throw new CurrentMarketPriceError({
      message: 'Det aktuella spotpriset kommer från en källa som inte är tillåten för tenant.',
      code: 'current_market_price_unavailable',
      status: 503,
    })
  }

  const calendarDate = stockholmDateForInstant(now)
  const summaryKey = `summary|${provider}|${resolution.priceArea}|${calendarDate}`
  const intervalEndMs = Date.parse(String(selected.time_end))
  let summary = cachedMarketData(summaryKey, nowMs) as Record<string, unknown> | null | undefined
  if (summary === undefined) {
    const { data, error: summaryError } = await supabaseService
      .from('spot_price_daily_summaries')
      .select('provider_fetched_at,verified_at,updated_at,status,source_checksum')
      .eq('source', provider)
      .eq('price_area', resolution.priceArea)
      .eq('price_date', calendarDate)
      .in('status', ['verified', 'locked'])
      .maybeSingle()
    if (summaryError) throw summaryError
    summary = (data ?? null) as Record<string, unknown> | null
    if (summary && Number.isFinite(intervalEndMs)) storeMarketData(summaryKey, summary, nowMs, intervalEndMs)
  }
  const sourceAsOf = text(summary?.provider_fetched_at) ?? text(summary?.verified_at) ?? text(summary?.updated_at)
  if (!sourceAsOf) {
    throw new CurrentMarketPriceError({
      message: 'Aktuellt spotpris saknar verifierad provider-evidens.',
      code: 'current_market_price_unavailable',
      status: 503,
      details: { provider, price_area: resolution.priceArea, calendar_date: calendarDate },
    })
  }
  const effectiveStaleAt = Date.parse(sourceAsOf) + Math.max(1, policy.maxAgeMinutes) * 60_000
  const isStale = !Number.isFinite(effectiveStaleAt) || effectiveStaleAt <= now.getTime()
  if (isStale) {
    throw new CurrentMarketPriceError({
      message: `Aktuellt spotpris för ${resolution.priceArea} är stale enligt tenantens freshness-policy.`,
      code: 'market_price_stale',
      status: 409,
      details: {
        provider,
        price_area: resolution.priceArea,
        source_as_of: sourceAsOf,
        effective_stale_at: Number.isFinite(effectiveStaleAt) ? new Date(effectiveStaleAt).toISOString() : null,
      },
    })
  }

  const price = numberValue(selected.sek_per_kwh)
  const timeStart = text(selected.time_start)
  const timeEnd = text(selected.time_end)
  if (price === null || !timeStart || !timeEnd) {
    throw new CurrentMarketPriceError({
      message: 'Aktuellt spotprisintervall är ofullständigt.',
      code: 'current_market_price_unavailable',
      status: 503,
    })
  }
  const intervalResolution = text(selected.resolution) === 'quarter_hour' ? 'quarterly' : 'hourly'
  const availableResolutions = Array.from(new Set(
    rows.map((row) => text(row.resolution) === 'quarter_hour' ? 'quarterly' as const : 'hourly' as const),
  ))

  return {
    provider,
    resolution_id: resolution.id,
    price_area: resolution.priceArea,
    reference_type: 'current_interval',
    resolution: intervalResolution,
    selected_resolution: intervalResolution,
    available_resolutions: availableResolutions,
    time_start: timeStart,
    time_end: timeEnd,
    price_sek_per_kwh: price,
    price_ore_per_kwh: sekToOre(price),
    price_ex_vat_sek_per_kwh: price,
    price_ex_vat_ore_per_kwh: sekToOre(price),
    includes_vat: false,
    includes_supplier_fees: false,
    includes_grid_fees: false,
    is_indicative: false,
    is_stale: false,
    fallback_used: false,
    source_as_of: sourceAsOf,
    next_update_at: timeEnd,
  }
}
