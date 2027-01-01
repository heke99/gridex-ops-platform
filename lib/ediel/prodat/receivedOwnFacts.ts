// SIM-12: svar som reglerna låser utan att en människa behöver välja. Allt annat lämnas orört och blir ett ärende.
//  40/103  samma BGM-id från samma avsändare igen (ACK-09, P 26.A §3.3 s. 94)
//  40/105  anläggningen finns inte hos bolaget och ärendet är inte vårt (ACK-T25, KS avsnitt om okänd anläggning)
//  42/226  Z14 bär en ärendereferens som inte hör till något eget Z13 (P §2.2 s. 23, ACK-T26)
//  42/224  Z10 har samma nya och gamla mätarnummer (EL-T21)
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { isFromTestSystem } from '@/lib/ediel/core/testSystem'
import { inboundBusinessEffectsSuppressed } from '@/lib/ediel/inbound/environmentGate'
import { prodatApplicationDiagnostic, prodatFieldDiagnostic, type ProdatDiagnostic } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { prodatRegisterGroups } from '@/lib/ediel/prodat/prodatRegisterGroups'
import type { SenderTransportIssue } from '@/lib/ediel/prodat/receivedSenderTransport'
import type { EdielMessageRow } from '@/lib/ediel/types'

// Handläggare kan registrera en ny anläggning (PM.14, NY.61). Bara en entydigt främmande Z04L/LK får ett automatiskt nej.
export type RefusalReason = 'point_unknown'
const CHOSEN_CODES = ['Z04', 'Z05']
const NEEDS_OWN_POINT = ['Z06', 'Z10']
const PLAIN = /^[A-Za-z0-9 ./-]{3,35}$/
type Group = ReturnType<typeof prodatRegisterGroups>['groups'][number]

/** Svarar inte databasen avbryts behandlingen, så att meddelandet prövas igen. Ett läsfel får aldrig bli ett godkännande. */
export async function receivedOwnFactIssues(message: EdielMessageRow): Promise<SenderTransportIssue[]> {
  const raw = message.raw_payload, companyId = message.company_id, code = message.message_code
  if (!raw || !companyId || message.direction !== 'inbound' || message.message_family !== 'PRODAT'
    || isFromTestSystem(raw) || inboundBusinessEffectsSuppressed(message)) return []
  const { segments, una } = tokenizeEdifact(raw), firstLine = segments.findIndex(token => token.tag === 'LIN')
  if (firstLine < 0 || segments.filter(token => token.tag === 'UNH').length !== 1) return []
  const groups = prodatRegisterGroups(segments, una, code).groups.filter(group => group.registerPosition === 1)
  const input = { code, rawSegments: segments.map(token => token.raw), una }
  const issue = (group: Pick<Group, 'lineIndex'>, name: string, fieldPath: string, title: string, prodatDiagnostic: ProdatDiagnostic): SenderTransportIssue =>
    ({ code: name, severity: 'error', blocking: true, fieldPath, title, description: title, lineIndex: group.lineIndex, prodatDiagnostic })
  const reference = (group: Group, qualifier: string) => {
    const found = group.segments.filter(token => token.tag === 'RFF').map(token => segmentComposite(token, 1, una)).filter(parts => parts[0] === qualifier)
    return found.length === 1 ? found[0][1] ?? '' : ''
  }

  // En dubblett avvisar hela meddelandet (BGM 27) med ett enda fel (P 26.A §3.5 s. 100).
  if (await receivedBefore(message, raw)) return [issue({ lineIndex: -1 }, 'PRODAT_DOCUMENT_RECEIVED_BEFORE', 'BGM/C106/1004',
    'Samma meddelande har redan tagits emot.', prodatApplicationDiagnostic('103', input, [], 'PRODAT26A:§3.3:40/103', undefined, 'header'))]

  const chosen = CHOSEN_CODES.includes(code) ? await chosenAnswers(message, companyId) : new Map<number, RefusalReason>()
  const issues: SenderTransportIssue[] = []
  for (const group of groups) {
    const scope = group.segments.map(token => token.raw), point = group.itemId ?? '', li = reference(group, 'LI')
    if (code === 'Z10') {
      const own = reference(group, 'MG')
      if (own && own === reference(group, 'Z02')) {
        issues.push(issue(group, 'PRODAT_METER_NUMBER_UNCHANGED', 'RFF+MG', 'Det nya mätarnumret är samma som det gamla.',
          prodatFieldDiagnostic('224', 'invalid', input, scope, 'EL-T21:42/224', group.lineIndex, 'object')))
        continue
      }
    }
    if (code === 'Z14') {
      if (PLAIN.test(li) && !await ownCase(message, companyId, li)) issues.push(issue(group, 'PRODAT_CASE_REFERENCE_UNKNOWN', 'RFF+LI',
        'Ärendereferensen hör inte till någon egen begäran.', prodatFieldDiagnostic('226', 'invalid', input, scope, 'ACK-T26:42/226', group.lineIndex, 'object')))
      continue
    }
    const refusal = chosen.get(group.lineIndex + 1)
    const automatic = !refusal && code === 'Z04' && groups.length === 1 && !chosen.size
      && await canRejectUnknownConfirmation(message, companyId, group, point, li)
    if (automatic || (refusal && (await groupRefusals(message, companyId, group, point, li)).includes(refusal))) {
      issues.push(issue(group, 'PRODAT_INSTALLATION_UNKNOWN', 'LIN/C212/7140', 'Anläggningen finns inte hos bolaget.',
        prodatApplicationDiagnostic('105', input, scope, 'PRODAT26A:§3.3:40/105;ACK-T25', group.lineIndex)))
      continue
    }
    if (!NEEDS_OWN_POINT.includes(code) || !PLAIN.test(point) || !PLAIN.test(li)) continue
    if (await ownPoint(message, companyId, point) || await ownCase(message, companyId, li)) continue
    issues.push(issue(group, 'PRODAT_INSTALLATION_UNKNOWN', 'LIN/C212/7140', 'Anläggningen finns inte hos bolaget.',
      prodatApplicationDiagnostic('105', input, scope, 'PRODAT26A:§3.3:40/105;ACK-T25', group.lineIndex)))
  }
  return issues
}

