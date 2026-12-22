import Link from 'next/link'
import { notFound } from 'next/navigation'
import { consumerIntervalCost, consumerIntervalPrice, intervalLabel, intervalOffset, readInvoiceIntervalSpecification, surchargePerKwh, swedishDecimal, type InvoiceIntervalSpecification } from '@/lib/billing/invoiceIntervalSpecification'
import { portalInvoiceCustomerIsConsumer } from '@/lib/billing/portalInvoiceLegalInformation'
import { getCustomerPortalContext, getPortalInvoiceDetail } from '@/lib/customer-portal/db'
import { portalInvoiceTitle } from '@/lib/customer-portal/labels'
import { formatPeriod } from '@/lib/customer-portal/format'

export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ dag?: string | string[]; anlaggning?: string | string[] }> }

/** EIFS 2024:2 4 kap. 4 §: consumption, price and cost per hour or quarter-hour for the invoiced period. */
export default async function PortalInvoiceSpecificationPage({ params, searchParams }: Props) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  const context = await getCustomerPortalContext()
  const { invoice } = await getPortalInvoiceDetail(context, id, { loadLines: false })
  if (!invoice || !context.companyId) notFound()
  const site = typeof query.anlaggning === 'string' ? query.anlaggning : null
  let specification: InvoiceIntervalSpecification | null | 'failed'
  try {
    specification = await readInvoiceIntervalSpecification(context.companyId, invoice, site)
  } catch (error) {
    console.error('portal_interval_specification_failed', { code: (error as { code?: unknown })?.code ?? null })
    specification = 'failed'
  }
  if (specification === null) notFound()
  const path = `/portal/fakturor/${encodeURIComponent(invoice.id)}`
  const back = <Link href={path} className="inline-flex rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700">Tillbaka till fakturan</Link>
  if (specification === 'failed') {
    return <div className="space-y-6">{back}<p role="status" className="rounded-3xl border border-slate-200 bg-white p-6 text-sm">Specifikationen kan inte visas just nu. Kontakta kundservice om du behöver den.</p></div>
  }

  const { selected } = specification
  const consumer = portalInvoiceCustomerIsConsumer(invoice, context.customers)
  const shown = specification
  const cost = (part: { kwh: number; costSek: number }) => consumer ? consumerIntervalCost(shown, part) : part.costSek
  const ore = (sekPerKwh: number) => swedishDecimal(sekPerKwh * 100, 3)
  const costLabel = consumer ? 'Kostnad inkl. moms (kr)' : 'Kostnad exkl. moms (kr)'
  const unit = specification.interval === 'quarter' ? 'kvart' : 'timme'
  const day = specification.days.find(entry => entry.date === query.dag) ?? specification.days[0]
  const labels = day.rows.map(intervalLabel)
  const siteQuery = specification.sites.length > 1 ? `&anlaggning=${selected.underlayId}` : ''
  return (
    <div className="space-y-6">
      {back}
      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">Förbrukning, pris och kostnad per {unit}</h1>
        <p className="mt-3 text-sm text-slate-600">{portalInvoiceTitle(invoice)} · Period {formatPeriod(invoice.period_start, invoice.period_end)} · {selected.label}</p>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          {consumer
            ? `Priset per kWh är elpriset för varje ${unit} plus påslaget per kWh. Alla priser och kostnader är inklusive moms. Fasta avgifter står på fakturan.`
            : `Priset är elpriset för varje ${unit}, exklusive moms och påslag. Påslag, avgifter och moms står på fakturan.`} Summan kan skilja sig med några ören från fakturan på grund av avrundning.
          {specification.sharePercent < 100 ? ` ${swedishDecimal(specification.sharePercent, 2)} % av din förbrukning har pris per ${unit}. Kostnaden gäller den delen; resten står på fakturan.` : ''}
        </p>
        {consumer ? (
          <div className="mt-3 text-sm text-slate-600">
            <p>Påslag per kWh: {ore(surchargePerKwh(shown))} öre inkl. moms{shown.surcharges.length > 0 ? ', varav:' : ''}</p>
            {shown.surcharges.length > 0 ? <ul className="mt-1 list-disc pl-5">{shown.surcharges.map((line, index) => <li key={index}>{line.label}: {ore(line.sekPerKwhIncVat)} öre/kWh</li>)}</ul> : null}
          </div>
        ) : null}
        <p className="mt-3 text-sm font-semibold text-slate-950">Hela perioden: {swedishDecimal(specification.kwh, 3)} kWh, {swedishDecimal(cost(specification), 2, 2)} kr {consumer ? 'inkl. påslag och moms' : 'exkl. påslag och moms'}</p>
        <a href={`${path}/specifikation/csv?anlaggning=${selected.underlayId}`} className="mt-4 inline-flex rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold">Ladda ner hela perioden (CSV)</a>
        {specification.sites.length > 1 ? (
          <nav aria-label="Anläggningar" className="mt-4">
            <ul className="flex flex-wrap gap-3 text-sm">{specification.sites.map(entry => (
              <li key={entry.underlayId}><Link href={`${path}/specifikation?anlaggning=${entry.underlayId}`} aria-current={entry.underlayId === selected.underlayId ? 'page' : undefined} className="underline aria-[current=page]:font-semibold">{entry.label}</Link></li>
            ))}</ul>
          </nav>
        ) : null}
      </section>
      <section className="grid gap-6 xl:grid-cols-2">
        <div className="overflow-x-auto rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-950">Per dag</h2>
          <table className="mt-4 min-w-full text-left text-sm">
            <thead><tr><th scope="col" className="py-2 pr-4">Dag</th><th scope="col" className="py-2 pr-4 text-right">kWh</th><th scope="col" className="py-2 text-right">{costLabel}</th></tr></thead>
            <tbody>{specification.days.map(entry => (
              <tr key={entry.date}>
                <td className="py-1 pr-4"><Link href={`${path}/specifikation?dag=${entry.date}${siteQuery}`} aria-current={entry.date === day.date ? 'date' : undefined} className="underline aria-[current=date]:font-semibold">{entry.date}</Link></td>
                <td className="py-1 pr-4 text-right tabular-nums">{swedishDecimal(entry.kwh, 3)}</td>
                <td className="py-1 text-right tabular-nums">{swedishDecimal(cost(entry), 2, 2)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <div className="overflow-x-auto rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-950">{day.date} per {unit}</h2>
          <table className="mt-4 min-w-full text-left text-sm">
            <thead><tr><th scope="col" className="py-2 pr-4">Tid</th><th scope="col" className="py-2 pr-4 text-right">kWh</th>{consumer
              ? <><th scope="col" className="py-2 pr-4 text-right">Elpris inkl. moms (öre/kWh)</th><th scope="col" className="py-2 pr-4 text-right">Pris inkl. påslag och moms (öre/kWh)</th></>
              : <th scope="col" className="py-2 pr-4 text-right">Elpris exkl. moms (öre/kWh)</th>}<th scope="col" className="py-2 text-right">{costLabel}</th></tr></thead>
            <tbody>{day.rows.map((row, index) => (
              <tr key={row.start}>
                <td className="py-1 pr-4">{labels[index]}{labels.indexOf(labels[index]) !== labels.lastIndexOf(labels[index]) ? (intervalOffset(row) === '+02:00' ? ' sommartid' : ' normaltid') : ''}</td>
                <td className="py-1 pr-4 text-right tabular-nums">{swedishDecimal(row.kwh, 3)}</td>
                <td className="py-1 pr-4 text-right tabular-nums">{ore(consumer ? consumerIntervalPrice(shown, row).energySekPerKwh : row.sekPerKwh)}</td>
                {consumer ? <td className="py-1 pr-4 text-right tabular-nums">{ore(consumerIntervalPrice(shown, row).sekPerKwh)}</td> : null}
                <td className="py-1 text-right tabular-nums">{swedishDecimal(cost(row), 4, 2)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
