// r4456: 18.3, NY.53, NY.58, NY.68
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), provider: vi.fn(), from: vi.fn(), decision: vi.fn(), transport: vi.fn(), task: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/email/sendEdielEmail', () => ({ sendEdielEmail: async (_input: unknown, hook: { beforeProviderCall: (binding: object) => Promise<void> }) => {
  await hook.beforeProviderCall({ from: 'a@example.invalid', to: 'b@example.invalid' })
  io.provider()
} }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: io.decision }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: async () => ({ ...message }) }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: io.transport }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/ediel/transport/smtpThrottle', () => ({ takeEdielSmtpToken: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => ({ fingerprint: 'route' }) }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: async () => undefined }))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: io.task }))

import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { sendCorrectionFencedEmail } from '@/lib/ediel/sources/correctionOutboundDispatch'
import type { EdielMessageRow } from '@/lib/ediel/types'

const live = { allowed: true, reason_code: 'allowed', production_status: 'live', company_status: 'active', state_version: 41 }
const pause = { ...live, allowed: false, reason_code: 'ediel_production_not_live', production_status: 'paused', state_version: 42 }
const denial = { code: '42501', message: 'ediel_transport_actor_not_authorized' }
const send = () => sendOutboxItem({ actorUserId: 'user', outboxItemId: 'outbox', alreadyClaimed: true, workerId: 'worker', sendAttemptId: 'attempt' })
let message: Record<string, unknown>, row: Record<string, unknown>, lockReason: string | null

beforeEach(() => {
  vi.resetAllMocks()
  lockReason = null
  message = { id: 'message', company_id: 'A', environment: 'production', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03', status: 'queued' }
  row = { id: 'outbox', company_id: 'A', environment: 'production', ediel_message_id: 'message', status: 'sending',
    locked_at: new Date().toISOString(), locked_by: 'worker', current_send_attempt_id: 'attempt' }
  io.decision.mockResolvedValue(live)
  io.task.mockResolvedValue(undefined)
  io.from.mockImplementation((table: string) => {
    const filters = new Map<string, unknown>()
    let patch: Record<string, unknown> | undefined
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.set(key, value); return query },
      limit: async () => {
        expect(table).toBe('ediel_send_locks')
        expect(filters.get('company_id')).toBe('A')
        return { data: lockReason ? [{ environment: 'production', locked: true, locked_reason: lockReason }] : [], error: null }
      },
      update: (payload: Record<string, unknown>) => { patch = payload; return query },
      maybeSingle: async () => {
        expect(table).toBe('ediel_outbox')
        if ([...filters].some(([key, value]) => row[key] !== value)) return { data: null, error: null }
        if (patch) Object.assign(row, patch)
        return { data: { ...row }, error: null }
      },
    }
    return query
  })
})

it('sparar det nya beslutet när produktionen pausas mellan den första prövningen och låset', async () => {
  lockReason = 'service'
  io.decision.mockResolvedValueOnce(live).mockResolvedValueOnce(pause)
  expect(await send()).toMatchObject({ status: 'blocked', error: pause.reason_code })
  expect(io.decision.mock.calls).toEqual(Array(2).fill(['A', 'ediel.production.send']))
  expect(row).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: pause.reason_code,
    company_status_snapshot: 'active', operation_decision_snapshot: pause, locked_by: null, locked_at: null })
  expect(io.transport).not.toHaveBeenCalled()
  expect(io.task).not.toHaveBeenCalled()
})

it.each(['live', 'unreadable', 'prepared'])('låsets fritext får inte ensam ge omkö när beslutet är %s', async decision => {
  lockReason = 'active_ediel_send_lock'
  io.decision.mockResolvedValueOnce(live)
  if (decision === 'unreadable') io.decision.mockRejectedValueOnce(new Error('offline'))
  if (decision === 'prepared') io.decision.mockResolvedValueOnce({ ...pause, production_status: 'prepared' })
  expect(await send()).toMatchObject({ status: 'blocked' })
  expect(row).toMatchObject({ status: 'blocked', locked_by: null })
  expect(row.last_error).not.toBe('active_ediel_send_lock')
  expect(io.task).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'A', taskType: 'ediel_outbox_reconciliation' }))
  expect(io.transport).not.toHaveBeenCalled()
})

