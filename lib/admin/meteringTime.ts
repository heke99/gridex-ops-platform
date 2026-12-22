import { formatAdminDateTime } from '@/lib/ui/format'

const stockholmOffset = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Stockholm', timeZoneName: 'longOffset',
})

/**
 * PROV.A29/R18: the Stockholm label for an original timestamp, converted exactly once.
 * A calendar date stays unchanged. At the autumn transition two instants an hour apart
 * share the same local minute, so the label then carries the UTC offset.
 */
export function meteringTimeLabel(value: string | null | undefined): string {
  if (!value) return '—'
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const instant = new Date(value)
  const label = formatAdminDateTime(instant)
  if (label === '—') return label
  const repeated = [-1, 1].some(hours => formatAdminDateTime(new Date(instant.getTime() + hours * 3_600_000)) === label)
  const offset = repeated ? stockholmOffset.formatToParts(instant)
    .find(part => part.type === 'timeZoneName')?.value.replace(/^GMT/, 'UTC') : null
  return label + (offset ? ' ' + offset : '')
}
