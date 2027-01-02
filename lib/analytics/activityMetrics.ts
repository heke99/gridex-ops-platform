import { contractCalendarDate } from '@/lib/customer-contracts/operationalDates'
import { tenantSelect, type TenantSelectQuery } from '@/lib/supabase/tenantQuery'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { strictIsoDate } from '@/lib/time/stockholm'

type Period = { from: string; to: string; start: string; end: string }
type Metric = Record<string, number | null>
type Filter = (query: TenantSelectQuery) => TenantSelectQuery
const customerKeys = [
  'Nya och återkommande kunder',
  'Avslut',
  'Aktiva kunder vid periodstart',
  'Aktiva kunder vid periodslut',
  'Nettoförändring av aktiva kunder',
  'Kundbortfall (%)',
] as const

async function readHistory(
  companyId: string,
  build: () => TenantSelectQuery,
  consume: (row: Record<string, unknown>, customerId: string) => void,
  allowUnlinked = false,
): Promise<boolean> {
  let cursor = ''
  let seen = 0
  let total: number | undefined
  try {
    for (let page = 0; page < 200; page++) {
      const query = build().order('id', { ascending: true }).limit(500)
      if (cursor) query.gt('id', cursor)
      const { data, error, count } = await query
      if (
        error ||
        !Array.isArray(data) ||
        count === null ||
        !Number.isSafeInteger(count) ||
        count > 100_000 ||
        count < data.length
      )
        return false
      total ??= count
      if (seen + count !== total) return false
      for (const row of data as unknown as Record<string, unknown>[]) {
        const { id, company_id, customer_id } = row
        if (company_id !== companyId || typeof id !== 'string' || id <= cursor) return false
        if (customer_id !== null) {
          if (typeof customer_id !== 'string' || !customer_id) return false
          consume(row, customer_id)
        } else if (!allowUnlinked) return false
        cursor = id
        seen++
      }
      if (seen === total) break
      if (!data.length) return false
    }
    return seen === total
  } catch {
    return false
  }
}

async function firstSignatures(companyId: string, period: Period): Promise<number | null> {
  const prior = new Set<string>()
  const signed = new Set<string>()
  const complete = await readHistory(
    companyId,
    () =>
      tenantSelect(companyId, 'customer_contracts', 'id,company_id,customer_id,signed_at', { count: 'exact' }).lt(
        'signed_at',
        period.end,
      ),
    (row, customerId) => {
      const signedAt = typeof row.signed_at === 'string' ? Date.parse(row.signed_at) : NaN
      if (!Number.isFinite(signedAt)) throw new Error('Ogiltig signeringstid')
      if (signedAt < Date.parse(period.start)) prior.add(customerId)
      else signed.add(customerId)
    },
    true,
  )
  if (!complete) return null
  for (const id of prior) signed.delete(id)
  return signed.size
}

// Match gridex_customer_portfolio_monthly_internal for arbitrary day ranges.
// Starts and ends are resolved over the whole customer history: overlapping or
// adjoining periods are one span, and a customer who returns after a gap starts again.
function contiguousSpans(periods: Array<{ start: string; end: string | null }>) {
  const spans: Array<{ start: string; end: string | null }> = []
  for (const next of [...periods].sort((a, b) => a.start.localeCompare(b.start))) {
    const last = spans.at(-1)
    if (!last || (last.end !== null && next.start > last.end)) spans.push({ ...next })
    else if (last.end !== null && (next.end === null || next.end > last.end)) last.end = next.end
  }
  return spans
}

