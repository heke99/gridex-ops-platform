import { isSwedishWeekday } from '@/lib/time/withdrawalDeadline'
import type { ProductionContractBasis } from '@/lib/ediel/production/contractSource'
import { prodatDate203, prodatDateToIsoDate } from '@/lib/ediel/prodat/render/dates'
import { isStockholmMonthStart } from '@/lib/ediel/rulebook/brpMonthStart'
import type { SwitchCancellationBasis } from '@/lib/ediel/production/switchCancellationSource'
import { instant, stockholmDatum } from '@/lib/ediel/rules/tid'
import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'

// Bind to the original business case, including on evidence about the reverse direction.
// A caller must first qualify legal authority, event kind and applicable product.
const keys = ['companyId', 'environment', 'switchRequestId', 'pointId', 'legalSenderId',
  'legalReceiverId', 'originalMessageId', 'li'] as const
type Identity = Pick<SwitchCancellationBasis, typeof keys[number]>
type Basis = Identity & Pick<SwitchCancellationBasis, 'status' | 'startAt' | 'originalSubtype'>
export type SwitchScope = Identity & { role: 'DDQ' }
export type SwitchEvent = SwitchScope & { at: string, reference: string }
export type SwitchCase =
  | { rule: 'T06', basis: Basis }
  | { rule: 'T07', basis: Basis, received: SwitchEvent }
  | { rule: 'T09', firstInjection: SwitchEvent, obligationDay: string | null, notified: boolean | null }
  | { rule: 'T10', completeReceipt: SwitchEvent | null, assigned: boolean, confirmation: 'Z04L' | 'Z04A',
      confirmed: SwitchEvent | null, notified: SwitchEvent | null }
  | { rule: 'T11', received: SwitchEvent & { kind: 'networkReceivedZ08H' },
      dayBasis: 'calendar' | null, calendarProof: string }
  | { rule: 'T12', basis: Basis, withdrawn: SwitchEvent & { kind: 'takeoverWithdrawn' } }
  | { rule: 'T13', trigger: SwitchEvent & { kind: 'completeNotice10_5' | 'userRequest' } }
  | { rule: 'T15', state: 'closed' | 'active', registered: SwitchEvent,
      supplierBreach?: { evidence: SwitchEvent, systemSupport: boolean | null, reconnected?: SwitchEvent } }
  | { rule: 'T16', changed: SwitchEvent, change: 'ordinary' | 'meter' | 'method', reading: boolean,
      dayBasis: 'calendar' | null, calendarProof: string }
  | { rule: 'T23', request: 'Z03L' | 'Z03LK', inquiry: 'Z01L' | 'Z01LK', asked: SwitchEvent, submitted: SwitchEvent }
  | { rule: 'T24', request: 'Z03L' | 'Z03LK', normal: boolean, workingDayVerified: boolean,
      steps: readonly (SwitchEvent & { step: number })[] }

type Observation = {
  rule: SwitchCase['rule'], status: 'investigate' | 'excluded' | 'watch' | 'ordered' | 'within' | 'late',
  date: string | null, window?: [string, string], simultaneous?: boolean, message?: 'Z06F' | 'Z06G' | 'Z05L' | 'Z05C',
  advice?: 'asSoonAsPossible', immediate?: true, registrationDue?: string,
  canSend: false, grantAccess: false, externalCode: null
}
const present = (v: string) => typeof v === 'string' && v.trim().length > 0
function micros(at: string) {
  const ms = instant(at).epochMs
  const digits = at.match(/\.(\d{1,6})/)?.[1] ?? ''
  return BigInt(ms) * BigInt(1000) + BigInt(digits.padEnd(6, '0').slice(3))
}

// Each step of T24 and the step it cannot precede. 1.16 follows the answer, 1.17-1.19 the validation.
const T24_ORDER: ReadonlyMap<number, number | null> = new Map([[13, null], [14, 13], [15, 14], [16, 15], [17, 14], [18, 14], [19, 14]])

