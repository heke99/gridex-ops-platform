import { addMonthsIso } from '@/lib/customer-contracts/commitment'
import { instant, stockholmDatum } from '@/lib/ediel/rules/tid'
import { instantMicros } from '@/lib/billing/underlayIntervals'
import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'

// R44.3 bolagslivscykel. An assessment of previously verified records.
// No result here authorizes a send, a disclosure, a portal update or a deletion.
export type FunctionScope = {
  company: string; actor: string; model: 'P1'|'P2'|'P3'|'P4'|'P5'|'P6'|'P7'
  role: 'DDQ'|'DGI'; environment: 'production'|'test'; family: string; code: string
  purpose: string; agent: string; route: string; mandate: string; system: string; version: string
}

const checks = {
  B01: ['identity','signatories','admins','owners','uniqueCompany'],
  B02: ['registration','agreement','publication','contact'],
  B03: ['bothAgreements','priorApproval','notification','responsibilities','mandate','staff','revocationCheck'],
  B04: ['route','certificate','uniqueAllocation','system'],
  B05: ['typeApproval','caseSelection'],
  B06: ['actorApproval','testResource','portal','testArea','technicalData'],
  B07: ['agreementStarted','bothSignatures','registration','contact','accessBasis','billingParty','exceptions','certificate','route','system','mandate','revocationCheck','typeApproval','actorApproval'],
  B08: ['singleReader','classification','splitAttachments','original','effectRight'],
  B09: ['routePlan','notification','openReplies','newAssignments','cutover','noOverlap'],
  B10: ['changeEffective','oldRightsClosed','original','route','approvalLoss'],
  B11: ['restored','caseSelection','testResource','portal','testArea','technicalData'],
  B12: ['revocation'],
  B13: ['permissions','series','powers','invoices','users','integrations','pendingAcks','processes','successors'],
  B14: ['interfacesClosed','delegationsClosed','routesClosed','obligationsSettled','reconciled'],
  B15: ['retainedBasis','retentionCategory','disclosure','historyPeriod','original'],
} as const
export type Step = keyof typeof checks
export type Check = typeof checks[Step][number] | 'internalClientOnly' | 'ownRole' | 'customerAssignment'
type Proof = { key: Check; reference: string; scope: FunctionScope; from: string; until: string | null }
type ActorTest = {
  registered: FunctionScope | null; counterparty: string; indicator: 'test'|'absent'|'conflict'
}
export type Event = {
  actorTest?: ActorTest
  lostAt?: string
  step: Step; scope: FunctionScope; at: string; evidence: readonly Proof[]
  originalDeadline?: string; replacement?: FunctionScope; notifiedOn?: string; changeOn?: string; lostOn?: string | null
}
const transitions = {
  B01: [['new'],'identified'], B02: [['identified'],'registered'], B03: [['registered'],'mandated'],
  B04: [['mandated'],'testRoute'], B05: [['testRoute'],'system'], B06: [['system'],'actor'],
  B07: [['actor'],'active'], B08: [['active','planned'],null], B09: [['active'],'planned'],
  B10: [['planned'],'retest'], B11: [['retest'],'active'], B12: [['active','planned','retest'],'restricted'],
  B13: [['active','restricted'],'closing'], B14: [['closing'],'closed'], B15: [['closed'],null],
} as const
type Phase = 'new' | NonNullable<typeof transitions[Step][1]>
type Decision = { step: Step; at: string; outcome: 'supported'|'review'; missing: string[]; references: string[] }
export type Review = {
  phase: Phase; scope: FunctionScope; decisions: Decision[]
  retestBy: string | null; originalDeadline: string | null
}

function dateOrNull(value: unknown) {
  try { return strictIsoDate(value) } catch { return null }
}
function time(value: string) {
  try { instant(value); return instantMicros(value) } catch { return null }
}

// V21/V22 applies after selecting A26, independently per published actor or role.
// Absence of a portal decision does not become approval or rejection on day 90.
export function approvalWatch(publishedOn: string | null, on: string) {
  const start = dateOrNull(publishedOn), today = dateOrNull(on)
  if (!start || !today || today < start) return { dueOn: null, action: 'review' }
  const dueOn = addCalendarDays(start, 90)
  return { dueOn, action: today < dueOn ? 'watch' : today === dueOn ? 'escalate' : 'investigate' }
}

