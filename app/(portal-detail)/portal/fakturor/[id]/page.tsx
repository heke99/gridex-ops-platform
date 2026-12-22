import { portalInvoiceDueDateLabel, portalInvoiceLineTypeLabel, portalInvoiceTitle } from '@/lib/customer-portal/labels'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getCustomerPortalContext, getPortalInvoiceDetail } from '@/lib/customer-portal/db'
import { PRICE_SERIES_TEST_INVOICE_SOURCE } from '@/lib/customer-portal/types'
import { resolvePortalInvoicePdfSource } from '@/lib/customer-portal/portalInvoicePdf'
import { invoiceHasIntervalSpecification } from '@/lib/billing/invoiceIntervalSpecification'
import { readInvoiceCreditNotes } from '@/lib/billing/creditNotes'
import { readConsolidatedInvoiceDocument, readPriceSeriesInvoiceDocument } from '@/lib/customer-portal/consolidatedInvoiceDocument'
import {
  formatDate,
  formatKwh,
  formatPeriod,
  formatInvoiceMoney,
  invoiceStatusLabel,
  invoiceStatusTone,
  isCancelledOrCreditedInvoice,
} from '@/lib/customer-portal/format'
import PortalInvoiceCreditDeduction from '@/app/portal/fakturor/_components/PortalInvoiceCreditDeduction'
import { consumerPriceLines, describedWithTerm, orePerKwh } from '@/lib/billing/consumerPriceDisplay'
import { portalInvoiceIsConsumer, portalInvoiceLegalInformation } from '@/lib/billing/portalInvoiceLegalInformation'
import { ESTIMATED_INVOICE_NOTICE, ESTIMATED_INVOICE_TITLE, hasEstimatedConsumption } from '@/lib/billing/estimatedConsumptionText'
import { readInvoicePayments } from '@/lib/billing/invoicePayments'
import { AMOUNT_TO_PAY_LABEL, INVOICE_AMOUNT_LABEL, invoiceAmountDue } from '@/lib/billing/creditDisplay'

export const dynamic = 'force-dynamic'

type PageProps = {
  params: Promise<{ id: string }>
}

