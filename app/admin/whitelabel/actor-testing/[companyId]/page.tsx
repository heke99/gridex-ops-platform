import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import { EDIEL_PERMISSION_KEYS } from '@/lib/ediel/actionAccess'
import { getActorTestingSummary, userCanManageActorTestingForCompany } from '@/lib/ediel/actorTesting'
import { ActorCompanyIdentityCard,
  ActorProfileGuide, ActorTestPackageCards, EvidencePackage, GoLiveChecklist } from '@/components/admin/ediel/ActorTestingViews'

export const dynamic = 'force-dynamic'

export default async function WhiteLabelActorTestingCompanyPage({ params }: { params: Promise<{ companyId: string }> }) {
  const admin = await requireAdminPageAccess({ anyOf: ['whitelabel.read'] })
  const { companyId } = await params
  const allowed = await userCanManageActorTestingForCompany(admin.userId, companyId, false)
  const summary = allowed ? await getActorTestingSummary(companyId) : null

  if (!summary) return <div className="p-8">Bolaget hittades inte eller ligger utanför din white-label-plattform.</div>

  // White-label membership alone is read-only. The same company-scoped checks as
  // the actor-testing actions decide whether the forms are shown.
  const [canWriteTests, canWriteProfile] = await Promise.all([
    canPresentAdminAction({ anyOf: [EDIEL_PERMISSION_KEYS.testingWrite, EDIEL_PERMISSION_KEYS.write] }, { companyId: summary.company.id }),
    canPresentAdminAction({ allOf: [EDIEL_PERMISSION_KEYS.profileWrite] }, { companyId: summary.company.id }),
  ])

  return (
    <div className="min-h-screen">
      <AdminHeader title={`Aktörstester · ${summary.company.name}`} subtitle="Följ aktörstesterna för bolagen på din plattform. Ändringar görs av bolagets administratör och live-aktivering kräver superadmin." userEmail={admin.email} workspaceName="Min plattform" />
      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        <Link href="/admin/whitelabel/actor-testing" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">Tillbaka</Link>
        <ActorCompanyIdentityCard summary={summary} />
        <ActorProfileGuide summary={summary} readonly={!canWriteProfile} />
        <ActorTestPackageCards summary={summary} readonly={!canWriteTests} />
        <EvidencePackage summary={summary} basePath="/admin/whitelabel/actor-testing" />
        <GoLiveChecklist summary={summary} canActivateLive={false} canPrepareProduction={false} returnPath={`/admin/whitelabel/actor-testing/${summary.company.id}`} />
      </div>
    </div>
  )
}
