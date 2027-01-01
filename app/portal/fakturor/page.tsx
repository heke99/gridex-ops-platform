import { portalDisplayBranding } from '@/lib/customer-portal/displayBranding'
import { readPortalInvoiceReviewMonths } from '@/lib/billing/readInvoiceEdielReview'
import { portalInvoiceDueDateLabel, portalInvoiceTitle } from '@/lib/customer-portal/labels'
import Link from 'next/link'
import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { readPortalFirstInvoicePeriod } from '@/lib/customer-portal/firstInvoicePeriod'
import { listPortalInvoiceHistory } from '@/lib/customer-portal/invoiceHistory'
import { PortalCursorError } from '@/lib/customer-portal/keysetPagination'
import { withInvoiceDisputes } from '@/lib/customer-portal/invoiceDisputes'
import {
  formatDate,
  formatKwh,
  formatInvoicePeriod,
  formatInvoiceMoney,
  portalInvoiceListAmount,
  portalInvoiceStatusLabel,
  isSettledByProduction,
  portalInvoiceStatusTone,
  isClosedInvoice,
  isPartlyCreditedInvoice,
  portalInvoiceCreditLine,
} from '@/lib/customer-portal/format'

export const dynamic = 'force-dynamic'

const reviewMonthFormat = new Intl.DateTimeFormat('sv-SE', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export default async function PortalInvoicesPage({
  searchParams,
}: { searchParams?: Promise<{ cursor?: string | string[] }> } = {}) {
  const context = await getCustomerPortalContext()
  const { cursor } = await searchParams ?? {}
  const invalidCursor = cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 1024)
  const [page, reviewMonths] = await Promise.all([
    invalidCursor ? null : listPortalInvoiceHistory(context, cursor).catch(error => {
      if (error instanceof PortalCursorError) return null
      throw error
    }),
    readPortalInvoiceReviewMonths(context.companyId, context.customerIds),
  ])
  const invoices = await withInvoiceDisputes(context.companyId, page?.invoices ?? [])
  const firstPeriod = page && !page.continued && invoices.length === 0
    ? await readPortalFirstInvoicePeriod(context.companyId, context.customerIds)
    : null

  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">Mina fakturor</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Här visas fakturor som har skapats och bekräftats hos {portalDisplayBranding(context).brandName}.
        </p>
      </section>

      {reviewMonths.length > 0 ? (
        <section aria-label="Fakturaunderlag som behöver granskas" className="rounded-3xl border border-amber-200 bg-amber-50 px-6 py-4 text-sm text-amber-950">
          {reviewMonths.map((month) => (
            <p key={month.toISOString()}>
              Fakturaunderlaget för {reviewMonthFormat.format(month)} behöver granskas.
            </p>
          ))}
        </section>
      ) : null}

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-6 py-5">
          <h2 className="text-lg font-semibold text-slate-950">Fakturor</h2>
          <p className="mt-1 text-sm text-slate-500">{invoices.length} fakturor på sidan.</p>
        </div>

        <div className="divide-y divide-slate-100">
          {invoices.map((invoice) => (
            <Link key={invoice.id} href={`/portal/fakturor/${invoice.id}`} className="block px-6 py-5 hover:bg-slate-50">
              <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr_1fr_1fr_auto] lg:items-center">
                <div>
                  <div className="font-semibold text-slate-950">
                    {portalInvoiceTitle(invoice)}
                  </div>
                  {invoice.partner_invoice_reference ? (
                    <div className="mt-1 text-xs text-slate-500">
                      Referens: {invoice.partner_invoice_reference}
                    </div>
                  ) : null}
                </div>

                <div className="text-sm text-slate-600">{formatInvoicePeriod(invoice.period_start, invoice.period_end)}</div>
                <div className="text-sm text-slate-600">
                  {isClosedInvoice(invoice) || isSettledByProduction(invoice) ? null : <>{portalInvoiceDueDateLabel(invoice.source_system)} {formatDate(invoice.due_date)}</>}
                </div>
                <div className="text-sm font-semibold text-slate-950">
                  {isPartlyCreditedInvoice(invoice) ? 'Kvar att betala ' : null}{formatInvoiceMoney(portalInvoiceListAmount(invoice), invoice.currency)}
                  {portalInvoiceCreditLine(invoice) ? (
                    <div className="mt-1 text-xs font-normal text-slate-500">{portalInvoiceCreditLine(invoice)}</div>
                  ) : null}
                </div>
                <div className="flex items-center gap-3">
                  <span className={`rounded-full border px-2.5 py-1 text-xs font-medium ${portalInvoiceStatusTone(invoice)}`}>
                    {portalInvoiceStatusLabel(invoice)}
                  </span>
                  <span className="text-xs text-slate-500">{formatKwh(invoice.total_kwh)}</span>
                </div>
              </div>
            </Link>
          ))}

          {invoices.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              {!page ? 'Länken till äldre fakturor är inte giltig.'
                : page.continued ? 'Inga fler äldre fakturor.'
                : firstPeriod
                  ? `Du har inga fakturor ännu. Din första faktura avser ${firstPeriod.start} – ${firstPeriod.end}. Den visas här när den är klar.`
                  : 'Du har inga fakturor ännu. Den första fakturan avser tiden från leveransstart till slutet av samma månad om leveransen pågår så länge. Fakturan visas här när den är klar.'}
            </div>
          ) : null}
        </div>
        {cursor !== undefined || page?.nextCursor ? (
          <nav aria-label="Fakturasidor" className="flex flex-wrap gap-4 border-t border-slate-200 px-6 py-4 text-sm font-semibold text-emerald-800">
            {cursor !== undefined ? <Link href="/portal/fakturor" prefetch={false} className="underline">Visa senaste fakturor</Link> : null}
            {page?.nextCursor ? (
              <Link href={`/portal/fakturor?cursor=${encodeURIComponent(page.nextCursor)}`} prefetch={false} className="underline">Visa äldre fakturor</Link>
            ) : null}
          </nav>
        ) : null}
      </section>
    </div>
  )
}
