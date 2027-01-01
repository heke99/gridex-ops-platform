import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { listActorTestingSummaries, listWhiteLabelPlatformIdsForUser } from '@/lib/ediel/actorTesting'
import { ActorTestingCompanyTable, ActorTestingStats } from '@/components/admin/ediel/ActorTestingViews'

export const dynamic = 'force-dynamic'

export default async function WhiteLabelCompaniesPage() {
  const admin = await requireAdminPageAccess({ anyOf: ['whitelabel.read'] })
  const platformIds = await listWhiteLabelPlatformIdsForUser(admin.userId)
  const summaries = platformIds.length === 0
    ? []
    : (await mapWithConcurrency(platformIds, 1, (whiteLabelPlatformId) => listActorTestingSummaries({ scope: 'whitelabel', whiteLabelPlatformId }))).flat()

  return (
    <div className="min-h-screen">
      <AdminHeader title="Mina bolag" subtitle="Endast bolag som tillhör din white-label-plattform visas här." userEmail={admin.email} workspaceName="Min plattform" />
      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        <Link className="inline-flex rounded-xl bg-emerald-800 px-4 py-2 text-sm font-bold text-white" href="/admin/whitelabel/activity">Verksamhetsstatistik</Link>
        <ActorTestingStats summaries={summaries} />
        <ActorTestingCompanyTable summaries={summaries} basePath="/admin/whitelabel/actor-testing" />
      </div>
    </div>
  )
}