// R44.3 fristprovning. Dates are nominal observations only. Dispatch, timely
// receipt, ACK and any special calendar rule each require independent evidence.
export function observeSwitch(scope: SwitchScope, input: SwitchCase): Observation {
  const held: Observation = { rule: input.rule, status: 'investigate', date: null,
    canSend: false, grantAccess: false, externalCode: null }
  const matches = (value: Identity) => keys.every(k => value[k] === scope[k])
  const time = (event: SwitchEvent) => {
    if (!matches(event) || event.role !== scope.role || !present(event.reference)) throw new Error('Unbound event')
    return micros(event.at)
  }
  const day = (event: SwitchEvent) => {
    time(event)
    return stockholmDatum(event.at)
  }
  const due = (anchor: string, delta: number): Observation => ({
    ...held, status: 'watch', date: strictIsoDate(addCalendarDays(anchor, delta)),
  })
  if (scope.role !== 'DDQ' || !['test', 'production'].includes(scope.environment)
    || !keys.every(k => present(scope[k]))) return held
  try {
    switch (input.rule) {
      case 'T06':
      case 'T07': {
        const b = input.basis
        if (!matches(b) || b.status !== 'authorized' || !present(b.startAt)) return held
        const start = prodatDateToIsoDate(instant(b.startAt).iso)
        if (!start) return held
        if (input.rule === 'T06') return b.originalSubtype === 'L' && start >= '2025-06-01' ? due(start, -1) : held
        const receipt = day(input.received)
        return b.originalSubtype === 'LK' && receipt >= '2025-06-01' ? due(receipt, 3) : held
      }
      case 'T09': {
        const first = day(input.firstInjection)
        if (first < '2025-06-01' || typeof input.notified !== 'boolean') return held
        if (input.notified) return { ...held, status: 'excluded' }
        const result = due(first, 3)
        if (input.obligationDay === null) return { ...result, status: 'investigate' }
        const obligation = strictIsoDate(input.obligationDay)
        return { ...result, window: [addCalendarDays(obligation, -3), addCalendarDays(obligation, 3)] }
      }
      case 'T10': {
        if (!input.completeReceipt || typeof input.assigned !== 'boolean'
          || input.confirmation !== (input.assigned ? 'Z04A' : 'Z04L')) return held
        const received = day(input.completeReceipt)
        if (received < '2025-06-01') return held
        const result = due(received, 3)
        if (input.confirmed === null && input.notified === null) return result
        const a = input.confirmed === null ? null : time(input.confirmed)
        const b = input.notified === null ? null : time(input.notified)
        if (a === null || b === null || a < time(input.completeReceipt) || b < time(input.completeReceipt))
          return { ...result, status: 'investigate' }
        return { ...result, simultaneous: a === b, status: a === b ? 'watch' : 'investigate' }
      }
      case 'T11': {
        // H 194. Sender SMTP evidence cannot establish receipt at the network.
        // Only a separately qualified calendar-day branch can be calculated.
        if (input.received.kind !== 'networkReceivedZ08H' || input.dayBasis !== 'calendar'
          || !present(input.calendarProof)) return held
        return { ...due(day(input.received), 3), message: 'Z05L' }
      }
      case 'T12': {
        // E 11:10. Original takeover start, not the Z05C end date or queue time.
        const b = input.basis
        if (!matches(b) || b.status !== 'authorized' || b.originalSubtype !== 'L'
          || !present(b.startAt) || input.withdrawn.kind !== 'takeoverWithdrawn') return held
        const start = prodatDateToIsoDate(instant(b.startAt).iso)
        if (!start) return held
        const withdrawal = day(input.withdrawn)
        if (start < '2025-06-01' || withdrawal < '2025-06-01') return held
        return { ...due(start, -1), status: withdrawal >= start ? 'investigate' : 'watch',
          message: 'Z05C', advice: 'asSoonAsPossible' }
      }
      case 'T13': {
        // E 11:11. The separate H 194 watch from Z09 validity is T14.
        if (input.trigger.kind !== 'completeNotice10_5' && input.trigger.kind !== 'userRequest') return held
        const anchor = day(input.trigger)
        if (anchor < '2025-06-01') return held
        return { ...due(anchor, 40), message: 'Z06F', immediate: true }
      }
      case 'T15': {
        if (!['closed', 'active'].includes(input.state)) return held
        const date = day(input.registered)
        const message = { ...due(date, 0), message: 'Z06F' as const }
        const breach = input.supplierBreach
        if (breach === undefined) return message
        const basisAt = time(breach.evidence)
        if (basisAt > time(input.registered)) return held
        const secondWeekday = (from: string) => {
          let count = 0
          let current = from
          while (count < 2) {
            current = addCalendarDays(current, 1)
            if (isSwedishWeekday(current)) count++
          }
          return current
        }
        if (input.state === 'active') {
          const restored = breach.reconnected
          if (!restored || time(restored) < basisAt || time(restored) > time(input.registered)) return held
          return { ...message, registrationDue: secondWeekday(day(restored)) }
        }
        if (breach.reconnected || typeof breach.systemSupport !== 'boolean') return held
        return { ...message, immediate: true, date: breach.systemSupport ? date : secondWeekday(date) }
      }
      case 'T16':
        // H 194 requires a qualified day type before deriving an end date.
        if (input.dayBasis !== 'calendar' || !present(input.calendarProof)) return held
        return input.change === 'ordinary' && typeof input.reading === 'boolean'
          ? { ...due(day(input.changed), 10), message: input.reading ? 'Z06F' : 'Z06G' } : held
      case 'T23':
        if (!((input.request === 'Z03L' && input.inquiry === 'Z01L')
          || (input.request === 'Z03LK' && input.inquiry === 'Z01LK'))) return held
        return time(input.asked) < time(input.submitted) ? { ...held, status: 'ordered' } : held
      case 'T24': {
        // EU24 (table III.1, BD-03), not the Z04L monitor. The 24 hours cover steps 1.13-1.19.
        // 1.14, 1.15 and 1.17 are plain work steps: a late one makes the process late. 1.16 is
        // conditional on technical possibility, and the sources differ on whether 1.18 and 1.19 are
        // done within the 24 hours with future validity or on the switch day (VD01-119, GT7-01). A
        // late 1.16, 1.18 or 1.19 is therefore neither within nor late: a person decides.
        // Only a documented normal working-day process has a comparable duration. No inferred pause.
        if (input.request !== 'Z03L' || input.normal !== true || input.workingDayVerified !== true) return held
        const times = new Map<number, bigint>()
        for (const step of input.steps) {
          if (!T24_ORDER.has(step.step) || times.has(step.step)) return held
          const at = time(step), after = T24_ORDER.get(step.step)
          if (after != null && (!times.has(after) || at < times.get(after)!)) return held
          times.set(step.step, at)
        }
        const [begun, answered] = [13, 15].map(step => input.steps.find(item => item.step === step))
        if (!begun || !answered) return held
        if (day(begun) < '2026-12-31') return day(answered) < '2026-12-31' ? { ...held, status: 'excluded' } : held
        const over = (step: number) => times.has(step) && times.get(step)! - times.get(13)! > BigInt(86_400_000_000)
        if ([14, 15, 17].some(over)) return { ...held, status: 'late' }
        return times.size === T24_ORDER.size && ![16, 18, 19].some(over) ? { ...held, status: 'within' } : held
      }
      default: return held
    }
  } catch {
    return held
  }
}

