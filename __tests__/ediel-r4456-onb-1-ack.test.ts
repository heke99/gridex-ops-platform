// r4456: NY.53, NY.58
import { afterEach, expect, it, vi } from 'vitest'
import { buildAckDraftForSource } from '@/lib/ediel/ack'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { assertScopedEdielProductionCapability } from '@/lib/ediel/scopedCapabilityReadiness'
import { createIdentityEvaluation } from '@/lib/ediel/tenant/tenantEdielIdentityEvidence'
import type { EdielMessageRow } from '@/lib/ediel/types'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))

const received = '2026-09-30T12:00:00Z'
const end = '2026-09-30T12:01:00Z'
const companies = [
  { company_id: 'supplier-a', actor: '12345', valid_to: end },
  { company_id: 'supplier-b', actor: '54321', valid_to: null },
  { company_id: 'gridex', actor: '21660', valid_to: null },
]

function original({ company_id, actor }: typeof companies[number]) {
  const raw_payload = EdifactEnvelopeCodec.encode({
    environment: 'production', sender: '90001', receiver: '21660', createdAt: new Date(received),
    interchangeReference: 'SOURCEI', acknowledgementRequest: true, applicationReference: '23-DDQ-PRODAT',
    messages: [{ messageReference: 'SOURCEM', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A',
      businessSegments: [
        'BGM+Z03+SOURCEDOC+9+AB', 'DTM+137:202609301300:203', 'DTM+ZZZ:1:805',
        'NAD+FR+90001:160:SVK+++++++SE', `NAD+DO+${actor}:160:SVK+++++++SE`,
        'LIN+1++735123456789012345:::9', 'CCI++Z13', 'CAV+Z22', 'RFF+LI:ORIGINAL-LI',
      ] }],
  })
  return { id: 'source-' + company_id, company_id, environment: 'production', direction: 'inbound',
    message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z03',
    application_reference: '23-DDQ-PRODAT', raw_payload, parsed_payload: {},
    message_received_at: received, created_at: received } as EdielMessageRow
}

afterEach(() => { vi.useRealTimers(); rpc.mockReset() })

it('keeps pre-closure replies with the original actors while the capability gate holds new business', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(end))
  const mandate = { valid_from: '2026-01-01T00:00:00Z', valid_to: companies[0].valid_to }
  expect(createIdentityEvaluation(received, false).active(mandate)).toBe(true)
  expect(createIdentityEvaluation(undefined, false).active(mandate)).toBe(false)
  // Only the operation decision is simulated. No send, queue or remote database.
  rpc.mockImplementation(async (_name, { p_company_id }) => {
    const closed = p_company_id === companies[0].company_id && !createIdentityEvaluation(undefined, false).active(mandate)
    return { data: { allowed: !closed, company_status: closed ? 'closed' : 'active', reason_code: closed ? 'tenant_closed' : null }, error: null }
  })
  for (const company of companies) {
    const sourceMessage = original(company)
    for (const ackFamily of ['APERAK', 'CONTRL'] as const) {
      const draft = buildAckDraftForSource({ sourceMessage, ackFamily, outcome: 'positive' })
      expect(draft.originalMessageId).toBe(sourceMessage.id)
      expect(EdifactEnvelopeCodec.decode(draft.rawPayload)).toMatchObject({ sender: '21660', receiver: '90001' })
      if (ackFamily === 'APERAK') expect(draft.rawPayload).toContain(`NAD+FR+${company.actor}:160:SVK`)
      await expect(assertScopedEdielProductionCapability({ company_id: sourceMessage.company_id,
        environment: 'production', direction: 'outbound', message_family: draft.messageFamily,
        raw_payload: draft.rawPayload } as EdielMessageRow)).resolves.toBeUndefined()
    }
  }
  expect(rpc).not.toHaveBeenCalled()
  await expect(assertScopedEdielProductionCapability({ ...original(companies[0]), direction: 'outbound' }))
    .rejects.toThrow('tenant_operation_blocked:ediel.production.send:tenant_closed')
  expect(rpc).toHaveBeenCalledWith('canonical_tenant_operation_decision',
    { p_company_id: companies[0].company_id, p_operation: 'ediel.production.send' })
})
