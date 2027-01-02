import { accessRefusal } from '@/lib/admin/accessRefusal'
import AdminHeader from '@/components/admin/AdminHeader'
import { redirect } from 'next/navigation'
import { isPlatformAdminContext, requireAdminPageAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { getActorTestingSummary } from '@/lib/ediel/actorTesting'
import { ActorCompanyIdentityCard, ActorTestPackageCards, GoLiveChecklist } from '@/components/admin/ediel/ActorTestingViews'

export const dynamic = 'force-dynamic'

type CompanyActorStatusSearchParams = { status?: string; message?: string }

export default async function CompanyActorStatusPage({
  searchParams,
}: {
  searchParams?: Promise<CompanyActorStatusSearchParams>
}) {
  const params = (await searchParams) ?? {}
  const admin = await requireAdminPageAccess({ anyOf: ['communication.read', 'users.read'] })
  if (!isPlatformAdminContext(admin)) {
    redirect(accessRefusal.platform)
  }
  const scope = await getOperationalCompanyScope(admin.userId)
  const summary = scope.companyId ? await getActorTestingSummary(scope.companyId) : null

  return (
    <div className="min-h-screen">
      <AdminHeader title="Driftstatus" subtitle="Läsöversikt för bolagets aktörsprofil och live-läge. Tekniska Ediel-inställningar hanteras av superadmin." userEmail={admin.email} workspaceName={scope.companyName} />
      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        {params.message ? (
          <section className={`rounded-3xl border p-5 text-sm font-semibold ${params.status === 'blocked' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
            {params.message}
          </section>
        ) : null}
        {!summary ? (
          <div className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-amber-900">Kontot saknar aktiv bolagskoppling eller aktörsprofilen är inte skapad ännu. Kontakta support eller superadmin för ändringar.</div>
        ) : (
          <>
            <ActorCompanyIdentityCard summary={summary} />
            <ActorTestPackageCards summary={summary} readonly />
            <GoLiveChecklist summary={summary} canActivateLive={false} returnPath="/admin/company-actor-status" />
          </>
        )}
      </div>
    </div>
  )
}
