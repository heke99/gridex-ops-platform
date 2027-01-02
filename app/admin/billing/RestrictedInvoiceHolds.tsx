import { adminProblem } from '@/lib/admin/adminProblem'
import { INVOICE_RESTRICTED_REVIEW_LABEL, type InvoiceExportRestrictionHoldRow } from '@/lib/gdpr/invoiceExportRestriction'
import { formatAdminDateTime } from '@/lib/ui/format'
import { releaseRestrictedInvoiceAction } from './restricted-invoices/actions'

const STAGE_LABELS = {
  draft: 'när fakturan skapades',
  build: 'när exporten byggdes',
  transfer: 'före överlämning',
} as const

/** GDPR art. 18: invoices held from invoice export ("Spärrad – för granskning") and their release. */
export default function RestrictedInvoiceHolds(props: {
  holds: InvoiceExportRestrictionHoldRow[] | null
  billingMonth: string
  canRelease: boolean
}) {
  const { holds } = props
  if (holds === null) {
    return (
      <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        {adminProblem('GX-BILLING-D8', 'Spärrade fakturor (GDPR art. 18) kunde inte läsas just nu.')}
      </p>
    )
  }
  if (holds.length === 0) return null
  return (
    <section className="rounded-2xl border border-amber-200 bg-white p-5 text-sm shadow-sm" aria-labelledby="restricted-invoices-heading">
      <h2 id="restricted-invoices-heading" className="font-semibold text-slate-950">{INVOICE_RESTRICTED_REVIEW_LABEL} ({holds.length})</h2>
      <p className="mt-1 text-slate-600">
        Fakturorna omfattas av en begränsning av behandling (GDPR art. 18) och ingår inte i fakturafiler eller utskick.
        När begränsningen hävts eller ett undantag för fakturaexport dokumenterats kan fakturan släppas och exporteras separat.
      </p>
      <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
        {holds.map((hold) => (
          <li key={hold.holdId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <span>
              {hold.groupInvoiceId ? 'Samlingsfaktura' : 'Faktura'} · kund {hold.customerNumber ?? '—'}
              {hold.billingMonth ? ` · ${hold.billingMonth}` : ''} · spärrad {STAGE_LABELS[hold.stage] ?? hold.stage} {formatAdminDateTime(hold.heldAt)}
            </span>
            {props.canRelease && hold.releasable ? (
              <form action={releaseRestrictedInvoiceAction}>
                <input type="hidden" name="billing_month" value={props.billingMonth} />
                {hold.groupInvoiceId
                  ? <input type="hidden" name="group_invoice_id" value={hold.groupInvoiceId} />
                  : <input type="hidden" name="invoice_export_item_id" value={hold.invoiceExportItemId ?? ''} />}
                <button type="submit" className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-900">Släpp för export</button>
              </form>
            ) : (
              <span className="text-slate-600">{hold.releasable ? 'Kan släppas av behörig handläggare' : 'Begränsningen gäller'}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
