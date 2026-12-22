// Amounts to pay back to the customer because no later invoice can carry them, or after a withdrawal.
// Paid outside Gridex; staff with the right to decide credits register here that it is done.
import { CUSTOMER_REFUND_PERMISSION, readCustomerRefunds, type CustomerRefund } from '@/lib/billing/customerRefunds'
import { isStaffUiExcludedIdentity } from '@/lib/admin/accessModel'
import { isPlatformAdminContext, requireAdminAccess } from '@/lib/admin/guards'
import { formatSek } from '@/lib/format/money'
import { currentStockholmCalendarDate, stockholmDateForInstant } from '@/lib/time/stockholm'
import { SectionCard } from './billing-metering/shared'
import { CustomerRefundForm, ReopenCustomerRefundForm } from './CustomerRefundForm'

const STATUS: Record<CustomerRefund['status'], string> = { open: 'Ska betalas ut', paid: 'Utbetald', cancelled: 'Avbruten' }

async function viewerMayDecide(companyId: string): Promise<boolean> {
  try {
    const viewer = await requireAdminAccess()
    if (isStaffUiExcludedIdentity(viewer)) return false
    return isPlatformAdminContext(viewer) || (viewer.companyId === companyId && viewer.permissions.includes(CUSTOMER_REFUND_PERMISSION))
  } catch (error) {
    if ((error as { digest?: unknown })?.digest) throw error
    return false
  }
}

/** Renders nothing without billing read permission, a company or any refund. */
export default async function CustomerRefundsCard({ companyId, customerId, canReadBilling }: {
  companyId: string | null | undefined; customerId: string; canReadBilling: boolean
}) {
  if (!canReadBilling || !companyId) return null
  let refunds: CustomerRefund[] | null
  try {
    refunds = await readCustomerRefunds(companyId, customerId)
  } catch (error) {
    console.error('customer_refunds_read_failed', { code: (error as { code?: unknown })?.code ?? null })
    refunds = null
  }
  if (refunds?.length === 0) return null
  const mayDecide = refunds?.some(refund => refund.status !== 'paid') ? await viewerMayDecide(companyId) : false
  return (
    <section id="aterbetalningar" data-testid="customer-refunds" className="scroll-mt-36">
      <SectionCard title="Återbetalningar" description="Belopp som ska betalas tillbaka till kunden. Betala i banken och registrera sedan här. Beloppet dras aldrig också av på en faktura.">
        {refunds === null ? <p className="text-sm text-slate-700" role="status">Återbetalningarna kunde inte läsas just nu.</p> : (
          <ul className="divide-y divide-slate-100">
            {refunds.map(refund => (
              <li key={refund.id} className="py-3 text-sm text-slate-800">
                <div className="flex flex-wrap justify-between gap-2 font-semibold text-slate-950">
                  <span>{formatSek(refund.amountIncVat)}</span>
                  <span>{STATUS[refund.status]}{refund.paidOn ? ` ${refund.paidOn}` : ''}{refund.status === 'open' && refund.dueOn ? ` senast ${refund.dueOn}` : ''}</span>
                </div>
                <p className="mt-1">{refund.reason}</p>
                {refund.decidedAt ? <p className="mt-1 text-xs text-slate-600">Registrerad {stockholmDateForInstant(refund.decidedAt)} av {refund.decidedByLabel}: {refund.decisionNote}</p> : null}
                {refund.status === 'open' && mayDecide ? <CustomerRefundForm companyId={companyId} customerId={customerId} refundId={refund.id} today={currentStockholmCalendarDate()} /> : null}
                {refund.status === 'cancelled' && mayDecide ? <ReopenCustomerRefundForm companyId={companyId} customerId={customerId} refundId={refund.id} /> : null}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </section>
  )
}
