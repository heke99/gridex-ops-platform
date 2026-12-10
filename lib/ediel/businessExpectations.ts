import { parseCanonicalMessageRow } from '@/lib/ediel/core/canonicalMessage'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { canonicalProdatSubtypeForMessage } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { editionHash, getRule, param, periodAt } from '@/lib/ediel/rules/registry'
import { helgdag, KALENDER_FORSTA_AR, KALENDER_SISTA_AR } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { addCalendarDays } from '@/lib/time/stockholm'
import type { CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { supabaseService } from '@/lib/supabase/service'
import type { EdielMessageRow } from '@/lib/ediel/types'
export {EDIEL_TECHNICAL_ACK_EXPECTATION_CONSTRAINTS,prepareEdielTechnicalExpectationPlan,type EdielTechnicalExpectationPlan} from '@/lib/ediel/technicalExpectations'

export type EdielBusinessExpectationPlan = Readonly<{
  version: 1; sourceCode: 'Z01' | 'Z13' | 'Z18' | 'Z08'; expectedFamily: 'PRODAT'; expectedCode: string;
  expectedSubtypes: readonly string[]; timerRuleId: string | null; offset: number | null; unit: 'minutes' | 'calendar_days' | null;
  anchor: 'actual_accepted_smtp_observed_at'; timerKind: 'internal_sender_watch' | 'untimed_business_response'; remoteReceiptKnown: false;
  deadlineSource: unknown;
  /** Helgflytt enligt regeln (R-Z13V-X-001): databasen flyttar förfallodagen till nästa vardag. */
  holidayShift: 'sfs1930_173' | null; nonWorkingDates: readonly string[];
  policy: { guideRevision: string; referenceDate: string; profileKey: string | null; sourceTrace: CanonicalEdielPolicy['sourceTrace'] };
}>

// Helgdagar och dagar som likställs med dem (lag 1930:173 2 §) ur registrets kalender.
// Lördag och söndag avgör databasen själv.
const NON_WORKING_DATES: readonly string[] = Object.freeze((() => {
  const dates: string[] = []
  for (let date = `${KALENDER_FORSTA_AR}-01-01`; date <= `${KALENDER_SISTA_AR}-12-31`; date = addCalendarDays(date, 1)) {
    if (helgdag(date)) dates.push(date)
  }
  return dates
})())

/** Prepare once from the chosen canonical policy, before SMTP. The journal must
 * seal this projection; registration never resolves a different later policy. */
export function prepareEdielBusinessExpectationPlan(message: EdielMessageRow, policy: CanonicalEdielPolicy): EdielBusinessExpectationPlan | null {
  const physical = tokenizeEdifact(message.raw_payload)
  // Current producers and the durable registration contract are one physical
  // message per source. A manual multi-message source must not pass SMTP and
  // discover only afterwards that its response watches cannot be registered.
  const hasBusinessExpectation = physical.segments.some(segment => segment.tag === 'BGM'
    && (['Z01', 'Z13', 'Z18'].includes(segmentComposite(segment, 1, physical.una)[0])
      || segmentComposite(segment, 1, physical.una)[0] === 'Z08' && physical.segments.some(value => value.tag === 'CAV' && segmentComposite(value, 1, physical.una)[0] === 'Z25')))
  if (hasBusinessExpectation && physical.segments.filter(segment => segment.tag === 'UNH').length !== 1) throw new Error('ediel_expectation_multiple_message_scope_not_supported')
  const canonical = parseCanonicalMessageRow(message)
  if (canonical.family !== 'PRODAT' || !(['Z01', 'Z13', 'Z18'].includes(canonical.messageCode ?? '')
    || canonical.messageCode === 'Z08' && canonicalProdatSubtypeForMessage('Z08', canonical.subtype) === 'H')) return null
  if (message.direction !== 'outbound' || policy.direction !== 'outbound' || policy.family !== 'PRODAT'
    || policy.code !== canonical.messageCode || policy.subtype !== canonicalProdatSubtypeForMessage(canonical.messageCode ?? '', canonical.subtype)) throw new Error('ediel_expectation_policy_source_mismatch')
  const responses = policy.businessResponses.map(value => value.split(':')).filter(value => value[0] === 'PRODAT')
  const codes = [...new Set(responses.map(value => value[1]))]
  if (codes.length !== 1 || !codes[0]) throw new Error('ediel_expectation_source_response_missing')
  const expectedCode = codes[0]
  const expectedSubtypes = [...new Set(responses.flatMap(value => value[2] ? [value[2]] : []))]
  // Svarsfristen läses ur regelregistret: Z02-SVAR-FRIST för Z01 och Z14-SVAR-FRIST för Z13V/VH.
  // Z15 efter Z18 och Z05 efter Z08H har ingen frist i timmar eller dagar ("snarast"), och bevakas utan tid.
  const at = `${policy.referenceDate}T12:00:00Z`
  const svarsfrist = canonical.messageCode === 'Z01' ? 'Z02-SVAR-FRIST' as const
    : canonical.messageCode === 'Z13' && (getRule('Z14-SVAR-FRIST').scope.varianter as readonly string[] | undefined)?.includes(`Z14${policy.subtype ?? ''}`) ? 'Z14-SVAR-FRIST' as const : null
  const offset: number | null = svarsfrist ? param(svarsfrist, 'langd', at) : null
  const enhet = svarsfrist ? param(svarsfrist, 'enhet', at) : null
  const unit = enhet === null ? null : enhet === 'minuter' ? 'minutes' as const : enhet === 'kalenderdagar' ? 'calendar_days' as const : null
  if (offset !== null && unit === null) throw new Error(`ediel_expectation_timer_unit_invalid:${svarsfrist}`)
  const holidayShift = svarsfrist && unit === 'calendar_days' && getRule(svarsfrist).helgflytt === 'sfs1930_173' ? 'sfs1930_173' as const : null
  return Object.freeze({ version: 1, sourceCode: canonical.messageCode as 'Z01' | 'Z13' | 'Z18' | 'Z08', expectedFamily: 'PRODAT', expectedCode,
    expectedSubtypes: Object.freeze(expectedSubtypes), timerRuleId: canonical.messageCode === 'Z01' ? 'TM-Z02' : canonical.messageCode === 'Z13' ? 'TM-ESCO21' : null,
    offset, unit, anchor: 'actual_accepted_smtp_observed_at', timerKind: offset === null ? 'untimed_business_response' : 'internal_sender_watch', remoteReceiptKnown: false,
    holidayShift, nonWorkingDates: holidayShift ? NON_WORKING_DATES : Object.freeze([] as string[]),
    deadlineSource: svarsfrist ? Object.freeze({ ruleId: svarsfrist, editionHash: editionHash(), matrisId: Object.freeze([...periodAt(svarsfrist, at).matrisId]) }) : null, policy: Object.freeze({ guideRevision: policy.guide.guideRevision, referenceDate: policy.referenceDate,
      profileKey: policy.profileKey, sourceTrace: policy.sourceTrace }) })
}

export type EdielBusinessExpectationScope = { companyId: string; environment: 'test' | 'production'; actorUserId: string }
export type EdielBusinessExpectation = { id: string; source_message_id: string; expected_code: string; due_at: string | null; status: string; metadata: Record<string, unknown> }
async function expectations(input: EdielBusinessExpectationScope & { action: 'register' | 'read' | 'expire'; messageId?: string; limit?: number }): Promise<EdielBusinessExpectation[]> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_ediel_business_expectations_v1', args: { p_input: Record<string, unknown> }) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { data, error } = await rpc('gridex_ediel_business_expectations_v1', { p_input: input })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('ediel_expectation_result_invalid')
  return data as EdielBusinessExpectation[]
}
export function registerEdielBusinessExpectations(input: EdielBusinessExpectationScope & { messageId: string }): Promise<EdielBusinessExpectation[]> {
  return expectations({ ...input, action: 'register' })
}
export function readEdielBusinessExpectations(input: EdielBusinessExpectationScope & { messageId?: string; limit?: number }): Promise<EdielBusinessExpectation[]> {
  return expectations({ ...input, action: 'read' })
}
export function expireEdielBusinessExpectations(input: EdielBusinessExpectationScope & { limit?: number }): Promise<EdielBusinessExpectation[]> {
  return expectations({ ...input, action: 'expire' })
}
