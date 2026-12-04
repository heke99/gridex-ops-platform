// Filjobb för gallring av bilagefiler: omprövning före borttagning, återförsök,
// ingen markering utan verifiering, idempotens, bolagsavgränsning och dry-run.
import { describe, expect, it } from 'vitest'
import { runCustomerDataFileDeletionJob, type PurgeStorage, type Rpc, type StorageError } from '@/lib/gdpr/customerDataFileDeletionJob'

const A = 'company-a'
const B = 'company-b'
type Item = { company: string; queue_id: string; bucket: string; storage_path: string; path_sha256: string; attempts: number; status: string; blocked?: string[] }

function world(items: Item[], objects: Set<string>) {
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const rpc: Rpc = async <T,>(fn: string, args: Record<string, unknown>) => {
    calls.push({ fn, args })
    const own = items.filter(i => i.company === args.p_company_id)
    if (fn === 'gridex_customer_data_purge_file_queue_v1') {
      return { data: own.filter(i => ['pending', 'failed'].includes(i.status)) as unknown as T, error: null }
    }
    const item = own.find(i => i.queue_id === args.p_queue_id)
    if (fn === 'gridex_customer_data_purge_file_recheck_v1') {
      if (!item) return { data: { decision: 'blocked', reason_codes: ['queue_item_not_found'] } as T, error: null }
      if (item.status === 'deleted') return { data: { decision: 'already_deleted', reason_codes: [] } as T, error: null }
      return { data: (item.blocked ? { decision: 'blocked', reason_codes: item.blocked } : { decision: 'allowed', reason_codes: [] }) as T, error: null }
    }
    if (!item) return { data: null, error: { message: 'customer_data_purge_queue_item_not_found' } }
    if (args.p_outcome === 'deleted') {
      // Same guard as the database: never mark deleted while the object exists.
      if (objects.has(item.storage_path)) return { data: null, error: { message: 'customer_data_purge_file_not_verified_deleted' } }
      item.status = 'deleted'
    } else if (args.p_outcome === 'blocked') item.status = 'blocked'
    else { item.status = 'failed'; item.attempts += 1 }
    return { data: { status: item.status } as T, error: null }
  }
  return { rpc, calls }
}

function storage(objects: Set<string>, script: { remove?: (StorageError | null)[]; keep?: boolean } = {}) {
  const removeCalls: string[] = []
  const s: PurgeStorage = {
    async remove(_bucket, path) {
      removeCalls.push(path)
      const next = script.remove?.shift() ?? null
      if (!next && !script.keep) objects.delete(path)
      return { error: next }
    },
    async exists(_bucket, path) { return { exists: objects.has(path), error: null } },
  }
  return { s, removeCalls }
}

const item = (company: string, id: string, extra: Partial<Item> = {}): Item =>
  ({ company, queue_id: id, bucket: 'support-case-attachments', storage_path: `${company}/${id}.pdf`, path_sha256: 'h'.repeat(64), attempts: 0, status: 'pending', ...extra })
const sleeps: number[] = []
const sleep = async (ms: number) => { sleeps.push(ms) }

