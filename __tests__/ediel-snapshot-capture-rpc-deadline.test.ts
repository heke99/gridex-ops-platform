import { beforeEach, describe, expect, it, vi } from 'vitest'

// Variants of the server-bounded write deadline bug for the capture-only snapshot
// RPCs (gridex_source_object_snapshot_v1 inserts object_selection_snapshots). A
// 2-3 s client deadline aborts the request during an ordinary lock wait although
// the server transaction keeps running up to its own 8 s bound and may commit.
// Each caller now waits past that bound and still fails closed on a server error.
const io = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  plan: vi.fn(),
  party: vi.fn(),
  original: null as Record<string, unknown> | null,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/core/receivedProdatFinalResponsePlan', () => ({ readReceivedProdatFinalResponsePlan: io.plan }))
vi.mock('@/lib/ediel/aiListPartyBasis', () => ({ readAiListPartyBasis: io.party }))
vi.mock('@/lib/ediel/sources/structuralReviewReads', async original => ({
  ...await original<typeof import('@/lib/ediel/sources/structuralReviewReads')>(),
  structuralReviewQuery: () => {
    const query = { eq: () => query, abortSignal: () => query, maybeSingle: async () => ({ data: io.original, error: null }) }
    return query
  },
}))
vi.mock('@/lib/ediel/core/runtimeDecision', () => ({ resolveCanonicalRuntimeDecisionWithRegistry: async () => ({}) }))
vi.mock('@/lib/ediel/core/receivedSourceValidationLedger', () => ({
  recordReceivedSourceValidation: async () => ({}),
  takeReceivedSourceOwnerSeed: () => ({ evidence: { factsText: '{"registerValidation":{}}' } }),
}))
vi.mock('@/lib/ediel/core/receivedRegisterValidationBinding', () => ({
  bindReceivedRegisterValidation: () => ({ objects: [{ disposition: 'accepted', reasons: [], registers: [] }] }),
}))

import { SERVER_BOUNDED_WRITE_RPC_DEADLINE_MS } from '@/lib/ediel/core/serverBoundedRpcDeadline'
import { readDatedSourceMeasurements } from '@/lib/ediel/sources/datedSourceMeasurements'
import { guardReceivedProdatMeterExchangeApply } from '@/lib/ediel/sources/receivedProdatMeterExchangeApplyGuard'
import { reviewReceivedClosureSource } from '@/lib/ediel/sources/reviewReceivedClosureSource'
import { reviewReceivedStructuralSource } from '@/lib/ediel/sources/reviewReceivedStructuralSource'
import { loadAiListOriginBasis } from '@/lib/ediel/aiListOrigination'
import type { EdielMessageRow } from '@/lib/ediel/types'

const C = '00000000-0000-4000-8000-000000000002', M = '00000000-0000-4000-8000-000000000001'
const R = '00000000-0000-4000-8000-000000000009'
const SNAPSHOT = 'gridex_source_object_snapshot_v1'
const lockTimeout = { data: null, error: { code: '55P03', message: 'canceling statement due to lock timeout' } }

type Observation = { aborted: boolean | null }
/** The snapshot RPC answers after a server-side lock wait; other RPCs answer at once. */
function snapshotRepliesAfter(ms: number, immediate: (name: string) => { data: unknown; error: unknown } = () => ({ data: true, error: null })) {
  const seen: Observation = { aborted: null }
  io.rpc.mockImplementation((name: string) => ({
    abortSignal: (signal: AbortSignal) => {
      if (name !== SNAPSHOT) return Promise.resolve(immediate(name))
      // Like postgrest-js: an aborted request resolves with a client error, not the server reply.
      return new Promise(resolve => {
        const timer = setTimeout(() => { seen.aborted = false; resolve(lockTimeout) }, ms)
        signal.addEventListener('abort', () => {
          clearTimeout(timer); seen.aborted = true
          resolve({ data: null, error: { code: '', message: 'AbortError: signal timed out' } })
        }, { once: true })
      })
    },
  }))
  return seen
}

const prodat = (code: string): EdielMessageRow => ({
  id: M, company_id: C, environment: 'test', direction: 'inbound', message_family: 'PRODAT', message_standard: 'edifact',
  message_code: code, raw_payload: 'UNB+synthetic', application_reference: null,
} as unknown as EdielMessageRow)

beforeEach(() => {
  vi.clearAllMocks()
  io.original = null
  io.plan.mockResolvedValue(null)
})

