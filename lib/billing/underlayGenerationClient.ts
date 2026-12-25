import { isValidIdempotencyKey } from '@/lib/api/idempotencyKey'

export type UnderlayClientScope = { companyId: string; actorUserId: string; billingMonth: string }

const storeName = 'intents'

async function openIntents(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gridex-underlay-generation', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** One durable key per actor, selected company and period, including across tabs. */
export async function saveUnderlayIntent(
  { companyId, actorUserId, billingMonth }: UnderlayClientScope,
  completedKey?: string,
): Promise<string> {
  const encoded = new TextEncoder().encode(JSON.stringify([companyId, actorUserId, billingMonth]))
  const scope = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoded)))
    .map(byte => byte.toString(16).padStart(2, '0')).join('')
  const candidate = crypto.randomUUID()
  const db = await openIntents()

  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite', { durability: 'strict' })
      const store = tx.objectStore(storeName)
      const request = store.get(scope)
      let savedKey: string = candidate
      request.onsuccess = () => {
        const previous: unknown = request.result
        if (previous !== undefined && (typeof previous !== 'string' || !isValidIdempotencyKey(previous))) {
          tx.abort()
          return
        }
        if (typeof previous === 'string' && previous !== completedKey) {
          savedKey = previous
          return
        }
        store.put(savedKey, scope)
      }
      tx.oncomplete = () => resolve(savedKey)
      tx.onabort = () => reject(tx.error ?? new Error('underlay_client_intent_unsaved'))
    })
  } finally {
    db.close()
  }
}

/** Only an explicit, shrinking count can advance this same saved intent.
 * No retry on network, permission or write errors, or on stalled progress. */
export async function requestUnderlayReceipt(
  { companyId, actorUserId, billingMonth }: UnderlayClientScope,
  key: string,
): Promise<Response> {
  const request = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({
      billing_month: billingMonth,
      expected_company_id: companyId,
      expected_actor_user_id: actorUserId,
      continue_in_parts: true,
    }),
  }
  let remaining = Infinity
  for (;;) {
    const response = await fetch('/api/internal/billing/generate-underlay', request)
    if (response.status !== 202) return response
    const { pending } = await response.json()
    if (!Number.isSafeInteger(pending) || pending < 1 || pending >= remaining) {
      throw new Error('underlay_client_receipt_unconfirmed')
    }
    remaining = pending
  }
}
