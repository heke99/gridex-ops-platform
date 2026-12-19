import { reviewAgreementEvent, type AgreementEvent } from './agreements166'
import { reviewPermissionDeadline, type PermissionCase } from './permissionDeadlineReview'
import { nextBusinessDay } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { reviewBalanceNotice, type BalanceCase } from './balanceNoticeReview'
import { reviewRegistration, type RegistrationCase } from './registrationReview'
import { reviewSharingAgreement, type SharingCase } from './sharingAgreementReview'
import { boundDay, boundTime, observation, present, validScope, type Observation, type ReviewEvent, type ReviewScope } from './deadlineEvidence'

type CustomerEvent = ReviewEvent & { customer: string }
type Result = CustomerEvent & { basis: string }
type CustomerCase =
  | { rule: 'A03', trigger: CustomerEvent & { role: 'marketProcess', kind: 'notification', fixedPower: boolean },
    result?: Result & { kind: 'takeoverPossible' } }
  | { rule: 'A04', trigger: CustomerEvent & { role: 'DDQ', kind: 'request' },
    result?: Result & { kind: 'switchPossible' } }
  | { rule: 'D12', trigger: CustomerEvent & { role: 'network', kind: 'userRegisterRequest', calendar: 'VE', calendarProof: string },
    result?: Result & { kind: 'myPages', includesUnlicensedAccess: boolean } }

export type StatutoryCase = AgreementEvent | PermissionCase | CustomerCase | SharingCase | BalanceCase | RegistrationCase

// Inputs are previously qualified evidence. This review cannot authenticate
// records, grant access, send notices or decide a legal extension.
export function reviewStatutoryDeadline(scope: ReviewScope, input: StatutoryCase): Observation {
  const rule = present(input?.rule) ? input.rule : ''
  const held = () => observation(rule, 'held', 'Kontrollera part, händelse, tid, kalender och underlag för ärendet.')
  if (!validScope(scope)) return held()
  try {
    switch (input.rule) {
      case 'A02': case 'V26': case 'V30': case 'V32': {
        const result = reviewAgreementEvent(scope, input)
        const reason = {
          A02: 'Kontrollera balansansvarig och mottagare för den aktuella uttagspunkten.',
          V26: 'Kontrollera formatversion, godkännande och eventuell dispens från Svenska kraftnät.',
          V30: 'Kontrollera publicering eller föreläggande och den dokumenterade tidsfristen.',
          V32: 'Kontrollera deltagarbeslut och provunderlag för energidelning.',
        }[input.rule]
        return { ...result, reason }
      }
      case 'D04': case 'D06': case 'D07': case 'D08': case 'D09': case 'D10': case 'D11': case 'D13':
        return reviewPermissionDeadline(scope, input)
      case 'G01': case 'G02': case 'G03': case 'G04': case 'G05':
        return reviewSharingAgreement(scope, input)
      case 'B04': case 'B06': case 'B07': case 'B08': case 'B09':
        return reviewBalanceNotice(scope, input)
      case 'N01': case 'N02': case 'N03': case 'EU01':
        return reviewRegistration(scope, input)
      case 'D12': case 'A03': case 'A04':
        return reviewCustomer(scope, input)
      default:
        return held()
    }
  } catch {
    return held()
  }
}

function reviewCustomer(scope: ReviewScope, input: CustomerCase): Observation {
  const { rule, trigger, result } = input
  const day = boundDay(scope, trigger)
  const held = observation(rule, 'held', 'Kontrollera skyldighet, utlösare och åtgärdsbevis.')
  if (!present(trigger.customer)) return held
  let date: string
  let reason: string
  if (rule === 'D12') {
    // EIFS 2025:1 12:11. Require a reviewed VE mapping for this calendar.
    if (trigger.role !== 'network' || trigger.kind !== 'userRegisterRequest' ||
        trigger.calendar !== 'VE' || !present(trigger.calendarProof)) return held
    if (day < '2025-06-01') return observation(rule, 'outside', 'Före ikraftträdandet.')
    date = nextBusinessDay(day)
    reason = 'Tillgångsregister på Mina sidor inklusive åtkomst utan tillstånd. Ingen allmän DGI-frist.'
    if (result !== undefined && (result.kind !== 'myPages' || result.includesUnlicensedAccess !== true)) return held
  } else {
    if (rule === 'A03') {
      if (trigger.role !== 'marketProcess' || trigger.kind !== 'notification' || typeof trigger.fixedPower !== 'boolean') return held
      if (trigger.fixedPower) return observation(rule, 'outside', 'Undantag för fastkraft.')
      if (result !== undefined && result.kind !== 'takeoverPossible') return held
      reason = 'Möjlighet att överta efter anmälan. Pröva anmälningsskyldighet och helgdag separat.'
    } else {
      if (trigger.role !== 'DDQ' || trigger.kind !== 'request') return held
      if (result !== undefined && result.kind !== 'switchPossible') return held
      reason = 'Möjlighet att byta från begäran. Pröva tekniskt byte, önskad start och helgdag separat.'
    }
    if (day < '2027-01-01') return observation(rule, 'outside', 'Före LJAN.')
    date = strictIsoDate(addCalendarDays(day, rule === 'A03' ? 14 : 21))
  }
  if (result === undefined) return observation(rule, 'watch', reason, date)
  if (result.customer !== trigger.customer || result.basis !== trigger.reference || result.reference === trigger.reference ||
      boundTime(scope, result) < boundTime(scope, trigger)) return held
  return observation(rule, boundDay(scope, result) > date ? 'late' : 'observed', reason, date)
}