it.each([
  ['Z03', denial.message, 'gridex_ediel_transport_attempt_v1'],
  ['Z08', 'outbound_dispatch_actor_unavailable', 'gridex_outbound_dispatch_v1'],
  ['Z03', 'permission denied', 'gridex_ediel_transport_attempt_v1'],
])('%s, 42501 vid förberedelse kräver handläggning trots senare paus (%s)', async (code, reason, rpc) => {
  message.message_code = code
  io.transport.mockImplementation(prepare)
  io.rpc.mockImplementation(async () => {
    io.decision.mockResolvedValue(pause)
    return { data: null, error: { code: '42501', message: reason } }
  })
  expect(await send()).toMatchObject({ status: 'blocked' })
  expect(row).toMatchObject({ status: 'blocked', locked_by: null })
  expect(row.last_error).not.toBe('active_ediel_send_lock')
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith(rpc, { p_input: expect.objectContaining({ action: 'prepare' }) })
  expect(io.provider).not.toHaveBeenCalled()
  expect(io.task).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'A', taskType: 'ediel_outbox_reconciliation',
    metadata: expect.objectContaining({ edielMessageId: 'message', outboxId: 'outbox', sendAttemptId: 'attempt' }) }))
})

function prepare(item: EdielMessageRow) {
  return sendCorrectionFencedEmail({ to: 'b@example.invalid', subject: 'prov' }, {
    message: item, actorUserId: 'user', mimeMode: 'attachment', payload: Buffer.from('prov'), encoding: 'latin1',
    owner: { kind: 'worker', outboxId: 'outbox', sendAttemptId: 'attempt', workerId: 'worker' },
  })
}

it('ett 42501 vid inträde behåller osäkerhet', async () => {
  io.transport.mockImplementation(prepare)
  io.rpc.mockResolvedValueOnce({ data: { proceed: true }, error: null }).mockResolvedValue({ data: null, error: denial })
  expect(await send()).toMatchObject({ status: 'delivery_uncertain' })
  expect(io.rpc.mock.calls.map(call => call[1].p_input.action)).toEqual(['prepare', 'enter', 'observe'])
  expect(row.status).toBe('delivery_uncertain')
  expect(io.provider).not.toHaveBeenCalled()
})

it.each([{ status: 'delivery_uncertain' }, { locked_by: 'another' }, { current_send_attempt_id: 'other' }])(
  'ett sent svar får inte skriva över %j, inte heller i felhanteringen', async change => {
    io.decision.mockImplementationOnce(async () => { Object.assign(row, change); return pause })
    const before = { ...row, ...change }
    await expect(send()).rejects.toThrow('ediel_outbox_claim_lost_before_status_update')
    expect(row).toEqual(before)
    expect(io.transport).not.toHaveBeenCalled()
    expect(io.task).not.toHaveBeenCalled()
  })

it('bevarar ett redan osäkert utfall även vid sen bekräftelse', async () => {
  io.transport.mockImplementation(async () => {
    Object.assign(row, { status: 'delivery_uncertain', locked_by: null, locked_at: null, last_error: 'timeout' })
    const at = new Date().toISOString()
    Object.assign(message, { message_sent_at: at, status: 'sent' })
    return { messageId: '<message@example.invalid>', dispatchObservedAt: at, delivery: 'new_acceptance' }
  })
  expect(await send()).toMatchObject({ status: 'delivery_uncertain', persistenceFailed: true })
  expect(row).toMatchObject({ status: 'delivery_uncertain', last_error: 'timeout' })
})

it('ett gammalt försök får aldrig använda samma arbetares nya anspråk', async () => {
  row.current_send_attempt_id = 'another'
  expect(await send()).toMatchObject({ status: 'blocked', error: 'outbox_item_not_claimed_by_worker' })
  expect(io.decision).not.toHaveBeenCalled()
  expect(io.transport).not.toHaveBeenCalled()
})
