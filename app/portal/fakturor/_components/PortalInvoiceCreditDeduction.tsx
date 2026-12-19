// QB8-1 (owner decision 2026-12-19): the portal shows a credit note only on the invoice where it is deducted:
// one "Avdrag" line per credit note and the amount to pay. The original invoice shows nothing here and keeps
// its full amount. Texts come from lib/billing/creditDisplay (shared with the staff views).

import { portalInvoiceDeductionLines, portalInvoiceDeductionSummary } from '@/lib/customer-portal/format'
import type { DeductionNoteText } from '@/lib/billing/creditDisplay'

type Props = {
  invoice: {
    credit_deducted_amount?: number | null
    amount_to_pay?: number | null
    deducted_credit_notes?: ReadonlyArray<DeductionNoteText> | null
    currency: string | null | undefined
  }
  className?: string
}

export default function PortalInvoiceCreditDeduction({ invoice, className = 'mt-1 text-xs font-normal text-slate-500' }: Props) {
  const summary = portalInvoiceDeductionSummary(invoice)
  if (!summary) return null
  return (
    <div data-testid="invoice-deduction-summary" className={className}>
      {portalInvoiceDeductionLines(invoice).map(line => <div key={line}>{line}</div>)}
      <div>{summary}</div>
    </div>
  )
}
