import {
  resolveInboundAcceptedVersionsRuntime,
  resolveOutboundMessageVersionRuntime,
} from '@/lib/ediel/config'
import { edielVersionFamilyForAssociation } from '@/lib/ediel/rulebook/guideRegistry'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import type { EdielMessageRuleRow } from '@/lib/ediel/types'

type SourceFamily = 'PRODAT' | 'UTILTS'
type RuleGroup = {
  key: string
  source: SourceFamily | null
  rows: EdielMessageRuleRow[]
}

function sourceFor(row: EdielMessageRuleRow, date: string): SourceFamily | null {
  if (row.message_standard !== 'edifact') return null
  try {
    return edielVersionFamilyForAssociation(row.version_code, date)
  } catch {
    return null
  }
}

// A stored APERAK rule has no original message. Only a registered association
// identifies its source. Never infer one from a prefix, a note or an active flag.
export async function settingsRuleVersions(
  rules: EdielMessageRuleRow[],
  date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date()),
) {
  const groups = new Map<string, RuleGroup>()
  for (const row of rules) {
    const aperak = row.message_family.trim().toUpperCase() === 'APERAK'
    const source = aperak ? sourceFor(row, date) : null
    const key = JSON.stringify([row.message_family, row.message_code, row.message_standard,
      source, aperak && !source ? row.id : null])
    const group = groups.get(key) ?? { key, source, rows: [] }
    group.rows.push(row)
    groups.set(key, group)
  }

  return Promise.all([...groups.values()].map(async ({ key, source, rows }) => {
    const { message_family: family, message_code: code, message_standard: standard } = rows[0]
    const group = { key, family, code, standard, source, rows, activeCount: rows.filter(row => row.is_active).length }
    const failed = (error: string) => ({ ...group, error, outbound: null, inbound: null })
    try {
      if (family.trim().toUpperCase() === 'APERAK') {
        if (!source) return failed('Källfamiljen för APERAK kan inte fastställas.')
        const selection = selectRulebookVersion({ family, code, referenceDate: date, sourceMessageFamily: source })
        const window = {
          selectedVersion: selection.selectedVersion,
          currentVersion: selection.selectedVersion,
          previousVersion: selection.previousVersion,
          acceptedVersions: selection.acceptedVersions,
        }
        return { ...group, error: null, outbound: window, inbound: window }
      }

      const input = { family, code, standard, date }
      const outbound = await resolveOutboundMessageVersionRuntime(input)
      const inbound = await resolveInboundAcceptedVersionsRuntime(input)
      return { ...group, error: null, outbound, inbound }
    } catch {
      return failed('Det gick inte att läsa versionen för den här regeln.')
    }
  }))
}
