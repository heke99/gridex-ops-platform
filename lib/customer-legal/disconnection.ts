import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { shiftToBusinessDay } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { socialServicesNoticeGaps, type SocialServicesNotice } from './obligations'

type Scope = {
  company: string, customer: string, contract: string, point: string, matter: string, municipality: string
}
type Payment = {
  demand: string, noticeFor: string, servedDemand: string, notice: SocialServicesNotice,
  simultaneousDispatchVerified: boolean, servedOn: string, alternativesInTime: boolean,
  warning: boolean, unpaid: boolean, disputed: boolean,
  lastDayRule: 'shift' | 'unchanged' | 'unknown',
  municipalResponse: 'no_undertaking' | 'no_response_in_time' | 'written_undertaking' | 'unknown'
  municipalResponseOn?: string
}

// Authenticated, scoped evidence for one assessment, including any decision on
// applicability across LJAN. Never infer these facts from a customer match.
export type ConsumerReview = {
  scope: Scope, source: string, assessedOn: string, applicableLawReviewed: boolean,
  complaint: 'none' | 'answered' | 'unanswered', resolution: 'none' | 'closed' | 'pending',
  complaintAbuseEstablished?: boolean, resolutionAbuseEstablished?: boolean,
  material: boolean, requestedOn: string, remedyBy: string, individualPeriodVerified: boolean,
  remedied: boolean, seriousHarmRisk: boolean, harmExceptionEstablished?: boolean,
  firstWarning: boolean, cause: 'payment' | 'other', payment: Payment | null
}

const keys = ['company', 'customer', 'contract', 'point', 'matter', 'municipality'] as const
const present = (value: unknown) => typeof value === 'string' && value.trim().length > 0
function validDay(value: string) {
  try { return strictIsoDate(value) === value && value >= '2026-01-01' } catch { return false }
}

// C01/C05. The complaint and the out-of-court resolution, and the exception for each,
// are assessed separately. Either one still active blocks on its own.
export function disputeExceptions(facts: Pick<ConsumerReview, 'complaint' | 'resolution'
  | 'complaintAbuseEstablished' | 'resolutionAbuseEstablished'>) {
  return {
    complaintClear: facts.complaint === 'none' || facts.complaint === 'answered'
      || (facts.complaint === 'unanswered' && facts.complaintAbuseEstablished === true),
    resolutionClear: facts.resolution === 'none' || facts.resolution === 'closed'
      || (facts.resolution === 'pending' && facts.resolutionAbuseEstablished === true),
  }
}

// C02/C06. Each failed condition of the documented individual assessment, in order:
// materiality, an individually reasonable period, no correction, the period has run
// out before the assessment day (not on the last day), and the separate harm test.
export function remedyFailures(facts: Pick<ConsumerReview, 'material' | 'individualPeriodVerified' | 'remedied'
  | 'requestedOn' | 'remedyBy' | 'seriousHarmRisk' | 'harmExceptionEstablished'>, on: string): string[] {
  const failures: string[] = []
  if (facts.material !== true) failures.push('vasentlighet_ej_styrkt')
  if (facts.individualPeriodVerified !== true || !validDay(facts.requestedOn) || !validDay(facts.remedyBy)
    || facts.requestedOn > facts.remedyBy) failures.push('skalig_tid_ej_styrkt')
  if (facts.remedied !== false) failures.push('rattelse_ej_utesluten')
  if (validDay(facts.remedyBy) && facts.remedyBy >= on) failures.push('rattelsetid_ej_utgangen')
  if (!(facts.seriousHarmRisk === false || (facts.seriousHarmRisk === true && facts.harmExceptionEstablished === true))) {
    failures.push('skaderisk')
  }
  return failures
}

// C01–08. Internal triage only. An expired period never authorizes an action.
export function reviewDisconnection(scope: Scope, on: string, facts: ConsumerReview | null) {
  const change = '2027-01-01'
  const actionRule = !validDay(on) ? null : on < change ? 'C01' : 'C05'
  const result = (reason: string, status: 'held' | 'manual_review' = 'held') =>
    ({ status, actionRule, reason, canDisconnect: false, canSend: false })
  if (!actionRule || !facts || !present(facts.source) || facts.assessedOn !== on || facts.applicableLawReviewed !== true
    || !keys.every(key => present(scope[key]) && scope[key] === facts.scope?.[key])
    || !/^\d{4}$/.test(scope.municipality)) return result('basis')

  const { complaintClear, resolutionClear } = disputeExceptions(facts)
  if (!complaintClear || !resolutionClear) return result(actionRule)

  const remedyRule = facts.requestedOn < change ? 'C02' : 'C06'
  if (remedyFailures(facts, on).length) return result(remedyRule)
  if (facts.cause === 'other') {
    return result(remedyRule, facts.firstWarning === true && facts.payment === null ? 'manual_review' : 'held')
  }
  const p = facts.payment
  if (facts.cause !== 'payment' || !p?.notice || !present(p.demand) || p.servedDemand !== p.demand
    || !validDay(p.servedOn) || p.servedOn <= facts.remedyBy || p.servedOn > on
    || p.alternativesInTime !== true || p.warning !== true) return result('service')
  const servedRule = p.servedOn < change ? 'C03' : 'C07'
  const nominal = addCalendarDays(p.servedOn, 21)
  // K08 is a separate determination. Only shift on explicit evidence.
  let deadline: string
  try {
    if (p.lastDayRule === 'shift') deadline = shiftToBusinessDay(nominal)
    else if (p.lastDayRule === 'unchanged' && validDay(nominal)) deadline = nominal
    else return { ...result('K08'), servedRule, nominal }
  } catch { return { ...result('K08'), servedRule, nominal } }

  const notice = p.notice
  const sent = notice.paymentDemandSentOn
  const noticeRule = sent < change ? 'C04' : 'C08'
  const evidence = { servedRule, noticeRule, nominal, deadline }
  const responseVerified = p.municipalResponse === 'no_response_in_time'
    ? p.municipalResponseOn === undefined
    : p.municipalResponse === 'no_undertaking' && !!p.municipalResponseOn && validDay(p.municipalResponseOn)
      && p.municipalResponseOn >= sent && p.municipalResponseOn <= on
  if (p.noticeFor !== p.demand || notice.municipalityCode !== scope.municipality
    || !validDay(sent) || sent <= facts.remedyBy || sent > p.servedOn
    || p.simultaneousDispatchVerified !== true || notice.protectedCustomer !== false
    || notice.chosenMeasure !== 'avbrott' || socialServicesNoticeGaps({ consumer: true, notice }).length > 0
    || !responseVerified) return { ...result(noticeRule), ...evidence }
  if (on <= deadline || p.unpaid !== true || p.disputed !== false) return { ...result(servedRule), ...evidence }
  return { ...result(servedRule, 'manual_review'), ...evidence }
}
