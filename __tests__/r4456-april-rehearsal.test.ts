// r4456: 21.5, J10, J11, V03, V07, VD-02
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertRegistryRulebookAllowsSend } from '@/lib/ediel/rulebook/sendGuards'
import { createProdatRegisterEvidence } from '@/lib/ediel/prodat/prodatRegisterEvidence'
import { head } from './fixtures/prodat-identity'
import { characteristic, input, line, raw } from './fixtures/prodat-register'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { expiredQueuedProdat } from '@/lib/ediel/rulebook/expiredQueuedProdat'
import { reissueEdifactInterchangeReference } from '@/lib/ediel/outbox/interchangeReissue'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport/index.part-2'

vi.mock('server-only', () => ({}))
// Behåll ordinarie kö, transportens jämförelse och ärendefabriken.
// Databas, externa underlag och e-post ersätts med lokala provvärden.
const io = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  provider: vi.fn(),
  sendSmtp: vi.fn(),
  get: vi.fn(),
  task: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/email/sendEdielEmail', () => ({ sendEdielEmail: io.provider }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.get }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: io.sendSmtp }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({
  evaluateEdielRouteContract: async () => ({ fingerprint: 'fixture' }),
}))

import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'

vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', async (orig) => ({
  ...(await orig<object>()),
  resolveCanonicalRulePack: async ({ businessDate }: { businessDate: string }) =>
    pack(businessDate < '2027-04-01' ? '26.A:r3' : '27.A:r1'),
}))
vi.mock('@/lib/ediel/production/sendValidationSources', () => ({
  readFreshEdielSendValidationSources: async () => ({}),
}))
vi.mock('@/lib/ediel/production/brpChangeSource', () => ({ assertBrpChangeSendSource: async () => undefined }))
vi.mock('@/lib/ediel/production/requestedChangeSource', async (orig) => ({
  ...(await orig<object>()),
  assertRequestedChangeSendSource: async () => null,
}))
vi.mock('@/lib/ediel/recovery/reportingContext', () => ({ loadRecoveryReportingValidationContext: async () => null }))
vi.mock('@/lib/ediel/testing/negativeFixtureAuthority', () => ({
  resolveSourceQualifiedNegativeFixtureForMessage: async () => null,
}))
afterEach(() => vi.useRealTimers())
const march = '2027-03-31T21:59:59.999Z',
  april = '2027-03-31T22:00:00Z'

const messageId = '21500000-0000-4000-8000-000000000001'
function pack(version: string) {
  return {
    version,
    originalVersion: version,
    profileKey: 'PRODAT:Z09:F:' + version,
    messageProfileId: 'profile-' + version,
    sourceHash: 'source-' + version,
  }
}

function request(association: string) {
  const payload = raw(
    [
      ...head(),
      line('1', '735123456789012345', undefined, '9'),
      ['DTM', ['157', '202704150000', '203']],
      ...characteristic('Z13', 'E64'),
      ...characteristic('Z04', 'Z03'),
      ['RFF', ['Z05', '99999']],
      ['RFF', ['LI', 'METHOD-CHANGE']],
      ['NAD', 'Z02', ['12345', '160', 'SVK']],
    ],
    'Z09',
  )
    .replace('E2SE6A', association)
    .replace('+S+R+', '+12345:14+54321:14+')
    .replace('260917', '270331')
    .replace('202609171200', '202703311200')
  const wire = input(payload, 'Z09')
  const evidence = createProdatRegisterEvidence({
    code: 'Z09',
    rawSegments: wire.rawSegments,
    una: wire.una,
    facts: { market: 'electricity', meterReadingsSentInUtilts: false },
  })
  return {
    id: messageId,
    communication_route_id: 'route',
    receiver_email: 'b@example.invalid',
    message_family: 'PRODAT',
    message_code: 'Z09',
    message_version: '26A',
    direction: 'outbound',
    environment: 'test',
    status: 'queued',
    created_at: march,
    message_standard: 'edifact',
    application_reference: '23-DDQ-PRODAT',
    company_id: 'company',
    raw_payload: payload,
    mime_type: 'application/EDIFACT',
    parsed_payload: { prodatEngine: { registerEvidence: evidence } },
  } as unknown as EdielMessageRow
}

