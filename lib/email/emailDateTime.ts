// Customer e-mails show instants in Swedish local time (Europe/Stockholm),
// never as raw ISO timestamps (samlad åtgärdsplan 2026-12-19, avsnitt 13 "2v").
const STOCKHOLM_DATE_TIME = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', dateStyle: 'long', timeStyle: 'short',
})

/** A full ISO 8601 instant with a time and a zone, as stored in timestamptz columns. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/

export function isIsoInstant(value: string): boolean {
  return ISO_INSTANT.test(value.trim()) && !Number.isNaN(Date.parse(value.trim()))
}

/**
 * "19 december 2026 10:00" for an ISO instant. Any other text (already
 * formatted, or a bare date) is returned unchanged.
 */
export function formatEmailStockholmDateTime(value: string | null | undefined): string {
  if (!value) return ''
  const text = value.trim()
  if (!isIsoInstant(text)) return text
  return STOCKHOLM_DATE_TIME.format(new Date(text))
}
