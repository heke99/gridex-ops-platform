import type { ProductionOffset } from '@/lib/production/invoiceOffset'
import { kronorText, productionInvoiceSummary } from '@/lib/production/invoiceSection'
import { invoiceDecimal, invoiceMinorUnits } from '@/lib/pricing/exactInvoiceDecimal'

const kronor = (sek: number) => kronorText(invoiceMinorUnits(invoiceDecimal(sek)))

/** Fakturans del om produktion. Samma rader och text för kunden och för bolaget. */
export default function ProductionInvoiceSection({ offset }: { offset: ProductionOffset }) {
  const summary = productionInvoiceSummary(offset)
  return (
    <section aria-labelledby="invoice-production" className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 id="invoice-production" className="text-lg font-semibold text-slate-950">{summary.heading}</h2>
      <dl className="mt-4 divide-y divide-slate-100 text-sm">
        <div className="flex justify-between gap-4 py-2"><dt>El och avgifter inklusive moms</dt><dd className="font-semibold tabular-nums">{kronorText(offset.electricityOre)}</dd></div>
        {summary.lines.map((line, index) => (
          <div key={index} className="flex justify-between gap-4 py-2">
            <dt>{line.description}{line.quantity === null ? null : <span className="block text-xs text-slate-500">{String(-line.quantity).replace('.', ',')} {line.unit}</span>}</dt>
            <dd className="font-semibold tabular-nums">{kronor(line.amount_inc_vat)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 border-t border-slate-200 pt-3 font-semibold text-slate-950">{summary.toPayText}</p>
      {summary.parts.map((part, index) => (
        <details key={index} className="mt-4 text-sm text-slate-700">
          <summary className="cursor-pointer font-semibold">{part.title}</summary>
          <ul className="mt-2 space-y-1">{part.rows.map((row, i) => <li key={i}>{row}</li>)}</ul>
        </details>
      ))}
    </section>
  )
}
