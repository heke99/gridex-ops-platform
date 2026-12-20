import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import ActivityReport, { type ActivityProps } from '@/components/admin/analytics/ActivityReport'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: ActivityProps) {
  await requirePlatformAdminAccess()
  return <ActivityReport mode="platform" searchParams={searchParams} />
}