describe('customer data file deletion job', () => {
  it('rechecks at delete time and never touches a blocked object', async () => {
    const objects = new Set([`${A}/q1.pdf`])
    const items = [item(A, 'q1', { blocked: ['legal_hold'] })]
    const { rpc } = world(items, objects)
    const st = storage(objects)
    const r = await runCustomerDataFileDeletionJob({ companyId: A, actorUserId: 'u', dryRun: false, rpc, storage: st.s, sleep })
    expect(r).toEqual([{ queueId: 'q1', pathSha256: 'h'.repeat(64), decision: 'blocked', reasonCodes: ['legal_hold'] }])
    expect(st.removeCalls).toEqual([])
    expect(items[0].status).toBe('blocked')
  })

  it('retries transient storage errors with exponential backoff, then deletes', async () => {
    sleeps.length = 0
    const objects = new Set([`${A}/q1.pdf`])
    const items = [item(A, 'q1')]
    const { rpc } = world(items, objects)
    const st = storage(objects, { remove: [{ status: 503 }, { status: 429 }, null] })
    const r = await runCustomerDataFileDeletionJob({ companyId: A, actorUserId: 'u', dryRun: false, rpc, storage: st.s, sleep, baseDelayMs: 100 })
    expect(r[0].decision).toBe('deleted')
    expect(st.removeCalls).toHaveLength(3)
    expect(sleeps).toEqual([100, 200])
  })

  it('records a retryable failure after exhausting transient retries', async () => {
    const objects = new Set([`${A}/q1.pdf`])
    const items = [item(A, 'q1')]
    const { rpc, calls } = world(items, objects)
    const st = storage(objects, { remove: [{ status: 500 }, { status: 500 }] })
    const r = await runCustomerDataFileDeletionJob({ companyId: A, actorUserId: 'u', dryRun: false, rpc, storage: st.s, sleep, maxAttempts: 2 })
    expect(r[0]).toMatchObject({ decision: 'failed', errorCode: 'storage_remove_500' })
    expect(calls.find(c => c.fn === 'gridex_customer_data_purge_file_outcome_v1')?.args).toMatchObject({ p_outcome: 'transient_failure' })
    expect(items[0]).toMatchObject({ status: 'failed', attempts: 1 })
  })

  it('does not mark deleted when verification still finds the object', async () => {
    const objects = new Set([`${A}/q1.pdf`])
    const items = [item(A, 'q1')]
    const { rpc, calls } = world(items, objects)
    const st = storage(objects, { keep: true }) // remove "succeeds" but object remains
    const r = await runCustomerDataFileDeletionJob({ companyId: A, actorUserId: 'u', dryRun: false, rpc, storage: st.s, sleep })
    expect(r[0]).toMatchObject({ decision: 'failed', errorCode: 'not_verified_deleted' })
    expect(calls.some(c => c.args.p_outcome === 'deleted')).toBe(false)
    expect(items[0].status).toBe('failed')
  })

  it('is idempotent: a second run finds nothing left to delete', async () => {
    const objects = new Set([`${A}/q1.pdf`])
    const items = [item(A, 'q1')]
    const { rpc } = world(items, objects)
    const st = storage(objects)
    expect((await runCustomerDataFileDeletionJob({ companyId: A, actorUserId: 'u', dryRun: false, rpc, storage: st.s, sleep }))[0].decision).toBe('deleted')
    expect(await runCustomerDataFileDeletionJob({ companyId: A, actorUserId: 'u', dryRun: false, rpc, storage: st.s, sleep })).toEqual([])
    expect(st.removeCalls).toHaveLength(1)
  })

  it('is tenant scoped: only the given company queue is processed', async () => {
    const objects = new Set([`${A}/q1.pdf`, `${B}/q2.pdf`])
    const items = [item(A, 'q1'), item(B, 'q2')]
    const { rpc, calls } = world(items, objects)
    const st = storage(objects)
    await runCustomerDataFileDeletionJob({ companyId: A, actorUserId: 'u', dryRun: false, rpc, storage: st.s, sleep })
    expect(st.removeCalls).toEqual([`${A}/q1.pdf`])
    expect(objects.has(`${B}/q2.pdf`)).toBe(true)
    expect(calls.every(c => c.args.p_company_id === A)).toBe(true)
  })

  it('dry-run rechecks but neither deletes nor reports outcomes', async () => {
    const objects = new Set([`${A}/q1.pdf`, `${A}/q2.pdf`])
    const items = [item(A, 'q1'), item(A, 'q2', { blocked: ['contract_evidence'] })]
    const { rpc, calls } = world(items, objects)
    const st = storage(objects)
    const r = await runCustomerDataFileDeletionJob({ companyId: A, actorUserId: 'u', dryRun: true, rpc, storage: st.s, sleep })
    expect(r.map(x => [x.queueId, x.decision])).toEqual([['q1', 'would_delete'], ['q2', 'blocked']])
    expect(st.removeCalls).toEqual([])
    expect(calls.some(c => c.fn === 'gridex_customer_data_purge_file_outcome_v1')).toBe(false)
  })

  it('fails closed when the recheck itself is unavailable', async () => {
    const objects = new Set([`${A}/q1.pdf`])
    const items = [item(A, 'q1')]
    const base = world(items, objects)
    const rpc: Rpc = async (fn, args) => fn === 'gridex_customer_data_purge_file_recheck_v1'
      ? { data: null, error: { message: 'timeout' } } : base.rpc(fn, args)
    const st = storage(objects)
    const r = await runCustomerDataFileDeletionJob({ companyId: A, actorUserId: 'u', dryRun: false, rpc, storage: st.s, sleep })
    expect(r[0]).toMatchObject({ decision: 'blocked', reasonCodes: ['recheck_unavailable'] })
    expect(st.removeCalls).toEqual([])
  })
})
