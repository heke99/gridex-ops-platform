// ID-03, D7, AT-12: ombudet står i UNB och den juridiska avsändaren i NAD+FR. Relationen är en uttrycklig
// post i aktörsregistret: party_id är den juridiska parten, interchange_party_id den som sänder i UNB.
// Saknas den är avsändaren okänd för affären: ERC 40 med A903 110 för varje anläggning (P 26.A §3.3 s. 95).
// Databasen prövar samma post igen före effekten (gridex_received_sources.prodat_sender_transport_v1).
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { isFromTestSystem } from '@/lib/ediel/core/testSystem'
import { inboundBusinessEffectsSuppressed } from '@/lib/ediel/inbound/environmentGate'
import { prodatApplicationDiagnostic } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { prodatRegisterGroups } from '@/lib/ediel/prodat/prodatRegisterGroups'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'
import type { EdielMessageRow } from '@/lib/ediel/types'

export const SENDER_TRANSPORT_MANDATE_MISSING = 'PRODAT_SENDER_TRANSPORT_MANDATE_MISSING'
export type SenderTransportIssue = EdielRulebookIssue & { lineIndex: number }

type Route = { application_reference: string | null; registry_market: string | null; valid_from: string | null; valid_to: string | null }

/** Tom när UNB och NAD är samma part, när registret bär relationen eller när parterna inte går att läsa. */
export async function receivedSenderTransportIssues(message: EdielMessageRow): Promise<SenderTransportIssue[]> {
  const raw = message.raw_payload
  // Aktörstestet och testmiljöns lagrade original besvaras men får aldrig effekt. De ändras inte här.
  if (!raw || message.direction !== 'inbound' || message.message_family !== 'PRODAT' || !['test', 'production'].includes(message.environment)
    || isFromTestSystem(raw) || inboundBusinessEffectsSuppressed(message)) return []
  const { segments, una } = tokenizeEdifact(raw)
  const envelope = segments.filter(token => token.tag === 'UNB'), firstLine = segments.findIndex(token => token.tag === 'LIN')
  if (envelope.length !== 1 || firstLine < 0 || segments.filter(token => token.tag === 'UNH').length !== 1) return []
  const parties = segments.slice(0, firstLine).filter(token => token.tag === 'NAD' && segmentComposite(token, 1, una)[0] === 'FR')
  const transport = segmentComposite(envelope[0], 2, una)[0]?.trim(), legal = parties.length === 1 ? segmentComposite(parties[0], 2, una)[0]?.trim() : ''
  if (!transport || !legal || transport === legal) return []

  const { supabaseService } = await import('@/lib/supabase/service')
  const { data, error } = await supabaseService.from('platform_actor_routes').select('application_reference,registry_market,valid_from,valid_to')
    .ilike('message_family', 'PRODAT').eq('environment', message.environment).eq('party_id', legal).eq('interchange_party_id', transport)
    .eq('is_verified', true).eq('status', 'active')
  // Utan besked om relationen väljs varken svar eller effekt.
  const received = new Date(message.message_received_at ?? message.created_at)
  const day = Number.isFinite(received.getTime()) ? swedishCalendarDay(received) : null
  if (error || !Array.isArray(data) || !day) throw new Error('prodat_sender_transport_unavailable')
  const application = segmentComposite(envelope[0], 7, una)[0] ?? ''
  if ((data as Route[]).some(route => (route.registry_market === null || route.registry_market === 'EL')
    && (!route.application_reference?.trim() || route.application_reference === application)
    && (route.valid_from === null || route.valid_from <= day) && (route.valid_to === null || route.valid_to >= day))) return []

  const input = { code: message.message_code, rawSegments: segments.map(token => token.raw), una }
  return prodatRegisterGroups(segments, una, message.message_code).groups.filter(group => group.registerPosition === 1).map(group => ({
    code: SENDER_TRANSPORT_MANDATE_MISSING, severity: 'error', blocking: true, fieldPath: 'UNB/S002/0004', lineIndex: group.lineIndex,
    title: 'Avsändaren saknar registrerat ombudsuppdrag',
    description: 'Den som sände filen har inget registrerat uppdrag för den part som meddelandet gäller.',
    prodatDiagnostic: prodatApplicationDiagnostic('110', input, group.segments.map(token => token.raw), 'PRODAT26A:§3.3:40/110;ID-03', group.lineIndex),
  }))
}

/** Avvisningen är ett svar till ombudet. En människa ska också veta att relationen saknas. En post per meddelande. */
export async function reviewMissingSenderTransport(message: EdielMessageRow, issues: readonly { code: string }[]): Promise<void> {
  if (!message.company_id || !issues.some(item => item.code === SENDER_TRANSPORT_MANDATE_MISSING)) return
  const { tenantDb } = await import('@/lib/supabase/tenantDb')
  const saved = await tenantDb(message.company_id).from('ediel_manual_review_items').upsert({
    ediel_message_id: message.id, issue_type: SENDER_TRANSPORT_MANDATE_MISSING, status: 'open',
    title: 'Avsändaren är inte registrerad som ombud',
    description: 'Meddelandet avvisades och ingen ändring gjordes. Kontrollera med nätägaren eller elbolaget vilket ombud de använder. Uppgiften ska finnas i aktörsregistret innan nästa meddelande kan godkännas.',
  }, { onConflict: 'ediel_message_id,issue_type', ignoreDuplicates: true }) as { error: unknown }
  if (saved.error) throw saved.error
}

/** En anläggning som redan avvisas för ett eget fel, eller ett meddelande som avvisas helt, får inget andra fel. */
export function senderIssuesToAnswer(found: readonly EdielRulebookIssue[], sender: readonly SenderTransportIssue[]): EdielRulebookIssue[] {
  const rejected = found.filter(item => item.blocking || item.severity === 'error').flatMap(item =>
    item.prodatDiagnostic?.kind === 'field' || item.prodatDiagnostic?.kind === 'application' ? [item.prodatDiagnostic] : [])
  if (rejected.some(item => item.occurrence.scope === 'header' || (item.kind === 'field' && item.fieldNumber === '314'))) return []
  return sender.flatMap(({ lineIndex, ...item }) => rejected.some(own => own.occurrence.lineIndex === lineIndex) ? [] : [item])
}

function swedishCalendarDay(value: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' }).format(value)
}
