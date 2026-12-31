import { readInternalMonthlyDrafts } from '@/lib/billing/internalMonthlyDrafts'
import type { InvoiceReviewRow } from '@/lib/billing/invoiceReviewData'

const money = new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK' })

export default async function InternalMonthlyDrafts({ companyId, billingMonth, rows }: {
  companyId: string; billingMonth: string; rows: InvoiceReviewRow[]
}) {
  const customers = new Map(rows.map(row => [row.underlayId, row.customerName]))
  const drafts = await readInternalMonthlyDrafts(companyId, billingMonth, [...customers.keys()]).catch(() => null)
  if (!drafts) return <p role="alert">Interna utkast kunde inte verifieras. Kontrollera mätvärden och priser före nästa beräkning.</p>
  if (!drafts.length) return null
  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm">
      <h2 className="text-lg font-bold">Interna fakturautkast för {billingMonth}</h2>
      <p>Utkasten gäller förbrukning före eventuella produktionsavdrag. De kan inte godkännas eller skickas.
        Ingen fakturaavgift tillkommer. En ny beräkning ersätter den tidigare vyn.</p>
      {drafts.map(draft => (
        <details key={draft.id} className="border-t pt-3">
          <summary className="cursor-pointer font-semibold">
            {customers.get(draft.billingUnderlayId)} · {draft.totalKwh} kWh · {money.format(draft.amountIncVat)} inklusive moms
          </summary>
          <p className="mt-2">Förbrukning från {draft.periodStart} till {draft.periodEnd}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-right">
              <thead><tr><th className="text-left">Post</th><th>Antal</th><th>Exkl. moms</th><th>Moms</th><th>Inkl. moms</th></tr></thead>
              <tbody>
                {draft.lines.map((line, index) => (
                  <tr key={index}>
                    <th scope="row" className="text-left font-normal">{line.label}</th>
                    <td>{line.quantity} {line.unit}</td><td>{money.format(line.amountExVat)}</td>
                    <td>{money.format(line.vatAmount)}</td><td>{money.format(line.amountIncVat)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="font-bold">
                <th scope="row" className="text-left" colSpan={2}>Summa</th>
                <td>{money.format(draft.amountExVat)}</td><td>{money.format(draft.vatAmount)}</td><td>{money.format(draft.amountIncVat)}</td>
              </tr></tfoot>
            </table>
          </div>
          <p className="mt-2 break-all text-xs text-slate-600">Underlagsversion {draft.sourceBasisHash} · Beräkning {draft.id}</p>
        </details>
      ))}
    </section>
  )
}