type ReviewScope = Pick<SwitchScope, 'companyId' | 'environment'> & {
  caseId: string
  legalPartyId: string
  objectId: string
}
type ReviewEvent = ReviewScope & Pick<SwitchEvent, 'at' | 'reference'>
const noticeKeys = ['companyId', 'environment', 'caseId', 'legalPartyId', 'objectId'] as const
const evidenced = (value: unknown): value is string => typeof value === 'string' && present(value) && value.trim() === value

function boundTime(scope: ReviewScope, event: ReviewEvent): bigint {
  if (!['test', 'production'].includes(scope.environment)
    || !noticeKeys.every(key => evidenced(scope[key]) && scope[key] === event[key])
    || !evidenced(event.reference) || !evidenced(event.at)) throw new Error('Unbound notice')
  return micros(event.at)
}

// These events do not necessarily originate from a supplier-switch request.
// The DDQ observer binds evidence to the case, legal principal and point.
// A network obligation remains a counterparty observation, never a send order.
type NoticeEvent<K extends string> = ReviewEvent & { role: 'DDQ', kind: K }
// A qualified supply baseline and its original inbound message must be
// selected by the source reader. Latest structural changes are not originals.
type SupplyOriginal = Pick<ProductionContractBasis, 'companyId' | 'environment' | 'customerId' | 'siteId'
  | 'meteringPointId' | 'pointId' | 'identityAgency' | 'legalActorId' | 'legalSenderId' | 'legalReceiverId' | 'gridArea'> & {
  qualified: boolean
  initialSourceMessageId: string
  messageCode: string
  direction: string
  marketStartAt: string
  receivedAt: string
}

