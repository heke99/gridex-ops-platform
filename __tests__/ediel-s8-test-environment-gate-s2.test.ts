// Rättningsplanen steg 8 (miljöspärr för testmeddelanden, S2)
// The gate stored by S1 only removes effects. S2 reads it fail-closed.
import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ get: vi.fn(), event: vi.fn(), reconcile: vi.fn(), from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mocks.rpc, from: mocks.from } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: mocks.get, createEdielMessageEvent: mocks.event,
  getEdielRouteProfileByCommunicationRouteId: vi.fn(), listAckMessagesForSource: vi.fn(), listEdielMessagesByIds: vi.fn(),
  linkEdielMessage: vi.fn(), updateEdielMessageStatus: vi.fn() }))
vi.mock('@/lib/ediel/aiBiInboundReconciliation', () => ({ processAiBiInboundReconciliation: mocks.reconcile }))
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { decideInboundEnvironmentGate, inboundBusinessEffectsSuppressed, inboundEnvironmentGateReport } from '@/lib/ediel/inbound/environmentGate'
import type { EdielMessageRow } from '@/lib/ediel/types'

describe('the environment gate decision', () => {
  it('suppresses test and unknown environments and permits production', () => {
    expect(decideInboundEnvironmentGate('production')).toBeNull()
    expect(decideInboundEnvironmentGate('test')).toMatchObject({ businessEffects: 'suppressed', environment: 'test' })
    expect(decideInboundEnvironmentGate(null)).toMatchObject({ businessEffects: 'suppressed', environment: 'unknown' })
    expect(decideInboundEnvironmentGate('TEST')).toMatchObject({ businessEffects: 'suppressed', environment: 'unknown' })
    // The programmatic opt-in reaches only the test environment, never an unknown one.
    expect(decideInboundEnvironmentGate('test', { allowTestEnvironmentBusinessEffects: true })).toBeNull()
    expect(decideInboundEnvironmentGate(null, { allowTestEnvironmentBusinessEffects: true })).not.toBeNull()
  })

  it('reads the stored marker fail-closed from the validation report or the parsed payload', () => {
    const report = inboundEnvironmentGateReport(decideInboundEnvironmentGate('test'))
    expect(inboundBusinessEffectsSuppressed({ validation_report: report })).toBe(true)
    expect(inboundBusinessEffectsSuppressed({ parsed_payload: report })).toBe(true)
    expect(inboundBusinessEffectsSuppressed({ validation_report: {}, parsed_payload: {} })).toBe(false)
    expect(inboundBusinessEffectsSuppressed({ validation_report: { inboundEnvironmentGate: { businessEffects: 'permitted' } } })).toBe(false)
    expect(inboundEnvironmentGateReport(null)).toEqual({})
  })
})

describe('S2 honours the stored gate', () => {
  beforeEach(() => { Object.values(mocks).forEach(mock => mock.mockReset()) })
  const source = (gated: boolean) => ({ id: 'ai-1', company_id: 'company', direction: 'inbound', environment: 'test',
    message_family: 'AI_LIST', message_code: 'AI', message_standard: 'ai_list', status: 'received',
    parsed_payload: gated ? inboundEnvironmentGateReport(decideInboundEnvironmentGate('test')) : {}, validation_report: {},
    raw_payload: 'AI;1' }) as unknown as EdielMessageRow

  it('a gated technical list is recorded without reconciliation against customers', async () => {
    const message = source(true)
    mocks.get.mockResolvedValue(message)
    expect(await processInboundEdielMessage({ actorUserId: 'actor', edielMessageId: message.id })).toBe(message)
    expect(mocks.reconcile).not.toHaveBeenCalled()
    expect(mocks.from).not.toHaveBeenCalled()
    expect(mocks.event).toHaveBeenCalledWith(expect.objectContaining({ edielMessageId: 'ai-1',
      payload: expect.objectContaining({ inboundEnvironmentGate: 'test_environment_store_and_acknowledge_only', authorizesBusinessEffects: false }) }))
  })

  it('an ungated list keeps its reconciliation (the gate is not keyed on the environment column alone)', async () => {
    const message = source(false)
    mocks.get.mockResolvedValue(message)
    await processInboundEdielMessage({ actorUserId: 'actor', edielMessageId: message.id })
    expect(mocks.reconcile).toHaveBeenCalledOnce()
  })
})
