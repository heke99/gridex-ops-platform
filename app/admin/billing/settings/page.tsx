import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAnyPermissionServer } from '@/lib/auth/requirePermissionServer'
import { canPresentOperationalAction } from '@/lib/admin/actionPresentation'
import { getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { getCompanyById } from '@/lib/tenant/governance'
import { loadCompanyBillingSettings } from '@/lib/billing/billingSettings'
import { BILLING_SETTINGS_MISSING_LABELS, BILLING_SETTINGS_PERMISSION } from '@/lib/billing/billingSettingsModel'
import { listDueDayDeviations } from '@/lib/billing/invoiceDueDayDeviations'
import { invoiceNumberExample, readInvoiceNumberSeries } from '@/lib/billing/invoiceNumberSeries'
import BillingSettingsForm from './BillingSettingsForm'
import DueDayDeviationForms from './DueDayDeviationForms'
import InvoiceSeriesForm from './InvoiceSeriesForm'

export const dynamic = 'force-dynamic'

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function deviationsHref(view: 'open' | 'history', cursor?: string) {
  const params = new URLSearchParams({ deviationView: view })
  if (cursor) params.set('deviationCursor', cursor)
  return `/admin/billing/settings?${params}#billing-due-day-heading`
}

export default async function BillingSettingsPage({ searchParams }: {
  searchParams?: Promise<{ deviationView?: string | string[]; deviationCursor?: string | string[] }>
} = {}) {
  const admin = await requireAnyPermissionServer(['billing_underlay.read', BILLING_SETTINGS_PERMISSION])
  const { companyId } = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  const params = await searchParams
  const view = params?.deviationView === 'history' ? 'history' : 'open'
  const cursor = typeof params?.deviationCursor === 'string' ? params.deviationCursor : undefined
  const [company, settings, canWrite, deviations, numbers] = companyId
    ? await Promise.all([
        getCompanyById(companyId),
        loadCompanyBillingSettings(companyId),
        canPresentOperationalAction([BILLING_SETTINGS_PERMISSION], companyId),
        listDueDayDeviations(companyId, { view, cursor }),
        readInvoiceNumberSeries(companyId).catch(() => null),
      ])
    : [null, null, false, { items: [], nextCursor: null }, null]

  const issuer = company ? [
    ['Juridiskt namn', text(company.legal_name) ?? text(company.name)],
    ['Organisationsnummer', text(company.org_number)],
    ['Momsregistreringsnummer', text(company.vat_number)],
    ['Adress', [text(company.address_line_1), [text(company.postal_code), text(company.city)].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null],
  ] as const : []
  const issuerMissing = issuer.slice(0, 2).some(([, value]) => !value)
  const savedAt = settings?.savedAt
    ? new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(new Date(settings.savedAt))
    : null

  return (
    <div className="min-h-screen bg-slate-50/60">
      <AdminHeader
        title="Faktureringsinställningar"
        subtitle="Bolagets betalvillkor och fakturaprofil. Ändringar gäller fakturor som bereds efteråt; redan beredda fakturor behåller sina värden."
        userEmail={admin.email}
      />
      <main className="space-y-4 p-4 lg:p-6">
        {!companyId || !company || !settings ? (
          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            Välj ett bolag för att se och ändra faktureringsinställningar.
          </section>
        ) : (
          <>
            <section aria-labelledby="billing-settings-status-heading"
              className={`rounded-2xl border p-5 text-sm ${settings.missing.length ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
              <h2 id="billing-settings-status-heading" className="font-semibold">
                {settings.missing.length ? 'Inställningarna är inte kompletta' : 'Inställningarna är kompletta'}
              </h2>
              {settings.missing.length ? (
                <>
                  <p className="mt-1">Samlingsfakturor kan inte beredas förrän följande är sparat:</p>
                  <ul className="mt-1 list-disc pl-5">
                    {settings.missing.map(field => <li key={field}>{BILLING_SETTINGS_MISSING_LABELS[field]}</li>)}
                  </ul>
                </>
              ) : (
                <p className="mt-1">Version {settings.revision}{savedAt ? `, sparad ${savedAt}` : ''}. Profil-ID <span className="break-all font-mono">{settings.profileId}</span>.</p>
              )}
            </section>

            <section aria-labelledby="billing-settings-form-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 id="billing-settings-form-heading" className="text-base font-semibold text-slate-950">Betalvillkor och fakturaprofil</h2>
              <p className="mt-1 text-sm text-slate-600">
                Värdena fryses på varje faktureringsunderlag när fakturan bereds. En senare ändring ger en ny version och påverkar bara fakturor som bereds därefter.
              </p>
              <div className="mt-4">
                <BillingSettingsForm companyId={companyId} revision={settings.revision} values={settings.values} canWrite={canWrite} />
              </div>
            </section>

            <section aria-labelledby="billing-due-day-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 id="billing-due-day-heading" className="text-base font-semibold text-slate-950">Avvikelse från förfallodag den 28:e</h2>
              <p className="mt-1 text-sm text-slate-600">
                Konsumentfakturor förfaller tidigast den 28:e i förfallomånaden (Elhandel 2025 K punkt 4.1). En dokumenterad avvikelse för en kund
                tar bort flytten till den 28:e, men förfallodagen är alltid minst 20 dagar efter faktiskt utskick. Avvikelsen som använts sparas på fakturan.
              </p>
              <nav aria-label="Urval för förfallodagsavvikelser" className="mt-4 flex flex-wrap gap-4 text-sm">
                <Link href={deviationsHref('open')} aria-current={view === 'open' ? 'page' : undefined} className="underline aria-[current=page]:font-semibold">
                  Gällande och kommande
                </Link>
                <Link href={deviationsHref('history')} aria-current={view === 'history' ? 'page' : undefined} className="underline aria-[current=page]:font-semibold">
                  Historik
                </Link>
              </nav>
              <div className="mt-4">
                <DueDayDeviationForms companyId={companyId} deviations={deviations.items} canWrite={canWrite} />
              </div>
              {cursor || deviations.nextCursor ? (
                <nav aria-label="Sidval för förfallodagsavvikelser" className="mt-4 flex flex-wrap gap-4 text-sm">
                  {cursor ? <Link href={deviationsHref(view)} className="underline">Första sidan</Link> : null}
                  {deviations.nextCursor ? <Link href={deviationsHref(view, deviations.nextCursor)} className="underline">Nästa sida</Link> : null}
                </nav>
              ) : null}
            </section>

            <section aria-labelledby="billing-issuer-heading" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm shadow-sm">
              <h2 id="billing-issuer-heading" className="text-base font-semibold text-slate-950">Fakturautställare</h2>
              <p className="mt-1 text-slate-600">
                Utställaren hämtas från bolagsuppgifterna, som också styr juridikprofilen.{' '}
                {admin.isPlatformAdmin || hasPermissionRequirement(admin.permissions, getAdminPageRequirement('company.settings')) ? (
                  <>Ändra dem under <Link href="/admin/company-settings#company-details" className="font-semibold underline">Bolagsinställningar</Link>.</>
                ) : 'Kontakta bolagets administratör för att ändra dem.'}
              </p>
              <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
                {issuer.map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="font-medium text-slate-700">{label}</dt>
                    <dd className={value ? 'text-slate-900' : 'text-amber-800'}>{value ?? 'Saknas'}</dd>
                  </div>
                ))}
              </dl>
              {issuerMissing ? (
                <p role="note" className="mt-3 text-amber-900">Juridiskt namn och organisationsnummer krävs för att fakturor ska kunna beredas.</p>
              ) : null}
            </section>

            <section aria-labelledby="billing-information-heading" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm shadow-sm">
              <h2 id="billing-information-heading" className="text-base font-semibold text-slate-950">Fakturainformation</h2>
              <p className="mt-1 text-slate-700">
                Energikällor, miljöpåverkan och de texter som enligt lag ska finnas på fakturan fylls i under{' '}
                <Link href="/admin/billing/invoice-information" className="font-semibold underline">Fakturainformation</Link>.
              </p>
            </section>

            <section id="nummerserie" aria-labelledby="billing-series-heading" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm shadow-sm">
              <h2 id="billing-series-heading" className="text-base font-semibold text-slate-950">Nummerserie för fakturor</h2>
              {numbers === null ? (
                <p role="alert" className="mt-1 text-amber-900">Nummerserien kunde inte läsas. Ladda om sidan.</p>
              ) : !numbers.environment ? (
                <p className="mt-1 text-amber-900">
                  Välj först fakturaleverantör och miljö (test eller produktion) under{' '}
                  <Link href="/admin/billing/integrations" className="font-semibold underline">Fakturapartner</Link>. Varje miljö har sin egen nummerserie.
                </p>
              ) : (
                <>
                  <p className={`mt-1 ${numbers.series ? 'text-slate-700' : 'text-amber-900'}`}>
                    {numbers.series
                      ? `Nästa faktura får numret ${invoiceNumberExample(numbers.series)}.`
                      : numbers.earlier
                        ? `Serien ${invoiceNumberExample(numbers.earlier)} finns men används inte sedan miljön byttes. Spara den för att använda den igen.`
                        : 'Ingen nummerserie är upplagd. Utan den kan bolaget varken skapa fakturafiler eller utfärda samlingsfakturor.'}
                  </p>
                  <p className="mt-1 text-slate-600">
                    Gäller {numbers.environment === 'production' ? 'produktion' : 'test'}. Miljön väljs under{' '}
                    <Link href="/admin/billing/integrations" className="font-semibold underline">Fakturapartner</Link>. Alla ändringar sparas i loggen.
                  </p>
                  <InvoiceSeriesForm companyId={companyId} environment={numbers.environment} saved={numbers.series ?? numbers.earlier} inUse={numbers.series !== null}
                    lowestNext={numbers.lowestNext} canWrite={canWrite} />
                </>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  )
}
