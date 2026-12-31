// SIM-12: svar som reglerna låser utan att en människa behöver välja. Allt annat lämnas orört och blir ett ärende.
//  40/103  samma BGM-id från samma avsändare igen (ACK-09, P 26.A §3.3 s. 94)
//  40/105  anläggningen finns inte hos bolaget och ärendet är inte vårt (ACK-T25, KS avsnitt om okänd anläggning)
//  42/226  Z14 bär en ärendereferens som inte hör till något eget Z13 (P §2.2 s. 23, ACK-T26)
//  42/224  Z10 har samma nya och gamla mätarnummer (EL-T21)
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { isFromTestSystem } from '@/lib/ediel/core/testSystem'
import { inboundBusinessEffectsSuppressed } from '@/lib/ediel/inbound/environmentGate'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { prodatApplicationDiagnostic, prodatFieldDiagnostic, type ProdatDiagnostic } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { prodatRegisterGroups } from '@/lib/ediel/prodat/prodatRegisterGroups'
import type { SenderTransportIssue } from '@/lib/ediel/prodat/receivedSenderTransport'
import type { EdielMessageRow } from '@/lib/ediel/types'

// Z04A, Z04D och bilaterala starter gäller ofta en anläggning vi inte har. Där är okänd anläggning inget fel.
const OWN_REQUEST_REASONS = ['Z22', 'Z23', 'Z24']
const PLAIN = /^[A-Za-z0-9 ./-]{3,35}$/
type Group = ReturnType<typeof prodatRegisterGroups>['groups'][number]

/** Går underlaget inte att läsa väljs inget svar här. Då gäller den vanliga vägen med ärende till handläggare. */
export async function receivedOwnFactIssues(message: EdielMessageRow): Promise<SenderTransportIssue[]> {
  try { return await assess(message) } catch { return [] }
}

async function assess(message: EdielMessageRow): Promise<SenderTransportIssue[]> {
  const raw = message.raw_payload, companyId = message.company_id, code = message.message_code
  if (!raw || !companyId || message.direction !== 'inbound' || message.message_family !== 'PRODAT'
    || isFromTestSystem(raw) || inboundBusinessEffectsSuppressed(message)) return []
  const { segments, una } = tokenizeEdifact(raw), firstLine = segments.findIndex(token => token.tag === 'LIN')
  if (firstLine < 0 || segments.filter(token => token.tag === 'UNH').length !== 1) return []
  const groups = prodatRegisterGroups(segments, una, code).groups.filter(group => group.registerPosition === 1)
  const input = { code, rawSegments: segments.map(token => token.raw), una }
  const issue = (group: Group, name: string, fieldPath: string, title: string, prodatDiagnostic: ProdatDiagnostic): SenderTransportIssue =>
    ({ code: name, severity: 'error', blocking: true, fieldPath, title, description: title, lineIndex: group.lineIndex, prodatDiagnostic })
  const reference = (group: Group, qualifier: string) => {
    const found = group.segments.filter(token => token.tag === 'RFF').map(token => segmentComposite(token, 1, una)).filter(parts => parts[0] === qualifier)
    return found.length === 1 ? found[0][1] ?? '' : ''
  }

  if (await receivedBefore(message, raw)) return groups.map(group => issue(group, 'PRODAT_DOCUMENT_RECEIVED_BEFORE', 'BGM/C106/1004',
    'Samma meddelande har redan tagits emot.', prodatApplicationDiagnostic('103', input, group.segments.map(token => token.raw), 'PRODAT26A:§3.3:40/103', group.lineIndex)))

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
    const reasons = prodatCharacteristicValues('223', group.segments, una)
    const applies = ['Z05', 'Z06', 'Z10'].includes(code) || (code === 'Z04' && reasons.length === 1 && OWN_REQUEST_REASONS.includes(reasons[0]))
    if (!applies || !PLAIN.test(point) || !PLAIN.test(li)) continue
    if (await ownPoint(message, companyId, point) || await ownCase(message, companyId, li)) continue
    issues.push(issue(group, 'PRODAT_INSTALLATION_UNKNOWN', 'LIN/C212/7140', 'Anläggningen finns inte hos bolaget.',
      prodatApplicationDiagnostic('105', input, scope, 'PRODAT26A:§3.3:40/105;ACK-T25', group.lineIndex)))
  }
  return issues
}

type Reply = { data: unknown; error: unknown }
const some = async (query: PromiseLike<Reply>): Promise<boolean> => {
  const { data, error } = await query
  if (error || !Array.isArray(data)) throw new Error('prodat_own_facts_unavailable')
  return data.length > 0
}
const service = async () => (await import('@/lib/supabase/service')).supabaseService

/** Ett tidigare original med samma BGM-id, kod och juridiska avsändare, i en annan överföring. Ett original som
 * avvisades med CONTRL har aldrig tagits emot och räknas inte. */
async function receivedBefore(message: EdielMessageRow, raw: string): Promise<boolean> {
  const own = documentIdentity(raw)
  if (!own) return false
  const { data, error } = await (await service()).from('ediel_messages').select('id,raw_payload,created_at,syntax_check_status,contrl_status')
    .eq('company_id', message.company_id!).eq('environment', message.environment).eq('direction', 'inbound').eq('message_family', 'PRODAT')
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
  return some((await service()).from('ediel_messages').select('id').eq('company_id', message.company_id!).eq('environment', message.environment)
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

async function sentContains(message: EdielMessageRow, companyId: string, value: string): Promise<boolean> {
  return some((await service()).from('ediel_messages').select('id').eq('company_id', companyId).eq('environment', message.environment)
    .eq('direction', 'outbound').eq('message_family', 'PRODAT').like('raw_payload', `%${value}%`).limit(1))
}

async function ownPoint(message: EdielMessageRow, companyId: string, point: string): Promise<boolean> {
  const db = await service()
  return await some(db.from('metering_points').select('id').eq('company_id', companyId)
    .or(['ediel_metering_point_id', 'metering_point_id', 'meter_point_id', 'normalized_metering_point_id'].map(column => `${column}.eq."${point}"`).join(',')).limit(1))
    || await some(db.from('customer_sites').select('id').eq('company_id', companyId).eq('facility_id', point).limit(1))
    || await some(db.from('metering_permission_sites').select('id').eq('company_id', companyId).eq('facility_id', point).limit(1))
    || await some(db.from('external_contract_intakes').select('id').eq('company_id', companyId).or(`facility_id.eq."${point}",meter_point_id.eq."${point}"`).limit(1))
    || sentContains(message, companyId, point)
}

async function ownCase(message: EdielMessageRow, companyId: string, li: string): Promise<boolean> {
  const db = await service()
  return await some(db.from('supplier_switch_requests').select('id').eq('company_id', companyId).eq('rff_li_reference', li).limit(1))
    || await some(db.from('metering_permissions').select('id').eq('company_id', companyId).eq('rff_li_reference', li).limit(1))
    || sentContains(message, companyId, li)
}
