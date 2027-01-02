import { IntakeCompanyBinding } from '@/components/admin/customers/IntakeCompanyBinding'
import type { ReactNode } from 'react'
import { isPlatformAdminContext, requireAdminPageAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { intakeDestination, manualIntakeRoute } from '@/lib/customers/manualIntakeDestination'

export default async function CustomerIntakeTemplate({ children }: { children: ReactNode }) {
  const route = manualIntakeRoute()
  if (!route) return children
  const actor = await requireAdminPageAccess({ anyOf: ['customers.write', 'customers.register', 'masterdata.read'] })
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  const destination = await intakeDestination(route, companyId, actor.userId)
  const bound = <IntakeCompanyBinding companyId={companyId}>{children}</IntakeCompanyBinding>
  if (destination.kind === 'ordinary') return bound
  if (destination.kind === 'selected') {
    return <>
      <p className="bg-emerald-50 p-4 text-emerald-950">Nya kunder registreras i <strong>{destination.name}</strong>.</p>
      {bound}
    </>
  }
  if (destination.kind === 'blocked') {
    return <p role="alert" className="m-6 rounded-xl bg-amber-50 p-4 text-amber-950">
      Arbetsytan för nya kunder är inte tillgänglig. Be en administratör kontrollera aktivering och behörigheter.
    </p>
  }
  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 className="text-xl font-semibold">Välj arbetsyta för nya kunder</h1>
      <p>Registrering och import görs i {destination.name}. Befintliga kunder ligger kvar i nuvarande bolag.</p>
      <p>Bytet gäller hela adminvyn. Granska importen på nytt efter bytet.</p>
      {(isPlatformAdminContext(actor) || actor.permissions.includes('customers.write') ? ['manual', 'bulk'] as const : ['manual'] as const).map(mode => {
        const query = new URLSearchParams({
          mode: 'company', company_id: destination.id, next: `/admin/customers/intake?mode=${mode}`,
        })
        return <a key={mode} className="block rounded-xl bg-emerald-700 px-4 py-3 text-white"
          href={`/admin/navigation-mode?${query}`}>
          Byt till {destination.name} och {mode === 'bulk' ? 'importera kunder' : 'registrera kund'}
        </a>
      })}
    </main>
  )
}
