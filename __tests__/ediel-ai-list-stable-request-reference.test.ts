// OPS-1711-27: a repeated AI/BI list form submission reuses the same request reference, intent and queue item.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ rows: [] as Row[], upserts: [] as Row[], rendered: [] as string[], nextId: 1 }))
const uid = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function intentTable() {
  const filters: Array<[string, unknown]> = []
  let write: Row | null = null
  let options: Row = {}
  const execute = async () => {
    if (write) {
      io.upserts.push(options)
      const existing = io.rows.find(row => row.company_id === write!.company_id && row.environment === write!.environment
        && row.idempotency_key === write!.idempotency_key)
      if (existing && options.ignoreDuplicates === true) return { data: null, error: null }
      const row = { ...write, id: existing?.id ?? uid(100 + io.nextId++), ediel_message_id: existing?.ediel_message_id ?? null,
        outbox_status: existing ? existing.outbox_status : 'not_queued', render_status: existing ? existing.render_status : 'not_rendered' }
      if (existing) Object.assign(existing, row); else io.rows.push(row)
      return { data: { ...row }, error: null }
    }
    const row = io.rows.find(candidate => filters.every(([key, value]) => candidate[key] === value))
    return { data: row ? { ...row } : null, error: null }
  }
  const query: Record<string, unknown> = {
    select: () => query,
    eq: (key: string, value: unknown) => { filters.push([key, value]); return query },
    upsert: (row: Row, opts: Row) => { write = row; options = opts; return query },
    update: () => query,
    maybeSingle: execute,
    single: execute,
    then: (resolve: (value: unknown) => unknown) => execute().then(resolve),
  }
  return query
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => intentTable() } }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => ({ from: () => intentTable() }) }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/masterdata/db', () => ({ getGridOwnerById: async () => null }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: async () => ({
  senderEdielId: '11111', receiverEdielId: '22222', route: { id: uid(30) }, routeRuntime: { route_profile_id: uid(31) },
}) }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({ resolveCanonicalTenantEdielIdentityWithEvidence: async () => ({
  identity: { roleCodes: ['electricity_supplier'], transportEdielId: '11111', legalEdielId: '11111' },
}) }))
vi.mock('@/lib/ediel/intent/aiListGateway', () => ({ renderAndQueueAiList: async (input: { intentId: string }) => {
  io.rendered.push(input.intentId)
  return { id: `message-for-${input.intentId}` }
} }))
vi.mock('@/lib/ediel/flows/shared', () => {
  const scoped = () => {
    const query: Record<string, unknown> = {}
    for (const op of ['select', 'eq', 'abortSignal']) query[op] = () => query
    query.maybeSingle = async () => ({ data: { id: uid(3), customer_site_id: uid(3), grid_owner_id: null }, error: null })
    return query
  }
  return {
    ensureActorUserId: (actor: string) => actor,
    makeServerClient: async () => ({ from: () => scoped() }),
    resolveOutboundRuntimeEnvironment: async () => 'test',
  }
})

import { prepareAndQueueAiList } from '@/lib/ediel/flows/aiListFlow'

const base = {
  actorUserId: uid(9), companyId: uid(1), listType: 'AI' as const, customerId: uid(2), siteId: uid(3),
  receiverEdielId: '22222', fromDate: '2026-10-01', toDate: '2026-10-31',
}

beforeEach(() => { io.rows = []; io.upserts = []; io.rendered = []; io.nextId = 1 })

describe('OPS-1711-27 AI list stable request reference', () => {
  it('returns the same intent and message when the same form request is submitted again', async () => {
    const requestId = uid(50)
    const first = await prepareAndQueueAiList({ ...base, requestId })
    const second = await prepareAndQueueAiList({ ...base, requestId })
    expect(io.rows).toHaveLength(1)
    expect(io.rows[0]).toMatchObject({ idempotency_key: `ai-list-request:${requestId}`, operation_id: requestId })
    expect(second).toEqual(first)
    expect(io.rendered).toEqual([io.rows[0].id, io.rows[0].id])
  })
  it('converges concurrent attempts on one intent without overwriting the winner', async () => {
    const requestId = uid(51)
    await Promise.all([prepareAndQueueAiList({ ...base, requestId }), prepareAndQueueAiList({ ...base, requestId })])
    expect(io.rows).toHaveLength(1)
    expect(io.upserts.every(options => options.ignoreDuplicates === true)).toBe(true)
    expect(new Set(io.rendered)).toEqual(new Set([io.rows[0].id]))
  })
  it('rejects the same request reference with changed input instead of reusing the first export', async () => {
    const requestId = uid(52)
    await prepareAndQueueAiList({ ...base, requestId })
    await expect(prepareAndQueueAiList({ ...base, requestId, toDate: '2026-11-30' })).rejects.toThrow('ai_list_request_reference_conflict')
    expect(io.rendered).toHaveLength(1)
  })
  it('keeps a separate path for a deliberate new export and rejects a malformed reference', async () => {
    await prepareAndQueueAiList({ ...base, requestId: uid(53) })
    await prepareAndQueueAiList({ ...base, requestId: uid(54) })
    expect(io.rows).toHaveLength(2)
    await expect(prepareAndQueueAiList({ ...base, requestId: 'not-a-uuid' })).rejects.toThrow('ai_list_request_reference_invalid')
  })
})
