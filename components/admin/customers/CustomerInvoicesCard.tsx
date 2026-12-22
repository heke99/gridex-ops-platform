// FK-08: the customer's invoices on the staff customer card: status, payment, credit, the invoice and its PDF copy.
import Link from 'next/link'
import { CUSTOMER_INVOICE_LIST_LIMIT, readCustomerInvoiceList, type CustomerInvoiceListRow } from '@/lib/billing/customerInvoiceList'
import { INVOICE_REBILL_PERMISSION } from '@/lib/billing/invoiceRebill'
import { canPresentOperationalAction } from '@/lib/admin/actionPresentation'
import { InvoicePayments } from '@/components/admin/billing/InvoicePayments'
import { INVOICE_PAYMENT_PERMISSION } from '@/lib/billing/invoicePayments'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { InvoiceRebillForm, InvoiceRebillStatus } from '@/components/admin/billing/InvoiceRebill'
import { formatSek } from '@/lib/format/money'
import { SectionCard } from './billing-metering/shared'

export function CustomerInvoicesView({ rows, canRebill = false, canRegisterPayment = false }: { rows: CustomerInvoiceListRow[] | null; canRebill?: boolean; canRegisterPayment?: boolean }) {
  return (
    <section id="fakturor" data-testid="customer-invoices" className="scroll-mt-36">
      <SectionCard title="Kundens fakturor" description="Öppna fakturan för att se hela underlaget, kreditera eller rätta den.">
        {rows === null ? <p role="status" className="text-sm text-slate-700">Fakturorna kunde inte läsas just nu. Läs om sidan.</p>
          : rows.length === 0 ? <p className="text-sm text-slate-700">Kunden har inga fakturor.</p> : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-[0.12em] text-slate-500">
                  <tr>
                    <th scope="col" className="py-2 pr-4">Faktura</th>
                    <th scope="col" className="py-2 pr-4">Period</th>
                    <th scope="col" className="py-2 pr-4">Förfaller</th>
                    <th scope="col" className="py-2 pr-4">Status</th>
                    <th scope="col" className="py-2 pr-4 text-right">Belopp</th>
                    <th scope="col" className="py-2 pr-4">Betalning och kredit</th>
                    <th scope="col" className="py-2">Kopia</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map(row => (
                    <tr key={row.id} className="align-top">
                      <td className="py-2 pr-4 font-semibold"><Link href={`/admin/billing/invoices/${row.id}`} className="underline">{row.number ?? 'Utan nummer'}</Link></td>
                      <td className="py-2 pr-4">{row.periodStart && row.periodEnd ? `${row.periodStart} – ${row.periodEnd}` : '–'}</td>
                      <td className="py-2 pr-4">{row.dueDate ?? '–'}</td>
                      <td className="py-2 pr-4">{row.statusLabel}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{row.amountIncVat === null ? '–' : formatSek(row.amountIncVat)}</td>
                      <td className="py-2 pr-4">
                        <div>{row.payment}</div>
                        <InvoicePayments invoiceId={row.id} status={row.payments} canRegister={canRegisterPayment} today={currentStockholmCalendarDate()} />
                        {row.creditedIncVat !== null ? <div className="text-xs text-slate-600">Krediterat med kreditnota: {formatSek(row.creditedIncVat)}</div> : null}
                        {row.deductedIncVat !== null ? (
                          <div className="text-xs text-slate-600">Avdragen kredit: {formatSek(row.deductedIncVat)}{row.amountToPay !== null ? `. Att betala: ${formatSek(row.amountToPay)}` : ''}</div>
                        ) : null}
                        {row.rebill ? <InvoiceRebillStatus link={row.rebill} /> : null}
                        {canRebill && canBeRebilled(row) ? <InvoiceRebillForm invoiceId={row.id} /> : null}
                      </td>
                      <td className="py-2">{row.hasPdf ? <a href={`/api/internal/invoices/${row.id}/pdf`} className="font-semibold underline" aria-label={`PDF-kopia av faktura ${row.number ?? 'utan nummer'}`}>PDF</a> : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === CUSTOMER_INVOICE_LIST_LIMIT ? <p className="mt-3 text-sm text-slate-600">De {CUSTOMER_INVOICE_LIST_LIMIT} senaste fakturorna visas.</p> : null}
            </div>
          )}
      </SectionCard>
    </section>
  )
}

const canBeRebilled = (row: CustomerInvoiceListRow) => row.fullyCredited && !row.rebill?.replacedBy

/** Renders nothing without billing read permission or a company. */
export default async function CustomerInvoicesCard({ companyId, customerId, canReadBilling }: { companyId: string | null | undefined; customerId: string; canReadBilling: boolean }) {
  if (!canReadBilling || !companyId) return null
  let rows: CustomerInvoiceListRow[] | null = null, canRebill = false, canRegisterPayment = false
  try {
    rows = await readCustomerInvoiceList(companyId, customerId)
    canRebill = rows.some(canBeRebilled) && await canPresentOperationalAction([INVOICE_REBILL_PERMISSION], companyId)
    canRegisterPayment = rows.some(row => row.payments?.takesPayments) && await canPresentOperationalAction([INVOICE_PAYMENT_PERMISSION], companyId)
  } catch (error) {
    // The rest of the customer card stays usable; the failure is visible in the card and in the server log.
    console.error('customer_invoice_list_failed', { code: (error as { code?: unknown })?.code ?? null })
  }
  return <CustomerInvoicesView rows={rows} canRebill={canRebill} canRegisterPayment={canRegisterPayment} />
}
