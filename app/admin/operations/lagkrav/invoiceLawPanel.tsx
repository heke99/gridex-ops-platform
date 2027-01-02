import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import type { SupabaseClient } from '@supabase/supabase-js'
import { INVOICE_REFERENCE_LABELS, readInvoiceReference, type InvoiceReferenceView } from '@/lib/billing/invoiceReferenceModel'
import { OFFER_INVOICE_FEE_MESSAGE, INVOICE_FEE_NOTICE, zeroInvoiceFeeVersionHref } from '@/lib/customer-contracts/invoiceFeeRule'
import { listOffersWithInvoiceFee, listInvoiceFeeContracts } from '@/lib/customer-contracts/invoiceFeeReview'

const STATUS_LABELS: Record<string, string> = { pending_signature: 'Väntar på signering', signed: 'Tecknat', active: 'Aktivt' }
const CUSTOMER_LABELS: Record<string, string> = { private: 'konsument', business: 'företag', both: 'konsument och företag' }
const kronor = (value: number) => `${value.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr i avtalet`

async function loadReference(db: SupabaseClient, companyId: string): Promise<InvoiceReferenceView> {
  const { data, error } = await db.from('companies').select('id,billing_settings,support_email,phone').eq('id', companyId).maybeSingle()
  if (error) throw error
  if (!data || data.id !== companyId) throw new Error('invoice_reference_company_missing')
  return readInvoiceReference(data)
}

/** Fakturans hänvisningar och fakturaavgifter för ett bolag. Bara läsning: inget avtal och ingen faktura ändras härifrån. */
export async function invoiceLawPanel(input: {
  db: SupabaseClient
  companyId: string
  canReadContracts: boolean
  canOpenCustomer: boolean
  canOpenSettings: boolean
  canCreateVersion: boolean
}) {
  const unread = () => <p role="alert" className="text-sm text-red-900">{adminProblem('GX-OPERATIONS-D136', 'Uppgifterna kunde inte läsas. Ladda om sidan.')}</p>
  const [reference, fees] = await Promise.all([
    loadReference(input.db, input.companyId).catch(() => null),
    input.canReadContracts
      ? Promise.all([listInvoiceFeeContracts(input.db, input.companyId), listOffersWithInvoiceFee(input.db, input.companyId)])
        .then(([contracts, offers]) => ({ ...contracts, offers })).catch(() => null)
      : null,
  ])
  return (
    <>
      <section aria-labelledby="fakturans-hanvisningar" className="space-y-3">
        <h2 id="fakturans-hanvisningar" className="text-lg font-semibold">Fakturans hänvisningar</h2>
        <p className="text-sm text-slate-600">Uppgifterna sparas på bolaget. De läggs inte på fakturan ännu.</p>
        {!reference ? unread() : reference.missing.length ? (
          <ul className="list-disc pl-5 text-sm text-red-900">{reference.missing.map(field => <li key={field}>{INVOICE_REFERENCE_LABELS[field]}: saknas</li>)}</ul>
        ) : <p className="text-sm">Alla uppgifter finns.</p>}
        {input.canOpenSettings ? <Link href="/admin/billing/settings#invoice-reference-heading" className="inline-flex text-sm font-semibold text-emerald-800 underline">Öppna fakturainställningarna</Link> : null}
      </section>
      {input.canReadContracts ? (
        <section aria-labelledby="fakturaavgift" className="space-y-3">
          <h2 id="fakturaavgift" className="text-lg font-semibold">Avtal där fakturaavgiften inte tas ut</h2>
          <p className="text-sm text-slate-600">{INVOICE_FEE_NOTICE}</p>
          {!fees ? unread() : (
            <>
              {fees.offers.length ? (
                <div className="rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                  <h3 className="font-medium">Avtalsmallar med fakturaavgift</h3>
                  <p className="mt-1">{OFFER_INVOICE_FEE_MESSAGE}</p>
                  <ul className="mt-2 list-disc pl-5">{fees.offers.map(offer => <li key={offer.id}>{offer.name}: {kronor(offer.feeSek)}, {CUSTOMER_LABELS[offer.customerType] ?? 'alla kunder'}{input.canCreateVersion ? <> · <Link href={zeroInvoiceFeeVersionHref(input.companyId, offer.id)} className="font-semibold underline">Skapa version med 0 kr</Link></> : null}</li>)}</ul>
                </div>
              ) : null}
              {fees.contracts.length ? (
                <ul className="space-y-2 text-sm">
                  {fees.contracts.map(contract => (
                    <li key={contract.id} className="rounded border border-slate-300 p-3">
                      <span className="font-medium">{contract.name}</span>: {kronor(contract.feeSek)} · {STATUS_LABELS[contract.status] ?? 'Okänd status'} · start {contract.startsAt ?? 'saknas'}
                      {contract.customerId && input.canOpenCustomer ? <> · <Link href={`/admin/customers/${contract.customerId}#contract-${contract.id}`} className="font-semibold text-emerald-800 underline">Öppna avtalet</Link></> : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-600">Inget avtal med fakturaavgift hittades.</p>}
              {!fees.complete ? <p role="status" className="text-sm text-amber-900">Bolaget har fler avtal än listan visar.</p> : null}
            </>
          )}
        </section>
      ) : null}
    </>
  )
}