async function customerCounts(companyId: string, period: Period): Promise<Metric> {
  const unknown = Object.fromEntries(customerKeys.map((key) => [key, null]))
  const customers = new Map<string, Array<{ start: string; end: string | null }>>()
  const complete = await readHistory(
    companyId,
    () =>
      tenantSelect(companyId, 'customer_supply_periods', 'id,company_id,customer_id,start_date,end_date', {
        count: 'exact',
      }).neq('status', 'cancelled'),
    ({ start_date, end_date }, customer_id) => {
      const start = contractCalendarDate(start_date)
      const end = end_date === null ? null : contractCalendarDate(end_date)
      if (!start || (end_date !== null && !end) || (end && end < start)) throw new Error('Ogiltig period')
      customers.set(customer_id, [...(customers.get(customer_id) ?? []), { start, end }])
    },
  )
  if (!complete) return unknown
  let starts = 0,
    ends = 0,
    opening = 0,
    closing = 0
  const within = (date: string | null) => date !== null && date >= period.from && date <= period.to
  for (const periods of customers.values()) {
    const spans = contiguousSpans(periods)
    if (spans.some((span) => within(span.start))) starts++
    if (spans.some((span) => within(span.end))) ends++
    if (periods.some(({ start, end }) => start < period.from && (!end || end >= period.from))) opening++
    if (periods.some(({ start, end }) => start <= period.to && (!end || end > period.to))) closing++
  }
  return {
    [customerKeys[0]]: starts,
    [customerKeys[1]]: ends,
    [customerKeys[2]]: opening,
    [customerKeys[3]]: closing,
    [customerKeys[4]]: closing - opening,
    [customerKeys[5]]: opening ? Math.round((ends * 10000) / opening) / 100 : null,
  }
}

// Count normalized observations, not the source links. The same observation
// can have multiple deliveries. Keep the primary contract and the linked
// inbound source in the same production scope. No payload leaves PostgREST.
async function countE66Quality(companyId: string, period: Period, code: '21' | '56'): Promise<number | null> {
  if (!/^[a-zA-Z0-9-]+$/.test(companyId)) return null
  try {
    const { error, count } = await tenantSelect(
      companyId,
      'normalized_metering_values',
      'id,links:metering_value_sources!metering_value_sources_normalized_metering_value_id_fkey!inner(' +
        'source:ediel_messages!metering_value_sources_source_ediel_message_id_fkey!inner(id))',
      { head: true, count: 'exact' },
    )
      .gte('period_start', period.start)
      .lt('period_start', period.end)
      .eq('revision_status', 'current')
      .neq('status', 'quarantined')
      .eq('quality_status', code)
      .eq('unit', 'kWh')
      .eq('source_type', 'ediel_utilts')
      .eq('raw_payload->consumptionContract->>companyId', companyId)
      .eq('raw_payload->consumptionContract->>environment', 'production')
      .eq('raw_payload->consumptionContract->>messageCode', 'E66')
      .eq('raw_payload->consumptionContract->>seriesKind', 'actual')
      .eq('raw_payload->consumptionContract->metering->>capability', 'write')
      .eq('links.company_id', companyId)
      .eq('links.source_type', 'ediel_utilts')
      .eq('links.source.company_id', companyId)
      .eq('links.source.environment', 'production')
      .eq('links.source.test_flag', 0)
      .eq('links.source.direction', 'inbound')
      .eq('links.source.message_family', 'UTILTS')
      .eq('links.source.message_code', 'E66')
      .or('resolved_company_id.is.null,resolved_company_id.eq.' + companyId, { referencedTable: 'links.source' })
    if (!error && count !== null && Number.isSafeInteger(count) && count >= 0) return count
  } catch {
    return null
  }
  return null
}

