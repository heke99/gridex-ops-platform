import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { autoAttachImportedMessageToActiveAgtRun, createEdielSupplierAgtResponsesForInbound } from '@/lib/ediel/testing/agtEngine'

const io = vi.hoisted(() => ({ runs: vi.fn(), source: vi.fn(), attach: vi.fn(), event: vi.fn(), existing: vi.fn() }))
vi.mock('@/lib/ediel/db', () => ({
  listEdielTestRuns: io.runs, getEdielMessageById: io.source,
  attachEdielMessageToTestRun: io.attach, createEdielMessageEvent: io.event,
}))
vi.mock('@/lib/ediel/inbound/businessAckMessages', () => ({ listBusinessAckMessagesForSource: io.existing }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

beforeEach(() => {
  vi.resetAllMocks()
  io.attach.mockResolvedValue({ step_no: 1 })
  io.existing.mockRejectedValue(new Error('qualified lookup'))
})

it.each([
  ['UL1', 'S03', 'agt_ddq_utilts_s03', 'agt_ddq_utilts_s02'],
  ['UL4', 'S02', 'agt_ddq_utilts_s02', 'agt_ddq_utilts_s03'],
])('guards both automatic attachment and explicit or implicit %s replies before reuse', async (code, business, correct, other) => {
  const message = { id: 'source', company_id: 'A', environment: 'test', test_flag: 1, direction: 'inbound',
    message_family: 'UTILTS', message_code: business } as EdielMessageRow
  io.source.mockResolvedValue(message)
  const run = { id: 'run', company_id: 'A', test_suite: 'UTILTS', role_code: 'supplier', test_case_code: code,
    approval_version: '2026A', environment: 'test', environment_type: 'agt_test', actor_role: 'supplier',
    rulebook_version: 'rulebook-2026A', message_family: 'UTILTS', business_code: business, message_variant: null,
    is_stale: false, status: 'running', configuration_snapshot_id: 'snapshot', configuration_hash: 'hash',
    created_at: '2026-12-20T10:00:00.000002Z', setup_package: correct }
  const older = { ...run, id: 'older', created_at: '2026-12-20T10:00:00.000001Z' }
  const attach = () => autoAttachImportedMessageToActiveAgtRun({ companyId: 'A', edielMessage: message })
  const reply = (testRunId?: string) => createEdielSupplierAgtResponsesForInbound({
    companyId: 'A', sourceMessageId: message.id, actorUserId: 'operator', testRunId,
  })
  for (const change of [{ setup_package: null }, { setup_package: 'UTILTS' }, { setup_package: other },
    { is_stale: true }, { status: 'cancelled' }, { created_at: older.created_at }]) {
    io.runs.mockResolvedValue([{ ...run, ...change }, older])
    await expect(attach()).resolves.toBeNull()
    for (const id of [undefined, 'run', 'older']) await expect(reply(id)).rejects.toThrow('agt_run_unavailable')
  }
  io.runs.mockResolvedValue([run, older])
  await expect(reply('older')).rejects.toThrow('agt_run_unavailable')
  expect(io.existing).not.toHaveBeenCalled()
  expect(io.attach).not.toHaveBeenCalled()
  expect(io.event).not.toHaveBeenCalled()
  await expect(attach()).resolves.toMatchObject({ testRunId: 'run' })
  for (const id of [undefined, 'run']) await expect(reply(id)).rejects.toThrow('qualified lookup')
  expect(io.existing).toHaveBeenCalledTimes(2)

  const actor = { ...run, id: 'actor', approval_version: `AGT 2026A · ${code}` }
  io.runs.mockResolvedValue([actor, older])
  // A younger actor run must not invalidate an explicit admin selection.
  await expect(reply('older')).rejects.toThrow('qualified lookup')
  await expect(reply('actor')).rejects.toThrow('qualified lookup')
  await expect(attach()).resolves.toMatchObject({ testRunId: 'actor' })
  io.runs.mockResolvedValue([{ ...actor, setup_package: other }, older])
  await expect(reply('older')).rejects.toThrow('qualified lookup')
  await expect(reply('actor')).rejects.toThrow('agt_run_unavailable')
  await expect(reply()).rejects.toThrow('agt_run_unavailable')
  await expect(attach()).resolves.toBeNull()
  io.runs.mockResolvedValue([run, { ...actor, created_at: older.created_at }])
  await expect(reply('actor')).rejects.toThrow('agt_run_unavailable')
  await expect(attach()).resolves.toMatchObject({ testRunId: 'run' })
  expect(io.existing).toHaveBeenCalledTimes(5)
})
