// r4456: 6.3, NY.54, TR.08
// Mottagna E66 i omgångar: alla bolag turas om inom samma körning, och tiden tar slut före körningen.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runE66Rounds } from '@/lib/inbound-mail/durableE66Rounds'

beforeEach(() => { vi.useFakeTimers({ now: 0 }) })
afterEach(() => { vi.useRealTimers() })

/** Väntande filer per bolag. Fördelningen lämnar alla bolag med arbete, som databasen gör. */
function setup(waiting: Record<string, number>, options: { ms?: number; until?: number; broken?: string; idle?: string } = {}) {
  const order: string[] = [], log: string[] = []
  const due = () => Object.keys(waiting).filter(company => waiting[company] > 0).map(companyId => ({ companyId, mailboxId: 'm' }))
  const result = runE66Rounds({
    first: due(), next: async () => due(), concurrency: 1, until: options.until ?? 200_000,
    run: async ({ companyId }) => {
      vi.setSystemTime(Date.now() + (options.ms ?? 10))
      order.push(companyId); log.push(companyId)
      if (companyId === options.broken) return { worked: true, errors: ['stopp'] }
      if (companyId === options.idle) return { worked: false, errors: [] }
      waiting[companyId] -= 1
      return { worked: true, errors: [] }
    },
    queueReplies: async () => { log.push('svar') },
  })
  return result.then(value => ({ ...value, order, log }))
}

it('ett bolag med tusen filer får en fil per varv och de andra blir klara direkt', async () => {
  const waiting = { stor: 1000, liten: 1, annan: 2 }
  const { order, log } = await setup(waiting, { ms: 1_000 })
  expect(order.slice(0, 6)).toEqual(['stor', 'liten', 'annan', 'stor', 'annan', 'stor'])
  expect(log.slice(0, 7)).toEqual(['stor', 'liten', 'annan', 'svar', 'stor', 'annan', 'svar'])
  expect(waiting).toMatchObject({ liten: 0, annan: 0 })
  // Tiden tog slut. Det som är kvar tas av nästa körning.
  expect(order).toHaveLength(200)
  expect(waiting.stor).toBe(1000 - 197)
  expect(log.at(-1)).toBe('svar')
})
it('slutar när inget är kvar', async () => {
  expect(await setup({ a: 2, b: 1 })).toMatchObject({ rounds: 2, order: ['a', 'b', 'a'], errors: [] })
  expect(await setup({})).toMatchObject({ rounds: 0, log: ['svar'] })
})
it('ett bolag som felar eller saknar arbete tas en gång per körning och stoppar ingen annan', async () => {
  expect(await setup({ a: 3, trasig: 5, b: 1 }, { broken: 'trasig' })).toMatchObject({ order: ['a', 'trasig', 'b', 'a', 'a'], errors: ['stopp'] })
  expect(await setup({ a: 2, tom: 5 }, { idle: 'tom' })).toMatchObject({ order: ['a', 'tom', 'a'] })
})
it('första varvet går för alla bolag även när hämtningen har tagit all tid', async () => {
  expect(await setup({ a: 2, b: 2, c: 2 }, { until: 0 })).toMatchObject({ rounds: 1, order: ['a', 'b', 'c'], log: ['a', 'b', 'c', 'svar'] })
})
