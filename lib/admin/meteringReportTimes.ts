// PROV.A29 (R44.3 rad 232). Det faktiska rapportögonblicket per mätvärde, med källa,
// skilt från mättid, mottagningstid, DTM+597 och skapelsetid. Källa: r443/fallprov.jsonl:29
// (K06, K07). Tidsstämpeln sparas och visas som ursprunglig text och konverteras en gång
// till Stockholm i vy och export. Varje läsning och skrivning är bolagsbunden.
import { instantMicros } from '@/lib/billing/underlayIntervals'
import type { MeteringValueRow } from '@/lib/cis/types'
import { meteringTimeLabel } from '@/lib/admin/meteringTime'
import { tenantInsert, tenantSelect } from '@/lib/supabase/tenantQuery'
import { measurementQuarter } from '@/lib/ediel/operations/messages166'

export type MeteringReportTime = { reported_at: string; source: string; source_reference: string }

const ORIGINAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$/
// Inga ersättningar för rapportögonblicket.
const SUBSTITUTE = /(mottagningstid|mottagen|received|dtm\s*\+?\s*597|skapelsetid|created_at|created)/i

export async function recordMeteringReportTime(input: {
  companyId: string; meteringValueId: string; reportedAt: string; source: string; sourceReference: string; actorUserId: string | null
}): Promise<void> {
  checkReport(input)
  const { error } = await tenantInsert(input.companyId, 'metering_value_report_times', {
    metering_value_id: input.meteringValueId, reported_at: input.reportedAt, source: input.source,
    source_reference: input.sourceReference, recorded_by: input.actorUserId,
  })
  if (error) throw error
}

function checkReport(input: { reportedAt: string; source: string }) {
  if (!ORIGINAL.test(input.reportedAt) || !Number.isFinite(Date.parse(input.reportedAt))) throw new Error('metering_report_time_invalid')
  if (SUBSTITUTE.test(input.source)) throw new Error('metering_report_time_substitute_source')
}

type SeriesRow = { id: string; source_ediel_message_id: string | null; source_transaction_reference: string | null
  external_metering_point_id: string | null; is_current: boolean | null }

/**
 * R18: rapporttiden för en mottagen transaktion (meter_reading_series) i bolaget. Kopplingen
 * till källmeddelande och transaktionsreferens läses ur den sparade serien, aldrig ur
 * indata, och databasen prövar den igen. Transaktionen anges med serie-id eller med sin
 * referens, som då måste peka ut exakt en gällande serie i bolaget.
 */
export async function recordReceivedTransactionReportTime(input: {
  companyId: string; seriesId?: string; transactionReference?: string; reportedAt: string; source: string
  sourceReference: string; actorUserId: string | null
}): Promise<string> {
  checkReport(input)
  if (Boolean(input.seriesId) === Boolean(input.transactionReference)) throw new Error('metering_report_time_transaction_required')
  let query = tenantSelect(input.companyId, 'meter_reading_series', 'id,source_ediel_message_id,source_transaction_reference,external_metering_point_id,is_current')
  query = input.seriesId ? query.eq('id', input.seriesId) : query.eq('source_transaction_reference', input.transactionReference!).eq('is_current', true)
  const { data, error } = await query.limit(2)
  if (error) throw error
  const rows = (data ?? []) as unknown as SeriesRow[]
  const series = rows.length === 1 ? rows[0] : null
  if (!series?.source_ediel_message_id || !series.source_transaction_reference) throw new Error('metering_report_time_transaction_not_found')
  const inserted = await tenantInsert(input.companyId, 'metering_value_report_times', {
    meter_reading_series_id: series.id, source_ediel_message_id: series.source_ediel_message_id,
    source_transaction_reference: series.source_transaction_reference, reported_at: input.reportedAt, source: input.source,
    source_reference: input.sourceReference, recorded_by: input.actorUserId,
  })
  if (inserted.error) throw inserted.error
  return series.id
}

/**
 * R18 (K06/K07): de mottagna kvartarna i bolagets meddelande med den separat sparade
 * rapporttiden. measurementQuarter prövar varje kvart mot samma bolag och transaktion och
 * behåller rapportögonblicket oförändrat; registrering och mottagning används inte.
 */
