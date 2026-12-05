// Storage job for migration 20261207120000_wipe_flagged_test_customers: claims queued objects,
// removes them through the erasure flow's remover and confirms every outcome in the database.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { runTestCustomerWipeStorageJob, type TestCustomerWipeStorageDeps } from '@/lib/gdpr/testCustomerWipeStorageJob'

function deps(claim: unknown, confirm: unknown = { removed: 1 }) {
  const calls: Array<{ name: string; args: unknown }> = []
  const removed: unknown[] = []
  const d: TestCustomerWipeStorageDeps = {
    rpc: (async (name: string, args: unknown) => {
      calls.push({ name, args })
      return name === 'gridex_claim_customer_test_wipe_storage_v1' ? { data: claim, error: null } : { data: confirm, error: null }
    }) as TestCustomerWipeStorageDeps['rpc'],
    remove: async (objects) => { removed.push(...objects); return objects.map((o) => ({ objectId: o.objectId, outcome: 'removed' as const })) },
  }
  return { d, calls, removed }
}

describe('test customer wipe storage job', () => {
  it('removes claimed objects and confirms the outcomes', async () => {
    const object = { objectId: '11111111-1111-4111-8111-111111111111', bucket: 'customer-documents', path: 'a/b.pdf' }
    const { d, calls, removed } = deps([object])
    const result = await runTestCustomerWipeStorageJob({ limit: 9999 }, d)
    expect(calls[0]).toEqual({ name: 'gridex_claim_customer_test_wipe_storage_v1', args: { p_limit: 500 } })
    expect(removed).toEqual([object])
    expect(calls[1]).toEqual({ name: 'gridex_confirm_customer_test_wipe_storage_v1', args: { p_results: [{ objectId: object.objectId, outcome: 'removed' }] } })
    expect(result).toEqual({ claimed: 1, confirmed: { removed: 1 } })
  })

  it('does nothing when the queue is empty', async () => {
    const { d, calls, removed } = deps([])
    expect(await runTestCustomerWipeStorageJob({}, d)).toEqual({ claimed: 0, confirmed: null })
    expect(calls).toHaveLength(1)
    expect(removed).toHaveLength(0)
  })

  it('surfaces claim errors without removing anything', async () => {
    const removed: unknown[] = []
    const d: TestCustomerWipeStorageDeps = {
      rpc: (async () => ({ data: null, error: { message: 'customer_test_wipe_storage_service_role_required' } })) as TestCustomerWipeStorageDeps['rpc'],
      remove: async (objects) => { removed.push(...objects); return [] },
    }
    await expect(runTestCustomerWipeStorageJob({}, d)).rejects.toThrow(/claim_failed:customer_test_wipe_storage_service_role_required/)
    expect(removed).toHaveLength(0)
  })
})

describe('test customer wipe storage route', () => {
  it('uses the shared CRON_SECRET (no route-specific secret) and is not scheduled', async () => {
    const { readFileSync } = await import('node:fs')
    const route = readFileSync('app/api/cron/maintenance/test-customer-wipe-storage/route.ts', 'utf8')
    expect(route).toContain("dedicatedSecretEnv: 'CRON_SECRET', allowVercelCron: true")
    expect(route).not.toMatch(/TEST_CUSTOMER_WIPE_STORAGE_SECRET/)
    expect(readFileSync('vercel.json', 'utf8')).not.toContain('test-customer-wipe-storage')
  })

  it('accepts only the CRON_SECRET bearer', async () => {
    const { authorizeScheduledRequest } = await import('@/lib/automation/scheduledAuth')
    const request = (auth?: string) => ({ headers: new Headers(auth ? { authorization: auth } : {}) }) as never
    const previous = process.env.CRON_SECRET
    process.env.CRON_SECRET = 'shared-cron-secret'
    try {
      const check = (auth?: string) => authorizeScheduledRequest({ request: request(auth), dedicatedSecretEnv: 'CRON_SECRET', allowVercelCron: true })
      expect(check('Bearer shared-cron-secret')).toBe(true)
      expect(check('Bearer wrong')).toBe(false)
      expect(check()).toBe(false)
    } finally {
      if (previous === undefined) delete process.env.CRON_SECRET
      else process.env.CRON_SECRET = previous
    }
  })
})
