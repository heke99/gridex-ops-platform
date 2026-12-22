import { withProtectedCustomerMask } from '@/lib/customers/protectedCustomerMask'
import { exportActivity } from '@/lib/analytics/activityExport'

export const dynamic = 'force-dynamic'

export const GET = withProtectedCustomerMask(function GET(request: Request) {
  return exportActivity('whitelabel', new URL(request.url).searchParams)
})
