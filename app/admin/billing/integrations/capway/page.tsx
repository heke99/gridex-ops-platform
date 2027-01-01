import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { canPresentCompanyOperationalAction } from '@/lib/admin/actionPresentation'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { capwayFields, readCapwayCodes } from '@/lib/billing/capwayCodes'
import { saveCapwayCodes } from './actions'

export const dynamic = 'force-dynamic'

export default async function CapwayCodesPage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const admin = await requireAdminPageKeyAccess('billing.workspace')
  const { companyId, companyName } = await resolveAdminSelectedCompanyReadScope(admin)
  const mayEdit = companyId && await canPresentCompanyOperationalAction({ anyOf: ['billing_underlay.export', 'pricing.write'] }, companyId)
  const connection = mayEdit && companyId ? await readCapwayCodes(companyId) : null
  const { result } = await searchParams
  return <>
    <AdminHeader title="Bolagets koder hos Capway" subtitle="Koderna styr hur fakturorna hanteras." userEmail={admin.email} workspaceName={companyName} />
    <main className="mx-auto max-w-2xl space-y-5 p-6">
      <Link href="/admin/billing/integrations" className="underline">Till fakturapartner</Link>
      {!mayEdit ? <p>Välj ett bolag där du får ändra uppgifterna.</p> : !connection ?
        <p>Välj Capway som fakturapartner för bolaget först.</p> :
        <form action={saveCapwayCodes} className="space-y-5 rounded-2xl border bg-white p-6">
          <h2 className="font-bold">{companyName} · {connection.environment === 'test' ? 'Prov' : 'Drift'}</h2>
          <p>Ange de koder bolaget fått av Capway. Om en kod inte används lämnar du fältet tomt och kryssar i rutan.</p>
          {result === 'saved' && <p role="status">Koderna är sparade. Öppna den stoppade fakturan och välj Försök igen.</p>}
          {result === 'invalid' && <p role="alert">Fyll i varje kod eller markera att den inte används. Gör bara ett val per kod.</p>}
          {result === 'changed' && <p role="alert">Koderna sparades inte. Läs om sidan och kontrollera bolag och anslutning.</p>}
          <input type="hidden" name="company" value={companyId ?? ''} />
          <input type="hidden" name="connection" value={connection.id} />
          <input type="hidden" name="environment" value={connection.environment} />
          <input type="hidden" name="version" value={connection.updatedAt} />
          {capwayFields.map(([key, label, optional]) => <div key={key} className="space-y-1">
            <label className="block font-semibold">{label}
              <input className="mt-1 block w-full rounded-lg border p-2" required={!optional} name={key}
                defaultValue={connection.codes[key] ?? ''} maxLength={100} />
            </label>
            {optional && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name={'skip_' + key}
              value="yes" defaultChecked={connection.codes[key] === null} />Använd ingen kod för {label.toLowerCase()}</label>}
          </div>)}
          <button className="rounded-xl bg-slate-950 px-4 py-2 font-semibold text-white">Spara koder</button>
        </form>}
    </main>
  </>
}