describe('capture-only snapshot RPCs use the server-bounded write deadline', () => {
  it('the shared deadline waits past the server statement/lock bound', () => {
    expect(SERVER_BOUNDED_WRITE_RPC_DEADLINE_MS).toBeGreaterThan(8_000)
  })

  it('datedSourceMeasurements waits for the snapshot answer and still fails closed', async () => {
    const seen = snapshotRepliesAfter(2_500)
    await expect(readDatedSourceMeasurements({ companyId: C, environment: 'test', actorUserId: R, cutoffAt: '2026-11-01T00:00:00.000Z' }))
      .rejects.toThrow('dated_structure_snapshot_unconfirmed')
    expect(seen.aborted).toBe(false)
  }, 15_000)

  it('the Z10 meter-exchange apply guard waits for the snapshot answer and still fails closed', async () => {
    const seen = snapshotRepliesAfter(3_500)
    await expect(guardReceivedProdatMeterExchangeApply(prodat('Z10'))).rejects.toMatchObject({ code: '55P03' })
    expect(seen.aborted).toBe(false)
  }, 15_000)

  it('the closure review waits for the snapshot answer and stays unconfirmed on a server error', async () => {
    io.original = prodat('Z05')
    const seen = snapshotRepliesAfter(2_500)
    await expect(reviewReceivedClosureSource({ companyId: C, environment: 'test', sourceMessageId: M, reviewerUserId: R, confirmedOriginal: true }))
      .resolves.toEqual({ status: 'unconfirmed', sourceDisposition: 'not_established' })
    expect(seen.aborted).toBe(false)
  }, 15_000)

  it('the structural review waits for the snapshot answer and stays unconfirmed on a server error', async () => {
    io.original = prodat('Z04')
    const seen = snapshotRepliesAfter(2_500)
    await expect(reviewReceivedStructuralSource({ companyId: C, environment: 'test', sourceMessageId: M, reviewerUserId: R,
      confirmedOriginal: true, replacesSourceMessageId: null })).resolves.toEqual({ status: 'unconfirmed', sourceDisposition: 'not_established' })
    expect(seen.aborted).toBe(false)
  }, 15_000)

  it('AI list origination waits for the snapshot answer and still fails closed', async () => {
    const route = { environment: 'test', senderEdielId: 'S', receiverEdielId: 'N', route: { id: 'route-1' }, routeRuntime: { route_profile_id: 'profile-1' } }
    io.party.mockResolvedValue({ environment: 'test', technicalSender: 'S', technicalReceiver: 'N', communicationRouteId: 'route-1', routeProfileId: 'profile-1' })
    io.from.mockImplementation((table: string) => {
      const result = table === 'customer_sites' ? { data: { id: 'site-1', grid_owner_id: null }, error: null } : { data: [], error: null, count: 0 }
      const query = { select: () => query, eq: () => query, limit: () => query,
        abortSignal: () => Object.assign(Promise.resolve(result), { maybeSingle: async () => result }) }
      return query
    })
    const seen = snapshotRepliesAfter(2_500, name => name === 'ediel_ai_export_decision_v2'
      ? { data: { status: 'authorized', decision: { purpose: 'ediel_list_export' } }, error: null } : { data: null, error: { message: 'unexpected' } })
    await expect(loadAiListOriginBasis({ companyId: C, actorUserId: R, intentId: M, environment: 'test', customerId: R, siteId: 'site-1',
      fromDate: '2026-01-01', toDate: '2026-02-01' }, route as never)).rejects.toThrow('ai_list_source_history_read_unconfirmed')
    expect(seen.aborted).toBe(false)
  }, 15_000)

  // r443: R19. The list has no field for the grid company's id, so nothing is read or exported.
  it('AI list origination stops for a customer that only an authorised handler may handle', async () => {
    const route = { environment: 'test', senderEdielId: 'S', receiverEdielId: 'N', route: { id: 'route-1' }, routeRuntime: { route_profile_id: 'profile-1' } }
    io.party.mockResolvedValue({ environment: 'test', technicalSender: 'S', technicalReceiver: 'N', communicationRouteId: 'route-1', routeProfileId: 'profile-1' })
    const tables: string[] = []
    io.from.mockImplementation((table: string) => {
      tables.push(table)
      const result = { data: { id: 'site-1', grid_owner_id: null, protected_identity: true }, error: null }
      const query = { select: () => query, eq: () => query, abortSignal: () => ({ maybeSingle: async () => result }) }
      return query
    })
    const seen = snapshotRepliesAfter(1, () => ({ data: { status: 'authorized', decision: { purpose: 'ediel_list_export' } }, error: null }))
    await expect(loadAiListOriginBasis({ companyId: C, actorUserId: R, intentId: M, environment: 'test', customerId: R, siteId: 'site-1',
      fromDate: '2026-01-01', toDate: '2026-02-01' }, route as never)).rejects.toThrow('ai_list_authorised_handler_required')
    expect(tables).toEqual(['customer_sites'])
    expect(seen.aborted).toBeNull()
  })
})
