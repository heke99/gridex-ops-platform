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
  | { rule: 'T15', state: 'closed' | 'active', registered: SwitchEvent }
  | { rule: 'T16', changed: SwitchEvent, change: 'ordinary' | 'meter' | 'method', reading: boolean,
      dayBasis: 'calendar' | null, calendarProof: string }
  | { rule: 'T23', request: 'Z03L' | 'Z03LK', inquiry: 'Z01L' | 'Z01LK', asked: SwitchEvent, submitted: SwitchEvent }
  | { rule: 'T24', request: 'Z03L' | 'Z03LK', normal: boolean, workingDayVerified: boolean,
      steps: readonly (SwitchEvent & { step: number })[] }

type Observation = {
  rule: SwitchCase['rule'], status: 'investigate' | 'excluded' | 'watch' | 'ordered' | 'within' | 'late',
  date: string | null, window?: [string, string], simultaneous?: boolean, message?: 'Z06F' | 'Z06G' | 'Z05L' | 'Z05C',
  advice?: 'asSoonAsPossible', immediate?: true,
  canSend: false, grantAccess: false, externalCode: null
}
const present = (v: string) => typeof v === 'string' && v.trim().length > 0
function micros(at: string) {
  const ms = instant(at).epochMs
  const digits = at.match(/\.(\d{1,6})/)?.[1] ?? ''
  return BigInt(ms) * BigInt(1000) + BigInt(digits.padEnd(6, '0').slice(3))
}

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
        const start = stockholmDatum(b.startAt)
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
        const start = stockholmDatum(b.startAt)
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
      case 'T15':
        return ['closed', 'active'].includes(input.state)
          ? { ...due(day(input.registered), 0), message: 'Z06F' } : held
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
        // EU24, not the Z04L monitor. Only a documented normal working-day
        // process has a comparable duration. No inferred pause or dispensation.
        if (input.request !== 'Z03L' || input.normal !== true || input.workingDayVerified !== true
          || input.steps.length !== 7) return held
        const times: bigint[] = []
        for (const step of input.steps) {
          if (step.step !== 13 + times.length) return held
          const at = time(step)
          if (times.length && at < times[times.length - 1]) return held
          times.push(at)
        }
        if (day(input.steps[0]) < '2026-12-31')
          return day(input.steps[6]) < '2026-12-31' ? { ...held, status: 'excluded' } : held
        return { ...held, status: times[6] - times[0] <= BigInt(86_400_000_000) ? 'within' : 'late' }
      }
      default: return held
    }
  } catch {
    return held
  }
}
