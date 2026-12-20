import { exportActivity } from '@/lib/analytics/activityExport'

export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  return exportActivity('company', new URL(request.url).searchParams)
}
