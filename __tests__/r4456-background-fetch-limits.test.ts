// 25.31: hämtningar får inte hänga, och en lång kö får inte ta timmar.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithDeadline, supabaseDeadlineMs } from '@/lib/supabase/requestDeadline'
import { isTransientSupabaseError } from '@/lib/supabase/transientErrors'

const io = vi.hoisted(() => ({ process: vi.fn(), runs: [] as Array<Record<string, unknown>> }))
vi.mock('@/lib/email/emailOutbox', () => ({ processTenantEmailOutbox: io.process }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: async () => ({ deferred: 0 }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => ({ insert: async (row: Record<string, unknown>) => { io.runs.push(row); return { error: null } } }) } }))
import { GET } from '@/app/api/internal/email/outbox/process/route'

describe('databasanrop utan svar', () => {
  let server: Server, url: string
  beforeEach(async () => {
    server = createServer(() => { /* svarar aldrig */ })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/rest/v1/ediel_mailboxes`
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(async () => { vi.useRealTimers(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) })

  it.each([{ keepShared: false }, { keepShared: true }])('avbryts i tid och räknas som ett tillfälligt fel %o', async options => {
    const outcome = fetchWithDeadline(url, undefined, options).then(() => null, (error: unknown) => error)
    await vi.advanceTimersByTimeAsync(30_000)
    const error = await outcome
    expect(error).toBeInstanceOf(TypeError)
    expect((error as Error).name).not.toBe('AbortError')
    expect(isTransientSupabaseError(error)).toBe(true)
  })

  it('ger skrivningar längre tid än databasens egna gräns på 120 sekunder', () => {
    expect(supabaseDeadlineMs(url, 'GET')).toBe(30_000)
    for (const method of ['POST', 'PATCH', 'DELETE']) expect(supabaseDeadlineMs(url, method)).toBeGreaterThan(120_000)
    expect(supabaseDeadlineMs('https://x.example/storage/v1/object/a', 'GET')).toBeGreaterThan(120_000)
  })

  it('en sidvisning skickar ingen signal, så att lika läsningar fortfarande slås ihop', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('[]'))
    await fetchWithDeadline(url, { method: 'GET' }, { keepShared: true })
    expect(fetched).toHaveBeenCalledWith(url, { method: 'GET' })
    fetched.mockRestore()
  })
})

describe('kön med kundmejl', () => {
  const batch = (sent: number, errors: unknown[] = []) => ({ scanned: sent + errors.length, claimed: sent + errors.length, sent, retried: errors.length, failed: 0, skipped: 0, errors: [...errors] })
  const run = async (query = '') => (await GET(new NextRequest(`https://ops.example.test/api/internal/email/outbox/process${query}`, { headers: { authorization: 'Bearer synthetic' } }))).json()
  beforeEach(() => { vi.stubEnv('CRON_SECRET', 'synthetic'); io.process.mockReset(); io.runs = [] })
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

  it('fortsätter med nästa parti tills kön är tom och loggar allt som en körning', async () => {
    io.process.mockResolvedValueOnce(batch(25)).mockResolvedValueOnce(batch(25)).mockResolvedValueOnce(batch(3))
    expect((await run()).result).toMatchObject({ scanned: 53, sent: 53, errors: [] })
    expect(io.process).toHaveBeenCalledTimes(3)
    expect(io.runs).toEqual([expect.objectContaining({ status: 'completed', sent: 53 })])
  })
  it('stannar vid minsta fel i stället för att pröva leverantören igen', async () => {
    io.process.mockResolvedValue(batch(24, [{ id: 'a', error: 'rate_limited' }]))
    expect((await run()).result.sent).toBe(24)
    expect(io.process).toHaveBeenCalledTimes(1)
  })
  it('håller sig till ett parti när anroparen har angett antal', async () => {
    io.process.mockResolvedValue(batch(5))
    await run('?limit=5')
    expect(io.process).toHaveBeenCalledTimes(1)
  })
  it('börjar inte på ett nytt parti när tiden är slut', async () => {
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    io.process.mockImplementation(async () => { now += 61_000; return batch(25) })
    await run()
    expect(io.process).toHaveBeenCalledTimes(2)
  })
  it('redovisar skickade brev även när nästa parti faller', async () => {
    io.process.mockResolvedValueOnce(batch(25)).mockRejectedValueOnce(new Error('database unavailable'))
    expect((await run()).result).toMatchObject({ sent: 25, errors: [{ id: 'next_batch' }] })
    expect(io.runs).toEqual([expect.objectContaining({ status: 'completed_with_errors', sent: 25 })])
  })
})
