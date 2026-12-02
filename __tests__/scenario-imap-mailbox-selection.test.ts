// scenario: 9
// Effektivisering 9 (IMAP): each mailbox is classified once against one clock,
// and the poll limit takes the longest-overdue mailboxes first in a stable order.
import { expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { selectDueEdielMailboxes } from '@/lib/inbound-mail/edielMailboxPoller.part-1'

const now = Date.parse('2026-12-01T12:00:00Z')
const box = (id: string, last: string | null, extra: Record<string, unknown> = {}) =>
  ({ id, last_polled_at: last, poll_interval_minutes: 10, locked_at: null, ...extra }) as never

it('takes the oldest due mailboxes first and reports locked and not-due separately', () => {
  const configured = [
    box('b', '2026-12-01T11:40:00Z'),
    box('a', '2026-12-01T11:00:00Z'),
    box('fresh', '2026-12-01T11:58:00Z'),
    box('never', null),
    box('locked', '2026-12-01T09:00:00Z', { locked_at: '2026-12-01T11:55:00Z' }),
    box('c', '2026-12-01T11:00:00Z'),
  ]
  const selection = selectDueEdielMailboxes(configured, { nowMs: now, includeLockedOlderThanMinutes: 30 }, 3)
  expect(selection.selected.map((m: { id: string }) => m.id)).toEqual(['never', 'a', 'c'])
  expect(selection.due).toHaveLength(4)
  expect(selection.skippedLocked.map((m: { id: string }) => m.id)).toEqual(['locked'])
  expect(selection.skippedNotDue.map((m: { id: string }) => m.id)).toEqual(['fresh'])
})

it('is stable for equal timestamps regardless of input order', () => {
  const one = selectDueEdielMailboxes([box('y', null), box('x', null)], { nowMs: now }, 1)
  const two = selectDueEdielMailboxes([box('x', null), box('y', null)], { nowMs: now }, 1)
  expect(one.selected[0]).toMatchObject({ id: 'x' })
  expect(two.selected[0]).toMatchObject({ id: 'x' })
})
