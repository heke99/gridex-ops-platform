import type { RestCall } from './nativeRestStack'

export type RunStage = <T>(name: string, job: () => Promise<T>) => Promise<T>
export const uninterrupted: RunStage = (_name, job) => job()

// Run only over the local bridge. Losing a reply is materially different
// from undoing a write. Never replay a captured HTTP request directly.
export function createRestartSweep(calls: RestCall[]) {
  const stops: string[] = []
  const run: RunStage = async <T>(name: string, job: () => Promise<T>) => {
    const bridge = globalThis.fetch
    const reached = new Set<string>()
    for (let attempt = 0; attempt < 128; attempt++) {
      const occurrences = new Map<string, number>()
      let stopped = false
      let queue: Promise<void> = Promise.resolve()
      // Serialize the bridge even for Promise.all. Once an acknowledgement
      // is lost, the remainder of that invocation cannot touch the database.
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const response = queue.then(async () => {
          if (stopped) throw Error('restart_database_offline')
          const before = calls.length
          const reply = await bridge(input, init)
          const call = calls[before]
          if (!call) return reply
          const operation = call.method + ' ' + call.path
          const index = (occurrences.get(operation) ?? 0) + 1
          occurrences.set(operation, index)
          // Count no-op replays too. Otherwise a later write to the same
          // endpoint could inherit the first mutation's ordinal and be missed.
          if (!call.committedWrite) return reply
          const key = operation + ' #' + index
          if (reached.has(key)) return reply
          reached.add(key)
          stops.push(name + ' ' + key)
          stopped = true
          throw Error('restart_commit_reply_lost')
        })
        queue = response.then(() => undefined, () => undefined)
        return response
      }) as typeof fetch
      try {
        const result = await job()
        await queue
        if (!stopped) return result
      } catch (error) {
        if (!stopped) throw error
      } finally {
        await queue
        globalThis.fetch = bridge
      }
    }
    throw Error('restart_did_not_converge:' + name)
  }
  return { run, stops }
}
