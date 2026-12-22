import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { canPresentOperationalAction } from '@/lib/admin/actionPresentation'
import { requireAnyPermissionServer } from '@/lib/auth/requirePermissionServer'
import { BILLING_SETTINGS_PERMISSION } from '@/lib/billing/billingSettingsModel'
import { loadCompanyInvoiceInformation } from '@/lib/billing/invoiceInformationStore'
import { companyInvoiceInformationGaps, publicInvoiceInformationPath } from '@/lib/billing/invoiceLegalInformation'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { EnergyMixForm, InvoiceTextsForm } from './InvoiceInformationForms'

export const dynamic = 'force-dynamic'

const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm'

export default async function InvoiceInformationPage() {
  const admin = await requireAnyPermissionServer(['billing_underlay.read', BILLING_SETTINGS_PERMISSION])
  const { companyId } = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  const [information, canWrite] = companyId
    ? await Promise.all([loadCompanyInvoiceInformation(companyId), canPresentOperationalAction([BILLING_SETTINGS_PERMISSION], companyId)])
    : [null, false]
  const today = stockholmDateForInstant(new Date().toISOString())
  const lastYear = Number(today.slice(0, 4)) - 1
  const gaps = information ? companyInvoiceInformationGaps({ company: information.company, energyMix: information.energyMix, salesYears: information.salesYears, invoiceDate: today }) : []

  return (
    <div className="min-h-screen bg-slate-50/60">
      <AdminHeader title="Fakturainformation" userEmail={admin.email}
        subtitle="Uppgifter som enligt lag ska finnas på fakturan eller på den sida fakturan hänvisar till." />
      <main className="space-y-4 p-4 lg:p-6">
        {!companyId || !information ? (
          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Välj ett bolag för att se och ändra fakturainformationen.</section>
        ) : (
          <>
            <section aria-labelledby="invoice-information-status" className={`rounded-2xl border p-5 text-sm ${gaps.some(gap => gap.blocking)
              ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
              <h2 id="invoice-information-status" className="font-semibold">
                {gaps.some(gap => gap.blocking) ? 'Uppgifter saknas. Fakturor kan inte utfärdas förrän de är ifyllda.' : 'Bolagets uppgifter räcker för att utfärda fakturor.'}
              </h2>
              {gaps.length ? (
                <ul className="mt-2 list-disc pl-5">
                  {gaps.map(gap => (
                    <li key={gap.key}>{gap.label}{gap.blocking ? '' : ' (stoppar inte fakturan)'}: {gap.href ? <Link href={gap.href} className="underline">{gap.where}</Link> : gap.where}</li>
                  ))}
                </ul>
              ) : null}
              {information.company.slug ? (
                <p className="mt-2">Publik sida: <Link href={publicInvoiceInformationPath(information.company.slug)} className="font-semibold underline">{publicInvoiceInformationPath(information.company.slug)}</Link></p>
              ) : null}
            </section>
            <section aria-labelledby="energy-mix-help" className={`${card} space-y-3 text-sm leading-6 text-slate-800`}>
              <h2 id="energy-mix-help" className="text-base font-semibold text-slate-950">Varifrån kom elen som bolaget sålde?</h2>
              <p>
                Kunderna har rätt att få veta hur elen de köper har producerats. För varje kalenderår anger bolaget hur stor del av all el det sålde
                som kom från förnybara källor, kärnkraft och fossila källor. De tre andelarna ska bli 100 % tillsammans. Dessutom anges hur mycket koldioxid
                och kärnbränsleavfall elen gav upphov till per kilowattimme. Lagen kallar detta energimix eller ursprungsmärkning.
              </p>
              <h3 className="font-semibold text-slate-950">Var får jag siffrorna ifrån?</h3>
              <p>Bolaget väljer för varje år om elen redovisas med egna ursprungsgarantier eller med residualmixen.</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>Har bolaget köpt ursprungsgarantier (bevis för hur en viss mängd el producerats) och annullerat dem senast den 31 mars, används de för den delen av elen.</li>
                <li>För resten används Sveriges residualmix, som Energimarknadsinspektionen publicerar varje år på <a href="https://ei.se" className="underline">ei.se</a>. Den visar ursprunget för el som ingen har ursprungsgarantier för.</li>
                <li>Bolaget ansvarar för beräkningen. Fråga den som köper el åt bolaget eller bolagets balansansvariga om du inte har siffrorna. Gridex fyller aldrig i egna värden.</li>
              </ul>
              <h3 className="font-semibold text-slate-950">Vad händer om uppgifterna saknas?</h3>
              <p>
                Har bolaget fakturerat el i Gridex för det år uppgifterna gäller kan nya fakturor inte utfärdas förrän siffrorna är ifyllda. Uppgifterna för ett år
                ska vara klara senast den 1 juli året efter. Ett nytt bolag som inte sålde någon el det året har inget att redovisa och stoppas inte.
                Markera i så fall att bolaget inte sålde någon el, så får kunderna rätt besked. Sålde bolaget el innan det började använda Gridex ska siffrorna fyllas i.
              </p>
            </section>
            {[lastYear, lastYear - 1].map(year => (
              <section key={year} aria-labelledby={`energy-mix-${year}`} className={card}>
                <h2 id={`energy-mix-${year}`} className="text-base font-semibold text-slate-950">Energikällor och miljöpåverkan {year}</h2>
                <p className="mb-4 mt-1 text-sm text-slate-600">
                  {year === lastYear ? `Ska vara klart senast den 1 juli ${year + 1} och visas på fakturor därefter.` : `Får visas på fakturor till och med den 1 juli ${year + 2}.`}
                </p>
                <EnergyMixForm companyId={companyId} year={year} mix={information.energyMix.find(row => row.year === year) ?? null} canWrite={canWrite} />
              </section>
            ))}
            <section aria-labelledby="invoice-texts" className={card}>
              <h2 id="invoice-texts" className="mb-4 text-base font-semibold text-slate-950">Texter och jämförelse</h2>
              <InvoiceTextsForm companyId={companyId} revision={information.revision} company={information.company} canWrite={canWrite} />
            </section>
          </>
        )}
      </main>
    </div>
  )
}
