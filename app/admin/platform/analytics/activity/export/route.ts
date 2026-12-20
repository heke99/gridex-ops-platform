import { exportActivity } from '@/lib/analytics/activityExport'

export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  return exportActivity('platform', new URL(request.url).searchParams)
}
