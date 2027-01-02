import { serverErrorCode } from '@/lib/logging/serverErrorCode'
import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { PRICE_AREAS, isPriceArea, type PriceArea, type SpotPriceInterval } from '@/lib/pricing/types'
import { fetchElprisetJustNuDay, SpotPriceProviderError } from '@/lib/pricing/spot/elprisetJustNuClient'
import { aggregateMonthlySpotPrices, expectedSpotIntervalsForMonth } from '@/lib/pricing/spot/monthlySpotAggregator'
import { validateSpotPriceDay } from '@/lib/pricing/spot/intervalCoverage'
import { claimSpotImportJob, completeSpotImportJob, failSpotImportJob } from '@/lib/pricing/spot/spotImportJobs'
import { rebuildMarketPreviews } from '@/lib/pricing/spot/marketPreviewBuilder'
import { mapSettledWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

const PROVIDER = 'elprisetjustnu'

function monthDates(billingMonth: string): string[] {
  if (!/^\d{4}-\d{2}$/.test(billingMonth)) throw new Error('Fakturamånad måste anges som YYYY-MM.')
  const [yearRaw, monthRaw] = billingMonth.split('-')
  const year = Number(yearRaw)
  const month = Number(monthRaw)
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return Array.from({ length: days }, (_, index) => `${yearRaw}-${monthRaw}-${String(index + 1).padStart(2, '0')}`)
}

function checksum(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function toIntervalRow(row: SpotPriceInterval, updatedAt: string) {
  return {
    source: row.source,
    price_area: row.priceArea,
    time_start: row.timeStart,
    time_end: row.timeEnd,
    sek_per_kwh: row.sekPerKwh,
    eur_per_kwh: row.eurPerKwh,
    exchange_rate: row.exchangeRate,
    resolution: row.resolution,
    source_payload: row.sourcePayload ?? {},
    // Upserts that overwrite an existing interval must move updated_at too.
    updated_at: updatedAt,
  }
}

function rowToInterval(row: Record<string, unknown>): SpotPriceInterval {
  return {
    source: String(row.source),
    priceArea: String(row.price_area) as PriceArea,
    timeStart: String(row.time_start),
    timeEnd: String(row.time_end),
    sekPerKwh: Number(row.sek_per_kwh),
    eurPerKwh: row.eur_per_kwh === null ? null : Number(row.eur_per_kwh),
    exchangeRate: row.exchange_rate === null ? null : Number(row.exchange_rate),
    resolution: String(row.resolution) as SpotPriceInterval['resolution'],
    sourcePayload: {},
  }
}

/** Nyckelordningen i en sparad rad kan skilja sig från leverantörens. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item)
}

/** Sparade priser för ett område och en period. */
async function storedIntervals(priceArea: PriceArea, periodStart: string, periodEnd: string, columns: string): Promise<Array<Record<string, unknown>>> {
  const { data, error } = await supabaseService
    .from('spot_price_intervals')
    .select(columns)
    .eq('source', PROVIDER)
    .eq('price_area', priceArea)
    .gte('time_start', periodStart)
    .lt('time_start', periodEnd)
    .order('time_start', { ascending: true })
  if (error) throw error
  return (data ?? []) as unknown as Array<Record<string, unknown>>
}

/** Bara intervall där pris, europris, kurs, upplösning eller råunderlag skiljer sig skrivs om. */
async function changedIntervals(intervals: SpotPriceInterval[], priceArea: PriceArea, periodStart: string, periodEnd: string): Promise<SpotPriceInterval[]> {
  const data = await storedIntervals(priceArea, periodStart, periodEnd, 'time_start,time_end,sek_per_kwh,eur_per_kwh,exchange_rate,resolution,source_payload')
  const key = (start: unknown, end: unknown) => `${Date.parse(String(start))}:${Date.parse(String(end))}`
  const number = (value: unknown) => value === null || value === undefined ? null : Number(value)
  const stored = new Map(data.map(row => [key(row.time_start, row.time_end), row]))
  return intervals.filter(row => {
    const old = stored.get(key(row.timeStart, row.timeEnd))
    return !old || number(old.sek_per_kwh) !== row.sekPerKwh || number(old.eur_per_kwh) !== row.eurPerKwh
      || number(old.exchange_rate) !== row.exchangeRate || old.resolution !== row.resolution
      || stable(old.source_payload) !== stable(row.sourcePayload ?? {})
  })
}

type MarketEvent = {
  eventType: string
  correlationId: string
  payload: Record<string, unknown>
}

function marketEventRow(input: MarketEvent) {
  return {
    event_type: input.eventType,
    event_scope: 'platform',
    correlation_id: input.correlationId,
    source: PROVIDER,
    payload_version: '1',
    payload: input.payload,
    actor_type: 'system',
  }
}

async function emitMarketEvent(input: MarketEvent | MarketEvent[]): Promise<void> {
  const rows = Array.isArray(input) ? input.map(marketEventRow) : marketEventRow(input)
  const { error } = await supabaseService.from('canonical_energy_flow_events').insert(rows)
  if (error) {
    for (const event of Array.isArray(input) ? input : [input]) {
      console.error('[spot-price-import] audit_event_failed', { eventType: event.eventType, code: serverErrorCode(error) })
    }
  }
}

async function verifyStoredCompleteDay(input: {
  calendarDate: string
  priceArea: PriceArea
}): Promise<{ verified: boolean; intervalCount: number; checksum: string | null }> {
  const { data: summary, error: summaryError } = await supabaseService
    .from('spot_price_daily_summaries')
    .select('status,source_checksum,interval_count')
    .eq('source', PROVIDER)
    .eq('price_area', input.priceArea)
    .eq('price_date', input.calendarDate)
    .maybeSingle()
  if (summaryError) throw summaryError
  if (summary?.status === 'verified' || summary?.status === 'locked') {
    return {
      verified: true,
      intervalCount: Number(summary.interval_count ?? 0),
      checksum: typeof summary.source_checksum === 'string' ? summary.source_checksum : null,
    }
  }
  if (summary?.status !== 'complete') return { verified: false, intervalCount: 0, checksum: null }

  const emptyCoverage = validateSpotPriceDay({
    calendarDate: input.calendarDate,
    priceArea: input.priceArea,
    intervals: [],
  })
  const intervals = (await storedIntervals(input.priceArea, emptyCoverage.periodStart, emptyCoverage.periodEnd,
    'source,price_area,time_start,time_end,sek_per_kwh,eur_per_kwh,exchange_rate,resolution')).map(rowToInterval)
  const coverage = validateSpotPriceDay({
    calendarDate: input.calendarDate,
    priceArea: input.priceArea,
    intervals,
  })
  if (coverage.status !== 'complete') return { verified: false, intervalCount: intervals.length, checksum: null }

  const sourceChecksum = checksum(coverage.sourceChecksumInput)
  const verifiedAt = new Date().toISOString()
  const { error: updateError } = await supabaseService
    .from('spot_price_daily_summaries')
    .update({
      period_start: coverage.periodStart,
      period_end: coverage.periodEnd,
      average_sek_per_kwh: coverage.averageSekPerKwh,
      min_sek_per_kwh: coverage.minSekPerKwh,
      max_sek_per_kwh: coverage.maxSekPerKwh,
      interval_count: coverage.intervalCount,
      expected_interval_count: coverage.expectedIntervalCount,
      covered_duration_minutes: coverage.coveredDurationMinutes,
      expected_duration_minutes: coverage.expectedDurationMinutes,
      resolution: coverage.resolution,
      quality_issues: [],
      verified_at: verifiedAt,
      status: 'verified',
      source_checksum: sourceChecksum,
      updated_at: verifiedAt,
    })
    .eq('source', PROVIDER)
    .eq('price_area', input.priceArea)
    .eq('price_date', input.calendarDate)
    .eq('status', 'complete')
  if (updateError) throw updateError

  return { verified: true, intervalCount: coverage.intervalCount, checksum: sourceChecksum }
}

/** notPublished: leverantören har ännu inte publicerat dygnet. */
type SpotDayResult = { imported: number; status: string; error?: string; notPublished?: boolean }

/** Spotpriser är gemensamma marknadsdata. Tabellerna saknar bolag, så frågorna kan inte begränsas till ett. */
const spotTable = (table: 'spot_price_monthly_summaries' | 'spot_price_daily_summaries' | 'spot_price_intervals') => supabaseService.from(table)

async function spotMonthLocked(priceArea: string, calendarDate: string): Promise<boolean> {
  const { data, error } = await spotTable('spot_price_monthly_summaries')
    .select('status')
    .eq('source', PROVIDER)
    .eq('price_area', priceArea)
    .eq('billing_month', calendarDate.slice(0, 7))
    .maybeSingle()
  if (error) throw error
  return data?.status === 'locked'
}

type DayImport = {
  calendarDate: string
  priceArea: PriceArea
  fetchImpl?: typeof fetch
  force?: boolean
}

export async function importSpotPricesForDayArea(input: DayImport): Promise<SpotDayResult> {
  return await importDayArea(input, false)
}

async function importDayArea(input: DayImport, scheduledMonth: boolean): Promise<SpotDayResult> {
  if (input.force !== true) {
    const stored = await verifyStoredCompleteDay({
      calendarDate: input.calendarDate,
      priceArea: input.priceArea,
    })
    if (stored.verified) {
      return { imported: 0, status: 'verified' }
    }
  }

  const job = await claimSpotImportJob({
    provider: PROVIDER,
    priceArea: input.priceArea,
    calendarDate: input.calendarDate,
    force: input.force ?? false,
  })
  if (!job.claimed) return { imported: 0, status: job.status }

  const started = Date.now()
  await emitMarketEvent({
    eventType: 'market_price.import.started',
    correlationId: job.correlationId,
    payload: { provider: PROVIDER, price_area: input.priceArea, calendar_date: input.calendarDate, attempt_count: job.attemptCount },
  })

  try {
    const { data: existing, error: existingError } = await spotTable('spot_price_daily_summaries')
      .select('status,source_checksum')
      .eq('source', PROVIDER)
      .eq('price_area', input.priceArea)
      .eq('price_date', input.calendarDate)
      .maybeSingle()
    if (existingError) throw existingError
    if (existing?.status === 'locked') {
      await completeSpotImportJob({
        jobId: job.id,
        checksum: String(existing.source_checksum ?? ''),
        resultSummary: { skipped: true, reason: 'locked_day_immutable' },
      })
      return { imported: 0, status: 'completed' }
    }

    // En låst månad är underlag för fakturor. Dess timpriser får varken skrivas över eller tas bort.
    if (await spotMonthLocked(input.priceArea, input.calendarDate)) {
      await completeSpotImportJob({
        jobId: job.id,
        checksum: String(existing?.source_checksum ?? ''),
        resultSummary: { skipped: true, reason: 'locked_month_immutable' },
      })
      return { imported: 0, status: 'completed' }
    }

    const intervals = await fetchElprisetJustNuDay({
      date: input.calendarDate,
      priceArea: input.priceArea,
      fetchImpl: input.fetchImpl,
    })
    const coverage = validateSpotPriceDay({
      calendarDate: input.calendarDate,
      priceArea: input.priceArea,
      intervals,
    })
    const sourceChecksum = checksum(coverage.sourceChecksumInput)
    const fetchedAt = new Date().toISOString()

    // A (forced) refresh that returns an incomplete payload must never
    // downgrade or partially overwrite a day that is already verified: keep
    // the verified intervals and summary, and record the failed refresh.
    if (coverage.status !== 'complete' && existing?.status === 'verified') {
      const message = `Ofullständig intervalldata vid omläsning; verifierad dag behålls: ${coverage.issues.map((issue) => issue.code).join(', ') || 'okänd kvalitetsbrist'}`
      await failSpotImportJob({
        jobId: job.id,
        errorCode: 'market_price_incomplete_refresh_kept_verified',
        message,
        retryable: true,
        attemptCount: job.attemptCount,
      })
      await emitMarketEvent({
        eventType: 'market_price.import.failed',
        correlationId: job.correlationId,
        payload: { provider: PROVIDER, price_area: input.priceArea, calendar_date: input.calendarDate, error_code: 'market_price_incomplete_refresh_kept_verified', kept_source_checksum: existing.source_checksum ?? null, quality_issues: coverage.issues },
      })
      console.warn('[spot-price-import] incomplete refresh ignored; verified day kept', {
        provider: PROVIDER,
        priceArea: input.priceArea,
        calendarDate: input.calendarDate,
        correlationId: job.correlationId,
      })
      return { imported: 0, status: 'verified', error: message }
    }

    const changed = intervals.length > 0
      ? await changedIntervals(intervals, input.priceArea, coverage.periodStart, coverage.periodEnd) : []

    // Månaden kan ha låsts medan priserna hämtades. Då får inget i dygnet ändras.
    if (await spotMonthLocked(input.priceArea, input.calendarDate)) {
      await completeSpotImportJob({
        jobId: job.id,
        checksum: String(existing?.source_checksum ?? ''),
        resultSummary: { skipped: true, reason: 'locked_month_immutable' },
      })
      return { imported: 0, status: 'completed' }
    }

    // Nya priser skrivs före dygnets kvitto. Kvittot tas därför bort först, så att ett avbrott mellan skrivningarna
    // lämnar dygnet ofullständigt och omläses, i stället för verifierat med ett gammalt snitt.
    if ((existing?.status === 'verified' || existing?.status === 'complete') && existing.source_checksum !== sourceChecksum) {
      const { error: receiptError } = await spotTable('spot_price_daily_summaries')
        .update({ status: 'incomplete', verified_at: null, quality_issues: [{ code: 'refresh_in_progress' }], updated_at: fetchedAt })
        .eq('source', PROVIDER)
        .eq('price_area', input.priceArea)
        .eq('price_date', input.calendarDate)
        .in('status', ['verified', 'complete'])
      if (receiptError) throw receiptError
    }

    if (intervals.length > 0) {
      if (changed.length > 0) {
        const { error: intervalError } = await spotTable('spot_price_intervals')
          .upsert(changed.map((row) => toIntervalRow(row, fetchedAt)), { onConflict: 'source,price_area,time_start,time_end' })
        if (intervalError) throw intervalError
      }
      // Bytte källan mellan kvart och timme ligger de gamla intervallen kvar, eftersom sluttiden ingår i nyckeln.
      // Bara ett komplett dygn med en upplösning får ersätta samma källas gamla upplösning.
      // Månaden kan ha låsts medan priserna hämtades, så låset prövas igen före raderingen.
      if (coverage.status === 'complete' && coverage.resolution && !await spotMonthLocked(input.priceArea, input.calendarDate)) {
        const { error: staleError } = await spotTable('spot_price_intervals')
          .delete()
          .eq('source', PROVIDER)
          .eq('price_area', input.priceArea)
          .gte('time_start', coverage.periodStart)
          .lt('time_start', coverage.periodEnd)
          .neq('resolution', coverage.resolution)
        if (staleError) throw staleError
      }
    }

    const dailyStatus = coverage.status === 'complete' ? 'verified' : 'incomplete'
    const { error: dailyError } = await spotTable('spot_price_daily_summaries').upsert({
      source: PROVIDER,
      price_area: input.priceArea,
      price_date: input.calendarDate,
      period_start: coverage.periodStart,
      period_end: coverage.periodEnd,
      average_sek_per_kwh: coverage.averageSekPerKwh,
      min_sek_per_kwh: coverage.minSekPerKwh,
      max_sek_per_kwh: coverage.maxSekPerKwh,
      interval_count: coverage.intervalCount,
      expected_interval_count: coverage.expectedIntervalCount,
      covered_duration_minutes: coverage.coveredDurationMinutes,
      expected_duration_minutes: coverage.expectedDurationMinutes,
      resolution: coverage.resolution,
      quality_issues: coverage.issues,
      provider_fetched_at: fetchedAt,
      verified_at: dailyStatus === 'verified' ? fetchedAt : null,
      status: dailyStatus,
      source_checksum: sourceChecksum,
      updated_at: fetchedAt,
    }, { onConflict: 'source,price_area,price_date' })
    if (dailyError) throw dailyError

    if (coverage.status !== 'complete') {
      const message = `Ofullständig intervalldata: ${coverage.issues.map((issue) => issue.code).join(', ') || 'okänd kvalitetsbrist'}`
      await failSpotImportJob({
        jobId: job.id,
        errorCode: 'market_price_incomplete',
        message,
        retryable: true,
        attemptCount: job.attemptCount,
      })
      await emitMarketEvent({
        eventType: 'market_price.import.failed',
        correlationId: job.correlationId,
        payload: { provider: PROVIDER, price_area: input.priceArea, calendar_date: input.calendarDate, error_code: 'market_price_incomplete', quality_issues: coverage.issues },
      })
      return { imported: intervals.length, status: 'incomplete', error: message }
    }

    await completeSpotImportJob({
      jobId: job.id,
      checksum: sourceChecksum,
      resultSummary: {
        interval_count: coverage.intervalCount,
        expected_interval_count: coverage.expectedIntervalCount,
        covered_duration_minutes: coverage.coveredDurationMinutes,
        expected_duration_minutes: coverage.expectedDurationMinutes,
        provider_latency_ms: Date.now() - started,
      },
    })
    const correlationId = job.correlationId
    const scope = { provider: PROVIDER, price_area: input.priceArea, calendar_date: input.calendarDate }
    const receipt = { ...scope, source_checksum: sourceChecksum, interval_count: intervals.length }
    const completed = [
      { eventType: 'market_price.import.completed', correlationId, payload: { ...receipt, provider_latency_ms: Date.now() - started } },
      { eventType: 'market_price.day.completed', correlationId, payload: receipt },
      { eventType: 'market_price.period.verified', correlationId, payload: { ...scope, verified_at: fetchedAt } },
    ]
    // The three receipts describe one completed job. Publish them together
    // only during scheduled catch-up, after both day and job are stored.
    if (scheduledMonth) {
      await emitMarketEvent(completed)
    } else {
      for (const event of completed) await emitMarketEvent(event)
    }
    console.info('[spot-price-import] completed', {
      provider: PROVIDER,
      priceArea: input.priceArea,
      calendarDate: input.calendarDate,
      intervalCount: intervals.length,
      latencyMs: Date.now() - started,
      correlationId: job.correlationId,
    })
    return { imported: intervals.length, status: 'verified' }
  } catch (error) {
    const providerError = error instanceof SpotPriceProviderError ? error : null
    const message = error instanceof Error ? error.message : 'Okänt importfel'
    const errorCode = providerError?.code ?? 'market_price_import_failed'
    const providerNotPublished = errorCode === 'provider_not_published'
    const status = await failSpotImportJob({
      jobId: job.id,
      errorCode,
      message,
      retryable: providerNotPublished ? true : (providerError?.retryable ?? true),
      attemptCount: job.attemptCount,
      retryAfterMs: providerNotPublished ? 60 * 60_000 : providerError?.retryAfterMs,
    })
    await emitMarketEvent({
      eventType: 'market_price.import.failed',
      correlationId: job.correlationId,
      payload: { provider: PROVIDER, price_area: input.priceArea, calendar_date: input.calendarDate, error_code: errorCode, retryable: providerNotPublished ? true : (providerError?.retryable ?? true) },
    })
    console.error('[spot-price-import] failed', {
      provider: PROVIDER,
      priceArea: input.priceArea,
      calendarDate: input.calendarDate,
      errorCode,
      status,
      latencyMs: Date.now() - started,
      correlationId: job.correlationId,
    })
    return { imported: 0, status, error: message, ...(providerNotPublished ? { notPublished: true } : {}) }
  }
}

/** Räknar om månaden från sparade priser, utan att hämta nya. En låst månad läses inte om och skrivs inte om. */
export async function refreshSpotPriceMonth(priceArea: PriceArea, billingMonth: string): Promise<{ imported: number; status: string }> {
  if (await spotMonthLocked(priceArea, billingMonth)) return { imported: 0, status: 'locked' }
  return await aggregateMonth(priceArea, billingMonth)
}

async function aggregateMonth(priceArea: PriceArea, billingMonth: string): Promise<{ imported: number; status: string }> {
  const bounds = stockholmMonthBounds(billingMonth)
  // A complete series cannot exceed the quarter-hour count for this physical Stockholm month.
  const maximum = expectedSpotIntervalsForMonth(billingMonth, 'quarter_hour')
  const intervals: SpotPriceInterval[] = []
  let cursor: SpotPriceInterval | undefined
  while (intervals.length <= maximum) {
    const query = supabaseService
      .from('spot_price_intervals')
      .select('source,price_area,time_start,time_end,sek_per_kwh,eur_per_kwh,exchange_rate,resolution')
      .eq('source', PROVIDER)
      .eq('price_area', priceArea)
      .gte('time_start', bounds.start)
      .lt('time_start', bounds.end)
      .order('time_start', { ascending: true })
      .order('time_end', { ascending: true })
    // The source/area/start/end key is unique. An equal start can still have a different end.
    const pageQuery = cursor
      ? query.or(`time_start.gt.${cursor.timeStart},and(time_start.eq.${cursor.timeStart},time_end.gt.${cursor.timeEnd})`)
      : query
    const { data, error } = await pageQuery.limit(Math.min(1000, maximum + 1 - intervals.length))
    if (error) throw error
    if (!data) throw new Error('Spotprisintervallen kunde inte läsas för månaden.')
    if (data.length === 0) break

    const page = (data as Array<Record<string, unknown>>).map(rowToInterval)
    const last = page[page.length - 1]
    if (cursor) {
      const startsLater = Date.parse(last.timeStart) > Date.parse(cursor.timeStart)
      const sameStartWithLaterEnd = Date.parse(last.timeStart) === Date.parse(cursor.timeStart)
        && Date.parse(last.timeEnd) > Date.parse(cursor.timeEnd)
      if (!startsLater && !sameStartWithLaterEnd) throw new Error('Spotprisläsningen kunde inte fortsätta till nästa intervall.')
    }
    intervals.push(...page)
    cursor = last
  }
  if (intervals.length === 0 || intervals.length > maximum) return { imported: intervals.length, status: 'incomplete' }

  // En samtidig körning kan redan ha låst månaden. Det låsta underlaget gäller och skrivs aldrig om.
  if (await spotMonthLocked(priceArea, billingMonth)) return { imported: intervals.length, status: 'locked' }

  const summary = aggregateMonthlySpotPrices({ priceArea, billingMonth, intervals })
  const now = new Date().toISOString()
  const sourceChecksum = checksum(JSON.stringify(intervals.map((row) => [row.timeStart, row.timeEnd, row.sekPerKwh])))
  const verified = summary.status === 'complete'
  const { data: stored, error: summaryError } = await supabaseService.from('spot_price_monthly_summaries').upsert({
    source: summary.source,
    price_area: summary.priceArea,
    billing_month: summary.billingMonth,
    period_start: bounds.start,
    period_end: bounds.end,
    average_sek_per_kwh: summary.averageSekPerKwh,
    min_sek_per_kwh: summary.minSekPerKwh,
    max_sek_per_kwh: summary.maxSekPerKwh,
    interval_count: summary.intervalCount,
    expected_interval_count: summary.expectedIntervalCount,
    covered_duration_minutes: verified ? (Date.parse(bounds.end) - Date.parse(bounds.start)) / 60_000 : null,
    expected_duration_minutes: (Date.parse(bounds.end) - Date.parse(bounds.start)) / 60_000,
    quality_issues: verified ? [] : [{ code: 'incomplete_month_coverage' }],
    provider_fetched_at: now,
    verified_at: verified ? now : null,
    status: verified ? 'verified' : 'incomplete',
    source_checksum: sourceChecksum,
    updated_at: now,
  }, { onConflict: 'source,price_area,billing_month' }).select('interval_count,status').single()
  if (summaryError) {
    if (await spotMonthLocked(priceArea, billingMonth)) return { imported: intervals.length, status: 'locked' }
    throw summaryError
  }
  if (!stored || !Number.isSafeInteger(stored.interval_count) || stored.interval_count < 0) {
    throw new Error('Spotprissammanställningen saknar ett sparat resultat.')
  }
  // The write trigger aggregates the full source again in the database statement's snapshot.
  const verifiedInBoth = verified && stored.status === 'verified' && stored.interval_count === intervals.length
  return { imported: stored.interval_count, status: verifiedInBoth ? 'verified' : 'incomplete' }
}

export async function importSpotPricesForDay(input: {
  calendarDate: string
  priceAreas?: PriceArea[]
  fetchImpl?: typeof fetch
  force?: boolean
  /** Anroparen bygger prisvyerna en gång efter alla dygn, se rebuildSpotPreviews. */
  deferPreviews?: boolean
}) {
  const priceAreas = input.priceAreas?.length ? input.priceAreas : PRICE_AREAS
  for (const area of priceAreas) if (!isPriceArea(area)) throw new Error(`Ogiltigt elområde: ${area}`)

  const days = new Map<PriceArea, SpotDayResult>()
  const errors: string[] = []
  for (const priceArea of priceAreas) {
    const day = await importSpotPricesForDayArea({
      calendarDate: input.calendarDate,
      priceArea,
      fetchImpl: input.fetchImpl,
      force: input.force ?? false,
    })
    days.set(priceArea, day)
    if (day.error) errors.push(`${priceArea} ${input.calendarDate}: ${day.error}`)
    if (!input.deferPreviews && (day.status === 'verified' || day.status === 'completed')) {
      try {
        await rebuildMarketPreviews({ priceArea, provider: PROVIDER })
      } catch (error) {
        errors.push(`${priceArea} preview: ${error instanceof Error ? error.message : 'kunde inte byggas'}`)
      }
    }
  }
  return {
    calendarDate: input.calendarDate,
    status: errors.length > 0 ? 'completed_with_warnings' as const : 'completed' as const,
    result: Object.fromEntries(days) as Record<PriceArea, SpotDayResult>,
    errors,
  }
}

/** Prisvyerna läser alltid områdets senaste verifierade dygn. Ett bygge efter alla importerade
 * dygn ger därför samma resultat som ett bygge efter varje dygn. */
export async function rebuildSpotPreviews(priceAreas: Iterable<PriceArea>): Promise<string[]> {
  const errors: string[] = []
  // Ett bygge per elområde, aldrig per dygn. Områdena läses var för sig: gränsen på 35 dygn gäller per område,
  // och ett fel i ett område får inte stoppa de andra.
  // query-loop-budget: bounded-price-areas max=4
  for (const priceArea of new Set(priceAreas)) {
    try {
      await rebuildMarketPreviews({ priceArea, provider: PROVIDER })
    } catch (error) {
      errors.push(`${priceArea} preview: ${error instanceof Error ? error.message : 'kunde inte byggas'}`)
    }
  }
  return errors
}

export async function importSpotPricesForMonth(input: {
  billingMonth: string
  priceAreas?: PriceArea[]
  createdBy?: string | null
  fetchImpl?: typeof fetch
  force?: boolean
  triggerSource?: 'manual' | 'cron' | 'pricing_preview' | 'billing_underlay' | 'manual_retry'
}) {
  const priceAreas = input.priceAreas?.length ? input.priceAreas : PRICE_AREAS
  for (const area of priceAreas) if (!isPriceArea(area)) throw new Error(`Ogiltigt elområde: ${area}`)

  const startedAt = new Date().toISOString()
  const { data: run, error: runError } = await supabaseService
    .from('spot_price_import_runs')
    .insert({
      source: PROVIDER,
      billing_month: input.billingMonth,
      price_areas: priceAreas,
      status: 'running',
      started_at: startedAt,
      created_by: input.createdBy ?? null,
      trigger_source: input.triggerSource ?? 'manual',
      requested_by: input.triggerSource ?? 'manual',
      metadata: { canonical_jobs: true, automatic: input.triggerSource === 'cron' || input.triggerSource === 'pricing_preview' || input.triggerSource === 'billing_underlay' },
    })
    .select('id')
    .single()
  if (runError) throw runError

  const months = new Map<PriceArea, { imported: number; status: string }>()
  const errors: string[] = []

  try {
    const dates = monthDates(input.billingMonth)
    // One read of the month's day statuses replaces a summary lookup per area and day;
    // verified/locked days are skipped exactly as importSpotPricesForDayArea would.
    const settledDays = new Set<string>()
    if (input.force !== true) {
      const { data: settled, error: settledError } = await supabaseService
        .from('spot_price_daily_summaries')
        .select('price_area,price_date,status')
        .eq('source', PROVIDER)
        .in('price_area', priceAreas)
        .gte('price_date', dates[0])
        .lte('price_date', dates[dates.length - 1])
        .in('status', ['verified', 'locked'])
      if (settledError) throw settledError
      for (const row of (settled ?? []) as Array<Record<string, unknown>>) {
        if (row.status === 'verified' || row.status === 'locked') settledDays.add(`${String(row.price_area)}:${String(row.price_date)}`)
      }
    }
    const importArea = async (priceArea: PriceArea, areaErrors: string[]) => {
      for (const calendarDate of dates) {
        if (settledDays.has(`${priceArea}:${calendarDate}`)) continue
        const day = await importDayArea({
          calendarDate, priceArea, fetchImpl: input.fetchImpl, force: input.force ?? false,
        }, input.triggerSource === 'cron')
        if (day.error) areaErrors.push(`${priceArea} ${calendarDate}: ${day.error}`)
      }
      const month = await aggregateMonth(priceArea, input.billingMonth)
      months.set(priceArea, month)
      if (month.status === 'incomplete') {
        areaErrors.push(`${priceArea} ${input.billingMonth}: Spotpriserna täcker inte hela månaden med verifierade intervall.`)
      }
      try {
        await rebuildMarketPreviews({ priceArea, provider: PROVIDER })
      } catch (error) {
        areaErrors.push(`${priceArea} preview: ${error instanceof Error ? error.message : 'kunde inte byggas'}`)
      }
    }

    // Only the scheduled catch-up can run up to four distinct areas in parallel.
    // Keep dates serial in each area. Finish the group before reporting an error.
    const width = input.triggerSource === 'cron' && new Set(priceAreas).size === priceAreas.length ? 4 : 1
    for (let i = 0; i < priceAreas.length; i += width) {
      const group = priceAreas.slice(i, i + width)
      const warnings = group.map((): string[] => [])
      const completed = await mapSettledWithConcurrency(group.map((area, index) => ({ area, areaErrors: warnings[index] })), 4,
        ({ area, areaErrors }) => importArea(area, areaErrors))
      errors.push(...warnings.flat())
      for (const area of completed) if (area.status === 'rejected') throw area.reason
    }

    const result = Object.fromEntries(months) as Record<PriceArea, { imported: number; status: string }>
    const status = errors.length > 0 ? 'completed_with_warnings' : 'completed'
    const { error: finishError } = await supabaseService
      .from('spot_price_import_runs')
      .update({ status, finished_at: new Date().toISOString(), result_summary: result, error_log: errors })
      .eq('id', run.id)
      .select('id')
      .single()
    if (finishError) throw finishError
    return { runId: run.id as string, status, result, errors }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Spotprisimporten misslyckades.'
    await supabaseService
      .from('spot_price_import_runs')
      .update({ status: 'failed', finished_at: new Date().toISOString(), error_log: [...errors, message] })
      .eq('id', run.id)
    throw error
  }
}


function dateRange(startDate: string, endDate: string): string[] {
  const start = Date.parse(`${startDate}T00:00:00Z`)
  const end = Date.parse(`${endDate}T00:00:00Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    throw new Error('Datumintervallet måste vara giltigt och startdatum får inte ligga efter slutdatum.')
  }
  const days: string[] = []
  for (let value = start; value <= end; value += 24 * 60 * 60_000) {
    days.push(new Date(value).toISOString().slice(0, 10))
  }
  return days
}

export async function ensureSpotPriceCoverage(input: {
  startDate: string
  endDate: string
  priceAreas?: PriceArea[]
  fetchImpl?: typeof fetch
  force?: boolean
}) {
  const priceAreas = input.priceAreas?.length ? input.priceAreas : PRICE_AREAS
  const dates = dateRange(input.startDate, input.endDate)
  const { data, error } = await supabaseService
    .from('spot_price_daily_summaries')
    .select('price_area,price_date,status')
    .eq('source', PROVIDER)
    .in('price_area', priceAreas)
    .gte('price_date', input.startDate)
    .lte('price_date', input.endDate)
  if (error) throw error

  const statusByKey = new Map<string, string>()
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    statusByKey.set(`${String(row.price_area)}:${String(row.price_date)}`, String(row.status))
  }

  const report: Record<string, unknown> = {
    provider: PROVIDER,
    start_date: input.startDate,
    end_date: input.endDate,
    imported: [],
    already_verified: [],
    failed: [],
    previews: {},
  }

  for (const priceArea of priceAreas) {
    for (const calendarDate of dates) {
      const currentStatus = statusByKey.get(`${priceArea}:${calendarDate}`)
      if (!input.force && (currentStatus === 'verified' || currentStatus === 'locked')) {
        ;(report.already_verified as unknown[]).push({ price_area: priceArea, calendar_date: calendarDate, status: currentStatus })
        continue
      }
      const result = await importSpotPricesForDayArea({
        calendarDate,
        priceArea,
        fetchImpl: input.fetchImpl,
        force: input.force === true || currentStatus !== 'complete',
      })
      const item = { price_area: priceArea, calendar_date: calendarDate, ...result }
      if (result.error) (report.failed as unknown[]).push(item)
      else (report.imported as unknown[]).push(item)
    }
    report.previews = {
      ...(report.previews as Record<string, unknown>),
      [priceArea]: await rebuildMarketPreviews({ priceArea, provider: PROVIDER }),
    }
  }

  return report
}