// Server only. Pass a company from the authenticated portfolio scope, never a request parameter.
export async function readActivityMetrics(
  companyId: string,
  period: Period,
): Promise<Record<string, number | null>> {
  if (!companyId?.trim() || companyId !== companyId.trim()) throw new Error('Ogiltigt bolag')
  if (
    strictIsoDate(period.from) > strictIsoDate(period.to) ||
    !(Date.parse(period.start) < Date.parse(period.end))
  ) {
    throw new Error('Ogiltig period')
  }
  const instant = (q: TenantSelectQuery, field: string) => q.gte(field, period.start).lt(field, period.end)
  const day = (q: TenantSelectQuery, field: string) => q.gte(field, period.from).lte(field, period.to)
  const values = (q: TenantSelectQuery) =>
    instant(q, 'period_start').eq('revision_status', 'current').neq('status', 'quarantined')
  // PostgREST or() takes a raw filter, so only re-serialized dates and instants
  // enter it. termination_notice_date is the Stockholm day the termination was
  // registered (first wins; every terminated/cancelled event sets it), and
  // withdrawal_requested_at the instant of a withdrawal (ånger). One contract row
  // is counted once, whatever its reason, delivery dates or later contracts.
  //
  // Ägarbeslut 2026-12-21: bara en uppsägning eller ånger som kund eller
  // leverantör gjort räknas som uppsägning. Status cancelled utan ångerbegäran
  // betyder att avtalet avvisades eller att kundflödet avbröts (livscykelbeslut
  // rejected/cancelled, arkivering, avbrott före avtalsstart); de raderna räknas
  // i stället som avvisade och avbrutna. Kundens uppsägning (termination_notice_
  // received), avslut (terminated vid flytt, byte och leveransslut) och ånger
  // räknas som uppsägning. De två måtten delar alltså uppsägningsdagen utan överlapp.
  // r443, ägarbeslut 2026-12-21: ett avtal som arkiveras (cancelled) efter kundens
  // uppsägning räknas bara som uppsägning. termination_notice_received_at sätts bara
  // av kundens uppsägning (termination_notice_received, 20261221500100), aldrig av
  // arkivering eller andra avslut; dagen är fortfarande termination_notice_date.
  const from = strictIsoDate(period.from)
  const to = strictIsoDate(period.to)
  const noticeDay = `termination_notice_date.gte.${from},termination_notice_date.lte.${to}`
  const registered = [
    `and(${noticeDay},status.neq.cancelled)`,
    `and(${noticeDay},withdrawal_requested_at.not.is.null)`,
    `and(${noticeDay},termination_notice_received_at.not.is.null)`,
    `and(withdrawal_requested_at.gte.${new Date(period.start).toISOString()},withdrawal_requested_at.lt.${new Date(period.end).toISOString()})`,
  ].join(',')
  const rejectedOrCancelled = (q: TenantSelectQuery) =>
    q.eq('status', 'cancelled').is('withdrawal_requested_at', null).is('termination_notice_received_at', null)
      .gte('termination_notice_date', from).lte('termination_notice_date', to)
  const tasks: [string, string, Filter, string?][] = [
    [
      'Registrerade nätbegäranden för mätvärden och fakturaunderlag',
      'grid_owner_data_requests',
      (q) => instant(q, 'requested_at').in('request_scope', ['meter_values', 'billing_underlay']),
    ],
    [
      'Aktuella E66-mätserier med start i perioden',
      'meter_reading_series',
      (q) => {
        // PostgREST or() takes a raw filter. Never interpolate filter syntax.
        if (!/^[a-zA-Z0-9-]+$/.test(companyId)) throw new Error('Ogiltigt bolags-id')
        return instant(q, 'period_start')
          .eq('is_current', true)
          .eq('message_code', 'E66')
          .eq('series_kind', 'actual')
          .eq('source.company_id', companyId)
          .eq('source.environment', 'production')
          .eq('source.test_flag', 0)
          .eq('source.direction', 'inbound')
          .eq('source.message_family', 'UTILTS')
          .eq('source.message_code', 'E66')
          .or('resolved_company_id.is.null,resolved_company_id.eq.' + companyId, { referencedTable: 'source' })
      },
      'id,source:ediel_messages!meter_reading_series_source_ediel_message_id_fkey!inner(id)',
    ],
    ['Mätvärden för perioden (aktuella versioner)', 'normalized_metering_values', values],
    [
      'Preliminära eller beräknade mätvärden',
      'normalized_metering_values',
      (q) =>
        values(q).or(
          'quality_status.ilike.estimated,quality_status.ilike.preliminary,quality_status.ilike.temp,quality_status.ilike.temporary,quality_status.ilike.calculated',
        ),
    ],
    ['Reviderade mätvärden', 'normalized_metering_values', (q) => values(q).gt('revision_number', 1)],
    [
      'Bevakningsdygn per mätpunkt under perioden, öppna nu',
      'metering_series_watch',
      (q) => day(q, 'measurement_day').in('status', ['saknas', 'efterlys', 'forsenad']),
    ],
    ['Skapade fullmakter', 'powers_of_attorney', (q) => instant(q, 'created_at')],
    ['Signerade fullmakter', 'powers_of_attorney', (q) => instant(q, 'signed_at')],
    ['Återkallade fullmakter', 'powers_of_attorney', (q) => instant(q, 'revoked_at')],
    ['Fullmakter med status skickad nu', 'powers_of_attorney', (q) => q.eq('status', 'sent')],
    ['Fullmakter med status aktiv nu', 'powers_of_attorney', (q) => q.eq('status', 'active')],
    ['Fullmakter med status utgången nu', 'powers_of_attorney', (q) => q.eq('status', 'expired')],
    ['Registrerade kundposter', 'customers', (q) => instant(q, 'created_at')],
    ['Signerade avtal', 'customer_contracts', (q) => instant(q, 'signed_at')],
    ['Aktiva avtal nu', 'customer_contracts', (q) => q.eq('status', 'active')],
    ['Uppsägningar (alla typer)', 'customer_contracts', (q) => q.or(registered)],
    ['Avvisade och avbrutna avtal', 'customer_contracts', rejectedOrCancelled],
    ['Aktiva mättillstånd nu', 'metering_permissions', (q) => q.eq('status', 'active')],
    ['Avslutade mättillstånd nu', 'metering_permissions', (q) => q.eq('status', 'ended')],
  ]
  // Count parent points via the composite tenant FK, regardless of how many
  // normalized rows belong to one point. No meter payloads leave PostgREST.
  const pointCounts = async () => {
    try {
      const { count, error } = await tenantSelect(
        companyId,
        'metering_points',
        'id,observations:normalized_metering_values!normalized_metering_values_company_meter_fkey!inner(id)',
        { head: true, count: 'exact' },
      )
        .eq('observations.company_id', companyId)
        .eq('observations.revision_status', 'current')
        .neq('observations.status', 'quarantined')
        .gte('observations.period_start', period.start)
        .lt('observations.period_start', period.end)
      if (!error && count !== null && Number.isSafeInteger(count) && count >= 0) return count
    } catch {
      return null
    }
    return null
  }
  const [temporary, calculated, customers, signings, points] = await Promise.all([
    countE66Quality(companyId, period, '21'),
    countE66Quality(companyId, period, '56'),
    customerCounts(companyId, period),
    firstSignatures(companyId, period),
    pointCounts(),
  ])
  const counts = await mapWithConcurrency(tasks, 3, async ([key, table, apply, columns = 'id']) => {
    try {
      const { count, error } = await apply(tenantSelect(companyId, table, columns, { head: true, count: 'exact' }))
      if (!error && count !== null && Number.isSafeInteger(count) && count >= 0) return [key, count] as const
    } catch {
      // An unavailable source is not an empty cohort.
    }
    return [key, null] as const
  })
  const metrics: Metric = Object.fromEntries(counts)
  // The text statuses and the two numeric wire codes are mutually exclusive.
  const key = 'Preliminära eller beräknade mätvärden'
  const legacy = metrics[key]
  const total = legacy == null || temporary === null || calculated === null ? null : legacy + temporary + calculated
  metrics[key] = Number.isSafeInteger(total) ? total : null
  return {
    ...customers,
    'Nya kunder vid första signering': signings,
    'Unika mätpunkter med mätvärden': points,
    ...metrics,
    'Varav temporära E66-värden (21)': temporary,
    'Varav fastställda beräknade E66-värden (56)': calculated,
  }
}
