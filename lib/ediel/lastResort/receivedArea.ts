// NY.48, NY.49, SV.08. Endast ett styrkt hinder för det egna objektet får ge 42/260.
import type { EdielMessageRow } from '@/lib/ediel/types'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { prodatRegisterGroups } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { prodatFieldDiagnostic, prodatLocalDiagnostic } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { prodatCharacteristicValues } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'
import { supplyReceptionPeriod, swedishDay } from './supplyReception'

type Lookup = (name: string, args: Record<string, string>) => PromiseLike<{
  data: { companyId: string, environment: string, gridArea: string, day: string, decision: string } | null
  error: unknown
}>

export type ReceivedAreaDecision = {
  companyId: string
  environment: EdielMessageRow['environment']
  lineIndex: number
  pointId: string | null
  startDay: string | null
  documentDay: string | null
  gridArea: string | null
  decision: 'pending' | 'positive' | 'negative'
}

/** Per LIN, before any deadline fallback. Only unambiguous routing can establish a refusal. */
export async function receivedAreaDecisions(message: EdielMessageRow): Promise<ReceivedAreaDecision[]> {
  return (await assess(message)).map(entry => entry.result)
}

export async function receivedAreaIssues(message: EdielMessageRow): Promise<EdielRulebookIssue[]> {
  return (await assess(message)).flatMap(entry => entry.issue ? [entry.issue] : [])
}

export const AREA_DECISION_PENDING = 'LAST_RESORT_AREA_DECISION_PENDING'
export type ReceivedAreaIssue = EdielRulebookIssue & { undecidedLine?: number }
type Hold = (name: string, args: Record<string, string | null>) => PromiseLike<{
  data: { companyId: string, messageId: string, environment: string, hold: boolean } | null
  error: unknown
}>

/** Beskeden till svarskedjan. Ett oklart område ger ett internt fynd utan felkod. Det håller hela svaret,
 * eftersom ett meddelande besvaras en gång. Bolag utan påslagen roll får samma fynd som förut. */
export async function receivedAreaAnswerIssues(message: EdielMessageRow): Promise<ReceivedAreaIssue[]> {
  const entries = await assess(message)
  const issues = entries.flatMap(entry => entry.issue ? [entry.issue] : [])
  const waiting = entries.map(entry => entry.result).filter(result => result.decision === 'pending')
  if (!waiting.length) return issues
  const days = waiting.flatMap(row => [row.documentDay, row.startDay]).filter((day): day is string => day !== null).sort()
  const { supabaseService } = await import('@/lib/supabase/service')
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Hold)('gridex_last_resort_area_hold_v1', {
    p_company_id: message.company_id ?? null, p_message_id: message.id, p_environment: message.environment,
    p_from: days[0] ?? null, p_to: days.at(-1) ?? null,
  })
  // Utan besked om rollen går det inte att veta om svaret ska vänta. Inget svar väljs då.
  if (error || typeof data?.hold !== 'boolean' || data.companyId !== message.company_id || data.messageId !== message.id
    || data.environment !== message.environment) throw new Error('last_resort_area_hold_unavailable')
  if (!data.hold) return issues
  const reason = 'Det är inte avgjort vilken leverantör som är utsedd för nätområdet.'
  return [...issues, ...waiting.map(row => ({ code: AREA_DECISION_PENDING, severity: 'error' as const, blocking: true,
    fieldPath: 'RFF+Z05', title: 'Nätområdet är inte avgjort', description: reason, undecidedLine: row.lineIndex,
    prodatDiagnostic: prodatLocalDiagnostic('internal', 'NY.48', reason) }))]
}

/** En anläggning som ändå avvisas för ett eget fel, eller ett meddelande som avvisas helt, väntar inte på området. */
export function areaIssuesToAnswer(found: readonly EdielRulebookIssue[], area: readonly ReceivedAreaIssue[]): EdielRulebookIssue[] {
  const rejected = found.filter(item => item.blocking || item.severity === 'error').flatMap(item =>
    item.prodatDiagnostic?.kind === 'field' || item.prodatDiagnostic?.kind === 'application' ? [item.prodatDiagnostic] : [])
  const whole = rejected.some(item => item.occurrence.scope === 'header' || (item.kind === 'field' && item.fieldNumber === '314'))
  return area.flatMap(({ undecidedLine, ...item }) => undecidedLine !== undefined
    && (whole || rejected.some(own => own.occurrence.lineIndex === undecidedLine)) ? [] : [item])
}

