// finding: OPS-1711-55, OPS-1811B-23
// Behaviour proof for the Ediel outbox run: per-row local boundaries,
// retained partial results and separate counters for new and repaired sends.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  queue: [] as string[],
  notes: [] as Array<Record<string, unknown>>,
  outcomes: new Map<string, () => Promise<unknown>>(),
}))

vi.mock('@/lib/ediel/outbox/batchJournal', () => ({
  openEdielOutboxBatch: async () => ({
    runId: 'run-1',
    note: async (event: Record<string, unknown>) => { io.notes.push(event); return { runId: 'run-1', remainingReady: io.queue.length } },
  }),
}))
vi.mock('@/lib/ediel/outbox/claimOutboxItems', () => ({
  claimEdielOutboxItemsWithProgress: async () => {
    const id = io.queue.shift()
    return id
      ? { claimed: 1, blocked: 0, staleTransitionCount: 0, items: [{ id, current_send_attempt_id: `a-${id}` }] }
      : { claimed: 0, blocked: 0, staleTransitionCount: 0, items: [] }
  },
  releaseUnsentEdielOutboxClaim: async () => undefined,
}))
vi.mock('@/lib/ediel/outbox/sendOutboxItem', () => {
  class EdielOutboxPreTransportProjectionError extends Error {}
  return {
    EdielOutboxPreTransportProjectionError,
    sendOutboxItem: async ({ outboxItemId }: { outboxItemId: string }) => io.outcomes.get(outboxItemId)!(),
  }
})

import { processEdielOutbox } from '@/lib/ediel/outbox/processEdielOutbox'
import { EdielOutboxPreTransportProjectionError } from '@/lib/ediel/outbox/sendOutboxItem'

const run = () => processEdielOutbox({ actorUserId: 'actor', allCompanies: true, environment: 'test', limit: 10 })
const sent = (delivery: string) => async () => ({ status: 'sent', messageId: 'm', delivery })

beforeEach(() => { io.queue = []; io.notes = []; io.outcomes.clear() })

it('OPS-1811B-23: a repaired earlier transport is reported apart from a new SMTP acceptance', async () => {
  io.queue = ['new', 'old']
  io.outcomes.set('new', sent('new_acceptance'))
  io.outcomes.set('old', sent('repaired_projection'))
  const result = await run()
  expect(result).toMatchObject({ processed: 2, sent: 1, repaired: 1, deliveryUncertain: 0, stoppedBy: 'queue_empty' })
  expect(io.notes.filter(n => n.kind === 'outcome').map(n => n.delivery)).toEqual(['new_acceptance', 'repaired_projection'])
})

it('OPS-1711-55: a verified row-local projection error is bounded to that row and later rows continue', async () => {
  io.queue = ['A', 'B', 'C']
  io.outcomes.set('A', sent('new_acceptance'))
  io.outcomes.set('B', async () => { throw new EdielOutboxPreTransportProjectionError('row') })
  io.outcomes.set('C', sent('new_acceptance'))
  const result = await run()
  expect(result.results.map(r => [r.id, r.status])).toEqual([['A', 'sent'], ['B', 'local_projection_held'], ['C', 'sent']])
  expect(result).toMatchObject({ runId: 'run-1', processed: 3, sent: 2, blocked: 1, stoppedBy: 'queue_empty' })
})

it('OPS-1711-55: a shared dependency failure stops the run but returns the run reference and earlier results', async () => {
  io.queue = ['A', 'B', 'C']
  io.outcomes.set('A', sent('new_acceptance'))
  io.outcomes.set('B', async () => { throw new Error('database_unavailable') })
  const result = await run()
  expect(result.runId).toBe('run-1')
  expect(result.stoppedBy).toBe('dependency_failure')
  expect(result.results.map(r => [r.id, r.status])).toEqual([['A', 'sent'], ['B', 'dependency_held']])
  expect(io.queue).toEqual(['C'])
  expect(io.notes.at(-1)).toMatchObject({ kind: 'finish', reason: 'dependency_failure' })
})