async function canRejectUnknownConfirmation(message: EdielMessageRow, companyId: string, group: Group, point: string, li: string) {
  if (!/^\d{18}$/.test(point) || group.identityAgency !== '9' || !PLAIN.test(li) || message.customer_id
    || message.metering_point_id || message.site_id || message.switch_request_id || message.outbound_request_id) return false
  const { segments, una } = tokenizeEdifact(message.raw_payload!)
  const bgm = segments.filter(row => row.tag === 'BGM')
  const reasons = group.segments.flatMap((row, i, all) => row.tag === 'CCI' && segmentComposite(row, 2, una)[0] === 'Z13'
    && all[i + 1]?.tag === 'CAV' ? [segmentComposite(all[i + 1], 1, una)[0]] : [])
  const parties = group.segments.filter(row => row.tag === 'NAD' && segmentComposite(row, 1, una)[0] === 'UD')
  if (bgm.length !== 1 || segmentComposite(bgm[0], 3, una)[0] !== '9' || parties.length !== 1
    || reasons.length !== 1 || !['Z22', 'Z23'].includes(reasons[0])) return false
  const installations = group.segments.filter(row => row.tag === 'NAD' && segmentComposite(row, 1, una)[0] === 'IT')
  if (installations.length !== 1 || segmentComposite(installations[0], 2, una)[0] !== point) return false
  const [customer, type, agency] = segmentComposite(parties[0], 2, una)
  if (!/^(?:\d{10}|\d{12})$/.test(customer) || !['SE1', 'SE2'].includes(type) || agency !== '260'
    || await ownCase(message, companyId, li) || await ownPoint(message, companyId, point)
    || await sentContains(message, companyId, customer.slice(-10))) return false
  const { supabaseService } = await import('@/lib/supabase/service')
  const { data, error } = await supabaseService.rpc('ediel_z04_without_candidate_v1', {
    p_company_id: companyId, p_message_id: message.id, p_point: point, p_li: li, p_customer: customer,
  })
  // Före migrering eller vid ofullständig läsning ligger ärendet kvar för granskning.
  return !error && data === true
}

