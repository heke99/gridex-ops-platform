import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import {
  resolveInboundAcceptedVersionsRuntime,
  resolveOutboundMessageVersionRuntime,
} from '@/lib/ediel/config'
import { aperakSourceForAssociation } from '@/lib/ediel/rulebook/versionSelector'
import { aperakVersionWindow } from '@/lib/ediel/adminMessageVersion'
import type { EdielMessageRuleRow } from '@/lib/ediel/types'

type SourceFamily = 'PRODAT' | 'UTILTS'
type VersionRow = Pick<EdielMessageRuleRow,
  'id' | 'message_family' | 'message_code' | 'message_standard' | 'version_code' | 'is_active'>
  & Partial<Pick<EdielMessageRuleRow, 'direction' | 'valid_from' | 'valid_to'>>
type RuleGroup<T extends VersionRow> = {
  key: string
  source: SourceFamily | null
  rows: T[]
}

function sourceFor(row: VersionRow, date: string): SourceFamily | null {
  if (row.message_standard !== 'edifact') return null
  try {
    return aperakSourceForAssociation(row.version_code, date)
  } catch {
    return null
  }
}

// En regel in och en regel ut konkurrerar inte. Bara regler som gäller i dag räknas.
function competingRules(rows: VersionRow[], date: string): number {
  const valid = rows.filter(row => row.is_active && (!row.valid_from || row.valid_from <= date) && (!row.valid_to || row.valid_to >= date))
  return Math.max(...(['inbound', 'outbound'] as const).map(direction =>
    valid.filter(row => row.direction !== (direction === 'inbound' ? 'outbound' : 'inbound')).length))
}

// A stored APERAK rule has no original message. Only a registered association
// identifies its source. Never infer one from a prefix, a note or an active flag.
export async function settingsRuleVersions<T extends VersionRow>(
  rules: T[],
  date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date()),
) {
  const groups = new Map<string, RuleGroup<T>>()
  for (const row of rules) {
    const aperak = row.message_family.trim().toUpperCase() === 'APERAK'
    const source = aperak ? sourceFor(row, date) : null
    const key = JSON.stringify([row.message_family, row.message_code, row.message_standard,
      source, aperak && !source ? row.id : null])
    const group = groups.get(key) ?? { key, source, rows: [] }
    group.rows.push(row)
    groups.set(key, group)
  }

  return mapWithConcurrency([...groups.values()], 6, async ({ key, source, rows }) => {
    const { message_family: family, message_code: code, message_standard: standard } = rows[0]
    const group = { key, family, code, standard, source, rows, activeCount: competingRules(rows, date) }
    const failed = (error: string) => ({ ...group, error, outbound: null, inbound: null })
    try {
      if (family.trim().toUpperCase() === 'APERAK') {
        if (!source) return failed('Källfamiljen för APERAK kan inte fastställas.')
        const window = aperakVersionWindow(source, code, date)
        return { ...group, error: null, outbound: window, inbound: window }
      }

      const input = { family, code, standard, date }
      const outbound = await resolveOutboundMessageVersionRuntime(input)
      const inbound = await resolveInboundAcceptedVersionsRuntime(input)
      return { ...group, error: null, outbound, inbound }
    } catch {
      return failed('Det gick inte att läsa versionen för den här regeln.')
    }
  })
}
