// PROV.A29 (R44.3 rad 232). Det faktiska rapportögonblicket per mätvärde, med källa,
// skilt från mättid, mottagningstid, DTM+597 och skapelsetid. Källa: r443/fallprov.jsonl:29
// (K06, K07). Tidsstämpeln sparas och visas som ursprunglig text och konverteras en gång
// till Stockholm i vy och export. Varje läsning och skrivning är bolagsbunden.
import type { MeteringValueRow } from '@/lib/cis/types'
import { meteringTimeLabel } from '@/lib/admin/meteringTime'
import { tenantInsert, tenantSelect } from '@/lib/supabase/tenantQuery'

export type MeteringReportTime = { reported_at: string; source: string; source_reference: string }

const ORIGINAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$/
// Inga ersättningar för rapportögonblicket.
const SUBSTITUTE = /(mottagningstid|mottagen|received|dtm\s*\+?\s*597|skapelsetid|created_at|created)/i

export async function recordMeteringReportTime(input: {
  companyId: string; meteringValueId: string; reportedAt: string; source: string; sourceReference: string; actorUserId: string | null
}): Promise<void> {
  if (!ORIGINAL.test(input.reportedAt) || !Number.isFinite(Date.parse(input.reportedAt))) throw new Error('metering_report_time_invalid')
  if (SUBSTITUTE.test(input.source)) throw new Error('metering_report_time_substitute_source')
  const { error } = await tenantInsert(input.companyId, 'metering_value_report_times', {
    metering_value_id: input.meteringValueId, reported_at: input.reportedAt, source: input.source,
    source_reference: input.sourceReference, recorded_by: input.actorUserId,
  })
  if (error) throw error
}

/** Lägger till rapportögonblicket från samma bolag. Saknas det förblir fältet null. */
export async function attachMeteringReportTimes(companyId: string, values: MeteringValueRow[]): Promise<MeteringValueRow[]> {
  if (!companyId) throw new Error('company_required_for_metering_report_times')
  const ids = [...new Set(values.map(value => value.id))]
  if (!ids.length) return values
  const { data, error } = await tenantSelect(companyId, 'metering_value_report_times', 'metering_value_id,reported_at,source,source_reference')
    .in('metering_value_id', ids)
  if (error) throw error
  const byValue = new Map<string, MeteringReportTime>()
  for (const row of (data ?? []) as unknown as Array<MeteringReportTime & { metering_value_id: string }>) {
    byValue.set(row.metering_value_id, { reported_at: row.reported_at, source: row.source, source_reference: row.source_reference })
  }
  return values.map(value => ({ ...value, report_time: byValue.get(value.id) ?? null }))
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