function originalMatches(event: ReviewEvent, original: SupplyOriginal, start: string) {
  return original?.qualified === true && original.messageCode === 'Z04' && original.direction === 'inbound'
    && original.companyId === event.companyId && original.environment === event.environment
    && original.legalActorId === event.legalPartyId && original.pointId === event.objectId
    && original.initialSourceMessageId === event.reference && micros(original.receivedAt) === micros(event.at)
    && ['9', '89'].includes(original.identityAgency)
    && [original.customerId, original.siteId, original.meteringPointId, original.gridArea,
      original.legalSenderId, original.legalReceiverId].every(evidenced)
    && prodatDateToIsoDate(instant(original.marketStartAt).iso) === strictIsoDate(start)
}

function contractMatches(source: SupplyOriginal, contract: ProductionContractBasis, expected: string) {
  return contract?.status === 'authorized' && contract.eventKind === 'signed'
    && contract.brpEdielId === expected && contract.legalSenderId === source.legalReceiverId
    && contract.legalReceiverId === source.legalSenderId && micros(contract.boundaryAt) === micros(source.marketStartAt)
    && (['companyId','environment','legalActorId','customerId','siteId','meteringPointId',
      'pointId','identityAgency','gridArea'] as const).every(key => contract[key] === source[key])
    && [contract.contractId, contract.contractReference, contract.contractRevision, contract.eventId,
      contract.sourceReference, contract.sourceVersion].every(evidenced)
    && typeof contract.sourceDigest === 'string' && /^[a-f0-9]{64}$/.test(contract.sourceDigest)
}

export type SupplyNotice =
  | { rule: 'T08', trigger: NoticeEvent<'networkAwareUnreportedWithdrawal'>, moveIn: NoticeEvent<'moveIn'>, ordinary26B: boolean }
  | { rule: 'T17', trigger: NoticeEvent<'rescission'> }
  | { rule: 'T18', trigger: NoticeEvent<'balanceChange'>, ordinary: boolean, received: NoticeEvent<'networkReceivedZ09B'> | null }
  | { rule: 'T19', trigger: NoticeEvent<'productionContractEntered' | 'productionContractEnded'>, effectiveDay: string, z03Z05Checked: boolean }
  | { rule: 'T20', trigger: NoticeEvent<'quarterNeededAtStart' | 'quarterEndsAtEnd'> }
  | { rule: 'T22', trigger: NoticeEvent<'networkKnowsEnd' | 'networkKnowsDeath' | 'supplierKnowsDeath'> }
  | { rule: 'T26', trigger: NoticeEvent<'supplierTerminatesWithdrawal'>, channelProof: string | null }
  | { rule: 'T27', trigger: NoticeEvent<'newSupplyZ04'>, plan: NoticeEvent<'balanceChange'>, start: string, original: SupplyOriginal }
  | { rule: 'T28', trigger: NoticeEvent<'receivedZ04D'>, expected: string, start: string,
      original: SupplyOriginal & { subtype: string, reported: string }, productionProof: ProductionContractBasis }

