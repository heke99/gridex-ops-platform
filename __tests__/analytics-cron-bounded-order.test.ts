import { expect, it, vi } from 'vitest'
import { runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'

it('bounds concurrent companies and keeps roster order across failures and out-of-order replies', async () => {
  const started: string[] = []
  const roster = ['a', 'b', 'c', 'd', 'e', 'f']
  let release!: () => void
  const pause = new Promise<void>(resolve => { release = resolve })
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    const run = runAnalyticsCompanyBatch('analytics/daily', roster, async companyId => {
      started.push(companyId)
      if (companyId === 'a') await pause
      if (companyId === 'b' || companyId === 'f') throw new Error('test failure')
      return { result: companyId }
    })
    expect(started).toEqual(roster.slice(0, 4))
    // A is still waiting. B and C have already freed slots for E and F.
    await Promise.resolve()
    expect(started).toEqual(roster)
    release()
    const { results, failed } = await run
    expect(started).toEqual(roster)
    expect(results).toEqual(['a', 'c', 'd', 'e'].map(companyId => ({ companyId, result: companyId })))
    expect(failed.map(entry => entry.companyId)).toEqual(['b', 'f'])
    expect(JSON.stringify(failed)).not.toContain('test failure')
  } finally {
    release()
    log.mockRestore()
  }
})