const systemKeys = ['system','version','family','code','role','environment'] as const
const identityKeys = ['company','actor','purpose','model','family','code','role','environment'] as const
const allKeys = [...identityKeys,'system','version','agent','route','mandate'] as const
function valid(scope: FunctionScope) {
  return allKeys.every(k => typeof scope[k] === 'string' && scope[k].trim() !== '') &&
    ['production','test'].includes(scope.environment) &&
    (scope.role === 'DDQ' ? ['P1','P2'].includes(scope.model) :
      scope.role === 'DGI' && ['P3','P4','P5'].includes(scope.model))
}
function same(a: FunctionScope, b: FunctionScope, keys: readonly (keyof FunctionScope)[] = allKeys) {
  return keys.every(k => a[k] === b[k])
}
function requirements(step: Step, scope: FunctionScope): readonly Check[] {
  if (step === 'B02' && scope.model === 'P4') return [...checks.B02,'internalClientOnly']
  if (step === 'B03' && scope.model === 'P4') return ['ownRole','customerAssignment','revocationCheck']
  if (step === 'B03' && ['P1','P3'].includes(scope.model)) return ['ownRole']
  if (step === 'B11') return [...checks.B11, ...requirements('B07', scope)]
  if (step === 'B07' && !['P2','P5'].includes(scope.model)) {
    const own: Check[] = checks.B07.filter(k => k !== 'mandate')
    return scope.model === 'P4' ? [...own,'internalClientOnly','customerAssignment'] : own
  }
  return checks[step]
}
function matches(proof: Proof, scope: FunctionScope, now: bigint) {
  const start = time(proof.from), end = proof.until === null ? null : time(proof.until)
  const shared = proof.key === 'typeApproval' || proof.key === 'caseSelection'
  return proof.reference.trim() && valid(proof.scope) && same(scope, proof.scope, shared ? systemKeys : allKeys) &&
    start !== null && start <= now && (proof.until === null || (end !== null && now < end))
}

