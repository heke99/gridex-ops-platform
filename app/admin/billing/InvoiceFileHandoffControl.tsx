import { adminProblem } from '@/lib/admin/adminProblem'
import type { InvoiceFileHandoff } from '@/lib/billing/invoiceFileHandoff'
import { formatAdminDateTime } from '@/lib/ui/format'
import { changeInvoiceFileHandoffAction } from './invoice-files/handoffActions'

const button = 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-50'

/** The invoices count as sent when an authorised person says that the file has been handed over. */
export default function InvoiceFileHandoffControl(props: { fileId: string; billingMonth: string; handoff: InvoiceFileHandoff | null | undefined; canChange: boolean }) {
  const { handoff } = props
  if (!handoff) return handoff === null ? <span className="text-xs text-amber-900">{adminProblem('GX-BILLING-D7', 'Överlämningen kunde inte läsas.')}</span> : null
  const form = (intent: 'confirm' | 'undo', label: string) => (
    <form action={changeInvoiceFileHandoffAction}>
      <input type="hidden" name="file_id" value={props.fileId} />
      <input type="hidden" name="billing_month" value={props.billingMonth} />
      <input type="hidden" name="intent" value={intent} />
      <button type="submit" className={button}>{label}</button>
    </form>
  )
  if (handoff.confirmedAt) {
    return (
      <span className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
        Lämnad {formatAdminDateTime(handoff.confirmedAt)}
        {props.canChange && handoff.undoOpen ? <>{form('undo', 'Ångra')} Går till {formatAdminDateTime(handoff.undoUntil)}</> : null}
      </span>
    )
  }
  if (!handoff.confirmable) return null
  if (!handoff.fetched) return <span className="text-xs text-slate-600">Hämta filen först. Bekräfta sedan att den är lämnad.</span>
  return props.canChange ? form('confirm', 'Bekräfta att filen är lämnad') : <span className="text-xs text-slate-600">Väntar på bekräftelse att filen är lämnad</span>
}
