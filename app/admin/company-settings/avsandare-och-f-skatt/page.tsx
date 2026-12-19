import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import CompanySettingsActionForm from '@/components/admin/companies/CompanySettingsActionForm'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { readCompanyFTax } from '@/lib/tenant/companyFTax'
import { saveCompanyFTaxAction } from './actions'

export const dynamic = 'force-dynamic'

/**
 * Owner decisions A and B (2026-12-19): the selected company's F-tax approval and, below, its own
 * customer-service sender. Same access as /admin/company-settings: the page key company.settings
 * to read, tenants.invite or users.write (or platform admin) to change. Only the selected company
 * is read or written; the actions check the posted company against the same guard.
 */
export default async function CompanySenderAndFTaxPage() {
  const context = await requireAdminPageKeyAccess('company.settings')
  const scope = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true })
  const companyId = scope.companyId
  const canWrite = scope.isPlatformAdmin || context.permissions.some((permission) => permission === 'tenants.invite' || permission === 'users.write')
  const fTax = companyId ? await readCompanyFTax(companyId) : null
  const fTaxChoice = fTax?.approved === true ? 'yes' : fTax?.approved === false ? 'no' : ''

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Avsändare och F-skatt"
        subtitle="Bolagets egen kundtjänstavsändare för e-post och uppgiften om F-skatt på fakturor."
        userEmail={context.email}
      />
      <div className="min-w-0 space-y-4 p-4 lg:p-6">
        <Link href="/admin/company-settings" className="text-sm font-semibold text-emerald-800 hover:underline">
          ← Tillbaka till bolagsinställningar
        </Link>
        {!companyId || !fTax ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800 shadow-sm">
            Kontot saknar aktiv bolagskoppling. Välj ett bolag innan inställningarna kan visas.
          </section>
        ) : (
          <section id="f-skatt" className="rounded-2xl border border-slate-200 bg-white p-4">
            <h2 className="text-lg font-semibold text-slate-950">F-skatt</h2>
            <p className="mt-1 text-sm text-slate-700">
              Skrivs ut som ”Godkänd för F-skatt” i säljaruppgifterna på fakturor som skickas via Capway när bolaget är godkänt.
              Inte angivet betyder att Capway-anslutningens tidigare inställning används tills uppgiften fylls i.
            </p>
            {fTax.legalCompanyId ? (
              <p className="mt-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                Arbetsytan visar det juridiska bolagets uppgift: <strong>{fTaxChoice === 'yes' ? 'Godkänd för F-skatt' : fTaxChoice === 'no' ? 'Inte godkänd' : 'Inte angivet'}</strong>.
                Ändra den på det juridiska bolaget.
              </p>
            ) : (
              <CompanySettingsActionForm action={saveCompanyFTaxAction} canWrite={canWrite} className="mt-4 grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-3">
                <input type="hidden" name="company_id" value={companyId} />
                <label className="grid gap-1 text-sm font-medium text-slate-800">
                  Godkänd för F-skatt
                  <select name="f_tax_approved" defaultValue={fTaxChoice} className="rounded-xl border border-slate-300 px-3 py-2">
                    <option value="">Inte angivet</option>
                    <option value="yes">Ja</option>
                    <option value="no">Nej</option>
                  </select>
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-800">
                  Godkänd från/kontrollerad (valfritt)
                  <input type="date" name="f_tax_approved_on" defaultValue={fTax.approvedOn ?? ''} className="rounded-xl border border-slate-300 px-3 py-2" />
                </label>
                <label className="grid gap-1 text-sm font-medium text-slate-800">
                  Verifieringsanteckning (valfritt)
                  <input type="text" name="f_tax_verification_note" maxLength={500} defaultValue={fTax.note ?? ''}
                    placeholder="t.ex. Kontrollerad mot Skatteverket" className="rounded-xl border border-slate-300 px-3 py-2" />
                </label>
                <div className="col-span-full">
                  <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Spara F-skatt</button>
                </div>
              </CompanySettingsActionForm>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