export async function readReceivedQuarterReports(companyId: string, sourceEdielMessageId: string) {
  const message = await tenantSelect(companyId, 'ediel_messages', 'id,environment,parsed_unb_sender_ediel_id,sender_ediel_id')
    .eq('id', sourceEdielMessageId).maybeSingle()
  if (message.error) throw message.error
  const source = message.data as unknown as { id: string; environment: string; parsed_unb_sender_ediel_id: string | null; sender_ediel_id: string | null } | null
  if (!source) return []
  const seriesRead = await tenantSelect(companyId, 'meter_reading_series', 'id,source_ediel_message_id,source_transaction_reference,external_metering_point_id,is_current')
    .eq('source_ediel_message_id', source.id)
  if (seriesRead.error) throw seriesRead.error
  const series = (seriesRead.data ?? []) as unknown as SeriesRow[]
  if (!series.length) return []
  const ids = series.map(row => row.id)
  const [valuesRead, reportsRead] = await Promise.all([
    tenantSelect(companyId, 'meter_reading_values_readable_v1', 'series_id,reading_at,quantity,source_order').in('series_id', ids).order('source_order', { ascending: true }),
    tenantSelect(companyId, 'metering_value_report_times', 'meter_reading_series_id,source_ediel_message_id,source_transaction_reference,reported_at,source,source_reference')
      .in('meter_reading_series_id', ids),
  ])
  if (valuesRead.error) throw valuesRead.error
  if (reportsRead.error) throw reportsRead.error
  type Report = MeteringReportTime & { meter_reading_series_id: string; source_ediel_message_id: string; source_transaction_reference: string }
  const reports = new Map(((reportsRead.data ?? []) as unknown as Report[]).map(row => [row.meter_reading_series_id, row]))
  const values = ((valuesRead.data ?? []) as unknown as { series_id: string; reading_at: string; quantity: string | number; source_order: number }[])
    .sort((a, b) => a.series_id.localeCompare(b.series_id) || a.source_order - b.source_order)
  return values.map(value => {
    const row = series.find(item => item.id === value.series_id)!
    const report = reports.get(row.id) ?? null
    const environment = source.environment === 'production' ? 'production' as const : source.environment === 'test' ? 'test' as const : null
    const scope = { companyId, environment: environment ?? 'test', caseId: row.source_transaction_reference ?? '',
      legalPartyId: source.parsed_unb_sender_ediel_id ?? source.sender_ediel_id ?? '', objectId: row.external_metering_point_id ?? '' }
    // Kvartens etikett i svensk normaltid (UTC+01) utan sommartid.
    const wall = new Date(Date.parse(value.reading_at) + 3_600_000).toISOString().slice(0, 19)
    const linked = report && report.source_ediel_message_id === row.source_ediel_message_id
      && report.source_transaction_reference === row.source_transaction_reference
    return {
      seriesId: row.id, transactionReference: row.source_transaction_reference, readingAt: value.reading_at, quantity: String(value.quantity),
      report: report ? { reported_at: report.reported_at, source: report.source, source_reference: report.source_reference } : null,
      quarter: linked && environment ? measurementQuarter(scope, wall, { ...scope, at: report.reported_at, reference: report.source_reference }) : null,
    }
  })
}

const REPORT_CHUNK = 200
/** Lägger till rapportögonblicket från samma bolag. Saknas det förblir fältet null. */
export async function attachMeteringReportTimes(companyId: string, values: MeteringValueRow[]): Promise<MeteringValueRow[]> {
  if (!companyId) throw new Error('company_required_for_metering_report_times')
  const ids = [...new Set(values.map(value => value.id))]
  if (!ids.length) return values
  const byValue = new Map<string, MeteringReportTime>()
  for (let i = 0; i < ids.length; i += REPORT_CHUNK) {
    const { data, error } = await tenantSelect(companyId, 'metering_value_report_times', 'metering_value_id,reported_at,source,source_reference')
      .in('metering_value_id', ids.slice(i, i + REPORT_CHUNK))
    if (error) throw error
    for (const row of (data ?? []) as unknown as Array<MeteringReportTime & { metering_value_id: string }>) {
      byValue.set(row.metering_value_id, { reported_at: row.reported_at, source: row.source, source_reference: row.source_reference })
    }
  }
  return values.map(value => ({ ...value, report_time: byValue.get(value.id) ?? null }))
}

/** PROV.A29: alla bolagets mätvärden för exporten, sida för sida i fast ordning, utan tyst gräns. */
export async function listCompanyMeteringValuesForExport(companyId: string, pageSize = 1000): Promise<MeteringValueRow[]> {
  if (!companyId) throw new Error('company_required_for_metering_export')
  const rows: MeteringValueRow[] = []
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new Error('metering_export_page_size_invalid')
  let cursor: { time: string; micros: bigint; id: string } | undefined
  for (;;) {
    const query = tenantSelect(companyId, 'metering_values_list_readable_v1', '*')
      .order('read_at', { ascending: false }).order('id', { ascending: true })
    if (cursor) {
      // The inclusive bound seeks directly into the descending time index.
      // Keep all six fractional digits and continue ascending within a tie.
      query.lte('read_at', cursor.time).or(`read_at.lt.${cursor.time},and(read_at.eq.${cursor.time},id.gt.${cursor.id})`)
    }
    const { data, error } = await query.range(0, pageSize - 1)
    if (error) throw error
    const page = (data ?? []) as unknown as MeteringValueRow[]
    if (!page.length) return rows
    for (const { read_at: time, id } of page) {
      const micros = ORIGINAL.test(time) ? instantMicros(time) : null
      if (micros === null || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
        || (cursor && (micros > cursor.micros || (micros === cursor.micros && id <= cursor.id)))) {
        throw new Error('metering_export_cursor_invalid')
      }
      cursor = { time, micros, id }
    }
    rows.push(...page)
  }
}

const cell = (value: string | number | null | undefined) => {
  const text = value === null || value === undefined ? '' : String(value)
  // CSV injection and separators.
  const safe = /^[=+@\t\r]|^-(?![\d.])/.test(text) ? "'" + text : text
  return /[";\n\r]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe
}

/** Export med båda tidsgrunderna: ursprunglig tidsstämpel och Stockholmstid för varje tid. */
export function meteringValuesCsv(values: MeteringValueRow[]): string {
  const header = ['mätvärde', 'mätpunkt', 'kWh', 'mättid (original)', 'mättid (Stockholm)', 'period från (original)',
    'period från (Stockholm)', 'period till (original)', 'period till (Stockholm)', 'rapporttid (original)',
    'rapporttid (Stockholm)', 'rapportkälla', 'rapportreferens']
  const rows = values.map(value => {
    const report = value.report_time ?? null
    return [value.id, value.metering_point_id, value.value_kwh, value.read_at, meteringTimeLabel(value.read_at),
      value.period_start, value.period_start ? meteringTimeLabel(value.period_start) : '',
      value.period_end, value.period_end ? meteringTimeLabel(value.period_end) : '',
      report?.reported_at, report ? meteringTimeLabel(report.reported_at) : '', report?.source, report?.source_reference]
  })
  return [header, ...rows].map(row => row.map(cell).join(';')).join('\r\n') + '\r\n'
}
