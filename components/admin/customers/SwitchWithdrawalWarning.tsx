import { assessWithdrawalDay, withdrawalWarningsForAssessment } from '@/lib/customer-operations/switchWithdrawal'
import type { WithdrawalBySite } from '@/lib/customer-operations/switchWithdrawalPreview'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'

function Notice({ messages }: { messages: string[] }) {
  if (!messages.length) return null
  return <div role="status" className="my-3 space-y-1 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
    <strong>Ångerrätt · Varningen stoppar inte bytet</strong>
    {messages.map(message => <p key={message}>{message}</p>)}
  </div>
}

export function WithdrawalPreview({ preview }: { preview?: WithdrawalBySite[string] }) {
  if (preview?.lastWithdrawalDay === undefined) return null
  const assessment = assessWithdrawalDay(preview.lastWithdrawalDay, preview.start)
  return <Notice messages={withdrawalWarningsForAssessment(assessment, preview.start, preview.earlyStartRecorded).map(w => w.message)} />
}

export default function SwitchWithdrawalWarning({ request }: { request: Omit<SupplierSwitchRequestRow, 'metering_point_id'> & { earlyStartRecorded?: boolean } }) {
  const snapshot = request.readiness_snapshot
  if (request.request_type !== 'switch' || request.status === 'cancellation_requested' ||
    [request.prodat_variant, request.prodat_reason].some(value => /^(?:Z03)?(?:LK|C)$/i.test(value?.trim() ?? '')) ||
    !snapshot || !request.company_id || snapshot.company_id !== request.company_id ||
    snapshot.customer_id !== request.customer_id || snapshot.site_id !== request.site_id ||
    (snapshot.switch_request_id != null && snapshot.switch_request_id !== request.id) ||
    [request.contract_id, request.customer_contract_id].some(id => id && id !== snapshot.contract_id) ||
    ('requested_start_date' in snapshot && snapshot.requested_start_date !== request.requested_start_date)) return null

  // Render only known codes and validated dates, never arbitrary snapshot text.
  const codes = new Set(Array.isArray(snapshot.warnings) ? snapshot.warnings.map(w => w?.code) : [])
  if (!codes.has('switch_withdrawal_review_required') && !codes.has('switch_early_start_request_missing')) return null
  const saved = snapshot.switch_withdrawal as Record<string, unknown> | null
  const day = typeof saved?.lastWithdrawalDay === 'string' ? saved.lastWithdrawalDay : null
  const start = request.requested_start_date
  const assessment = assessWithdrawalDay(day, start)
  if (!('requested_start_date' in snapshot) && saved?.lastRecallDay !== assessment.lastRecallDay) return null
  const messages = withdrawalWarningsForAssessment(assessment, start, request.earlyStartRecorded).map(w => w.message)
  if (!request.earlyStartRecorded && !assessment.lastWithdrawalDay && codes.has('switch_early_start_request_missing')) {
    messages.push('Kundens uttryckliga begäran om tidig start finns inte sparad.')
  }
  return <Notice messages={messages} />
}