vi.mock('@/lib/ediel/transport/smtpThrottle', () => ({ takeEdielSmtpToken: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/production/meteringMethodChangeSource', () => ({
  assertMeteringMethodChangeSendSource: async () => ({ kind: 'certification' }),
}))
vi.mock('@/lib/ediel/core/sourceRulePackEvidence', () => ({
  captureEdielSourceRulePackEvidence: async () => pack('26.A:r3'),
}))
describe('raden i utkorgen', () => {
  let row: Record<string, unknown>
  const customerTasks = new Set<string>()
  beforeEach(() => {
    vi.clearAllMocks()
    customerTasks.clear()
    io.sendSmtp.mockImplementation(sendEdielMessageViaSmtp)
    io.rpc.mockResolvedValue({ data: null, error: null })
    io.task.mockResolvedValue({ error: null })
    row = {
      id: 'outbox',
      company_id: 'company',
      environment: 'test',
      ediel_message_id: messageId,
      status: 'sending',
      locked_by: 'worker',
      locked_at: april,
      current_send_attempt_id: 'attempt',
      attempts: 1,
    }
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(april) })
    io.get.mockResolvedValue(request('E2SE6A'))
    io.from.mockImplementation((table: string) => {
      if (table === 'customer_operation_tasks') {
        const q = {
          select: () => q,
          eq: () => q,
          contains: async (_column: string, { sourceId }: { sourceId: string }) => ({
            error: null,
            count: Number(customerTasks.has(sourceId)),
          }),
          insert: async ({ metadata }: { metadata: { sourceId: string } }) => {
            customerTasks.add(metadata.sourceId)
            return { error: null }
          },
        }
        return q
      }
      if (table === 'ediel_manual_review_items') return { upsert: io.task }
      if (table === 'ediel_test_run_messages') {
        const q = { select: () => q, eq: () => q, limit: async () => ({ data: [], error: null }) }
        return q
      }
      if (table === 'ediel_send_locks')
        return { select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }) }
      if (table !== 'ediel_outbox') throw new Error(`undeclared_table:${table}`)
      let patch: Record<string, unknown> | null = null
      const result = () => {
        if (patch) Object.assign(row, patch)
        return { data: structuredClone(row), error: null }
      }
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        update: (value: Record<string, unknown>) => {
          patch = value
          return query
        },
        maybeSingle: async () => result(),
        then: (resolve: (value: ReturnType<typeof result>) => void) => resolve(result()),
      }
      return query
    })
  })
  const send = () =>
    sendOutboxItem({ actorUserId: 'worker', outboxItemId: String(row.id), workerId: 'worker', alreadyClaimed: true })

  const refusal = { status: 'failed', error: 'ediel_send_original_rule_pack_mismatch', messageId: null }
  it('Z09 från mars och omsändningen stoppas före e-post och går till samma ärende', async () => {
    const message = request('E2SE6A')
    io.get.mockResolvedValue(message)
    vi.setSystemTime(new Date(march))
    expect((await assertRegistryRulebookAllowsSend(message))?.rulePackSnapshot?.version).toBe('26.A:r3')
    vi.setSystemTime(new Date(april))
    expect((await assertRegistryRulebookAllowsSend(message))?.rulePackSnapshot?.version).toBe('27.A:r1')
    const original = message.raw_payload!
    for (const [index, wire] of [original, reissueEdifactInterchangeReference(original, 'NEXT')].entries()) {
      Object.assign(row, {
        status: 'sending',
        locked_by: 'worker',
        locked_at: april,
        current_send_attempt_id: 'attempt' + index,
      })
      io.get.mockResolvedValue({ ...message, raw_payload: wire })
      expect(await send()).toEqual(refusal)
      expect(row).toMatchObject({ status: 'failed', last_error: refusal.error, locked_at: null, locked_by: null })
      expect(io.provider).not.toHaveBeenCalled()
      expect(io.task).toHaveBeenNthCalledWith(
        index + 1,
        expect.objectContaining({
          company_id: 'company',
          ediel_message_id: messageId,
          issue_type: 'ediel_prodat_edition_expired',
        }),
        { onConflict: 'ediel_message_id,issue_type', ignoreDuplicates: true },
      )
      expect(io.sendSmtp).toHaveBeenCalledTimes(index + 1)
    }
    expect(message.raw_payload).toBe(original)
  })
  it('lägger bara ett kundärende för samma meddelande även med två utkorgsrader', async () => {
    io.get.mockResolvedValue({ ...request('E2SE6A'), customer_id: 'customer' })
    io.sendSmtp.mockRejectedValue(new Error(refusal.error))
    for (const id of ['first', 'retry']) {
      Object.assign(row, { id, status: 'sending', locked_by: 'worker', locked_at: april, current_send_attempt_id: id })
      expect(await send()).toEqual(refusal)
    }
    expect(customerTasks.size).toBe(1)
    expect(io.provider).not.toHaveBeenCalled()
  })
  it('behåller stoppet när ärendet misslyckas', async () => {
    io.task.mockResolvedValueOnce({ error: { code: 'test' } })
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(await send()).toEqual(refusal)
      expect(io.task).toHaveBeenCalledTimes(1)
      expect(row.status).toBe('failed')
      expect(io.provider).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })
  it('skiljer ett annat bevisfel i aktuell utgåva från utgången utgåva', async () => {
    io.get.mockResolvedValue(request('E2SE7A'))
    expect(await send()).toEqual(refusal)
    expect(io.task).not.toHaveBeenCalled()
    expect(io.provider).not.toHaveBeenCalled()
    const old = request('E2SE6A')
    expect(expiredQueuedProdat(old, new Error('annat'))).toBeNull()
    vi.setSystemTime(new Date(march))
    expect(expiredQueuedProdat(old, new Error(refusal.error))).toBeNull()
    expect(expiredQueuedProdat(request('E2SE7A'), new Error(refusal.error))).toBeNull()
  })
})