export function assessLifecycle(initial: FunctionScope, events: readonly Event[]): Review {
  const result: Review = { phase: 'new', scope: { ...initial }, decisions: [], retestBy: null, originalDeadline: null }
  let previous: bigint | null = null
  let plan: { scope: FunctionScope; on: string } | null = null
  let incompleteCutover: { day: string | null; instant: bigint | null } | null = null
  let loss: string | null = null
  let lossInstant: bigint | null = null
  for (const event of events) {
    const { step, at } = event
    const [allowed, next] = transitions[step]
    const now = time(at)
    const expected = step === 'B10' && plan ? plan.scope : result.scope
    const missing: string[] = [], references: string[] = []
    const decision: Decision = { step, at, outcome: 'review', missing, references }
    result.decisions.push(decision)
    if (!valid(expected) || !same(expected,event.scope)) missing.push('scope')
    const supplement = step === 'B10' && result.phase === 'retest' && incompleteCutover !== null
    if (supplement && incompleteCutover?.day && (event.lostOn !== incompleteCutover.day ||
        (incompleteCutover.instant !== null && (!event.lostAt || time(event.lostAt) !== incompleteCutover.instant)))) {
      missing.push('approvalLoss')
    }
    if (!supplement && !(allowed as readonly Phase[]).includes(result.phase)) missing.push('phase')
    if (now === null || (previous !== null && now < previous)) missing.push('time')
    if (missing.length || now === null) continue
    previous = now
    if (event.originalDeadline && time(event.originalDeadline) !== null) result.originalDeadline ??= event.originalDeadline
    const day = stockholmDatum(at)
    if (step === 'B06' || step === 'B11') {
      if (!event.actorTest || classifyActorTest({ ...event.actorTest, scope: expected }).handling !== 'test') {
        missing.push('registeredActorTest')
      }
    }
    for (const key of requirements(step,expected)) {
      const bound = event.evidence.filter(p => p.key === key && matches(p,expected,now))
      if (bound.length !== 1) missing.push(key)
      else {
        const proof = bound[0]
        if (step === 'B11' && (key === 'actorApproval' || key === 'restored')) {
          const proofDay = stockholmDatum(proof.from), proofTime = time(proof.from)
          if (!loss || proofDay < loss || (proofDay === loss &&
              (lossInstant === null || proofTime === null || proofTime <= lossInstant))) {
            missing.push(key)
            continue
          }
        }
        references.push(proof.reference)
      }
    }
    if (step === 'B09') {
      const on = dateOrNull(event.changeOn), notice = dateOrNull(event.notifiedOn)
      if (!event.replacement || !valid(event.replacement) || !same(expected,event.replacement,identityKeys) ||
          same(expected,event.replacement)) missing.push('replacement')
      if (!on || !notice || notice > day || addCalendarDays(notice,14) > on || on < day) missing.push('V24')
      if (!missing.length && event.replacement && on) plan = { scope: { ...event.replacement }, on }
    }
    if (step === 'B10') {
      if (!supplement && (!plan || plan.on > day)) missing.push('cutover')
      // Never restore the former route if portal history is missing.
      if (!missing.includes('cutover') && !missing.includes('changeEffective')) {
        result.scope = { ...expected }
        result.phase = 'retest'
        plan = null
        const actual = dateOrNull(event.lostOn)
        loss = actual && actual <= day && !missing.includes('approvalLoss') ? actual : null
        lossInstant = event.lostAt === undefined ? null : time(event.lostAt)
        if (event.lostAt !== undefined && (lossInstant === null || lossInstant > now || stockholmDatum(event.lostAt) !== loss)) {
          loss = null
        }
        if (loss) result.retestBy = addCalendarDays(loss,14)
        else if (!supplement) result.retestBy = null
        if (!loss) missing.push('V27')
        // Missing closure or route evidence must not be bypassed by B11.
        if (missing.length) {
          // A complete replacement snapshot must confirm any known loss. Keep
          // the new scope on hold until all original B10 checks pass together.
          if (loss || !incompleteCutover) incompleteCutover = { day: loss, instant: lossInstant }
          loss = null
        } else incompleteCutover = null
      }
    }
    if (missing.length) continue
    if (next) result.phase = next
    if (step === 'B12') plan = null
    decision.outcome = 'supported'
  }
  return result
}

// IN.02 and G09. Only for a candidate actor test, never a business classifier.
export function classifyActorTest(input: ActorTest & { scope: FunctionScope }) {
  const match = input.scope.environment === 'production' && valid(input.scope) &&
    input.registered && same(input.scope,input.registered) && input.counterparty === '91100' &&
    (input.indicator === 'test' || input.indicator === 'absent')
  return { handling: match ? 'test' : 'review', delivery: false, charge: false } as const
}

export type SupplierAgtRow = {
  company_id: string; invalidated_at: string | null; blocking_issues: unknown
  actor_role: string; message_family: string; readiness_status: string; needs_retest: boolean
  current_approval_version: string | null; test_resource_confirmed: boolean; ediel_portal_login_confirmed: boolean
  application_system_selected: boolean; edi_system_selected: boolean
}

// Same supplier suites as testing/agtRegistry. Readiness is an administrative
// indicator only. Transaction approval remains with scopedCapabilityReadiness.
export function supplierAgtComplete(companyId: string, rows: readonly SupplierAgtRow[]): boolean {
  if (!companyId?.trim() || rows.some(row => row.company_id !== companyId)) return false
  return ['PRODAT', 'UTILTS'].every(family => {
    const matches = rows.filter(row => row.actor_role === 'supplier' && row.message_family === family)
    if (matches.length !== 1) return false
    const row = matches[0]
    return row.invalidated_at === null && Array.isArray(row.blocking_issues) && row.blocking_issues.length === 0 &&
      row.needs_retest === false && ['approved', 'passed'].includes(row.readiness_status) &&
      Boolean(row.current_approval_version?.trim()) && row.test_resource_confirmed === true &&
      row.ediel_portal_login_confirmed === true && row.application_system_selected === true && row.edi_system_selected === true
  })
}

