import { describe, expect, it, vi } from 'vitest'

// Variants of the received-validation deadline bug: service RPCs that append in
// one server transaction must not be aborted client-side before the server's
// own statement/lock bound (authenticator 8 s). An HTTP abort does not roll the
// transaction back, so a short client deadline reports committed writes as
// unconfirmed. Real server errors and receipt mismatches still fail closed.
const io = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { persistReceivedSourceOwnerDecisions, type SourceOwnerSeed } from '@/lib/ediel/sources/sourceOwnerPersistence'
import { captureCorrectionContext } from '@/lib/ediel/sources/correctionContextCapture'
import { SERVER_BOUNDED_WRITE_RPC_DEADLINE_MS } from '@/lib/ediel/core/serverBoundedRpcDeadline'
import { evidenceHash } from '@/lib/ediel/utilts/durableSourceDiscovery'

const C = '00000000-0000-4000-8000-000000000002', M = '00000000-0000-4000-8000-000000000001'
const A = '00000000-0000-4000-8000-000000000077', W = '00000000-0000-4000-8000-000000000078'
const U = '00000000-0000-4000-8000-000000000079', K = '00000000-0000-4000-8000-000000000080'
const H = 'a'.repeat(64)
type Args = Record<string, string>
type Reply = (name: string, args: Args) => { data: unknown; error: unknown }
// Behaves like the HTTP client: an aborted signal rejects before the server reply.
function serverReplyAfter(ms: number, reply: Reply) {
  io.rpc.mockReset()
  io.rpc.mockImplementation((name: string, args: Args) => ({
    abortSignal: (signal: AbortSignal) => new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason)
      const timer = setTimeout(() => resolve(reply(name, args)), ms)
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
    }),
  }))
}
const lockTimeout = { data: null, error: { code: '55P03', message: 'canceling statement due to lock timeout' } }

const seed = { assessmentId: A, original: { message_received_at: '2020-01-01T00:00:00.000Z' },
  evidence: { companyId: C, environment: 'test', sourceMessageId: M, sourcePayloadHash: H, factsText: '{"f":1}' } } as unknown as SourceOwnerSeed
const ownerReply: Reply = (name, args) => name === 'gridex_record_source_object_decisions_v1'
  ? { data: { version: 1, assessmentId: W, companyId: C, environment: 'test', sourceMessageId: M, sourcePayloadHash: H,
      canonicalAssessmentId: A, factsHash: evidenceHash(args.p_facts_text) }, error: null }
  : { data: { version: 1, witnessId: U, assessmentId: args.p_assessment_id, companyId: C, environment: 'test',
      factsHash: args.p_facts_hash, availableAt: '2020-01-01T00:00:01.000000Z' }, error: null }

const capture = { version: 1, captureId: K, companyId: C, environment: 'test', sourceMessageId: M, contentHash: H, factsHash: 'b'.repeat(64),
  capturedAt: '2020-01-01T00:00:00.000Z', disposition: 'unreviewed' }
const captureReply: Reply = name => name === 'gridex_capture_correction_concern_v1'
  ? { data: capture, error: null } : { data: { ...capture, witnessId: U, availableAt: '2020-01-01T00:00:01.000Z' }, error: null }
const captureInput = { companyId: C, environment: 'test' as const, sourceMessageId: M, actorUserId: W }

describe('server-bounded write RPC deadline', () => {
  it('waits past the server statement/lock bound', () => {
    expect(SERVER_BOUNDED_WRITE_RPC_DEADLINE_MS).toBeGreaterThan(8_000)
  })

  it('confirms source-owner decisions the server commits after a >2 s lock wait', async () => {
    serverReplyAfter(2500, ownerReply)
    expect(await persistReceivedSourceOwnerDecisions(seed, [])).toMatchObject({ status: 'recorded', assessmentId: W, witnessId: U })
  }, 15000)

  it('source-owner decisions still fail closed on a server error or receipt mismatch', async () => {
    serverReplyAfter(2500, () => lockTimeout)
    expect(await persistReceivedSourceOwnerDecisions(seed, [])).toEqual({ status: 'unconfirmed', sourceDisposition: 'not_established' })
    serverReplyAfter(10, (name, args) => { const r = ownerReply(name, args); return { ...r, data: { ...(r.data as object), companyId: M } } })
    expect(await persistReceivedSourceOwnerDecisions(seed, [])).toEqual({ status: 'unconfirmed', sourceDisposition: 'not_established' })
  }, 15000)

  it('confirms a correction capture the server commits after a lock wait beyond the old 5 s deadline', async () => {
    serverReplyAfter(6000, captureReply)
    expect(await captureCorrectionContext(captureInput)).toMatchObject({ status: 'recorded', captureId: K, witnessId: U })
  }, 20000)

  it('correction capture still fails closed on a server error or receipt mismatch', async () => {
    serverReplyAfter(2500, () => lockTimeout)
    expect(await captureCorrectionContext(captureInput)).toEqual({ status: 'unconfirmed', disposition: 'unreviewed' })
    serverReplyAfter(10, name => { const r = captureReply(name, {}); return { ...r, data: { ...(r.data as object), companyId: M } } })
    expect(await captureCorrectionContext(captureInput)).toEqual({ status: 'unconfirmed', disposition: 'unreviewed' })
  }, 15000)
})
