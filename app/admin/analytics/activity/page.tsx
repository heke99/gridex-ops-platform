import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import ActivityReport, { type ActivityProps } from '@/components/admin/analytics/ActivityReport'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: ActivityProps) {
  await requireAdminPageKeyAccess('analytics.workspace')
  return <ActivityReport mode="company" searchParams={searchParams} />
}
