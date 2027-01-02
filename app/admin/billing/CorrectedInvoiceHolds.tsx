import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import type { CorrectedInvoiceHold } from '@/lib/billing/correctedInvoiceHolds'

/** Godkända fakturor som hålls utanför nästa fil, med skälet. */
export default function CorrectedInvoiceHolds({ holds: all }: { holds: CorrectedInvoiceHold[] | null }) {
  if (all === null) {
    return (
      <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        {adminProblem('GX-BILLING-D6', 'Fakturor med rättade mätvärden och självfakturor kunde inte läsas just nu. De ingår inte i filen.')}
      </p>
    )
  }
  const selfBilled = all.filter((hold) => hold.reason === 'self_billing')
  const holds = all.filter((hold) => hold.reason !== 'self_billing')
  if (selfBilled.length > 0) {
    return (
      <>
        <CorrectedInvoiceHolds holds={holds} />
        <section className="rounded-2xl border border-amber-200 bg-white p-5 text-sm shadow-sm" aria-labelledby="self-billed-invoices-heading">
          <h2 id="self-billed-invoices-heading" className="font-semibold text-slate-950">Självfakturor som inte är med i filen ({selfBilled.length})</h2>
          <p className="mt-1 text-slate-600">
            En självfaktura gäller ersättning för kundens elproduktion och kan inte läggas i filen med kundfakturor. Övriga fakturor påverkas inte. Hantera självfakturan från kundkortet.
          </p>
          <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {selfBilled.map((hold) => (
              <li key={hold.invoiceExportItemId} className="px-4 py-3">
                {hold.customerId ? (
                  <Link href={`/admin/customers/${hold.customerId}`} className="underline">Självfaktura {hold.invoiceReference ?? 'utan nummer'} · kund {hold.customerNumber ?? '—'}</Link>
                ) : `Självfaktura ${hold.invoiceReference ?? 'utan nummer'}`}
              </li>
            ))}
          </ul>
        </section>
      </>
    )
  }
  if (holds.length === 0) return null
  const groups = holds.filter((hold) => hold.groupInvoiceId).length
  return (
    <section className="rounded-2xl border border-amber-200 bg-white p-5 text-sm shadow-sm" aria-labelledby="corrected-invoices-heading">
      <h2 id="corrected-invoices-heading" className="font-semibold text-slate-950">Rättade mätvärden ({holds.length})</h2>
      <p className="mt-1 text-slate-600">
        {holds.length === 1 ? 'Fakturan bygger' : 'Fakturorna bygger'} på en mängd som har rättats och ingår inte i nästa fakturafil. Övriga fakturor påverkas inte.
        {groups < holds.length ? ' Makulera utkastet från uppgiften och beräkna månaden på nytt.' : ''}
        {groups > 0 ? ' En utfärdad samlingsfaktura hålls hel. Den kan lämnas i en fil igen bara om du avgör att den står fast.' : ''}
      </p>
      <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
        {holds.map((hold) => (
          <li key={hold.invoiceExportItemId ?? hold.groupInvoiceId} className="px-4 py-3">
            {hold.groupInvoiceId ? `Samlingsfaktura ${hold.invoiceReference ?? ''}` : 'Fakturautkast'} · kund {hold.customerNumber ?? '—'}
          </li>
        ))}
      </ul>
      <Link href="/admin/operations/tasks" className="mt-3 inline-block font-semibold text-slate-900 underline">Öppna uppgifter</Link>
    </section>
  )
}
