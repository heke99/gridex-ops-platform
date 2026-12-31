import { expect, it } from 'vitest'
import { taskTarget } from '@/lib/operations/taskGuide'

it('ärenden om uppskattad förbrukning leder till åtgärden', () => {
  const customer_id = '11111111-1111-4111-8111-111111111111'
  const href = (task_type: string) => taskTarget({ task_type, customer_id, metadata: {} } as never)?.href
  expect(href('annual_consumption_missing')).toBe('/admin/billing/settings#uppskattad-forbrukning')
  for (const type of ['metering_reminder_required', 'metering_estimate_limit_reached']) expect(href(type)).toBe(`/admin/customers/${customer_id}?tab=billing-metering`)
})
