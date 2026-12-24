// r4456: 12.4b, NY.20, NY.54, ACK-FRIST-30MIN
import { addEdielAckDeadline } from '@/lib/ediel/ackDeadline'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { tenantInsert, tenantSelect } from '@/lib/supabase/tenantQuery'

/** Only the own physical header can supply the country of either party.
 * Ambiguous identities, malformed codes and other messages keep their existing checks. */
function missingPartyCountries(message: EdielMessageRow): string[] {
  if (message.message_family !== 'PRODAT' || message.direction !== 'inbound' ||
    (message.message_code !== 'Z04' && message.message_code !== 'Z14') || !message.raw_payload) return []
  const { segments, una } = tokenizeEdifact(message.raw_payload)
  const messages = segments.filter(s => s.tag === 'UNH')
  if (messages.length !== 1 || segmentComposite(messages[0], 2, una)[0] !== 'PRODAT') return []
  const end = segments.findIndex(s => s.tag === 'LIN' || s.tag === 'UNT')
  if (end < 0) return []
  const header = segments.slice(messages[0].index + 1, end)
  const bgm = header.filter(s => s.tag === 'BGM')
  if (bgm.length !== 1 || segmentComposite(bgm[0], 1, una)[0] !== message.message_code) return []
  return ['FR', 'DO'].filter(role => {
    const rows = header.filter(s => s.tag === 'NAD' && s.elements[1] === role)
    if (rows.length !== 1) return false
    const country = segmentComposite(rows[0], 9, una)
    return country.length === 1 && /^ *$/.test(country[0])
  })
}

/** Reuse the APERAK alarm key, so a replay or an expired timer cannot
 * create a second task. Do not overwrite the operator's work on replay. */
export async function holdMissingPartyCountry(message: EdielMessageRow, actorUserId: string, companyId: string): Promise<boolean> {
  const missing = missingPartyCountries(message)
  if (!missing.length) return false
  if (message.company_id !== companyId) throw new Error('prodat_party_country_scope_required')
  await assertEdielTenantActor({ companyId, actorUserId, permission: 'communication.write' })
  const dueAt = addEdielAckDeadline(new Date(message.message_received_at ?? '')).toISOString()
  const eventKey = message.id + ':APERAK'
  const parties = missing.map(role => role === 'FR' ? 'avsändarens land (FR)' : 'mottagarens land (DO)').join(' och ')
  const { error } = await tenantInsert(companyId, 'customer_operation_tasks', {
    task_type: 'ediel_response_risk', status: 'open', priority: message.environment === 'production' ? 'critical' : 'high',
    title: 'Svar på ' + message.message_code + ' stoppat – land saknas',
    description: 'Originalet saknar den juridiska ' + parties + '. Kontrollera originalmeddelandet och begär vid behov ett rättat besked från avsändaren. APERAK får inte skickas utan landskod i originalet.',
    due_at: dueAt, created_by: actorUserId, updated_by: actorUserId,
    metadata: { source: 'ediel_ack_deadline', eventKey, cause: 'missing_party_country', answer: 'APERAK',
      edielMessageId: message.id, environment: message.environment, missing, dueAt },
  })
  if (error) {
    if (error.code !== '23505') throw error
    const existing = await tenantSelect(companyId, 'customer_operation_tasks', 'id').eq('task_type', 'ediel_response_risk')
      .eq('metadata->>eventKey', eventKey).eq('metadata->>cause', 'missing_party_country').maybeSingle()
    if (existing.error || !existing.data) throw existing.error ?? error
  }
  return true
}
