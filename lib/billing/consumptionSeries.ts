/**
 * Gross and net consumption for one metering point (row 4v). They measure the same electricity, so only
 * one of the series may be billed. Overlapping intervals are caught by the interval check; a period that
 * is gross for some days and net for others was not. Which series applies is the grid owner's and the
 * company's decision, so the period is held with a clear reason.
 */
export const MIXED_CONSUMPTION_SERIES_REVIEW =
  'consumption_series_mixed: Mätpunkten har både bruttoförbrukning och nettoförbrukning i perioden. Bara en av serierna får faktureras. Kontrollera med nätägaren vilken som gäller.'

export function mixedConsumptionSeriesReview(rows: ReadonlyArray<Record<string, unknown>>): string | null {
  const net = rows.filter((row) => row.source_direction === 'net_consumption').length
  return net > 0 && net < rows.length ? MIXED_CONSUMPTION_SERIES_REVIEW : null
}
