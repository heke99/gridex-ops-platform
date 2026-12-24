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
export function assessSwitchWithdrawal(
  contract: SwitchWithdrawalContract | null,
  start: string | null,
  customerType?: string,
) {
  if (contract && !contract.withdrawal_deadline_at && (!contract.is_distance_agreement ||
    customerType === 'business' || customerType === 'association')) return null
  const unknown = { blocked: true, lastRecallDay: null, lastWithdrawalDay: null }
  if (!contract?.signed_at || !start) return unknown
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
    const lastRecallDay = addCalendarDays(strictIsoDate(start), -4)
    return { lastWithdrawalDay, lastRecallDay, blocked: lastWithdrawalDay > lastRecallDay }
  } catch {
    return unknown
  }
}
