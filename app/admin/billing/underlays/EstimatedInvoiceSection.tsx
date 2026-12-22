import { listEstimateCandidates, type EstimateCandidate } from '@/lib/billing/estimatedInvoicing'
import EstimatedInvoiceForm from './EstimatedInvoiceForm'

/** N26: deliveries whose invoice is due soon by law and that lack meter values. Shows nothing when there are none. */
export default async function EstimatedInvoiceSection({ companyId }: { companyId: string }) {
  let candidates: EstimateCandidate[]
  try { candidates = await listEstimateCandidates(companyId) } catch (error) {
    console.error('estimate_candidates_failed', { code: (error as { code?: unknown })?.code ?? null })
    return <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">Fakturor som närmar sig lagens sista dag kunde inte läsas. Försök igen.</p>
  }
  if (candidates.length === 0) return null
  return (
    <section aria-labelledby="estimated-invoice-heading" className="rounded-3xl border bg-white p-5 shadow-sm">
      <h2 id="estimated-invoice-heading" className="font-semibold text-slate-950">Preliminär faktura på uppskattad förbrukning</h2>
      <p className="mt-1 max-w-3xl text-sm text-slate-700">
        För de här månaderna saknas ett färdigt underlag och lagens sista dag för fakturan är nära. Mätvärden används alltid när de finns. Saknas de kan du godkänna en uppskattning.
        När mätvärdena kommer krediteras den preliminära fakturan och den uppmätta förbrukningen faktureras.
        Har kunden samlingsfaktura blir de här fakturorna ändå separata.
      </p>
      <ul className="mt-4 divide-y">
        {candidates.map(row => (
          <li key={`${row.customerId}:${row.meteringPointId}:${row.month}:${row.deadlineKind}`} className="grid gap-3 py-4 lg:grid-cols-2">
            <div className="text-sm">
              <p className="font-medium text-slate-950">{row.label}</p>
              <p className="text-slate-700">Månad {row.month}. {row.deadlineKind === 'final_invoice' ? 'Slutfakturan' : 'Fakturan'} ska vara utfärdad senast {row.deadlineOn}.</p>
            </div>
            <EstimatedInvoiceForm companyId={companyId} customerId={row.customerId} meteringPointId={row.meteringPointId} month={row.month} />
          </li>
        ))}
      </ul>
    </section>
  )
}
