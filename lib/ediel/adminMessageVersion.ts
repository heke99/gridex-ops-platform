import {
  resolveInboundAcceptedVersionsRuntime,
  resolveOutboundMessageVersionRuntime,
  type ResolvedVersionWindow,
} from '@/lib/ediel/config'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import type { EdielMessageRow } from '@/lib/ediel/types'

export function aperakVersionWindow(
  sourceMessageFamily: 'PRODAT' | 'UTILTS',
  code: string,
  referenceDate: string,
): ResolvedVersionWindow {
  const selection = selectRulebookVersion({ family: 'APERAK', code, referenceDate, sourceMessageFamily })
  return {
    selectedVersion: selection.selectedVersion,
    currentVersion: selection.selectedVersion,
    previousVersion: selection.previousVersion,
    acceptedVersions: selection.acceptedVersions,
    selectedRule: null,
    currentRule: null,
    previousRule: null,
  }
}

// Display only. The stored version, a route default or parsed metadata cannot
// identify the original of an acknowledgement or authorize a send.
export async function messageVersionWindow(
  message: EdielMessageRow,
  original: EdielMessageRow | null,
): Promise<ResolvedVersionWindow | null> {
  const family = message.message_family
  const code = String(message.message_code)
  const standard = message.message_standard
  const inbound = message.direction === 'inbound'
  const timestamp = (inbound ? message.message_received_at : message.message_created_at) ?? message.created_at
  if (!timestamp) return null
  try {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(timestamp) ? timestamp :
      new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date(timestamp))
    if (family === 'APERAK') {
      if (!message.company_id || !message.related_message_id || !original ||
          original.id !== message.related_message_id || original.company_id !== message.company_id ||
          original.environment !== message.environment || original.direction !== (inbound ? 'outbound' : 'inbound') ||
          standard !== 'edifact' || original.message_standard !== 'edifact') return null
      const source = original.message_family === 'UTILTS_ERR' ? 'UTILTS' : original.message_family
      if (source !== 'PRODAT' && source !== 'UTILTS') return null
      return aperakVersionWindow(source, code, date)
    }
    const input = { family, code, standard, date }
    return inbound
      ? await resolveInboundAcceptedVersionsRuntime(input)
      : await resolveOutboundMessageVersionRuntime({ ...input, environment: message.environment })
  } catch {
    // No guide for the historical date, or no readable version evidence.
    return null
  }
}
