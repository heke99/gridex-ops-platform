const formatters = new Map<string, Intl.DateTimeFormat>()

/**
 * Gemensam visning av tid och datum. Servern går i UTC, så en tid utan tidszon
 * blir en eller två timmar fel och kan hamna på fel dag. Här är tiden alltid svensk.
 * Ett ogiltigt datum visas som ett streck, så att en enda dålig rad inte fäller hela sidan.
 */
export function formatSwedishTime(
  value: string | number | Date,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'short', timeStyle: 'medium' },
): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const key = JSON.stringify(options)
  let formatter = formatters.get(key)
  if (!formatter) formatters.set(key, formatter = new Intl.DateTimeFormat('sv-SE', { ...options, timeZone: 'Europe/Stockholm' }))
  return formatter.format(date)
}
