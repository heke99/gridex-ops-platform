import type { RestCall } from './nativeRestStack'

export type RunStage = <T>(name: string, job: () => Promise<T>) => Promise<T>
export const uninterrupted: RunStage = (_name, job) => job()

// Distinguish requests for different records when the restarted job skips an
// already saved record completely. Never write these values to the report.
// Ignore volatile fields such as new lease tokens and generated run IDs.
function recordKey(body: unknown) {
  if (typeof body !== 'string') return ''
  try {
    const value: unknown = JSON.parse(body)
    return JSON.stringify(value, [
      'company_id', 'customer_id', 'metering_point_id', 'source_message_id', 'period_start',
      'transaction_reference', 'transaction_id', 'supply_period_id', 'billing_underlay_id',
      'p_company_id', 'p_customer_id', 'p_metering_point_id', 'p_source_message_id',
      'p_transaction_reference', 'p_transaction_id', 'p_period_start', 'p_message_id',
      'p_billing_underlay_id', 'p_supply_period_id', 'p_lock_key',
    ])
  } catch {
    return body
  }
}

// Run only over the local bridge. Losing a reply differs from undoing a write.
export function createRestartSweep(calls: RestCall[], afterStop?: (stage: string) => Promise<void>) {
  const stops: string[] = []
  const run: RunStage = async <T>(name: string, job: () => Promise<T>) => {
    const bridge = globalThis.fetch
    const reached = new Set<string>()
    const numbered = new Map<string, number>()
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
          const record = JSON.stringify([operation, call.query, recordKey(init?.body)])
          const index = (occurrences.get(record) ?? 0) + 1
          occurrences.set(record, index)
          // Count no-op replays too. Otherwise a later write to the same
          // endpoint could inherit the first mutation's ordinal and be missed.
          if (!call.committedWrite) return reply
          const key = record + ' #' + index
          if (reached.has(key)) return reply
          reached.add(key)
          const position = (numbered.get(operation) ?? 0) + 1
          numbered.set(operation, position)
          stops.push(name + ' ' + operation + ' #' + position)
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
      if (stopped) await afterStop?.(name)
    }
    throw Error('restart_did_not_converge:' + name)
  }
  return { run, stops }
}
