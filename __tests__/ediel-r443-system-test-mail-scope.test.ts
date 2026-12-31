import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  poll: vi.fn(), artifact: vi.fn(), update: vi.fn(), attach: vi.fn(), infer: vi.fn(), complete: vi.fn(),
  from: vi.fn(), redirect: vi.fn(), guard: vi.fn(), caseCode: 'U3.1.1',
}))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: io.redirect, unstable_rethrow: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.guard }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))
vi.mock('@/lib/ediel/orchestrator', () => ({ pollAndIngestEdielMailbox: io.poll }))
vi.mock('@/lib/ediel/testing/tgtAutoMatcher', () => ({ inferTgtTestCaseCodeForInboundTestData: io.infer }))
vi.mock('@/lib/ediel/testing/tgtAutopilot', () => ({
  autoAttachImportedMessageToActiveTgtRun: io.attach, runTgtAutopilotForRun: vi.fn(), recordCompleteTgtRun: io.complete,
}))
vi.mock('@/lib/ediel/rulebook/testRunner', () => ({ attachRulebookArtifact: io.artifact }))
vi.mock('@/lib/ediel/db', () => ({
  listEdielTestRuns: async () => ['production', 'test'].map(environment => ({
    id: environment === 'test' ? 'run-a' : 'wrong-run', company_id: 'company-a',
    environment, test_suite: 'UTILTS', role_code: 'esco', test_case_code: io.caseCode, status: 'running',
  })),
  updateEdielTestRunStatus: io.update,
}))
vi.mock('@/lib/ediel/testing/tgtRegistry', async original => ({
  ...await original<typeof import('@/lib/ediel/testing/tgtRegistry')>(),
  getEdielTgtTestCaseByCode: () => ({ suite: 'UTILTS', roleCode: 'esco', testCaseCode: io.caseCode,
    expectedSteps: [{ actor: 'portal', direction: 'inbound', family: 'UTILTS', code: 'E66' }] }),
}))

import { pollAndSyncTgtSystemTestMailboxAction as sync } from '@/app/admin/ediel/system-tests/actions.part-3'

const own = { id: 'msg-a', company_id: 'company-a', environment: 'test', test_flag: 1, direction: 'inbound',
  message_family: 'UTILTS', message_code: 'E66', status: 'received' }
const other = { ...own, id: 'other-message', company_id: 'company-b' }
const wrongEnv = { ...own, id: 'other-env', environment: 'production' }
const invalid = [{ test_flag: 0 }, { resolved_company_id: other.company_id },
  { tenant_resolution_status: 'unresolved' }, { status: 'cancelled' }, { direction: 'outbound' }]
  .map(change => ({ ...own, ...change, id: 'unqualified' }))
const shared = { fetchedMessages: 901, storedEmails: 902, dedupedEmails: 903,
  debug: { errorsByMailbox: ['foreign-diagnostic'] }, edielMessageIds: [other.id] }
