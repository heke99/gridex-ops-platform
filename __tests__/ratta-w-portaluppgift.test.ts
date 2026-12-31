// PROD-96: en uppgift som handläggaren stängt skapas inte om av nästa nattkörning.
import { beforeEach, expect, it, vi } from 'vitest'
import type { RestMemory } from './fixtures/rest-memory-write'

const io = vi.hoisted(() => ({ db: null as unknown as RestMemory }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { restMemory, restMemoryClient } = await import('./fixtures/rest-memory-write')
  io.db = restMemory()
  return { supabaseService: restMemoryClient(io.db) }
})
const id = (n: number) => `00000009-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), CUSTOMER = id(2), ACTOR = id(3)

async function night(attempts: number) {
  const { runPortalRetentionForCompanies } = await import('@/lib/gdpr/portalRetentionCron')
  const anchor = '2026-01-01T00:00:00Z'
  const rpc = async (name: string) => ({ error: null, data: name === 'gridex_portal_access_closure_status_v1'
    ? [{ customer_id: CUSTOMER, stage: 'notice_pending_delivery', grace_anchor_at: anchor }]
    : name === 'gridex_failed_portal_access_closure_notices_v1'
      ? [{ customer_id: CUSTOMER, communication_log_id: id(4), grace_anchor_at: anchor, retry_due: false, attempts }] : {} })
  const [outcome] = await runPortalRetentionForCompanies({ companyIds: [COMPANY], actorUserId: ACTOR, dryRun: false, rpc: rpc as never, sendNotice: vi.fn() })
  expect(outcome.ok).toBe(true)
}
const tasks = () => io.db.tables.customer_data_tasks ?? []

beforeEach(async () => {
  await import('@/lib/supabase/service')
  io.db.tables = { customer_data_tasks: [], customer_operation_tasks: [] }
})

it('en stängd uppgift skapas inte om för samma misslyckade mejl', async () => {
  await night(1)
  expect(tasks()).toHaveLength(1)
  tasks()[0].status = 'closed'
  await night(1)
  expect(tasks()).toHaveLength(1)
})
it('motprov: ett nytt mejl som inte heller kommer fram ger en ny uppgift', async () => {
  await night(1)
  tasks()[0].status = 'closed'
  await night(2)
  expect(tasks()).toHaveLength(2)
})