function agreementDay(value: string) {
  return typeof value === 'string' && dateOrNull(value) === value
}

// V20. Evidence is supplied for one verified agreement history. Validity
// intervals are normalized to [from, until). Publication is an independent
// event for the relevant actor or role, never inferred from signature.
type AgreementRecord = {
  scope: FunctionScope
  reference: string
  decision: string
  edition: 'A26' | 'AV5686'
  connection: 'new' | 'additional_role' | 'existing'
  joined: string
  published: string | null
  from: string
  until: string | null
  disputed: boolean
}
export function selectAgreement(scope: FunctionScope, records: readonly AgreementRecord[], on: string) {
  if (!valid(scope) || !agreementDay(on)) return null
  const active: AgreementRecord[] = []
  for (const r of records) {
    if (!same(scope, r.scope) || !agreementDay(r.from)
      || (r.until !== null && (!agreementDay(r.until) || r.until <= r.from))) return null
    if (r.from <= on && (r.until === null || on < r.until)) active.push(r)
  }
  if (active.length !== 1) return null
  const r = active[0]
  if (!r.reference?.trim() || !r.decision?.trim() || r.disputed !== false
    || !['new', 'additional_role', 'existing'].includes(r.connection)
    || !['A26', 'AV5686'].includes(r.edition) || !agreementDay(r.joined) || r.joined > on
    || (r.published !== null && (!agreementDay(r.published) || r.published > on))) return null
  if ((on >= '2027-01-01' || r.joined >= '2026-07-01') && r.edition !== 'A26') return null
  const watch = r.edition === 'A26' && r.connection !== 'existing'
    ? approvalWatch(r.published, on) : { action: 'review', dueOn: null }
  return { ...watch, edition: r.edition, reference: r.reference, decision: r.decision, until: r.until }
}

type EndEvidence = { scope: FunctionScope, agreement: string, proof: string, at: string } &
  ({ kind: 'ordinary' | 'ended' } | { kind: 'amendment', received: string })

// V31. These are review dates, not notice acceptance or retention permissions.
// With no verified boundary convention, do not resolve a clamped month-end.
export function observeAgreementEnd(scope: FunctionScope, records: readonly AgreementRecord[], event: EndEvidence) {
  if (!same(scope, event.scope) || !agreementDay(event.at) || !event.proof?.trim()) return null
  const selected = selectAgreement(scope, records, event.kind === 'ended' ? addCalendarDays(event.at, -1) : event.at)
  if (selected?.edition !== 'A26' || selected.reference !== event.agreement) return null
  const review = { canTerminate: false, canDelete: false, canDisclose: false,
    candidate: null as string | null, logReviewOn: null as string | null }
  if (event.kind === 'ended') {
    if (selected.until !== event.at) return null
    return { ...review, logReviewOn: addMonthsIso(event.at, 24) }
  }
  if (event.kind === 'ordinary') {
    const year = Number(event.at.slice(0, 4))
    const yearEnd = year + '-12-31'
    const threshold = addMonthsIso(yearEnd, -6)
    if (event.at === threshold) return null
    return { ...review, candidate: event.at < threshold ? yearEnd : (year + 1) + '-12-31' }
  }
  if (event.kind !== 'amendment' || !agreementDay(event.received) || event.received > event.at) return null
  // Check every record intersecting [receipt, notice], not just the two
  // endpoints. V20 requires individual review even for a short overlap.
  const intersecting = records.filter(r => r.from <= event.at && (r.until === null || r.until > event.received))
  if (intersecting.length !== 1 || intersecting[0].from > event.received) return null
  const previous = selectAgreement(scope, intersecting, event.received)
  if (previous?.edition !== selected.edition || previous.reference !== selected.reference
    || previous.decision !== selected.decision) return null
  const limit = addMonthsIso(event.received, 2), candidate = addMonthsIso(event.at, 1)
  if (event.at >= limit || limit.slice(-2) !== event.received.slice(-2) || candidate.slice(-2) !== event.at.slice(-2)) return null
  return { ...review, candidate }
}
