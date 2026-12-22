// components/admin/customers/CustomerPendingCreditCard.tsx
// QB8-2 (owner decision 2026-12-19): on the customer card staff see the credit that will be deducted from
// the customer's next invoice: credit notes not yet (fully) deducted with what remains, the credit note and
// original invoice number and date, and on which invoice each part was deducted once it has been.
// QB22 (owner decision 2026-12-20): a credit note whose original the invoice provider credited waits for review;
// staff with the credit decision right approve its deduction here (reason and confirmation required) or withdraw
// the approval while nothing is allocated. The card shows the approval and who approved it.

import {
  readCustomerCreditBalance,
  type CustomerCreditBalance,
} from '@/lib/billing/customerCreditBalance'
import {
  creditDeductionApprovedText,
  PENDING_CREDIT_REMAINING_LABEL,
  PENDING_CREDIT_TITLE,
  pendingCreditAllocationText,
  pendingCreditStatusText,
} from '@/lib/billing/creditDisplay'
import { isStaffUiExcludedIdentity } from '@/lib/admin/accessModel'
import { isPlatformAdminContext, requireAdminAccess } from '@/lib/admin/guards'
import { CREDIT_DEDUCTION_APPROVAL_PERMISSION } from '@/lib/billing/creditDeductionApproval'
import { CreditDeductionApproveForm, CreditDeductionWithdrawForm } from './CreditDeductionApprovalForm'
import { formatSek } from '@/lib/format/money'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { SectionCard } from './billing-metering/shared'

type CardProps = {
  /** The customer's own company; every read is scoped to it. */
  companyId: string | null | undefined
  customerId: string
  /** The page's billing read permission (billing_underlay.read or platform admin). */
  canReadBilling: boolean
  /**
   * Whether the viewer may approve deductions (billing_adjustment.full_credit_decide in this company). Resolved
   * from the signed-in staff member when not given. Only shows the forms; the action and database check again.
   */
  canApproveDeduction?: boolean
}

type ViewState = { kind: 'ready'; balance: CustomerCreditBalance } | { kind: 'unavailable' } | { kind: 'failed' }

/** Where the approval forms act, when the viewer may approve. */
export type CreditApprovalScope = { companyId: string; customerId: string } | null