type SupplyObservation = Pick<Observation, 'canSend' | 'grantAccess' | 'externalCode' | 'window' | 'date' | 'immediate'> & {
  rule: SupplyNotice['rule'], status: 'watch' | 'held' | 'outside' | 'observed' | 'late',
  message?: 'Z04A' | 'Z08H' | 'Z09B' | 'Z09D' | 'Z09F' | 'Z09G' | 'Z05LK' | 'Z06E' | 'Z09E',
  validity?: string, f216Minute?: string, handbookDate?: string, advice?: 'asSoonAsKnown' | 'asSoonAsPossible'
}

// T18 uses a full intervening calendar month. A nominal date does not
// establish applicability, receipt or a T27/T28 exception.
function previousBrpMonth(effectiveAt: string) {
  if (!isStockholmMonthStart(effectiveAt) || micros(effectiveAt) % BigInt(1000) !== BigInt(0)) {
    throw new Error('Unqualified month start')
  }
  const day = prodatDateToIsoDate(effectiveAt)
  if (!day) throw new Error('Unqualified month start')
  return addCalendarDays(day, -1).slice(0, 7)
}

function beforeInterveningMonth(previousMonth: string) {
  return addCalendarDays(previousMonth + '-01', -1)
}

export function provisionalBrpNotice(effectiveAt: string) {
  try {
    return { brpNoticeWatch: {
      rule: 'T18', nominalDate: beforeInterveningMonth(previousBrpMonth(effectiveAt)),
      exceptionReviewRequired: true, networkReceiptAt: null,
    } }
  } catch {
    return {}
  }
}

export function observeSupplyNotice(scope: ReviewScope & { role: 'DDQ' }, input: SupplyNotice): SupplyObservation {
  const held: SupplyObservation = { rule: input.rule, status: 'held', date: null, canSend: false, grantAccess: false, externalCode: null }
  const watch: SupplyObservation = { ...held, status: 'watch' }
  const day = (event: NoticeEvent<string>) => {
    if (scope.role !== 'DDQ' || event.role !== scope.role) throw new Error('Unbound notice')
    boundTime(scope, event)
    return stockholmDatum(event.at)
  }
  const precedingMonth = (change: NoticeEvent<'balanceChange'>) => {
    if (change.kind !== 'balanceChange' || scope.role !== 'DDQ' || change.role !== scope.role) {
      throw new Error('Unbound notice')
    }
    boundTime(scope, change)
    return previousBrpMonth(change.at)
  }
  try {
    const anchor = day(input.trigger)
    const kind = input.trigger.kind
    switch (input.rule) {
      case 'T08': {
        const move = day(input.moveIn)
        if (kind !== 'networkAwareUnreportedWithdrawal' || input.moveIn.kind !== 'moveIn'
          || input.ordinary26B !== true || move < '2025-06-01' || anchor >= '2027-07-01'
          || boundTime(scope, input.trigger) < boundTime(scope, input.moveIn)) return held
        const date = addCalendarDays(anchor, 3)
        if (date >= '2027-07-01') return held // transition needs separate review
        return { ...watch, date, message: 'Z04A', window: [addCalendarDays(move, 1), addCalendarDays(move, 3)] }
      }
      case 'T17':
        return kind === 'rescission' ? { ...watch, date: anchor, message: 'Z08H' } : held
      case 'T18': {
        if (input.ordinary !== true) return held
        // H 101–102: a full intervening calendar month, not thirty days.
        const date = beforeInterveningMonth(precedingMonth(input.trigger))
        if (input.received === null) return { ...watch, date, message: 'Z09B' }
        if (input.received.kind !== 'networkReceivedZ09B') return held
        return { ...watch, date, message: 'Z09B', status: day(input.received) <= date ? 'observed' : 'late' }
      }
      case 'T19':
        if ((kind !== 'productionContractEntered' && kind !== 'productionContractEnded')
          || input.z03Z05Checked !== true || anchor < '2025-06-01') return held
        return { ...watch, immediate: true, message: 'Z09D', handbookDate: strictIsoDate(input.effectiveDay) }
      case 'T20':
        if (kind === 'quarterNeededAtStart') return { ...watch, date: anchor, message: 'Z09F' }
        return kind === 'quarterEndsAtEnd' ? { ...watch, date: anchor, message: 'Z09G' } : held
      case 'T22': {
        const message = kind === 'networkKnowsEnd' ? 'Z05LK' : kind === 'networkKnowsDeath' ? 'Z06E'
          : kind === 'supplierKnowsDeath' ? 'Z09E' : null
        return message ? { ...watch, message, advice: 'asSoonAsKnown' } : held
      }
      case 'T26':
        if (kind !== 'supplierTerminatesWithdrawal') return held
        if (anchor < '2027-01-01') return { ...held, status: 'outside' }
        return evidenced(input.channelProof) ? { ...watch, date: anchor } : { ...held, date: anchor, immediate: true }
      case 'T27': {
        if (kind !== 'newSupplyZ04' || !originalMatches(input.trigger, input.original, input.start)
          || anchor.slice(0, 7) !== precedingMonth(input.plan)) return held
        const start = strictIsoDate(input.start)
        const change = day(input.plan)
        // Never reconstruct F216 from a calendar date. Stockholm midnight can
        // still be the preceding date on the fixed UTC+1 wire clock.
        if ((start === change) !== (stockholmDatum(input.original.marketStartAt) === change)) return held
        const f216Minute = prodatDate203(start < change ? input.plan.at : input.original.marketStartAt)
        if (!f216Minute) return held
        return start < change ? { ...watch, message: 'Z09B', validity: change, f216Minute }
          : { ...watch, message: 'Z09B', validity: start, f216Minute, advice: 'asSoonAsPossible' }
      }
      case 'T28': {
        if (kind !== 'receivedZ04D' || !originalMatches(input.trigger, input.original, input.start)
          || input.original.subtype !== 'D' || !evidenced(input.original.reported) || !evidenced(input.expected)
          || input.original.reported === input.expected || !contractMatches(input.original, input.productionProof, input.expected)) return held
        const f216Minute = prodatDate203(input.original.marketStartAt)
        if (!f216Minute) return held
        return { ...watch, message: 'Z09B', validity: strictIsoDate(input.start), f216Minute, immediate: true }
      }
      default: return held
    }
  } catch {
    return held
  }
}

