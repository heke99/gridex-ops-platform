import type { AgreementSummary, AgreementSummaryItem } from '@/lib/customer-contracts/agreementSummary'
import { AGREEMENT_SUMMARY_HEADING, FIXED_PRICE_INFORMATION_HEADING } from '@/lib/customer-contracts/agreementSummary'

/** Label and lines, one item per row. `inverse`: on the dark signing section. */
export function AgreementTermList({ items, inverse = false }: { items: AgreementSummaryItem[]; inverse?: boolean }) {
  return (
    <dl className="mt-4 space-y-3 text-sm leading-6">
      {items.map((item) => (
        <div key={item.label} className="grid gap-1 sm:grid-cols-[12rem_1fr]">
          <dt className={inverse ? 'text-slate-300' : 'text-slate-500'}>{item.label}</dt>
          <dd className="font-medium">{item.lines.map((line) => <p key={line}>{line}</p>)}</dd>
        </div>
      ))}
    </dl>
  )
}

/** The statutory agreement summary (ellagen 9 kap. 18 §, from 2027-01-01 elmarknadslagen 12 kap. 15 §), apart from the full terms. */
export function AgreementSummarySection({ summary }: { summary: AgreementSummary }) {
  return (
    <section aria-labelledby="avtalssammanfattning" className="rounded-3xl border border-slate-300 bg-white p-6 shadow-sm">
      <h2 id="avtalssammanfattning" className="text-lg font-semibold">{AGREEMENT_SUMMARY_HEADING}</h2>
      <p className="mt-2 text-sm leading-6 text-slate-700">Det här är de viktigaste villkoren i korthet. De fullständiga villkoren finns för sig.</p>
      <AgreementTermList items={summary.items} />
      <h3 className="mt-6 font-semibold">Dina rättigheter enligt lag</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-slate-700">
        {summary.rights.map((line) => <li key={line}>{line}</li>)}
      </ul>
    </section>
  )
}

/** Ellagen 9 kap. 23 a §, from 2027-01-01 elmarknadslagen 12 kap. 23 §: before a contract with a fixed price and term. */
export function FixedPriceInformationSection({ lines }: { lines: string[] }) {
  return (
    <section className="rounded-3xl border border-amber-300 bg-amber-50 p-6 text-sm leading-6 text-amber-950">
      <h2 className="text-lg font-semibold">{FIXED_PRICE_INFORMATION_HEADING}</h2>
      <ul className="mt-3 list-disc space-y-1 pl-5">
        {lines.map((line) => <li key={line}>{line}</li>)}
      </ul>
    </section>
  )
}
