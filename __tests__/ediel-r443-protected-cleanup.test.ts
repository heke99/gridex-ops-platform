import { beforeEach, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({
  platform: vi.fn(), access: vi.fn(), company: vi.fn(), message: vi.fn(), from: vi.fn(),
  rows: [] as Record<string, unknown>[], deletes: [] as string[], journal: vi.fn(),
}))
vi.mock('@/lib/ediel/actionAccess', () => ({ requireEdielWriteActionAccess: io.access, requireEdielSendActionAccess: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ isPlatformAdminContext: vi.fn(), requirePlatformAdminActionAccess: io.platform,
  requireCompanyScopedActionAccess: vi.fn() }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: io.company, getOperationalCompanyScope: async () => ({companyId: original.company_id}) }))
vi.mock('@/lib/ediel/orchestrator', () => ({ pollAndIngestEdielMailbox: vi.fn(), sendQueuedEdielMessage: vi.fn() }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.message }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn(), unstable_rethrow: vi.fn() }))
import { deleteAllEdielMessagesAction } from '@/app/admin/ediel/actions.part-2'
import { deleteEdielMessageAction } from '@/app/admin/ediel/actions.part-1'

const original = { id: '00000000-0000-4000-8000-000000000001', company_id: '00000000-0000-4000-8000-000000000002',
  environment: 'production', test_flag: 0, mailbox: 'attest@example.invalid', status: 'draft', direction: 'outbound' }
function bulk(dry = false) {
  const f = new FormData()
  f.set('confirmation', 'RADERA TESTDATA')
  f.set('cleanupScope', 'test_only')
  if (dry) f.set('dryRun', 'on')
  return f
}
beforeEach(() => {
  vi.clearAllMocks()
  io.rows = [original]
  io.deletes = []
  io.access.mockResolvedValue({ userId: 'operator' })
  io.platform.mockResolvedValue({ userId: 'admin' })
  io.message.mockResolvedValue(original)
  io.journal.mockResolvedValue({ error: null })
  io.from.mockImplementation((table: string) => {
    let rows = io.rows
    const q = {
      select: () => q, limit: () => q, or: () => q, insert: io.journal,
      eq(column: string, value: unknown) { rows = rows.filter(r => r[column] === value); return q },
      delete() { io.deletes.push(table); return q },
      in: () => q,
      then(resolve: (result: unknown) => void) { resolve({ data: rows, count: rows.length, error: null }) },
    }
    return q
  })
})
it('excludes production even with a mailbox containing test in the dry run', async () => {
  await deleteAllEdielMessagesAction(bulk(true))
  expect(io.journal).toHaveBeenCalledWith(expect.objectContaining({ dry_run: true, affected_count: 0 }))
  expect(io.deletes).toEqual([])
})
it('does not even clear production events or links before deleting a message', async () => {
  await expect(deleteAllEdielMessagesAction(bulk())).rejects.toThrow("gallring")
  expect(io.platform).toHaveBeenCalledOnce()
  expect(io.deletes).toEqual([])
})
it('forbids single production cleanup after company authorization', async () => {
  const f = new FormData()
  f.set('edielMessageId', original.id)
  await expect(deleteEdielMessageAction(f)).rejects.toThrow()
  expect(io.company).toHaveBeenCalledWith('operator', original.company_id)
  expect(io.deletes).toEqual([])
})
it('keeps test/test_flag=1 candidates visible in preview', async () => {
  io.rows = [{ ...original, environment: 'test', test_flag: 1 }]
  await deleteAllEdielMessagesAction(bulk(true))
  expect(io.journal).toHaveBeenCalledWith(expect.objectContaining({ dry_run: true, affected_count: 1 }))
  expect(io.deletes).toEqual([])
})

it('counts only the selected company and a consistent test flag in a preview', async () => {
  const valid = { ...original, environment: 'test', test_flag: 1 }
  io.rows = [valid, { ...valid, company_id: 'other' }, { ...valid, test_flag: 0 },
    { ...valid, environment: null }, { ...valid, environment: 'production' }]
  await deleteAllEdielMessagesAction(bulk(true))
  expect(io.journal).toHaveBeenCalledWith(expect.objectContaining({
    company_id: original.company_id, environment: 'test', status: 'dry_run', affected_count: 1,
  }))
  expect(io.deletes).toEqual([])
})
it('refuses destructive test cleanup through a stale form and never claims completion', async () => {
  io.rows = [{ ...original, environment: 'test', test_flag: 1 }]
  await expect(deleteAllEdielMessagesAction(bulk())).rejects.toThrow("gallring")
  expect(io.journal).not.toHaveBeenCalled()
  expect(io.deletes).toEqual([])
})
