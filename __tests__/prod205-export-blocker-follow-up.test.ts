import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), insert: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: db }))
vi.mock('@/lib/tenant/governance', () => ({
  requireCompanyOperationalForWrites: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(url) },
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message.startsWith('/admin/')) throw error
  },
}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'actor-a' }) }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: 'company-a' }) }))
vi.mock('@/lib/operations/batch2cAutomation', () => ({}))
vi.mock('@/lib/operations/meteringPeriodScan', () => ({ scanMeteringPeriodPoints: vi.fn() }))
vi.mock('@/lib/onboarding/infoRequests', () => ({ createCustomerInfoRequestWithReceipt: vi.fn() }))

import { createBillingExportBlockerTasks } from '@/lib/billing/exportBlockerTasks'
import { createBillingBlockerCasesForCompany } from '@/lib/operations/batch2bAutomation'

import { createBillingBlockerCasesAction } from '@/app/admin/operations/automation/actions'

const actor = { companyId: 'company-a', actorUserId: 'actor-a' }
const firstError = { code: '23514', message: 'billing_export_blocker_item_scope_changed' }
const command = (itemId: string) => ({
  p_company_id: actor.companyId, p_actor_user_id: actor.actorUserId, p_item_id: itemId,
})

function receipt(itemId: string, outcome: 'created' | 'reused' | 'held') {
  return { data: { itemId, outcome, taskCreated: outcome === 'created' }, error: null }
}

describe('PROD-205 billing export blocker follow-up', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.insert.mockResolvedValue({ error: null })
    db.from.mockImplementation((table: string) => {
      if (table === 'operations_automation_runs') return { insert: db.insert }
      expect(table).toBe('billing_export_run_items')
      let after: string | null = null
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn(() => query),
        not: vi.fn(() => query),
        order: vi.fn(() => query),
        limit: vi.fn(() => query),
        gt: vi.fn((_key: string, id: string) => { after = id; return query }),
        then: (resolve: (value: { data: Array<{ id: string }>; error: null }) => unknown) =>
          Promise.resolve({ data: after ? [] : [{ id: 'item-1' }, { id: 'item-2' }], error: null }).then(resolve),
      }
      return query
    })
  })

  it('continues past a failed item and reports the exact per-item outcome', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: firstError })
    db.rpc.mockResolvedValueOnce(receipt('item-2', 'created'))

    await expect(createBillingExportBlockerTasks({ ...actor, runId: 'run-a' })).resolves.toMatchObject({
      casesCreated: 1, blockersFound: 2, failed: 1,
      outcomes: [{ itemId: 'item-1', outcome: 'failed' }, { itemId: 'item-2', outcome: 'created' }],
    })
    expect(db.rpc.mock.calls.map(([, arguments_]) => arguments_)).toEqual([command('item-1'), command('item-2')])
  })

  it('keeps the original blocked item available for a later successful retry, with the other item reused', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: firstError })
    db.rpc.mockResolvedValueOnce(receipt('item-2', 'created'))
    await createBillingExportBlockerTasks(actor)

    db.rpc.mockResolvedValueOnce(receipt('item-1', 'created'))
    db.rpc.mockResolvedValueOnce(receipt('item-2', 'reused'))
    await expect(createBillingExportBlockerTasks(actor)).resolves.toMatchObject({
      casesCreated: 1, blockersFound: 2, failed: 0,
      outcomes: [{ itemId: 'item-1', outcome: 'created' }, { itemId: 'item-2', outcome: 'reused' }],
    })
  })

  it('records partial progress in the normal automation history', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: firstError })
    db.rpc.mockResolvedValueOnce(receipt('item-2', 'held'))
    await expect(createBillingBlockerCasesForCompany(actor)).resolves.toMatchObject({ casesCreated: 0, failed: 1 })
    expect(db.insert).toHaveBeenCalledWith(expect.objectContaining({
      company_id: 'company-a', status: 'completed_with_flags',
      metadata: expect.objectContaining({
        billingBlockerTaskOutcomes: [{ itemId: 'item-1', outcome: 'failed' }, { itemId: 'item-2', outcome: 'held' }],
      }),
    }))
  })

  it('shows that the successful row and the failed row had different outcomes', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: firstError })
    db.rpc.mockResolvedValueOnce(receipt('item-2', 'created'))
    await expect(createBillingBlockerCasesAction()).rejects.toThrow(expect.objectContaining({
      message: expect.stringMatching(/status=error&message=1\+driftuppgifter.*1\+faktureringsrader/),
    }))
  })

  it.each([
    [401, { message: 'Access denied' }], [403, { message: 'Access denied' }],
    [401, null], [403, null],
  ])('stops when the shared RPC transport denies access with HTTP %s', async (status, error) => {
    db.rpc.mockResolvedValueOnce({ data: null, error, status })
    await expect(createBillingExportBlockerTasks(actor)).rejects.toThrow('Faktureringsradens uppföljning kunde inte hanteras.')
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })

  it('ends a company-wide denial before processing the next row', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'billing_export_blocker_actor_or_company_forbidden' } })
    await expect(createBillingExportBlockerTasks(actor)).rejects.toThrow('Faktureringsradens uppföljning kunde inte hanteras.')
    expect(db.rpc).toHaveBeenCalledTimes(1)
  })
})
