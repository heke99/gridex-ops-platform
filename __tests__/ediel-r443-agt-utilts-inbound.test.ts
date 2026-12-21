import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { s02PlanningFixture, s02PlanningPair } from './helpers/utiltsS02PlanningFixture'
import { receivedUtiltsOwnerFixture, utiltsOwnerCompany } from './helpers/utiltsCanonicalOwnerIo'
import {
  createUtiltsFinalValidationIo, currentUtiltsActorQuery, qualifyUtiltsFixtureSource, UTILTS_FIXTURE_ACTOR,
} from './helpers/utiltsCurrentOwnerFixture'

const io = vi.hoisted(() => ({
  source: {} as EdielMessageRow, rpc: vi.fn(), from: vi.fn(), event: vi.fn(), endpoint: vi.fn(),
  sync: vi.fn(), process: vi.fn(), business: vi.fn(), ack: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/ediel/db', () => ({
  getEdielMessageById: async () => io.source,
  createEdielMessageEvent: io.event,
  updateEdielMessageStatus: async (p: {
    status: EdielMessageRow['status'], parsedPayload: EdielMessageRow['parsed_payload'],
    validationReport: EdielMessageRow['validation_report'],
  }) => ({ ...io.source, status: p.status, parsed_payload: p.parsedPayload, validation_report: p.validationReport }),
}))
vi.mock('@/lib/ediel/core/tenantResolver', () => ({
  resolveInboundTenantForMessage: async () => ({
    message: io.source, status: 'tenant_resolved', companyId: io.source.company_id, evidence: { companyId: io.source.company_id },
  }),
}))
vi.mock('@/lib/ediel/ack/technicalSyntaxAuthority', async original => ({
  ...await original<Record<string, unknown>>(), readEdielTechnicalSourceEndpoint: io.endpoint,
}))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalAckMessage: io.ack }))
vi.mock('@/lib/ediel/actorTestingEngine', () => ({ syncActorTestingForMessage: io.sync }))
vi.mock('@/lib/ediel/flows/utiltsDataRequest', () => ({ processInboundUtiltsMessage: io.process }))
vi.mock('@/lib/ediel/flows/inboundBusinessStateMachine', () => ({ applyInboundBusinessStateMachine: io.business }))
vi.mock('@/lib/ediel/orchestrator/edielProcessingPipeline', () => ({ analyzeEdielProcessingPipeline: async () => null }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller', () => ({ runInboundEdielMailEngine: vi.fn() }))

import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'

beforeEach(() => {
  vi.clearAllMocks()
  io.from.mockImplementation(currentUtiltsActorQuery)
  io.rpc.mockImplementation(createUtiltsFinalValidationIo())
  io.endpoint.mockResolvedValue(null)
  io.event.mockResolvedValue(null)
  io.process.mockResolvedValue({ internalReviewRequired: false })
})

// UL4 is an inbound S02. No technical endpoint is available for this test import.
// The actual parser and canonical validation run over both physical transactions.
// Only the ordinary UTILTS handoff is observed, not downstream writes or delivery.
it.each([true, false])('keeps unattached UL4 outside ordinary UTILTS while retaining ordinary test imports (AGT=%s)', async agt => {
  const message = s02PlanningFixture({ company: utiltsOwnerCompany, transactions: s02PlanningPair('clean', true) })
  io.source = qualifyUtiltsFixtureSource(receivedUtiltsOwnerFixture({
    ...message, status: 'received', test_flag: 1, parsed_payload: agt ? { fileEngine: { mode: 'agt' } } : {},
  }))
  const result = await processInboundEdielMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: io.source.id })
  expect(result).toMatchObject({ id: io.source.id, company_id: utiltsOwnerCompany, message_code: 'S02',
    raw_payload: message.raw_payload, validation_report: { syntaxDecision: 'accepted' } })
  expect(io.endpoint).toHaveBeenCalledWith(io.source.id, { actorUserId: UTILTS_FIXTURE_ACTOR, phase: 'prepare' })
  expect(io.sync).not.toHaveBeenCalled()
  expect(io.ack).not.toHaveBeenCalled()
  expect(io.process).toHaveBeenCalledTimes(agt ? 0 : 1)
  expect(io.business).toHaveBeenCalledTimes(agt ? 0 : 1)
  if (agt) {
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
      edielMessageId: io.source.id, eventType: 'manual_note', eventStatus: 'warning',
      payload: expect.objectContaining({ actorTestingGlobalHook: true, phase: 'pre_business_processing',
        reviewRequired: true, authorizesBusinessEffects: false }),
    }))
  } else {
    expect(io.process).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: io.source.id,
    }))
  }
})
