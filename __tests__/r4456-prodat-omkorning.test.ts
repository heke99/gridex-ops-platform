// r4456: NY.02, KQ7
// Postjobbet: ett svar som stoppades av ett lås eller en tidsgräns görs om en gång, ensamt, och räknas aldrig tyst som klart.
import { beforeEach, expect, it, vi } from 'vitest'

const port = vi.hoisted(() => ({ boxes: vi.fn(), poll: vi.fn(), queue: vi.fn(), ids: vi.fn(), jobs: vi.fn(), process: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/flows/inboundProcessing', () => ({ processInboundEdielMessage: port.process }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-1', async original => ({ ...await original<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-1')>(), listConfiguredEdielMailboxes: port.boxes }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async original => ({ ...await original<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>(),
  listSplitPartEdielMessageIds: async () => [], processQueuedInboundProcessingJobs: port.queue, pollEdielMailbox: port.poll, listEdielMessageIdsForInboundEmails: port.ids, logInboundPollRun: async () => undefined }))
vi.mock('@/lib/inbound-mail/answerSameMail', () => ({ answerSameMail: async () => [] }))
vi.mock('@/lib/inbound-mail/inboundOverdueMonitor', () => ({ createInboundOverdueTasks: port.jobs }))
vi.mock('@/lib/ediel/brpLoss', () => ({ watchBrpLossDeadlines: port.jobs }))
vi.mock('@/lib/ediel/operations/z03lDeadlineWatch', () => ({ watchZ03lDeadlines: port.jobs }))
vi.mock('@/lib/customer-contracts/terminationGridNotice', () => ({ watchGridTerminationNotices: port.jobs }))
vi.mock('@/lib/customer-operations/automation', () => ({ processCustomerOperationJobs: port.jobs }))
import { runInboundEdielMailEngine } from '@/lib/inbound-mail/edielMailboxPoller'
import { InboundAnswerInterruptedError } from '@/lib/ediel/core/interruptedAnswers'

const box = { id: 'shared', is_active: true, company_id: null, is_shared_platform_mailbox: true, environment: 'test' }
beforeEach(() => {
  vi.resetAllMocks()
  port.boxes.mockResolvedValue([box])
  port.poll.mockResolvedValue({ outcome: 'complete', errors: [], mailboxId: box.id, environment: 'test', inboundEmailMessageIds: ['mejl'], dedupedInboundEmailMessageIds: [], fetched: 1, deduped: 0, stored: 1 })
  port.queue.mockResolvedValue({ processed: 0, failed: 0 })
  port.jobs.mockResolvedValue(null)
  port.ids.mockResolvedValue(['a', 'b', 'c'])
})
const run = async (fail: (id: string, attempt: number) => unknown) => {
  const calls: string[] = [], attempts: Record<string, number> = {}
  port.process.mockImplementation(async ({ edielMessageId: id }: { edielMessageId: string }) => {
    calls.push(id)
    const error = fail(id, attempts[id] = (attempts[id] ?? 0) + 1)
    if (error) throw error
    return { id }
  })
  const { debug } = await runInboundEdielMailEngine({ environment: 'test', actorUserId: 'user', force: true })
  return { calls, done: debug.autoProcessedEdielMessages, errors: debug.autoProcessErrors }
}
const lock = () => new InboundAnswerInterruptedError({ code: '55P03', message: 'canceling statement due to lock timeout' })

it('ett avbrutet meddelande körs om efter de andra och räknas då som klart', async () => {
  expect(await run((id, attempt) => id === 'a' && attempt === 1 ? lock() : null)).toEqual({ calls: ['a', 'b', 'c', 'a'], done: 3, errors: [] })
})
it('avbryts det igen är det ett fel i jobbet, och det körs inte ett varv till', async () => {
  expect(await run(id => id === 'b' ? lock() : null)).toEqual({ calls: ['a', 'b', 'c', 'b'], done: 2, errors: ['b: inbound_answer_interrupted'] })
})
it('ett nej är inget avbrott och körs inte om', async () => {
  expect(await run(id => id === 'c' ? new Error('ediel_technical_ack_basis_required') : null)).toEqual({ calls: ['a', 'b', 'c'], done: 2, errors: ['c: ediel_technical_ack_basis_required'] })
})
