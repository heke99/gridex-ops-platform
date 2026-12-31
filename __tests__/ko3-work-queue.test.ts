import { expect, it, vi } from 'vitest'

vi.mock('@/lib/tenant/usageStats', () => ({ listTenantOperationalUsageStats: async () => [] }))
vi.mock('@/lib/ediel/actorTesting', () => ({
  listActorTestingSummaries: async () => ['closed', 'active'].map(status => ({
    company: { id: status, status }, missingSetup: [], goLiveBlockers: [], actorTestStatus: 'ready_for_tests', productionReadiness: 'ready',
  })),
}))
import { listPlatformWorkQueueItems } from '@/lib/platform/workQueue'

it('PROD-297 gör inte ett stängt bolag redo för drift eller prov i arbetskön', async () => {
  const items = await listPlatformWorkQueueItems()
  const closed = items.filter(item => item.companyId === 'closed')
  expect(closed).toMatchObject([{ type: 'tenant_status', status: 'critical' }])
  expect(closed[0].description).not.toContain('closed')
  expect(items.filter(item => item.companyId === 'active' && item.status === 'ready')).toHaveLength(2)
})