async function assess(message: EdielMessageRow) {
  const { company_id: companyId, environment, raw_payload: raw } = message
  if (!companyId || !raw || message.direction !== 'inbound' || message.message_family !== 'PRODAT'
    || message.message_code !== 'Z04' || !['test','production'].includes(environment)) return []
  const { segments, una } = tokenizeEdifact(raw)
  if (segments.filter(t => t.tag === 'UNH').length !== 1) return []
  const header = segments.slice(0, segments.findIndex(t => t.tag === 'LIN'))
  const party = (role: string) => {
    const matches = header.filter(t => t.tag === 'NAD' && segmentComposite(t, 1, una)[0] === role)
    return matches.length === 1 ? segmentComposite(matches[0], 2, una)[0] : null
  }
  const date = (scope: typeof segments, qualifier: string) => {
    const matches = scope.filter(t => t.tag === 'DTM').map(t => segmentComposite(t, 1, una)).filter(c => c[0] === qualifier)
    return matches.length === 1 && matches[0][2] === '203' ? swedishDay(matches[0][1]) : null
  }
  const supplier = party('DO'), network = party('FR'), documentDay = date(header, '137')
  const entries: { result: ReceivedAreaDecision, issue?: EdielRulebookIssue }[] = []
  const results = new Map<string, ReceivedAreaDecision['decision']>()
  for (const group of prodatRegisterGroups(segments, una, 'Z04').groups) {
    if (!group.validRegisterChain || group.registerPosition !== 1 || group.messageIndex !== 0) continue
    const reasons = prodatCharacteristicValues('223', group.segments, una)
    if (reasons.length !== 1 || reasons[0] !== 'Z26') continue
    const start = date(group.segments, '92')
    const period = supplyReceptionPeriod('A', documentDay, start)
    if (period === 'before_2027' || period === 'transition') continue
    const refs = group.segments.filter(t => t.tag === 'RFF').map(t => segmentComposite(t, 1, una)).filter(c => c[0] === 'Z05')
    const area = refs.length === 1 ? refs[0][1] : null
    const result: ReceivedAreaDecision = { companyId, environment, lineIndex:group.lineIndex, pointId:group.itemId,
      startDay:start, documentDay, gridArea:area ?? null, decision:'pending' }
    const entry: { result: ReceivedAreaDecision, issue?: EdielRulebookIssue } = { result }
    entries.push(entry)
    if (period !== 'last_resort' || !supplier || !network || !documentDay || !area || !/^[0-9A-ZÅÄÖ]{3}$/.test(area)) continue
    // NY.52. Fält 210 väljer regelutgåva, fält 205 avgör vem som hade rollen.
    const day = documentDay
    const key = area
    if (!results.has(key)) {
      const { supabaseService } = await import('@/lib/supabase/service')
      const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Lookup
      const { data, error } = await rpc('gridex_last_resort_lookup_v1', {
        p_company_id: companyId, p_environment: environment, p_grid_area: area, p_day: day,
        p_dso_ediel_id: network, p_supplier_ediel_id: supplier,
      })
      const valid = !error && data?.companyId === companyId && data.environment === environment
        && data.gridArea === area && data.day === day
      const decision = valid ? data?.decision : undefined
      results.set(key, decision === 'own' ? 'positive' :
        decision === 'other' || decision === 'never' ? 'negative' : 'pending')
    }
    result.decision = results.get(key) ?? 'pending'
    if (result.decision === 'negative') entry.issue = {
      code: 'INCORRECT_GRID_AREA_ID', severity: 'error', blocking: true, fieldPath: 'RFF+Z05',
      title: 'Fel leverantör för nätområdet', description: 'Bolaget kan inte vara sistahandsleverantör för det angivna området.',
      prodatDiagnostic: prodatFieldDiagnostic('260', 'invalid', { code: 'Z04', rawSegments: segments.map(t => t.raw), una },
        group.segments.map(t => t.raw), 'NY.48', group.lineIndex, 'object'),
    }
  }
  return entries
}
