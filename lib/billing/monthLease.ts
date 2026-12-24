import { AsyncLocalStorage } from 'node:async_hooks'

export type BillingLease = Readonly<{ companyId: string; periodMonth: string; lockToken: string; runId: string }>
type Renew = (lease: BillingLease) => Promise<boolean>
const owner = new AsyncLocalStorage<BillingLease>()
const lost = () => new Error('Månadskörningen avbröts. En annan körning kan ha tagit över.')
const tag = (s: BillingLease) => [s.companyId, s.periodMonth, s.lockToken, s.runId].join('/')

export async function withBillingLease<T>(lease: BillingLease, work: () => Promise<T>): Promise<T> {
  const parent = owner.getStore()
  if (parent && tag(parent) !== tag(lease)) throw lost()
  return owner.run(Object.freeze({ ...lease }), work)
}

// This timer also covers long stretches without writes. A missed heartbeat
// does not grant authority: every mutation still checks the database.
export async function maintainBillingLease<T>(lease: BillingLease, renew: Renew, work: () => Promise<T>) {
  let pending = false
  const heartbeat = setInterval(async () => {
    if (pending) return
    pending = true
    try {
      if (!await renew(lease)) clearInterval(heartbeat)
    } catch {
      console.error('[monthly-billing] renewal_failed', { companyId: lease.companyId, periodMonth: lease.periodMonth })
    } finally { pending = false }
  }, 60_000)
  heartbeat.unref?.()
  try { return await withBillingLease(lease, work) }
  finally { clearInterval(heartbeat) }
}

/** Only service requests issued inside this monthly invocation carry the
 * database fence. Never attach a token to storage, redirects or other hosts. */
export function billingLeaseFetch(url: string, send: typeof fetch, renew: Renew): typeof fetch {
  return async (input, init) => {
    const lease = owner.getStore()
    if (!lease) return send(input, init)
    const request = input instanceof Request ? input : undefined
    const target = new URL(request?.url ?? String(input))
    if (target.origin !== new URL(url).origin || !target.pathname.startsWith('/rest/v1/')) throw lost()
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    if (method === 'GET' || method === 'HEAD') return send(input, init)
    // RPCs are POSTs too, including those that write indirectly. Leave
    // this async context for the renewal RPC itself to avoid recursion.
    if (!await owner.exit(() => renew(lease))) throw lost()
    const headers = new Headers(init?.headers ?? request?.headers)
    headers.set('x-gridex-billing-run', tag(lease))
    return send(input, { ...init, headers, redirect: 'error' })
  }
}
