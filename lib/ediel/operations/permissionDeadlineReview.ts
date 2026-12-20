import { addCalendarDays, stockholmDayEndUtc, strictIsoDate } from '@/lib/time/stockholm'
import { boundDay, boundTime, observation, present, validScope, type Observation, type ReviewEvent, type ReviewScope } from './deadlineEvidence'

type Event = ReviewEvent & { network: string, customer: string, beneficiary: string, permission: string }
type Result = Event & { basis: string }
type OpenTerm = Result & { kind:'openEndedTerm', start:string }
// EIFS 2025:1 p.32 points 1–3. Earlier measurement periods retain the old rules.
const veFrom = '2025-06-01'
type Request = Event & { kind: 'Z13V' | 'Z13VH' }
type Notice = { kind: 'Z15V' | 'Z15VH' }
export type PermissionCase =
  | { rule:'D04', trigger:Request, result?:Result & { kind:'noApproval', approvedCount:number } }
  | { rule:'D06' | 'D07', trigger:Event & { kind:'approved', methodChange:boolean, start:string, through:string, termEvidence?:OpenTerm, calendarProof:string },
    result?:Result & { kind:'reportingStarted' } }
  | { rule:'D08', trigger:Event & { kind:'customerContractEnded' }, result?:Result & { kind:'Z18V' } }
  | { rule:'D09', trigger:Event & { kind:'permissionEnded' }, result?:Result & { kind:'reportingStopped' } }
  | { rule:'D10', trigger:Event & { kind:'reportingStopped', subtype:'V' | 'VH' }, result?:Result & Notice }
  | { rule:'D11', trigger:Event & { kind:'terminationReversed', previous:Event & Notice, permissionEvidence:Event },
    result?:Result & { kind:'Z15C', previousReference:string } }
  | { rule:'D13', trigger:Request & { ongoingPeriod:boolean, additionalCount:number }, result?:Result & { kind:'Z14N', code:'A13' } }

const keys = ['network','customer','beneficiary','permission'] as const
const same = (a:Event, b:Event) => keys.every(k => present(a[k]) && a[k] === b[k])
const request = (kind:string) => kind === 'Z13V' || kind === 'Z13VH'