export default async function PortalInvoiceDetailPage({ params }: PageProps) {
  const { id } = await params
  const context = await getCustomerPortalContext()
  const { invoice, lines, documents, invoiceFileAvailability, providerStatus } = await getPortalInvoiceDetail(context, id)

  if (!invoice) notFound()

  const pdfSource = await resolvePortalInvoicePdfSource(context.companyId, invoice, documents)
  // ML 17 kap.: the customer gets the credit note as its own document. The invoice's amounts are shown unchanged (QB8-1).
  const creditNotes = context.companyId && invoice.source_system !== PRICE_SERIES_TEST_INVOICE_SOURCE
    ? await readInvoiceCreditNotes(context.companyId, invoice.id).catch(error => {
      console.error('portal_credit_notes_failed', { code: (error as { code?: unknown })?.code ?? null })
      return []
    }) : []
  const hasIntervalSpecification = context.companyId ? await invoiceHasIntervalSpecification(context.companyId, invoice).catch(error => {
    console.error('portal_interval_specification_failed', { code: (error as { code?: unknown })?.code ?? null })
    return false
  }) : false
  const groupedDocument = invoice.source_system === 'invoice_group_v1'
    ? await readConsolidatedInvoiceDocument(context, invoice.id)
    : null
  const isPriceSeries = invoice.source_system === PRICE_SERIES_TEST_INVOICE_SOURCE
  const priceSeriesDocument = isPriceSeries ? await readPriceSeriesInvoiceDocument(context, invoice.id) : null
  const invoiceMoney = (value: number | null) => formatInvoiceMoney(value, invoice.currency)

  const paymentClosed = isCancelledOrCreditedInvoice(invoice.status)
  // Sent/overdue invoices with no recorded payment still owe the total, unless the provider
  // reports a settled or partly settled state (the row stores the original total only).
  const invoicedTotal = invoice.amount_inc_vat
  const providerSettled = providerStatus !== null
    && ['paid', 'partially_paid', 'credited', 'cancelled'].includes(providerStatus)
  const paymentDue = !paymentClosed
    && invoice.status !== 'paid'
    && invoice.paid_at == null
    && !providerSettled
    && typeof invoicedTotal === 'number'
    && Number.isFinite(invoicedTotal)
    && invoicedTotal > 0
  // QB8-1 (owner decision 2026-12-19): the amount to pay after credit notes deducted on this invoice; a credit
  // note issued against this invoice never reduces it (it is deducted on a later invoice).
  // Payments the company has registered. Without an answer the amount to pay is the invoice's own.
  const registered = context.companyId && !isPriceSeries ? await readInvoicePayments(context.companyId, [invoice.id]).catch(error => {
    console.error('portal_invoice_payments_failed', { code: (error as { code?: unknown })?.code ?? null })
    return null
  }) : null
  const partlyPaid = registered?.get(invoice.id)
  const paidPart = partlyPaid && partlyPaid.paid > 0 && partlyPaid.paid < partlyPaid.toPay ? partlyPaid.paid : 0
  const ownAmountDue = invoiceAmountDue(invoice)
  const amountDue = ownAmountDue === null ? null : Math.round((ownAmountDue - paidPart) * 100) / 100
  const paymentDueAfterCredit = paymentDue && amountDue !== null && amountDue > 0
  const headlineAmount = paymentDueAfterCredit ? amountDue : invoice.amount_inc_vat
  const amountLabel = isPriceSeries ? 'Fakturabelopp (TEST)' : paymentDueAfterCredit ? AMOUNT_TO_PAY_LABEL : INVOICE_AMOUNT_LABEL
  const hasRetiredCopy = invoiceFileAvailability === 'retired'
    || documents.some((document) => document.fileAvailability === 'retired')

  const legalInformation = groupedDocument?.kind === 'ready' ? groupedDocument.document.legalInformation ?? null : portalInvoiceLegalInformation(invoice)
  // EIFS 2024:2 4 kap. 1 §: a consumer sees the regulated price terms in order, and prices in öre per kWh.
  const consumer = portalInvoiceIsConsumer(invoice)
  const priceLines = consumer ? consumerPriceLines(lines) : lines.map(line => ({ line, term: null }))
  const estimated = hasEstimatedConsumption(groupedDocument?.kind === 'ready' ? groupedDocument.document.sites.flatMap(site => site.pricing) : lines)

  return (
    <div className="space-y-6">
      <Link href="/portal/fakturor" className="inline-flex rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
        Tillbaka till fakturor
      </Link>

      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex flex-col gap-6 xl:flex-row xl:items-start xl:justify-between">
          <div>
            <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${invoiceStatusTone(invoice.status)}`}>
              {invoiceStatusLabel(invoice.status)}
            </span>
            <h1 className="mt-4 text-3xl font-bold tracking-tight text-slate-950">
              {portalInvoiceTitle(invoice)}
            </h1>
            {invoice.invoice_reference ? (
              <p className="mt-2 text-sm text-slate-500">Fakturareferens {invoice.invoice_reference}</p>
            ) : null}
            <p className="mt-3 text-sm text-slate-500">
              Period {formatPeriod(invoice.period_start, invoice.period_end)}
              {paymentClosed ? null : <> · {portalInvoiceDueDateLabel(invoice.source_system)} {formatDate(invoice.due_date)}</>}
            </p>
            {invoice.replaces_invoice_number ? <p className="mt-1 text-sm text-slate-500">Ersätter faktura {invoice.replaces_invoice_number}, som har krediterats</p> : null}
            {invoice.replaced_by_invoice_numbers?.length ? <p className="mt-1 text-sm text-slate-500">Krediterad och ersatt av faktura {invoice.replaced_by_invoice_numbers.join(', ')}</p> : null}
            {!paymentClosed && groupedDocument?.kind === 'ready' && groupedDocument.document.paymentReference ? (
              <p className="mt-1 text-sm text-slate-500">Betalningsreferens {groupedDocument.document.paymentReference}</p>
            ) : null}
          </div>

          <div className="rounded-3xl border border-slate-200 bg-slate-50 p-5 text-right">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">{amountLabel}</p>
            <p className="mt-2 text-3xl font-bold text-slate-950">{invoiceMoney(headlineAmount)}</p>
            <p className="mt-1 text-sm text-slate-500">inkl. moms</p>
          </div>
        </div>
        {estimated ? (
          <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <p className="font-semibold">{ESTIMATED_INVOICE_TITLE}</p>
            <p className="mt-1">{ESTIMATED_INVOICE_NOTICE}</p>
          </div>
        ) : null}
      </section>

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-950">Fakturarader</h2>

          <div className="mt-5 divide-y divide-slate-100">
            {groupedDocument?.kind === 'ready' ? (
              <>
                {groupedDocument.document.sites.map(site => (
                  <article key={site.sourceReference} className="space-y-2 py-4">
                    <h3 className="font-semibold">Anläggning {site.facilityReference}</h3>
                    <p className="text-sm text-slate-600">{formatPeriod(site.periodStart, site.periodEnd)} · {site.priceArea} · {formatKwh(Number(site.quantityKwh))}</p>
                    <ul className="text-sm text-slate-700">
                      {site.pricing.map((price, index) => (
                        <li key={index}>{price.description}{price.unitPriceExVat === null ? '' :
                          ` · ${price.unitPriceExVat.replace(".", ",") + " " + groupedDocument.document.currency}${price.unit ? `/${price.unit}` : ''}`}</li>
                      ))}
                    </ul>
                    <p className="text-sm font-semibold">Belopp inkl. moms {invoiceMoney(Number(site.amountIncVat))}</p>
                  </article>
                ))}
                <Link href={`/portal/fakturor/${invoice.id}/underlag`} className="mt-4 inline-flex rounded-xl border px-4 py-2 text-sm font-semibold">
                  Ladda ner fakturaunderlag
                </Link>
              </>
            ) : groupedDocument ? (
              <p className="py-4 text-sm text-slate-600">{groupedDocument.kind === 'retired'
                ? 'Fakturaunderlaget är inte längre tillgängligt.'
                : 'Samlingsfakturans underlag kan inte visas här just nu.'}</p>
            ) : null}
            {priceSeriesDocument?.kind === 'ready' ? (
              <>
                <p className="py-4 text-sm font-semibold">Prisperioder (TEST)</p>
                {priceSeriesDocument.document.periods.map(period => (
                  <article key={period.sourceReference} className="space-y-2 py-4">
                    <h3 className="font-semibold">Anläggning {period.facilityReference}</h3>
                    <p className="text-sm text-slate-600">
                      Från <time dateTime={period.periodStartAt}>{period.periodStartAt}</time>
                      {' · Till '}<time dateTime={period.periodEndExclusiveAt}>{period.periodEndExclusiveAt}</time> (exklusiv)
                    </p>
                    <p className="text-sm text-slate-600">Svensk sista inkluderade dag {period.lastIncludedDate} · {period.priceArea} · {formatKwh(Number(period.quantityKwh))}</p>
                    <ul className="text-sm text-slate-700">
                      {period.pricing.map((price, index) => (
                        <li key={index}>{price.description}{price.unitPriceExVat === null ? '' :
                          ` · ${price.unitPriceExVat.replace('.', ',')} ${priceSeriesDocument.document.currency}${price.unit ? `/${price.unit}` : ''}`}</li>
                      ))}
                    </ul>
                    <p className="text-sm font-semibold">Belopp inkl. moms {period.amountIncVat.replace('.', ',')} {priceSeriesDocument.document.currency}</p>
                  </article>
                ))}
                <Link href={`/portal/fakturor/${invoice.id}/underlag`} className="mt-4 inline-flex rounded-xl border px-4 py-2 text-sm font-semibold">
                  Ladda ner fakturaunderlag (TEST)
                </Link>
              </>
            ) : priceSeriesDocument ? (
              <p className="py-4 text-sm text-slate-600">{priceSeriesDocument.kind === 'retired'
                ? 'Fakturaunderlaget är inte längre tillgängligt.'
                : 'Prisperiodernas fakturaunderlag kan inte visas här just nu.'}</p>
            ) : null}
            {!groupedDocument && !priceSeriesDocument && priceLines.map(({ line, term }) => (
              <div key={line.id} className="grid gap-3 py-4 md:grid-cols-[1fr_140px_140px] md:items-center">
                <div>
                  <div className="font-medium text-slate-950">{describedWithTerm(term, line.description ?? portalInvoiceLineTypeLabel(line.line_type))}</div>
                  <div className="mt-1 text-xs text-slate-500">
                    {line.quantity ?? '—'} {line.unit ?? ''} · {portalInvoiceLineTypeLabel(line.line_type)}
                  </div>
                </div>
                <div className="text-sm text-slate-600">Pris per enhet {(consumer ? orePerKwh(line, invoice.currency) : null) ?? invoiceMoney(line.unit_price)}</div>
                <div className="text-right text-sm font-semibold text-slate-950">{invoiceMoney(line.amount_ex_vat)}</div>
              </div>
            ))}

            {!groupedDocument && !priceSeriesDocument && lines.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
                Fakturaraderna är inte tillgängliga ännu.
              </div>
            ) : null}
          </div>
        </div>

        <aside className="space-y-6">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-950">Sammanfattning</h2>
            <div className="mt-4 space-y-3 text-sm text-slate-600">
              <div className="flex justify-between gap-4"><span>Förbrukning</span><strong>{formatKwh(invoice.total_kwh)}</strong></div>
              <div className="flex justify-between gap-4"><span>Exkl. moms</span><strong>{invoiceMoney(invoice.amount_ex_vat)}</strong></div>
              <div className="flex justify-between gap-4"><span>Moms</span><strong>{invoiceMoney(invoice.vat_amount)}</strong></div>
              <div className="flex justify-between gap-4 border-t border-slate-200 pt-3"><span>Totalt</span><strong>{invoiceMoney(invoice.amount_inc_vat)}</strong></div>
              <PortalInvoiceCreditDeduction invoice={invoice} className="text-right text-slate-700" />
              <div className="flex justify-between gap-4"><span>Utfärdad</span><strong>{formatDate(invoice.issued_at)}</strong></div>
              {paidPart > 0 ? <div className="flex justify-between gap-4"><span>Betalt hittills</span><strong>{invoiceMoney(paidPart)}</strong></div> : null}
              <div className="flex justify-between gap-4"><span>Betald</span><strong>{formatDate(invoice.paid_at)}</strong></div>
            </div>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-950">Faktura-PDF</h2>

            {hasRetiredCopy ? (
              <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                En PDF-kopia är inte längre tillgänglig. Fakturans uppgifter och rader finns kvar.
              </div>
            ) : null}

            {pdfSource ? (
              <a href={`/portal/fakturor/${encodeURIComponent(invoice.id)}/pdf`} target="_blank" rel="noreferrer" className="mt-4 inline-flex rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white">
                Öppna faktura-PDF
              </a>
            ) : hasRetiredCopy ? null : !isPriceSeries && (groupedDocument ? groupedDocument.kind === 'ready' : lines.length > 0) ? (
              // FK-06/FK-07: without a stored copy the route builds a copy from the issued invoice's frozen data.
              <a href={`/portal/fakturor/${encodeURIComponent(invoice.id)}/pdf`} data-testid="invoice-copy-pdf" className="mt-4 inline-flex rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white">
                Ladda ner faktura (PDF)
              </a>
            ) : (
              <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                Ingen PDF-kopia kan visas här just nu. Kontakta kundservice om du behöver en kopia.
              </div>
            )}
          </div>
          {hasIntervalSpecification ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-slate-950">Pris per timme eller kvart</h2>
              <p className="mt-2 text-sm text-slate-600">Se förbrukning, pris och kostnad för varje timme eller kvart i perioden.</p>
              <Link href={`/portal/fakturor/${invoice.id}/specifikation`} className="mt-3 inline-flex text-sm font-semibold underline">Visa specifikationen</Link>
            </div>
          ) : null}
          {creditNotes.length > 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-slate-950">Kreditnotor</h2>
              <ul className="mt-3 space-y-2 text-sm">
                {creditNotes.map(note => (
                  <li key={note.creditNoteId}><a className="font-semibold underline" href={`/portal/fakturor/${encodeURIComponent(invoice.id)}/kreditnota/${note.creditNoteId}`}>
                    Ladda ner kreditnota {note.creditNumber} (PDF)</a></li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside>
      </section>

      {legalInformation ? (
        <section aria-labelledby="invoice-legal-heading" className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 id="invoice-legal-heading" className="text-lg font-semibold text-slate-950">Information om ditt elavtal</h2>
          <dl className="mt-4 space-y-3 text-sm leading-6 text-slate-700">
            {legalInformation.lines.map((line, index) => (
              <div key={index}><dt className="font-semibold text-slate-950">{line.label}</dt><dd className="break-words">{line.text}</dd></div>
            ))}
          </dl>
          <a href={legalInformation.page_url} target="_blank" rel="noreferrer" className="mt-4 inline-flex text-sm font-semibold underline">Öppna sidan Fakturainformation</a>
        </section>
      ) : null}
    </div>
  )
}
