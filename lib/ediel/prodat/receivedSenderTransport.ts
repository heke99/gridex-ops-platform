// ID-03, D7, AT-12: ombudet står i UNB och den juridiska avsändaren i NAD+FR. Relationen är en uttrycklig
// post i aktörsregistret: party_id är den juridiska parten, interchange_party_id den som sänder i UNB.
// Bara en avsändare som inte finns i registret får svaret ERC 40 med A903 110 (R-PRODAT-X-009-SVAR, P 26.A §3.3).
// Svaret gäller hela meddelandet (BGM 27) och nämner ingen anläggning eller kund (P 26.A §3.5 s. 100, REV4-P-14).
// En känd avsändare vars ombud saknas eller väntar på granskning får inget svar: det kan vara ett riktigt ombud som
// bara inte är godkänt än, och utan styrkt ombud finns inget stöd för ett nekande svar (REV4-P-14). Det blir ett ärende.
// Databasen prövar uppdraget, både här och igen före effekten (gridex_received_sources.prodat_sender_transport_v1).
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { isFromTestSystem } from '@/lib/ediel/core/testSystem'
import { inboundBusinessEffectsSuppressed } from '@/lib/ediel/inbound/environmentGate'
import { rejectsWholeProdat } from '@/lib/ediel/prodat/prodatDiagnosticProjection'
import { prodatApplicationDiagnostic } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'
import type { EdielMessageRow } from '@/lib/ediel/types'

export const SENDER_TRANSPORT_MANDATE_MISSING = 'PRODAT_SENDER_TRANSPORT_MANDATE_MISSING'
export const SENDER_TRANSPORT_UNDECIDED = 'PRODAT_SENDER_TRANSPORT_UNDECIDED'
export type SenderTransportIssue = EdielRulebookIssue & { lineIndex: number }

// ENV-16 (T 24.A §4.2.1): ZZ är femsiffrigt Ediel-id, 14 är GLN och ZZZ är EIC. Samma id är alltid samma aktör. Olika slags id jämförs aldrig med varandra.
// Fem siffror är alltid ett Ediel-id: ett GLN har tretton siffror och ett EIC sexton tecken.
const idKind = (id: string | undefined, qualifier: string | null | undefined) => /^\d{5}$/.test(id?.trim() ?? '') ? 'ZZ' : qualifier?.trim().toUpperCase() || 'ZZ'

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
  const [transportId, transportKind] = segmentComposite(envelope[0], 2, una), [legalId, legalList, legalAgency] = parties.length === 1 ? segmentComposite(parties[0], 2, una) : []
  const transport = transportId?.trim(), legal = legalId?.trim(), kind = idKind(transport, transportKind)
  if (!transport || !legal || transport === legal) return []

  // Utan bolag finns ingen mottagare att svara för och ingen effekt att spärra.
  if (!message.company_id) return []
  const { supabaseService } = await import('@/lib/supabase/service')
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: { relation?: unknown; known?: unknown } | null; error: unknown }>
  const { data, error } = await rpc('ediel_received_sender_transport_v1', { p_company_id: message.company_id, p_message_id: message.id })
  // Utan besked om relationen väljs varken svar eller effekt.
  if (error || typeof data?.relation !== 'string' || typeof data.known !== 'boolean') throw new Error('prodat_sender_transport_unavailable', { cause: error })
  if (data.relation === 'own' || data.relation === 'registered') return []

  const undecided: SenderTransportIssue[] = [{
    code: SENDER_TRANSPORT_UNDECIDED, severity: 'error', blocking: true, fieldPath: 'UNB/S002/0004', lineIndex: -1,
    title: 'Ombudet är inte godkänt i aktörsregistret',
    description: 'Den som sände filen är inte godkänd som ombud för den part som meddelandet gäller. Inget svar har valts och inget har ändrats.',
  }]
  if (data.relation !== 'missing' || data.known || kind !== 'ZZ' || !/^\d{5}$/.test(legal) || legalList?.trim() !== '160' || legalAgency?.trim() !== 'SVK') return undecided

  const input = { code: message.message_code, rawSegments: segments.map(token => token.raw), una }
  return [{
    code: SENDER_TRANSPORT_MANDATE_MISSING, severity: 'error', blocking: true, fieldPath: 'UNB/S002/0004', lineIndex: -1,
    title: 'Avsändaren finns inte i aktörsregistret',
    description: 'Den part som meddelandet gäller är inte en registrerad aktör, och den som sände filen är inte ett godkänt ombud för den.',
    prodatDiagnostic: prodatApplicationDiagnostic('110', input, [], 'PRODAT26A:§3.3:40/110;ID-03', undefined, 'header'),
  }]
}