// Review qualified evidence only. No observation authorizes access, dispatch,
// termination or a legal conclusion about immediacy from elapsed minutes.
export function reviewPermissionDeadline(scope: ReviewScope, input: PermissionCase): Observation {
  const { rule, trigger, result } = input
  const held = observation(rule,'held','Pröva part, tillstånd, objekt och den dokumenterade händelsekedjan.')
  try {
    if (!validScope(scope) || !same(trigger,trigger)
      || (rule === 'D08' ? trigger.beneficiary : trigger.network) !== scope.legalPartyId) return held
    const day = boundDay(scope, trigger)
    const time = boundTime(scope, trigger)
    const actual = result ? boundTime(scope, result) : null
    if (result !== undefined && (!result || !same(trigger,result) || result.basis !== trigger.reference
      || result.reference === trigger.reference || actual === null || actual < time)) return held
    if ((rule === 'D04' || rule === 'D06' || rule === 'D07' || rule === 'D09') && day < veFrom) {
      return observation(rule,'outside','Före ikraftträdandet av EIFS 2025:1.')
    }
    const status = result ? 'observed' : 'watch'
    switch (input.rule) {
      // EIFS 2025:1 12:10. Independent of a Z14 response or active rejection.
      case 'D04': {
        if (!request(input.trigger.kind)) return held
        const date = addCalendarDays(day,21)
        if (input.result && (input.result.kind !== 'noApproval' || input.result.approvedCount !== 0
          || boundDay(scope,input.result) <= date)) return held
        return observation(rule,status,'Pröva ogiltighet efter tre veckor utan något godkänt tillstånd.',date)
      }
      // EIFS 2025:1 12:8. A later start does not restart the ordinary week.
      case 'D06': case 'D07': {
        const t = input.trigger
        if (t.kind !== 'approved' || t.methodChange !== (rule === 'D07') || !present(t.calendarProof) || !present(t.start) || !present(t.through)) return held
        const start = strictIsoDate(t.start)
        if (start < veFrom) return held
        // §8 permits an explicit indefinite term. A missing end date is not evidence.
        let through: string | null = null
        if (t.through === 'untilFurtherNotice') {
          const proof = t.termEvidence
          if (!proof || proof.kind !== 'openEndedTerm' || !same(t,proof) || proof.start !== start
            || proof.basis !== t.reference || proof.reference === t.reference || proof.reference === t.calendarProof
            || proof.reference === result?.reference || boundTime(scope,proof) > time) return held
        } else {
          if (t.termEvidence !== undefined) return held
          through = strictIsoDate(t.through)
        }
        const anchor = start > day ? start : day
        if (through !== null && through < anchor) return held
        const date = t.methodChange ? addCalendarDays(anchor,40) : start > day ? start : addCalendarDays(day,7)
        const reason = t.methodChange ? 'Rapportera omedelbart. Pröva även yttersta gränsen på 40 kalenderdagar.'
          : 'Rapportera inom en kalendervecka eller från senare angiven start.'
        if (!input.result) return through !== null && through < date ? held : observation(rule,'watch',reason,date)
        const reported = boundDay(scope,input.result)
        if (input.result.kind !== 'reportingStarted' || reported < anchor || (through !== null && reported > through)) return held
        return observation(rule,reported > date ? 'late' : 'observed',reason,date)
      }
      case 'D09': {
        if (input.trigger.kind !== 'permissionEnded' || (input.result && input.result.kind !== 'reportingStopped')) return held
        const boundary = BigInt(stockholmDayEndUtc(day).getTime() + 1) * BigInt(1000)
        if (actual !== null && actual < boundary) return held
        return observation(rule,actual !== null && actual > boundary ? 'late' : status,
          'Rapportstopp vid nästa svenska dygnsskifte efter avslutat tillstånd.',addCalendarDays(day,1))
      }
      // NEMHB 26B PDF p.195. No invented hourly cutoff.
      case 'D08':
        if (input.trigger.kind !== 'customerContractEnded' || (input.result && input.result.kind !== 'Z18V')) return held
        return observation(rule,status,'Begär upphörande med Z18V så snart kundavtalet avslutats.')
      case 'D10':
        if (input.trigger.kind !== 'reportingStopped' || (input.trigger.subtype !== 'V' && input.trigger.subtype !== 'VH')
          || (input.result && input.result.kind !== 'Z15'+input.trigger.subtype)) return held
        return observation(rule,status,'Meddela snarast efter faktiskt rapportstopp.')
      case 'D11': {
        const t = input.trigger
        const p = t.previous
        const proof = t.permissionEvidence
        if (t.kind !== 'terminationReversed' || !same(t,p) || !proof || !same(t,proof)
          || boundTime(scope,proof) > (actual ?? time)
          || [t.reference, p.reference, input.result?.reference].includes(proof.reference)
          || (p.kind !== 'Z15V' && p.kind !== 'Z15VH') || boundTime(scope,p) >= time || p.reference === t.reference
          || (input.result && (input.result.kind !== 'Z15C' || input.result.previousReference !== p.reference
            || input.result.reference === p.reference))) return held
        return observation(rule,status,'Pröva Z15C i samband med återtaget avslut och tidigare Z15V eller Z15VH.')
      }
      // NEMHB 26B §11.3.6. A13 alone is not evidence of active refusal.
      case 'D13':
        if (!request(input.trigger.kind) || input.trigger.ongoingPeriod !== true || input.trigger.additionalCount !== 0
          || (input.result && (input.result.kind !== 'Z14N' || input.result.code !== 'A13'))) return held
        return observation(rule,status,'Z14N A13 utan tillkommande anläggning under pågående period.')
      default: return held
    }
  } catch {
    return held
  }
}