/** Skälen som reglerna tillåter och som är sanna för raden. Anvisning (Z26) och mottagning av el (Z70) gäller ofta en ny anläggning. */
async function groupRefusals(message: EdielMessageRow, companyId: string, group: Group, point: string, li: string): Promise<RefusalReason[]> {
  const { una } = tokenizeEdifact(message.raw_payload ?? ''), at = group.segments.findIndex(token => token.tag === 'CCI' && segmentComposite(token, 2, una)[0] === 'Z13')
  const subtype = at >= 0 && group.segments[at + 1]?.tag === 'CAV' ? segmentComposite(group.segments[at + 1], 1, una)[0] ?? '' : ''
  if (!subtype || ['Z26', 'Z70'].includes(subtype) || !PLAIN.test(point) || !PLAIN.test(li) || await ownCase(message, companyId, li)) return []
  if (!await ownPoint(message, companyId, point)) return ['point_unknown']
  // ACK-T26 gäller Z14V. En oklar referens för Z04 ger inget säkert avslag.
  return []
}

/** Uppgifterna en person behöver för att svara, per rad (LIN räknat från 1). Läser bara det egna bolaget. */
export type AnswerLine = { line: number; point: string | null; reference: string | null; start: string | null; refusals: RefusalReason[] }
export async function receivedAnswerLines(message: EdielMessageRow, lines: readonly number[]): Promise<AnswerLine[]> {
  const raw = message.raw_payload, code = message.message_code
  if (!raw || !message.company_id || !code) return []
  const { segments, una } = tokenizeEdifact(raw), result: AnswerLine[] = []
  for (const group of prodatRegisterGroups(segments, una, code).groups.filter(own => lines.includes(own.lineIndex + 1))) {
    const values = (tag: string, qualifiers: string[]) => group.segments.filter(token => token.tag === tag).map(token => segmentComposite(token, 1, una)).filter(parts => qualifiers.includes(parts[0]))
    const references = values('RFF', ['LI']), dates = values('DTM', code === 'Z05' ? ['93'] : ['92']), point = group.itemId ?? '', li = references.length === 1 ? references[0][1] ?? '' : ''
    result.push({ line: group.lineIndex + 1, point: point || null, reference: li || null, start: dates.length === 1 && /^\d{8}/.test(dates[0][1] ?? '') ? dates[0][1].slice(0, 8).replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3') : null,
      refusals: CHOSEN_CODES.includes(code) ? await groupRefusals(message, message.company_id, group, point, li) : [] })
  }
  return result
}

/** Avslutad med anteckning. Samma spärr finns vid köandet för prövningar som redan pågår. */
export async function repliedOutsideEdiel(message: EdielMessageRow): Promise<boolean> {
  if (!message.company_id || message.direction !== 'inbound' || message.message_family !== 'PRODAT') return false
  const { data, error } = await (await ownRows(message.company_id))('ediel_answer_choices').eq('message_id', message.id).eq('choice', 'elsewhere').limit(1)
  if (error && ['42P01', 'PGRST205'].includes(String((error as { code?: string }).code))) return false
  if (error || !Array.isArray(data)) throw new Error('prodat_own_facts_unavailable')
  return data.length > 0
}

async function chosenAnswers(message: EdielMessageRow, companyId: string): Promise<Map<number, RefusalReason | null>> {
  const { data, error } = await (await ownRows(companyId))('ediel_answer_choices', 'line_no,reason,choice').eq('message_id', message.id).limit(1000)
  // Innan tabellen finns i databasen kan ingen ha valt ett svar. Mottagningen ska då gå som förut.
  if (error && ['42P01', 'PGRST205'].includes(String((error as { code?: string }).code))) return new Map()
  if (error || !Array.isArray(data)) throw new Error('prodat_own_facts_unavailable')
  // Även ett valt byte eller ett svar utanför Ediel spärrar ett nytt automatiskt nej.
  const elsewhere = data.some(row => row.choice === 'elsewhere')
  return new Map((data as { line_no: number; choice: string; reason: RefusalReason }[])
    .map(row => [row.line_no, !elsewhere && row.choice === 'refuse' ? row.reason : null]))
}

type Reply = { data: unknown; error: unknown }
const some = async (query: PromiseLike<Reply>): Promise<boolean> => {
  const { data, error } = await query
  if (error || !Array.isArray(data)) throw new Error('prodat_own_facts_unavailable')
  return data.length > 0
}
type OwnRows = { [Name in 'eq' | 'neq' | 'lt' | 'like']: (column: string, value: string) => OwnRows } & PromiseLike<Reply>
  & { in: (column: string, values: string[]) => OwnRows; or: (filter: string) => OwnRows; order: (column: string, options: { ascending: boolean }) => OwnRows; limit: (count: number) => OwnRows }