function request() {
  const form = new FormData()
  form.set('testCaseCode', io.caseCode)
  form.set('companyId', own.company_id)
  return form
}
function fallback(rows: unknown[]) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    neq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
    data: rows, error: null }
  io.from.mockReturnValue(query)
  return query
}
function assertPrivate() {
  const output = JSON.stringify([io.artifact.mock.calls, io.update.mock.calls, io.redirect.mock.calls])
  for (const token of ['other-message', 'other-env', 'wrong-run', 'unqualified', 'company-b', 'foreign-diagnostic', 'fetched=901', 'stored=902', 'deduped=903'])
    expect(output).not.toContain(token)
}
beforeEach(() => {
  vi.resetAllMocks()
  io.guard.mockResolvedValue({ userId: 'admin' })
  io.caseCode = 'U3.1.1'
  io.infer.mockReturnValue('U3.1.1')
  io.poll.mockResolvedValue(Object.assign([], { pollResult: shared }))
  io.attach.mockResolvedValue(null)
  io.complete.mockResolvedValue({ recorded: false, reason: null })
})
it('binds fresh messages and the recorded artifact to the selected company and environment', async () => {
  io.poll.mockResolvedValue(Object.assign([other, wrongEnv, ...invalid, own, { ...own, company_id: null }], { pollResult: shared }))
  await sync(request())
  expect(io.poll).toHaveBeenCalledWith(expect.objectContaining({ companyId: own.company_id, environment: 'test' }))
  expect(io.attach.mock.calls.map(([x]) => x.edielMessage.id)).toEqual([own.id])
  expect(io.artifact).toHaveBeenCalledWith(expect.objectContaining({ testRunId: 'run-a', payload: expect.objectContaining({ importedCount: 1 }) }))
  expect(io.from).not.toHaveBeenCalled()
  assertPrivate()
})
it.each([false, true])('filters the fallback before limiting or matching and rechecks returned rows, AGT=%s', async agt => {
  const environment = 'test'
  io.caseCode = agt ? 'UE1' : 'U3.1.1'
  io.infer.mockReturnValue(io.caseCode)
  io.poll.mockResolvedValue(Object.assign([other], { pollResult: shared }))
  const q = fallback([other, wrongEnv, ...invalid, own])
  await sync(request())
  expect(io.poll).toHaveBeenCalledWith(expect.objectContaining({ companyId: own.company_id, environment: 'test' }))
  expect(io.from).toHaveBeenCalledWith('ediel_messages')
  for (const [k,v] of [['company_id', own.company_id], ['environment', environment], ['test_flag', 1]]) {
    const i = q.eq.mock.calls.findIndex(([key, value]) => key === k && value === v)
    expect(i).toBeGreaterThanOrEqual(0)
    expect(q.eq.mock.invocationCallOrder[i]).toBeLessThan(q.limit.mock.invocationCallOrder[0])
  }
  expect(io.infer).toHaveBeenCalledTimes(1)
  expect(io.attach.mock.calls.map(([x]) => x.edielMessage.id)).toEqual([own.id])
  expect(io.artifact).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({
    importedCount: 0, recentMatchingCount: 1, linkedCount: 0, pollStatus: 'imported_without_match',
  }) }))
  assertPrivate()
})
it('keeps the run open after a failed poll, without exposing shared details in the run or the redirect', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.poll.mockRejectedValue(new Error('foreign-diagnostic'))
  await sync(request())
  expect(io.update).not.toHaveBeenCalled()
  expect(io.artifact).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ artifactType: 'imap_poll_error', testRunId: 'run-a' }))
  assertPrivate()
})
it('reports an incomplete shared poll without copying mailbox details when no own message is present', async () => {
  fallback([other, wrongEnv])
  await sync(request())
  expect(io.attach).not.toHaveBeenCalled()
  expect(io.infer).not.toHaveBeenCalled()
  expect(io.artifact).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({
    pollStatus: 'error', importedCount: 0, recentMatchingCount: 0,
  }) }))
  assertPrivate()
})
it('keeps a successful fallback link to a message for the selected company', async () => {
  io.poll.mockResolvedValue([])
  fallback([own])
  io.attach.mockResolvedValue({ messageId: own.id, testRunId: 'run-a', stepNo: 1 })
  await sync(request())
  expect(io.artifact).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({
    pollStatus: 'linked', importedCount: 0, recentMatchingCount: 1, linkedCount: 1,
  }) }))
  assertPrivate()
})
it('requires a selected company and platform access before reading a mailbox', async () => {
  const form = request()
  form.delete('companyId')
  await expect(sync(form)).rejects.toThrow('Välj bolag')
  io.guard.mockRejectedValue(new Error('denied'))
  await expect(sync(request())).rejects.toThrow('denied')
  expect(io.poll).not.toHaveBeenCalled()
  expect(io.from).not.toHaveBeenCalled()
  expect(io.artifact).not.toHaveBeenCalled()
})
