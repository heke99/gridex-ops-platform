type Value = { company_id?: unknown; metering_point_id?: unknown; period_start?: unknown; value_kwh?: unknown; quantity_kwh?: unknown }

/** Svaret från gridex_forecast_metering_history_v1 för rader som anges vara hela månader.
 * Täckning, urval och månadsgräns prövas mot riktig SQL i analytics-stockholm-metering-sql.test.ts. */
export function forecastHistoryRows(values: Value[], args: Record<string, string>) {
  const months = new Map<string, { total: number; count: number }>()
  for (const row of values) {
    if (row.company_id !== args.p_company_id || row.metering_point_id !== args.p_metering_point_id) continue
    const month = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit' })
      .format(new Date(String(row.period_start))) + '-01'
    if (month < args.p_from || month > args.p_to) continue
    const sum = months.get(month) ?? { total: 0, count: 0 }
    months.set(month, { total: sum.total + Number(row.value_kwh ?? row.quantity_kwh ?? 0), count: sum.count + 1 })
  }
  return [...months].sort(([a], [b]) => a < b ? -1 : 1).map(([month, { total, count }]) => ({ month, total_kwh: total, value_count: count, coverage: 1 }))
}