/** Läser bara det egna bolagets rader. */
const ownRows = async (companyId: string) => {
  const db = (await import('@/lib/supabase/tenantDb')).tenantDb(companyId)
  return (table: string, columns = 'id') => db.from(table).select(columns) as OwnRows
}

/** Ett tidigare original med samma BGM-id, kod och juridiska avsändare, i en annan överföring. Ett original som
 * avvisades med CONTRL har aldrig tagits emot och räknas inte. */
async function receivedBefore(message: EdielMessageRow, raw: string): Promise<boolean> {
  const own = documentIdentity(raw)
  if (!own) return false
  const { data, error } = await (await ownRows(message.company_id!))('ediel_messages', 'id,raw_payload,created_at,syntax_check_status,contrl_status')
    .eq('environment', message.environment).eq('direction', 'inbound').eq('message_family', 'PRODAT')
    .eq('message_code', message.message_code).eq('external_reference', own.document).neq('id', message.id).lt('created_at', message.created_at)
    .order('created_at', { ascending: true }).limit(50)
  if (error || !Array.isArray(data)) throw new Error('prodat_own_facts_unavailable')
  const candidates = (data as { id: string; raw_payload: string | null; syntax_check_status: string | null; contrl_status: string | null }[]).filter(row => {
    const earlier = row.raw_payload ? documentIdentity(row.raw_payload) : null
    return earlier?.document === own.document && earlier.sender === own.sender && earlier.interchange !== own.interchange
      && row.syntax_check_status !== 'failed' && row.contrl_status !== 'negative'
  })
  if (!candidates.length) return false
  // Bara ett original som faktiskt togs emot: vårt positiva CONTRL på det finns.
  return some((await ownRows(message.company_id!))('ediel_messages').eq('environment', message.environment)
    .eq('direction', 'outbound').eq('message_family', 'CONTRL').eq('ack_outcome', 'positive').in('related_message_id', candidates.map(row => row.id)).limit(1))
}

function documentIdentity(raw: string): { document: string; sender: string; interchange: string } | null {
  const { segments, una } = tokenizeEdifact(raw), first = segments.findIndex(token => token.tag === 'LIN')
  const header = first < 0 ? segments : segments.slice(0, first)
  const unb = header.filter(token => token.tag === 'UNB'), bgm = header.filter(token => token.tag === 'BGM')
  const from = header.filter(token => token.tag === 'NAD' && segmentComposite(token, 1, una)[0] === 'FR')
  if (unb.length !== 1 || bgm.length !== 1 || from.length !== 1) return null
  const document = segmentComposite(bgm[0], 2, una)[0] ?? '', sender = segmentComposite(from[0], 2, una)[0] ?? '', interchange = segmentComposite(unb[0], 5, una)[0] ?? ''
  return document && sender && interchange ? { document, sender, interchange } : null
}

// En möjlig träff får bara stoppa ett avslag om okänd anläggning eller referens.
// Den är aldrig bevis för någon viss anläggning eller ett visst byte.
async function sentContains(message: EdielMessageRow, companyId: string, value: string): Promise<boolean> {
  return some((await ownRows(companyId))('ediel_messages').eq('environment', message.environment)
    .eq('direction', 'outbound').eq('message_family', 'PRODAT').like('raw_payload', `%${value}%`).limit(1))
}

async function ownPoint(message: EdielMessageRow, companyId: string, point: string): Promise<boolean> {
  const rows = await ownRows(companyId)
  return await some(rows('metering_points')
    .or(['ediel_metering_point_id', 'metering_point_id', 'meter_point_id', 'normalized_metering_point_id'].map(column => `${column}.eq."${point}"`).join(',')).limit(1))
    || await some(rows('customer_sites').eq('facility_id', point).limit(1))
    || await some(rows('metering_permission_sites').eq('facility_id', point).limit(1))
    || await some(rows('external_contract_intakes').or(`facility_id.eq."${point}",meter_point_id.eq."${point}"`).limit(1))
    || sentContains(message, companyId, point)
}

async function ownCase(message: EdielMessageRow, companyId: string, li: string): Promise<boolean> {
  const rows = await ownRows(companyId)
  return await some(rows('supplier_switch_requests').eq('rff_li_reference', li).limit(1))
    || await some(rows('metering_permissions').eq('rff_li_reference', li).limit(1))
    || sentContains(message, companyId, li)
}