/** Presentational part, rendered from an already scoped read. */
export function CustomerPendingCreditView({ state, approvalScope = null }: { state: ViewState; approvalScope?: CreditApprovalScope }) {
  const description = 'Kreditnotor dras av på kundens nästa faktura, även efter ett avtalsbyte. Kommer ingen fler faktura betalas beloppet tillbaka. Originalfakturan visar alltid sitt fulla belopp för kunden.'
  if (state.kind !== 'ready') {
    return (
      <section data-testid="customer-pending-credit">
        <SectionCard title={PENDING_CREDIT_TITLE} description={description}>
          <p className="text-sm text-slate-700" role="status">
            {state.kind === 'unavailable' ? 'Kreditsaldot är inte tillgängligt ännu.' : 'Kreditsaldot kunde inte läsas just nu.'}
          </p>
        </SectionCard>
      </section>
    )
  }
  const { notes, pendingIncVat } = state.balance
  return (
    <section data-testid="customer-pending-credit">
      <SectionCard title={PENDING_CREDIT_TITLE} description={description}>
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-600">Dras på nästa faktura</div>
            <div className="mt-2 text-xl font-semibold text-slate-950" data-testid="customer-pending-credit-total">{formatSek(pendingIncVat)}</div>
          </div>
          {notes.length === 0 ? (
            <p className="text-sm text-slate-700">Kunden har inga kreditnotor.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-[0.12em] text-slate-500">
                  <tr>
                    <th scope="col" className="py-2 pr-4">Kreditnota</th>
                    <th scope="col" className="py-2 pr-4">Datum</th>
                    <th scope="col" className="py-2 pr-4">Originalfaktura</th>
                    <th scope="col" className="py-2 pr-4 text-right">Belopp</th>
                    <th scope="col" className="py-2 pr-4 text-right">{PENDING_CREDIT_REMAINING_LABEL}</th>
                    <th scope="col" className="py-2">Status och avdrag</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {notes.map(note => (
                    <tr key={note.creditNoteId} data-credit-number={note.creditNumber} className="align-top">
                      <td className="py-2 pr-4 font-semibold text-slate-950">{note.creditNumber}</td>
                      <td className="py-2 pr-4"><time dateTime={note.issuedAt}>{stockholmDateForInstant(note.issuedAt)}</time></td>
                      <td className="py-2 pr-4">{note.originalInvoiceNumber}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{formatSek(note.noteAmountIncVat)}</td>
                      <td className="py-2 pr-4 text-right font-semibold tabular-nums">{formatSek(note.remainingIncVat)}</td>
                      <td className="py-2">
                        <div data-testid="customer-pending-credit-status">{pendingCreditStatusText(note)}</div>
                        {note.approval ? (
                          <div className="mt-1 text-xs text-slate-700" data-testid="customer-pending-credit-approval">
                            <div className="font-semibold">{creditDeductionApprovedText({
                              approvedByLabel: note.approval.approvedByLabel,
                              date: stockholmDateForInstant(note.approval.approvedAt),
                            })}</div>
                            <div>Skäl: {note.approval.reason}</div>
                          </div>
                        ) : null}
                        {approvalScope && note.deductionState === 'awaiting_review' ? (
                          <CreditDeductionApproveForm target={{ ...approvalScope, creditNoteId: note.creditNoteId, creditNumber: note.creditNumber }} />
                        ) : null}
                        {approvalScope && note.deductionState === 'approved' && note.approvalWithdrawable ? (
                          <CreditDeductionWithdrawForm target={{ ...approvalScope, creditNoteId: note.creditNoteId, creditNumber: note.creditNumber }} />
                        ) : null}
                        {note.allocations.length > 0 ? (
                          <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                            {note.allocations.map(allocation => (
                              <li key={`${allocation.targetInvoiceId}-${allocation.allocatedAt}`}>
                                {pendingCreditAllocationText({
                                  targetInvoiceNumber: allocation.targetInvoiceNumber, amountIncVat: allocation.amountIncVat,
                                  date: stockholmDateForInstant(allocation.releasedAt ?? allocation.allocatedAt),
                                  released: allocation.releasedAt !== null, releaseReason: allocation.releaseReason,
                                })}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </SectionCard>
    </section>
  )
}

/**
 * Server component: reads the customer's credit balance in the customer's own company and renders it.
 * Renders nothing without billing read permission or a company.
 */
/** The signed-in staff member's right to approve deductions in the customer's company; false on any doubt. */
async function viewerMayApprove(companyId: string): Promise<boolean> {
  try {
    const viewer = await requireAdminAccess()
    if (isStaffUiExcludedIdentity(viewer)) return false
    if (isPlatformAdminContext(viewer)) return true
    // F-1: the permissions are resolved for the viewer's selected company only.
    return viewer.companyId === companyId && viewer.permissions.includes(CREDIT_DEDUCTION_APPROVAL_PERMISSION)
  } catch (error) {
    if ((error as { digest?: unknown })?.digest) throw error
    return false
  }
}

export default async function CustomerPendingCreditCard({ companyId, customerId, canReadBilling, canApproveDeduction }: CardProps) {
  if (!canReadBilling || !companyId) return null
  let state: ViewState
  try {
    const balance = await readCustomerCreditBalance(companyId, customerId)
    state = balance ? { kind: 'ready', balance } : { kind: 'unavailable' }
  } catch (error) {
    // The rest of the customer card stays usable; the failure is visible in the card and in the server log.
    console.error('customer_pending_credit_read_failed', { code: (error as { code?: unknown })?.code ?? null })
    state = { kind: 'failed' }
  }
  const mayApprove = state.kind === 'ready'
    && state.balance.notes.some(note => note.deductionState === 'awaiting_review' || note.deductionState === 'approved')
    && (canApproveDeduction ?? await viewerMayApprove(companyId))
  return <CustomerPendingCreditView state={state} approvalScope={mayApprove ? { companyId, customerId } : null} />
}
