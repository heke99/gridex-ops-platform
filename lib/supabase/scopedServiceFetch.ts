import { AsyncLocalStorage } from 'node:async_hooks'

export type ServiceFetchGuard = (url: string, input: RequestInfo | URL, init?: RequestInit) => Promise<RequestInit | undefined>
const guard = new AsyncLocalStorage<ServiceFetchGuard>()

/** Nested operations cannot replace the guard of the initiating operation. */
export function withServiceFetchGuard<T>(check: ServiceFetchGuard, work: () => Promise<T>): Promise<T> {
  const parent = guard.getStore()
  if (parent && parent !== check) throw new Error('conflicting_service_fetch_guards')
  return guard.run(check, work)
}

/** A guard can reject a request or supply headers, never replace the masked transport. */
export function scopedServiceFetch(url: string, send: typeof fetch): typeof fetch {
  return async (input, init) => {
    const check = guard.getStore()
    return send(input, check ? await check(url, input, init) : init)
  }
}
