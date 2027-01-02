import { expect, it, vi } from 'vitest'
import type { RestCall } from './helpers/nativeRestStack'
import { createRestartSweep } from './helpers/restartAfterCommit'

it('restarts from the job entry after each commit and blocks subsequent writes in the failed attempt', async () => {
  const calls: RestCall[] = []
  const saved = new Set<string>()
  const { run, stops } = createRestartSweep(calls)
  const bridge = async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const committedWrite = method === 'POST'
    calls.push({ method, path, query: '', role: 'service_role', sql: '', committedWrite })
    if (committedWrite) saved.add(String(init?.body))
    return new Response('ok')
  }
  vi.stubGlobal('fetch', bridge)
  try {
    let entered = 0
    const result = await run('prepare', async () => {
      entered++
      await fetch('read')
      await Promise.all(['one', 'two'].map(body => fetch('persist', { method: 'POST', body })))
      return 'finished'
    })
    expect(result).toBe('finished')
    expect(entered).toBe(3)
    expect(stops).toEqual(['prepare POST persist #1', 'prepare POST persist #2'])
    expect(calls.filter(call => call.committedWrite)).toHaveLength(5)
    expect([...saved]).toEqual(['one', 'two'])
    await expect(run('error', async () => { throw Error('unrelated') })).rejects.toThrow('unrelated')
    expect(globalThis.fetch).toBe(bridge)
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each([true, false])('locates later writes on the same endpoint even when skipping prior requests = %s', async skip => {
  const calls: RestCall[] = []
  const saved = new Set<string>()
  const { run, stops } = createRestartSweep(calls)
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const key = String(init.body)
    calls.push({ path, method: 'POST', query: '', role: 'service_role', sql: '', committedWrite: !saved.has(key) })
    saved.add(key)
    return new Response('ok')
  })
  try {
    await run('persist', async () => {
      for (const body of ['one', 'two', 'three']) {
        if (!skip || !saved.has(body)) await fetch('save', { method: 'POST', body })
      }
    })
    expect(stops).toEqual(['persist POST save #1', 'persist POST save #2', 'persist POST save #3'])
    expect(calls).toHaveLength(skip ? 3 : 9)
  } finally {
    vi.unstubAllGlobals()
  }
})
