import { adminProblem } from '@/lib/admin/adminProblem'
import { invoicePeriodLastDay } from '@/lib/billing/invoicePaymentPeriod'
import Link from 'next/link'
import { consolidatedInvoiceStatuses, readConsolidatedInvoiceReviewsForAdmin } from '@/lib/billing/consolidatedInvoiceAdmin'
import { applyRequiredPaymentPeriodAction, approveConsolidatedInvoiceDraftAction, issueConsolidatedInvoiceAction, voidInvoiceFeeGroupDraftAction } from './actions'
import { createConsolidatedInvoiceNeutralFileAction } from './group-invoice-files/actions'
import { GroupedInvoiceCorrectionPreparation } from './invoices/[id]/InvoiceCorrectionPreparationPanel'

type Props = {
  companyId: string
  billingMonth: string
  customerId: string | null
  afterInvoiceId?: string
  canApprove: boolean
  canPrepareCorrection?: boolean
  /** Owner decision 2026-12-03: a draft refused for a too short payment period, or one just updated. */
  paymentPeriod?: { kind: 'too_short' | 'updated'; invoiceId: string; requiredDueDate: string | null }
  /** Utkastet som stoppades för en låst fakturaavgift. */
  feeLockedInvoiceId?: string | null
}

async function approveReview(formData: FormData) {
  'use server'
  await approveConsolidatedInvoiceDraftAction(formData)
}