const REVIEWS = {
  [SENDER_TRANSPORT_MANDATE_MISSING]: { title: 'Avsändaren finns inte i aktörsregistret',
    description: 'Meddelandet avvisades och ingen ändring gjordes. Kontrollera med nätägaren eller elbolaget vem som sände det. Avsändaren ska finnas i aktörsregistret innan nästa meddelande kan godkännas.' },
  [SENDER_TRANSPORT_UNDECIDED]: { title: 'Ombudet är inte godkänt',
    description: 'Ett ombud har sänt meddelandet för en annan part. Uppdraget saknas eller väntar på granskning i aktörsregistret. Inget svar är sänt och inget är ändrat. Kontrollera uppdraget med parten. Godkänn ombudet i aktörsregistret och behandla sedan meddelandet igen innan svarstiden går ut.' },
}

/** En människa ska veta att avsändaren inte är styrkt. En post per meddelande. Den stängs när meddelandet sedan behandlas. */
export async function reviewMissingSenderTransport(message: EdielMessageRow, issues: readonly { code: string }[]): Promise<void> {
  if (!message.company_id || message.message_family !== 'PRODAT') return
  const code = ([SENDER_TRANSPORT_UNDECIDED, SENDER_TRANSPORT_MANDATE_MISSING] as const).find(own => issues.some(item => item.code === own))
  const { tenantDb } = await import('@/lib/supabase/tenantDb')
  if (code) {
    const saved = await tenantDb(message.company_id).from('ediel_manual_review_items').upsert({
      ediel_message_id: message.id, issue_type: code, status: 'open', ...REVIEWS[code],
    }, { onConflict: 'ediel_message_id,issue_type', ignoreDuplicates: true }) as { error: unknown }
    if (saved.error) throw saved.error
  }
  if (code === SENDER_TRANSPORT_UNDECIDED || !sentByAnother(message.raw_payload)) return
  const rows = tenantDb(message.company_id).from('ediel_manual_review_items') as unknown as { update: (row: object) => { eq: (key: string, value: string) => { eq: (key: string, value: string) => { in: (key: string, values: string[]) => PromiseLike<{ error: unknown }> } } } }
  const closed = await rows.update({ status: 'resolved', updated_at: new Date().toISOString(),
    resolution_notes: 'Meddelandet har behandlats igen och frågan om ombudet är avgjord.' })
    .eq('ediel_message_id', message.id).eq('issue_type', SENDER_TRANSPORT_UNDECIDED).in('status', ['open', 'in_review'])
  if (closed.error) throw closed.error
}

/** Bara ett meddelande där UNB och NAD skiljer sig kan ha haft frågan om ombud. */
function sentByAnother(raw: string | null): boolean {
  if (!raw) return false
  const { segments, una } = tokenizeEdifact(raw), envelope = segments.find(token => token.tag === 'UNB'), party = segments.find(token => token.tag === 'NAD' && segmentComposite(token, 1, una)[0] === 'FR')
  if (!envelope || !party) return false
  const [transport] = segmentComposite(envelope, 2, una)
  return transport?.trim() !== segmentComposite(party, 2, una)[0]?.trim()
}

/** En anläggning som redan avvisas för ett eget fel, eller ett meddelande som avvisas helt, får inget andra fel.
 * En okänd avsändare ska däremot alltid få veta just det: då lämnas inga fel om enskilda anläggningar ut. */
export function senderIssuesToAnswer(found: readonly EdielRulebookIssue[], sender: readonly SenderTransportIssue[]): EdielRulebookIssue[] {
  if (sender.some(item => item.code === SENDER_TRANSPORT_MANDATE_MISSING && rejectsWholeProdat(item.prodatDiagnostic))) return sender.map(({ lineIndex: _, ...item }) => item)
  const rejected = found.filter(item => item.blocking || item.severity === 'error').flatMap(item =>
    item.prodatDiagnostic?.kind === 'field' || item.prodatDiagnostic?.kind === 'application' ? [item.prodatDiagnostic] : [])
  if (rejected.some(item => item.occurrence.scope === 'header' || (item.kind === 'field' && item.fieldNumber === '314'))) return []
  return sender.flatMap(({ lineIndex, ...item }) => rejected.some(own => own.occurrence.lineIndex === lineIndex) ? [] : [item])
}
