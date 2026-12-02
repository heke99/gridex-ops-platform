import { describe, expect, it, vi } from 'vitest'

// The received validation ledger append runs in one server transaction that
// takes SHARE/SHARE ROW EXCLUSIVE table locks. A transient conflicting lock
// (for example autovacuum/autoanalyze, cancelled only after deadlock_timeout)
// can delay it for more than a second. An HTTP abort does not roll that
// transaction back, so the client deadline must not be shorter than the
// server's own statement/lock bound (authenticator: 8 s).
const io = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
const evidence = vi.hoisted(() => ({
  companyId: '00000000-0000-4000-8000-000000000002', environment: 'test' as const,
  sourceMessageId: '00000000-0000-4000-8000-000000000001', sourcePayloadHash: 'a'.repeat(64), factsText: '{"facts":1}',
}))
vi.mock('@/lib/ediel/core/receivedSourceValidationEvidence', () => ({ buildReceivedSourceValidationEvidence: () => evidence }))
import { recordReceivedSourceValidation, takeReceivedSourceOwnerSeed } from '@/lib/ediel/core/receivedSourceValidationLedger'
import { evidenceHash } from '@/lib/ediel/utilts/durableSourceDiscovery'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { CanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'

const message = { id: evidence.sourceMessageId, company_id: evidence.companyId, message_family: 'PRODAT' } as EdielMessageRow
const committed = (args: Record<string, string>) => ({
  data: { version: 6, companyId: args.p_company_id, environment: args.p_environment, sourceMessageId: args.p_source_message_id,
    sourcePayloadHash: args.p_source_payload_hash, factsHash: evidenceHash(args.p_facts_text), sourceDisposition: 'not_established',
    assessmentId: '00000000-0000-4000-8000-000000000077', objectFactsHash: null, applicationFactsHash: null, responseFactsHash: null,
    ignoredFieldsHash: null, sourceFunctionFactsHash: null },
  error: null,
})
// Behaves like the HTTP client: an aborted signal rejects before the server reply.
function serverReplyAfter(ms: number, reply: (args: Record<string, string>) => unknown) {
  io.rpc.mockImplementation((_name: string, args: Record<string, string>) => ({
    abortSignal: (signal: AbortSignal) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(reply(args)), ms)
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
    }),
  }))
}
const record = () => recordReceivedSourceValidation({ original: message, validated: message, resolvedCompanyId: evidence.companyId,
  decision: {} as CanonicalRuntimeDecision })

describe('received source validation ledger deadline', () => {
  it('confirms an append the server commits after a transient lock wait longer than two seconds', async () => {
    serverReplyAfter(2500, committed)
    const receipt = await record()
    expect(receipt).toMatchObject({ status: 'recorded', assessmentId: '00000000-0000-4000-8000-000000000077' })
    expect(takeReceivedSourceOwnerSeed(receipt)?.assessmentId).toBe('00000000-0000-4000-8000-000000000077')
  }, 15000)

  it('still fails closed when the server itself rejects the append (lock/statement timeout rolls back)', async () => {
    serverReplyAfter(2500, () => ({ data: null, error: { code: '55P03', message: 'canceling statement due to lock timeout' } }))
    const receipt = await record()
    expect(receipt).toEqual({ status: 'unconfirmed', sourceDisposition: 'not_established' })
    expect(takeReceivedSourceOwnerSeed(receipt)).toBeNull()
  }, 15000)

  it('still fails closed on a mismatching committed receipt', async () => {
    serverReplyAfter(10, args => { const r = committed(args); return { ...r, data: { ...r.data, factsHash: 'b'.repeat(64) } } })
    expect(await record()).toEqual({ status: 'unconfirmed', sourceDisposition: 'not_established' })
  })
})
