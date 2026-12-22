import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import CompanySettingsActionForm from '@/components/admin/companies/CompanySettingsActionForm'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import {
  PAYMENT_METHOD_DESCRIPTIONS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  PAYMENT_METHODS_LEGAL_REASON,
} from '@/lib/billing/paymentMethods/catalog'
import { loadCompanyPaymentMethodsView, type CompanyPaymentMethodsView } from '@/lib/billing/paymentMethods/companySettings'
import { PROVIDER_PAYMENT_METHOD_QUESTIONS } from '@/lib/billing/paymentMethods/providerQuestions'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { saveCompanyPaymentMethodsAction } from './actions'

export const dynamic = 'force-dynamic'

/**
 * The payment methods the selected company offers its customers (ellagen 9 kap. 29 §). Read with the
 * company settings page key; change with tenants.invite or users.write (or platform admin).
 */
export default async function CompanyPaymentMethodsPage() {
  const context = await requireAdminPageKeyAccess('company.settings')
  const scope = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true })
  const companyId = scope.companyId
  const canWrite = scope.isPlatformAdmin || context.permissions.some((permission) => permission === 'tenants.invite' || permission === 'users.write')
  let view: CompanyPaymentMethodsView | null = null
  if (companyId) view = await loadCompanyPaymentMethodsView(companyId).catch(() => null)
  // The company's chosen methods first, in its own order.
  const rows = view ? [...view.methods, ...PAYMENT_METHODS.filter((method) => !view.methods.includes(method))] : []

  return (
    <div className="min-h-screen">
      <AdminHeader title="Betalsätt" subtitle="Betalsätten som bolagets kunder kan välja mellan." userEmail={context.email} />
      <div className="min-w-0 space-y-4 p-4 lg:p-6">
        <Link href="/admin/company-settings" className="text-sm font-semibold text-emerald-800 hover:underline">
          ← Tillbaka till bolagsinställningar
        </Link>
        {!companyId ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">
            Kontot saknar aktiv bolagskoppling. Välj ett bolag innan betalsätten kan visas.
          </section>
        ) : !view ? (
          <section role="alert" className="rounded-3xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-900">
            Bolagets betalsätt kunde inte läsas. Läs om sidan.
          </section>
        ) : (
          <>
            <section aria-labelledby="betalsatt-rubrik" className="rounded-2xl border border-slate-200 bg-white p-4">
              <h2 id="betalsatt-rubrik" className="text-lg font-semibold text-slate-950">Betalsätt som bolaget erbjuder</h2>
              <p className="mt-1 text-sm text-slate-700">
                Välj minst två. {PAYMENT_METHODS_LEGAL_REASON} Systemet tar inte ut någon avgift för något betalsätt.
                Välj bara betalsätt som bolaget har avtal om och kan ta emot.
              </p>
              <p className="mt-1 text-sm text-slate-700">
                Betalsätt är hur kunden betalar. Hur fakturan skickas (e-post, papper eller e-faktura) väljs på kunden och är något annat.
              </p>
              {!view.meetsMinimum ? (
                <p role="alert" className="mt-3 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                  Bolaget har valt {view.methods.length} betalsätt. Minst två krävs innan bolaget kan tas i drift.
                </p>
              ) : null}
              {view.customersOnWithdrawnMethods > 0 ? (
                <p role="alert" className="mt-3 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                  {view.customersOnWithdrawnMethods} kunder använder ett betalsätt som bolaget inte längre erbjuder. Kontakta dem om ett nytt val.
                </p>
              ) : null}
              <CompanySettingsActionForm key={view.version} action={saveCompanyPaymentMethodsAction} canWrite={canWrite} className="mt-4 grid gap-3">
                <input type="hidden" name="company_id" value={companyId} />
                <input type="hidden" name="expected_version" value={view.version} />
                {rows.map((method) => (
                  <label key={method} className="flex items-start gap-3 rounded-2xl border border-slate-200 p-3 text-sm text-slate-900">
                    <input type="checkbox" name="methods" value={method} defaultChecked={view.methods.includes(method)} className="mt-1" />
                    <span>
                      <span className="font-semibold">{PAYMENT_METHOD_LABELS[method]}</span>
                      <span className="block text-slate-700">{PAYMENT_METHOD_DESCRIPTIONS[method]}</span>
                    </span>
                  </label>
                ))}
                <div>
                  <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Spara betalsätt</button>
                </div>
              </CompanySettingsActionForm>
            </section>
            <section aria-labelledby="avtalstext-rubrik" className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
              <h2 id="avtalstext-rubrik" className="text-lg font-semibold text-slate-950">Text i avtalet</h2>
              <p className="mt-1" data-testid="payment-methods-contract-text">{view.contractText ?? 'Ingen text ännu. Den skrivs när betalsätten sparas.'}</p>
              {view.contractTextIsLegacy ? (
                <p className="mt-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
                  Texten skrevs för hand tidigare och följer inte listan ovan. Spara betalsätten så ersätts den.
                </p>
              ) : null}
            </section>
            <section aria-labelledby="leverantor-rubrik" className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
              <h2 id="leverantor-rubrik" className="text-lg font-semibold text-slate-950">Fakturaleverantören</h2>
              <p className="mt-1">
                När en kund byter betalsätt skapas en uppgift: personalen ändrar hos leverantören och kvitterar på kundkortet.
                Ändringen skickas inte automatiskt förrän leverantören har bekräftat vilket fält som gäller. Fråga leverantören:
              </p>
              {PROVIDER_PAYMENT_METHOD_QUESTIONS.map((item) => (
                <details key={item.provider} className="mt-2">
                  <summary className="cursor-pointer font-semibold">Frågor till {item.provider}</summary>
                  <ol className="mt-1 list-decimal space-y-1 pl-5">{item.questions.map((question) => <li key={question}>{question}</li>)}</ol>
                </details>
              ))}
            </section>
          </>
        )}
      </div>
    </div>
  )
}