export default async function ConsolidatedInvoiceReview(props: Props) {
  const { companyId, billingMonth, customerId, afterInvoiceId, canApprove, canPrepareCorrection, paymentPeriod, feeLockedInvoiceId } = props
  const rows = await readConsolidatedInvoiceReviewsForAdmin({ companyId, billingMonth, customerId, afterInvoiceId })
  if (rows === null) {
    return <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{adminProblem('GX-BILLING-D5', 'Samlingsfakturorna kunde inte läsas. Försök igen.')}</p>
  }
  if (rows.length === 0) return null
  const visible = rows.slice(0, 20)
  const next = rows.length > visible.length ? new URLSearchParams({
    month: billingMonth, ...(customerId ? { customer: customerId } : {}), group_after: visible[visible.length - 1].invoiceId,
  }).toString() : null

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5" aria-labelledby="invoice-group-heading">
      <h2 id="invoice-group-heading" className="font-semibold text-slate-950">{visible.some(row => row.reviewType) ? 'Samlingsfakturor och prisperioder' : 'Samlingsfakturor'}</h2>
      {visible.map(row => {
        const priceSeries = row.reviewType === 'test_price_series'
        const feeLocked = row.invoiceFeeLocked || feeLockedInvoiceId === row.invoiceId
        const showCorrection = canPrepareCorrection && !priceSeries && row.invoiceNumber?.trim() &&
          ['issued', 'sent', 'paid', 'overdue'].includes(row.status)
        const money = new Intl.NumberFormat('sv-SE', { style: 'currency', currency: row.currency })
        const quantity = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 4 })
        return (
          <article key={row.invoiceId} className="space-y-3 rounded-xl border border-slate-200 p-4 text-sm">
            <header className="flex flex-wrap justify-between gap-2">
              <h3 className="font-semibold">{row.customerName ?? 'Kund'} · {money.format(row.totalAmount)}</h3>
              <span>{consolidatedInvoiceStatuses[row.status]}</span>
            </header>
            {priceSeries ? <p>Två eller flera prisperioder på samma anläggning (TEST)</p> : null}
            {row.amountToPay === undefined ? null : <p className="font-semibold">Att betala efter produktion: {money.format(row.amountToPay)}{row.amountToPay === 0 ? '. Reglerad med produktion.' : ''}</p>}
            {row.invoiceNumber ? <p>Fakturanummer {row.invoiceNumber}</p> : null}
            <div className="overflow-auto">
              <table className="min-w-full text-left">
                <thead><tr><th scope="col">Anläggning</th><th scope="col">Period</th><th scope="col">Elområde</th><th scope="col">Mängd</th><th scope="col">Belopp inkl. moms</th></tr></thead>
                <tbody>{row.sources.map(source => (
                  <tr key={source.underlayId}>
                    <td><span>{source.facilityReference ?? source.siteId}</span><small className="block text-slate-500">Underlag {source.underlayId}</small></td>
                    <td>{source.periodStart} – {invoicePeriodLastDay(source.periodEnd)}</td>
                    <td>{source.priceArea}</td>
                    <td>{quantity.format(source.quantityKwh)} kWh</td>
                    <td>{money.format(source.totalAmount)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            {showCorrection ? (
              <GroupedInvoiceCorrectionPreparation
                key={`${companyId}:${row.invoiceId}:${row.reviewHash}`}
                invoiceId={row.invoiceId}
                members={row.sources.map(source => ({
                  underlayId: source.underlayId,
                  label: `${source.facilityReference || source.siteId} · ${source.periodStart} – ${invoicePeriodLastDay(source.periodEnd)}`,
                }))}
              />
            ) : null}
            {paymentPeriod?.invoiceId === row.invoiceId && paymentPeriod.kind === 'updated' && row.status === 'pending_review' ? (
              <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
                Utkastet har uppdaterats till den betalningstid som gäller. Granska och attestera samlingsfakturan igen.
              </p>
            ) : null}
            {paymentPeriod?.invoiceId === row.invoiceId && paymentPeriod.kind === 'too_short' && !priceSeries && canApprove &&
              (row.status === 'pending_review' || row.status === 'approved') ? (
              <div role="alert" className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                <p>{paymentPeriod.requiredDueDate
                  ? `Fakturans betalningstid är kortare än den som gäller. Förfallodagen måste vara tidigast ${paymentPeriod.requiredDueDate} om fakturan skickas i dag.`
                  : 'Fakturans betalningstid är kortare än den som gäller.'} Uppdatera utkastet och attestera igen.</p>
                <form action={applyRequiredPaymentPeriodAction}>
                  <input type="hidden" name="billing_month" value={row.billingMonth} />
                  <input type="hidden" name="invoice_id" value={row.invoiceId} />
                  <input type="hidden" name="review_hash" value={row.reviewHash} />
                  <button className="rounded-lg bg-amber-900 px-3 py-2 font-semibold text-white">Uppdatera till krävd förfallodag</button>
                </form>
              </div>
            ) : null}
            {feeLocked && !priceSeries && canApprove && ['pending_review', 'approved', 'cancelled'].includes(row.status) ? (
              <form action={voidInvoiceFeeGroupDraftAction} className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                <p>{row.status === 'cancelled' ? 'Utkastet är avbrutet och har en låst avgift för fakturan. Priset är fortfarande låst, så månaden kan inte räknas om. Makulera utkastet,' : 'Utkastet har en låst avgift för fakturan och kan inte utfärdas. Makulera det,'} beräkna månadens underlag på nytt och förbered fakturorna igen. Utkastet sparas som makulerat. Ett avdrag för produktion släpps och räknas in i nästa faktura.</p>
                <input type="hidden" name="billing_month" value={row.billingMonth} />
                <input type="hidden" name="invoice_id" value={row.invoiceId} />
                <input type="hidden" name="review_hash" value={row.reviewHash} />
                <label className="block">Motivering
                  <input name="reason" required minLength={5} maxLength={1000} className="mt-1 block w-full rounded-lg border border-amber-300 bg-white px-3 py-2" />
                </label>
                <button className="rounded-lg bg-amber-900 px-3 py-2 font-semibold text-white">Makulera utkastet och släpp priset</button>
              </form>
            ) : null}
            {!feeLocked && !priceSeries && canApprove && ['pending_review', 'approved', 'cancelled'].includes(row.status) ? (
              <details className="rounded-lg border border-slate-200 p-3" open={row.status === 'cancelled'}>
                <summary className="cursor-pointer font-semibold">Makulera utkastet</summary>
                <form action={voidInvoiceFeeGroupDraftAction} className="mt-2 space-y-2">
                  <p>{row.status === 'cancelled' ? 'Utkastet är avbrutet men håller fortfarande månaden. Makulera det, ' : 'Utkastet är inte utfärdat. Makulera det om månaden ska räknas om, '}beräkna månadens underlag på nytt och förbered fakturorna igen. Utkastet sparas som makulerat och de låsta priserna släpps. Ett avdrag för produktion räknas in i nästa faktura.</p>
                  <input type="hidden" name="billing_month" value={row.billingMonth} />
                  <input type="hidden" name="invoice_id" value={row.invoiceId} />
                  <input type="hidden" name="review_hash" value={row.reviewHash} />
                  <label className="block">Motivering
                    <input name="reason" required minLength={5} maxLength={1000} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2" />
                  </label>
                  <button className="rounded-lg border border-slate-300 px-3 py-2 font-semibold">Makulera</button>
                </form>
              </details>
            ) : null}
            {row.status === 'pending_review' && canApprove ? (
              <form action={approveReview}>
                <input type="hidden" name="billing_month" value={row.billingMonth} />
                <input type="hidden" name="invoice_id" value={row.invoiceId} />
                <input type="hidden" name="review_hash" value={row.reviewHash} />
                <button className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white">{priceSeries ? 'Attestera prisperioderna (TEST)' : 'Attestera samlingsfaktura'}</button>
              </form>
            ) : null}
            {row.status === 'approved' && row.canIssue && canApprove ? (
              <form action={issueConsolidatedInvoiceAction}>
                <input type="hidden" name="billing_month" value={row.billingMonth} />
                <input type="hidden" name="invoice_id" value={row.invoiceId} />
                <input type="hidden" name="review_hash" value={row.reviewHash} />
                <button className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white">{priceSeries ? 'Utfärda faktura för prisperioderna (TEST)' : 'Utfärda samlingsfaktura'}</button>
              </form>
            ) : null}
            {row.status === 'issued' && canApprove ? (
              <form action={createConsolidatedInvoiceNeutralFileAction}>
                <input type="hidden" name="invoice_id" value={row.invoiceId} />
                <input type="hidden" name="group_review_hash" value={row.reviewHash} />
                <button className="rounded-lg border border-slate-300 px-3 py-2 font-semibold">Skapa neutral fakturafil</button>
              </form>
            ) : null}
          </article>
        )
      })}
      {next ? <Link href={`/admin/billing?${next}`} className="text-sm font-semibold underline">Nästa samlingsfakturor</Link> : null}
    </section>
  )
}