// Equality is evidence about the source chain only. An unqualified or stale
// snapshot cannot establish either equality or a different original.
export function matchesInitialSupplySource(
  basis: import('@/lib/ediel/production/brpChangeSource').BrpChangeBasis, snapshot: unknown,
): boolean | null {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null
  const s = snapshot as Record<string, unknown>
  if (s.qualified !== true || s.basisKind !== 'exact_source_point'
    || s.periodId !== basis.supplyPeriodId || s.sourceMessageId !== basis.supplySourceMessageId
    || s.marketStateVersion !== basis.supplyStateVersion || s.dsoEdielId !== basis.legalReceiverId
    || (['companyId', 'customerId', 'siteId', 'meteringPointId', 'legalActorId'] as const)
      .some(key => !present(basis[key]) || s[key] !== basis[key])
    || typeof s.initialSourceMessageId !== 'string' || !evidenced(s.initialSourceMessageId)
    || typeof s.at !== 'string' || typeof s.marketStartAt !== 'string') return null
  try {
    const effective = micros(basis.effectiveAt)
    if (micros(s.at) !== effective || micros(s.marketStartAt) !== effective) return null
    if (s.initialSourceMessageId !== basis.supplySourceMessageId) return false
    // A single Z04 can cover multiple points. The period RPC returns just
    // the source object it qualified for this period. Never select by order.
    if (!Array.isArray(s.sourceObjects) || s.sourceObjects.length !== 1) return null
    const [line] = s.sourceObjects
    if (!line || typeof line !== 'object' || Array.isArray(line)
      || !evidenced(line.li) || !evidenced(line.point) || line.point !== basis.pointId
      || !evidenced(line.gridArea) || line.gridArea !== basis.gridArea
      || !['9', '89'].includes(line.identityAgency) || line.identityAgency !== basis.identityAgency
      || !evidenced(line.start) || line.start !== prodatDate203(s.marketStartAt)) return null
    return true
  } catch {
    return null
  }
}
