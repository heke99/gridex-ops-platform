// Testets sida av kundresans stack: startar databastråden, skickar all trafik till
// Supabase-adressen dit och vägrar varje annan adress som testet inte uttryckligen svarar för.
import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads'
import path from 'node:path'
import { restoreClock, setJourneyClock } from './klocka.mjs'

export const STACK_URL = 'http://127.0.0.1:54321'
const KEYS = { service: 'unit-test-placeholder-service-role-key', anon: 'unit-test-placeholder-anon-key', cookie: 'sb-127-auth-token' }

export type External = (request: Request) => Promise<Response | null> | Response | null
export type JourneyStack = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>
  /** Synkron SQL som rollen postgres (ägaren av migreringarna), som psql. */
  psql: (sql: string, role?: string) => string
  signIn: (userId: string) => Promise<{ name: string; value: string }>
  /** Avvisade anrop sedan förra läsningen. */
  failures: () => Promise<Array<{ path: string; status: number; body: string }>>
  setClock: (iso: string) => Promise<void>
  close: () => Promise<void>
}

export async function startStack(options: { now: string; external: External }): Promise<JourneyStack> {
  const now = new Date(options.now).getTime()
  const worker = new Worker(path.join(process.cwd(), '__tests__/helpers/kundresan/stacktrad.mjs'), { workerData: { now, keys: KEYS }, execArgv: ['--no-warnings'] })
  let next = 0
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  type Answer = { id: number; value?: unknown; error?: { message: string } }
  const failed = (error: { message: string }) => Object.assign(new Error(error.message), error)
  const ready = new Promise<void>((resolve, reject) => {
    worker.once('error', (error) => { reject(error); for (const item of waiting.values()) item.reject(error as Error) })
    worker.on('message', (answer: Answer) => {
      if (answer.id === 0) return resolve()
      const item = waiting.get(answer.id)
      waiting.delete(answer.id)
      if (answer.error) item?.reject(failed(answer.error)); else item?.resolve(answer.value)
    })
  })
  const call = <T>(action: string, input?: unknown): Promise<T> => new Promise<T>((resolve, reject) => {
    const id = next += 1
    waiting.set(id, { resolve: resolve as (value: unknown) => void, reject })
    worker.postMessage({ id, action, input })
  })
  await ready
  setJourneyClock(now)

  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const request = new Request(input as Request, init)
    if (request.url.startsWith(`${STACK_URL}/`)) {
      const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer()
      const answer = await call<{ status: number; headers: Array<[string, string]>; body: ArrayBuffer | null }>('http', { url: request.url, method: request.method, headers: [...request.headers], body })
      return new Response([204, 205, 304].includes(answer.status) ? null : answer.body, { status: answer.status, headers: answer.headers })
    }
    const answer = await options.external(request)
    if (!answer) throw new Error(`kundresan: oväntat utgående anrop ${request.method} ${request.url}`)
    return answer
  }

  return {
    query: (sql, params = []) => call('query', { sql, params }),
    psql(sql, role) {
      const { port1, port2 } = new MessageChannel()
      const signal = new Int32Array(new SharedArrayBuffer(4))
      worker.postMessage({ id: -1, action: 'psql', input: { sql, role }, port: port2, signal }, [port2])
      if (Atomics.wait(signal, 0, 0, 60_000) === 'timed-out') throw new Error('kundresan: databastråden svarade inte')
      const answer = receiveMessageOnPort(port1)!.message as Answer
      port1.close()
      if (answer.error) throw failed(answer.error)
      return answer.value as string
    },
    signIn: (userId) => call('signIn', userId),
    failures: () => call('failures'),
    async setClock(iso) { const at = new Date(iso).getTime(); setJourneyClock(at); await call('clock', at) },
    async close() { globalThis.fetch = originalFetch; restoreClock(); await worker.terminate() },
  }
}
