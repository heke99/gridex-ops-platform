// r4456: R5.16
// A received S08 through the whole reception: syntax, technical receipt, canonical decision, UTILTS owner.
// Database transport, tenant routing and the writer of the receipt are modelled.
import { createHash } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { areaMessage, listedArea } from './helpers/omradesserieMeddelande'
import { receivedUtiltsOwnerFixture, utiltsOwnerCompany } from './helpers/utiltsCanonicalOwnerIo'
import { createUtiltsFinalValidationIo, currentUtiltsActorQuery, qualifyUtiltsFixtureSource, UTILTS_FIXTURE_ACTOR } from './helpers/utiltsCurrentOwnerFixture'
import { observationHandoffMessage } from './helpers/utiltsObservationHandoff'

const io = vi.hoisted(() => ({ source: {} as EdielMessageRow, rpc: vi.fn(), from: vi.fn(), event: vi.fn(), ack: vi.fn(), update: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: async () => io.source, createEdielMessageEvent: io.event, listCanonicalAckConflictEvents: async () => [], updateEdielMessageStatus: io.update }))
vi.mock('@/lib/ediel/core/tenantResolver', () => ({ resolveInboundTenantForMessage: async () => ({ message: io.source, status: 'tenant_resolved', companyId: io.source.company_id, evidence: { companyId: io.source.company_id } }) }))
vi.mock('@/lib/ediel/core/actorAuthority', async original => ({ ...await original<Record<string, unknown>>(), assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/ack/technicalSyntaxAuthority', async original => ({ ...await original<Record<string, unknown>>(),
  readEdielTechnicalSourceEndpoint: async () => ({ companyId: io.source.company_id, environment: io.source.environment, sourceHash: createHash('sha256').update(io.source.raw_payload!, 'utf8').digest('hex') }),
  recordEdielTechnicalSyntaxDecision: async () => undefined, captureEdielTechnicalSyntaxAckEvidence: async () => null }))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalAckMessage: io.ack }))
vi.mock('@/lib/ediel/actorTestingEngine', () => ({ syncActorTestingForMessage: vi.fn() }))
vi.mock('@/lib/ediel/orchestrator/edielProcessingPipeline', () => ({ analyzeEdielProcessingPipeline: async () => null }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller', () => ({ runInboundEdielMailEngine: vi.fn() }))
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'

beforeEach(() => {
  vi.clearAllMocks()
  io.from.mockImplementation(currentUtiltsActorQuery)
  io.rpc.mockImplementation(createUtiltsFinalValidationIo())
  io.event.mockResolvedValue(null)
  io.update.mockImplementation(async (p: { status: EdielMessageRow['status']; parsedPayload: EdielMessageRow['parsed_payload']; validationReport: EdielMessageRow['validation_report'] }) =>
    ({ ...io.source, status: p.status, parsed_payload: p.parsedPayload, validation_report: p.validationReport }))
  io.ack.mockImplementation(async ({ ackFamily }: { ackFamily: string }) => ({ id: 'ack-' + ackFamily }))
})

it('S08 får positiv CONTRL, inget affärssvar och ett ärende för en person', async () => {
  const raw = areaMessage('S08', 'S08HELA', [listedArea('S08', 'ONE', 'S419')], { app: '23-DDK-S08-S' })
  io.source = qualifyUtiltsFixtureSource(receivedUtiltsOwnerFixture({ ...observationHandoffMessage('2026-11-07', utiltsOwnerCompany), status: 'received', message_code: 'S08', application_reference: '23-DDK-S08-S',
    message_received_at: '2026-11-07T15:10:00Z', environment: 'test', test_flag: 1, validation_report: {}, parsed_payload: {}, customer_id: null, site_id: null, metering_point_id: null, grid_owner_id: null,
    sender_ediel_id: '91100', receiver_ediel_id: '21660', raw_payload: raw } as EdielMessageRow))
  await processInboundEdielMessage({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: io.source.id })
  expect(io.ack.mock.calls.map(([call]) => [call.ackFamily, call.outcome])).toEqual([['CONTRL', 'positive']])
  expect(io.event.mock.calls.map(([event]) => event).filter(event => event.payload?.reason === 'S08_RETIRED')).toMatchObject([
    { edielMessageId: io.source.id, eventCompanyId: utiltsOwnerCompany, eventStatus: 'warning', message: expect.stringContaining('S08 används inte längre.') }])
  expect(io.rpc.mock.calls.some(([name]) => name === 'gridex_persist_utilts_consumption_v1')).toBe(false)
})
