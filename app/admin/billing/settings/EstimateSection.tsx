import Link from 'next/link'
import { canPresentOperationalAction } from '@/lib/admin/actionPresentation'
import { estimateBasis, estimateStatus, loadEstimateOverview } from '@/lib/billing/estimateOverview'
import { AnnualConsumptionForm, EstimateSettingsForm } from './EstimateForms'

const kwh = (value: number) => `${Number(value).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} kWh`
const at = (value: string) => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(new Date(value))

export default async function EstimateSection({ companyId, canWrite }: { companyId: string; canWrite: boolean }) {
  const [overview, canEnter] = await Promise.all([
    loadEstimateOverview(companyId), canPresentOperationalAction(['billing_underlay.write'], companyId),
  ])
  return (
    <section id="uppskattad-forbrukning" aria-labelledby="estimate-heading" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm shadow-sm">
      <h2 id="estimate-heading" className="text-base font-semibold text-slate-950">Uppskattad förbrukning</h2>
      <p className="mt-1 text-slate-600">
        Saknar en kund mätvärden faktureras den kunden på uppskattad förbrukning. Övriga kunders fakturor påverkas inte. När nätägarens mätvärden
        har kommit räknas månaden om och skillnaden blir ett avdrag eller tillägg på kundens nästa faktura.
      </p>
      {!overview ? <p role="alert" className="mt-3 text-rose-800">Uppgifterna om uppskattad förbrukning kunde inte läsas. Ladda om sidan.</p> : (
        <>
          {overview.missing.length ? (
            <div className="mt-4 space-y-3">
              <h3 className="font-semibold text-slate-950">Väntar på en åtgärd</h3>
              {overview.missing.map(task => (
                <article key={task.taskId} className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                  <p className="font-semibold text-amber-950">
                    <Link href={`/admin/customers/${task.customerId}`} className="underline">{task.customerName ?? 'Kund'}</Link> · anläggning {task.meteringPoint}{task.billingMonth ? ` · ${task.billingMonth}` : ''}
                  </p>
                  <p className="mt-1 text-amber-950">{task.description}</p>
                  {task.type === 'annual_consumption_missing' || task.type === 'estimate_templates_unapproved' ? (
                    <AnnualConsumptionForm companyId={companyId} customerId={task.customerId} meteringPointId={task.meteringPointId} templateKwh={overview.settings.templatesApproved ? task.templateKwh : null} unconfirmedKwh={task.unconfirmedKwh ?? null} canWrite={canEnter} />
                  ) : <Link href={`/admin/customers/${task.customerId}?tab=billing-metering`} className="mt-3 inline-block font-semibold underline">Öppna kundens mätvärden</Link>}
                  {task.type === 'estimate_templates_unapproved' ? <a href="#schabloner" className="mt-3 inline-block font-semibold underline">Gå till schablonvärdena</a> : null}
                </article>
              ))}
            </div>
          ) : null}
          <h3 className="mt-4 font-semibold text-slate-950">Fakturaunderlag med uppskattning</h3>
          {overview.estimates.length ? (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left">
                <thead><tr>{['Månad', 'Kund', 'Anläggning', 'Uppskattat', 'Beräknat från', 'Läge'].map(label => <th key={label} scope="col" className="py-2 pr-4 font-semibold text-slate-700">{label}</th>)}</tr></thead>
                <tbody>
                  {overview.estimates.map(row => (
                    <tr key={row.underlayId} className="border-t border-slate-100 align-top">
                      <td className="py-2 pr-4">{row.billingMonth}</td>
                      <td className="py-2 pr-4"><Link href={`/admin/customers/${row.customerId}`} className="underline">{row.customerName ?? 'Kund'}</Link></td>
                      <td className="py-2 pr-4">{row.meteringPoint}</td>
                      <td className="py-2 pr-4">{kwh(row.estimatedKwh)} av {kwh(row.totalKwh)}{row.actualKwh === null ? '' : `, verklig ${kwh(row.actualKwh)}`}</td>
                      <td className="py-2 pr-4">{estimateBasis(row)}</td>
                      <td className="py-2">{estimateStatus(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="mt-1 text-slate-600">Ingen kund faktureras på uppskattad förbrukning.</p>}
          <h3 id="schabloner" className="mt-5 font-semibold text-slate-950">Schabloner och frister</h3>
          <p className="mt-1 text-slate-600">
            Schablonen används först när kunden saknar tidigare förbrukning och det inte finns någon årsförbrukning från nätägaren, avtalet eller kunden.
          </p>
          {!overview.settings.templatesApproved ? (
            <p role="status" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
              Schablonvärdena är inte godkända och används därför inte. Kunder med tidigare förbrukning eller känd årsförbrukning uppskattas ändå.
              Värdena nedan är försiktiga antaganden, inte officiella uppgifter. Kontrollera dem, ändra vid behov och välj Godkänn schablonvärdena.
            </p>
          ) : null}
          <div className="mt-3"><EstimateSettingsForm companyId={companyId} settings={overview.settings} canWrite={canWrite} /></div>
          {overview.log.length ? (
            <details className="mt-3">
              <summary className="cursor-pointer font-semibold">Ändringslogg</summary>
              <ul className="mt-2 space-y-1">{overview.log.map(({ revision, changedAt, changedByName, settings }) => (
                <li key={revision}>Version {revision}, {at(changedAt)}{changedByName ? `, ${changedByName}` : ''}: privat {kwh(settings.privateAnnualKwh)}, lägenhet {kwh(settings.privateApartmentAnnualKwh)}, företag {kwh(settings.businessAnnualKwh)}, högst {settings.maxConsecutiveMonths} månader i rad, väntan {settings.waitDays} dagar</li>
              ))}</ul>
            </details>
          ) : null}
        </>
      )}
    </section>
  )
}
