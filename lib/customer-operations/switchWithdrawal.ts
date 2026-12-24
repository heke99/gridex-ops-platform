import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { withdrawalLastDay, withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'

export type SwitchWithdrawalContract = {
  is_distance_agreement?: boolean
  signed_at?: string | null
  signature_snapshot_sha256?: string | null
  withdrawal_information_sent_at?: string | null
  withdrawal_deadline_at?: string | null
}

// NY.12. Digital signing stores the cutoff with the signature when the
// accepted document bundle includes withdrawal information. A later notice
// can extend this period. A signature date alone cannot establish notice.
export function switchWithdrawalDeadline(
  contract: SwitchWithdrawalContract | null,
  customerType?: string,
) {
  if (contract && !contract.withdrawal_deadline_at && (!contract.is_distance_agreement ||
    customerType === 'business' || customerType === 'association')) return null
  const unknown = { blocked: true, lastRecallDay: null, lastWithdrawalDay: null }
  if (!contract?.signed_at) return unknown
  try {
    const stored = withdrawalLastDayForDisplay(contract.withdrawal_deadline_at)
    if (contract.withdrawal_deadline_at && !stored) return unknown
    const signed = Date.parse(contract.signed_at)
    const notice = contract.withdrawal_information_sent_at
      ? Date.parse(contract.withdrawal_information_sent_at)
      : stored && contract.signature_snapshot_sha256 ? signed : NaN
    if (!Number.isFinite(signed) || !Number.isFinite(notice)) return unknown
    const computed = withdrawalLastDay({ acceptedAt: new Date(Math.max(signed, notice)) })
    if (!computed) return unknown
    const lastWithdrawalDay = stored > computed ? stored : computed
    return { lastWithdrawalDay }
  } catch {
    return unknown
  }
}

export function assessSwitchWithdrawal(
  contract: SwitchWithdrawalContract | null,
  start: string | null,
  customerType?: string,
) {
  const deadline = switchWithdrawalDeadline(contract, customerType)
  return deadline && assessWithdrawalDay(deadline.lastWithdrawalDay, start)
}

export function assessWithdrawalDay(lastWithdrawalDay: string | null, start: string | null) {
  const unknown = { blocked: true, lastRecallDay: null, lastWithdrawalDay: null }
  if (!lastWithdrawalDay || !start) return unknown
  try {
    strictIsoDate(lastWithdrawalDay)
    const lastRecallDay = addCalendarDays(strictIsoDate(start), -4)
    return { lastWithdrawalDay, lastRecallDay, blocked: lastWithdrawalDay > lastRecallDay }
  } catch {
    return unknown
  }
}

export function withdrawalWarningsForAssessment(
  assessment: ReturnType<typeof assessSwitchWithdrawal>, start: string | null, earlyStartRecorded = false,
) {
  if (!assessment?.blocked) return []
  const { lastWithdrawalDay, lastRecallDay } = assessment
  const warnings = [{
    code: 'switch_withdrawal_review_required',
    message: lastWithdrawalDay
      ? `Ångerrätten gäller till och med ${lastWithdrawalDay}. Sista dag att återta bytet är ${lastRecallDay}. Kontrollera startdatumet.`
      : 'Kontrollera avtalet, när kunden fick information om ångerrätten och vilket datum bytet ska ske.',
    source: 'contract' as const,
  }]
  // A signature, a chosen date or an actual start is not evidence of an express request.
  if (!earlyStartRecorded && start && lastWithdrawalDay && start <= lastWithdrawalDay) warnings.push({
    code: 'switch_early_start_request_missing',
    message: `Leveransen börjar ${start} under ångertiden. Kundens uttryckliga begäran om tidig start finns inte sparad.`,
    source: 'contract',
  })
  return warnings
}

export function switchWithdrawalWarnings(
  contract: SwitchWithdrawalContract | null, start: string | null, customerType?: string, earlyStartRecorded = false,
) {
  return withdrawalWarningsForAssessment(assessSwitchWithdrawal(contract, start, customerType), start, earlyStartRecorded)
}
