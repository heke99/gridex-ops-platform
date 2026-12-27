import { expect, it, vi } from 'vitest'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { requeueEdielOutboundWithNewInterchange } from '@/lib/ediel/outbox/requeueOutbound'

const m = vi.hoisted(() => ({ send: vi.fn(), from: vi.fn(), rpc: vi.fn(), get: vi.fn(), project: vi.fn(), witness: vi.fn() }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: m.send }))
vi.mock('@/lib/ediel/transport/smtpThrottle', () => ({ takeEdielSmtpToken: vi.fn().mockResolvedValue({ allowed: true }) }))
vi.mock('@/lib/ediel/core/outboundOwnerWitness', () => ({ prepareEdielOutboundOwnerWitness: m.witness }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: m.get }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: m.from, rpc: m.rpc } }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: vi.fn().mockResolvedValue({ ok: true }) }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: m.project }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: vi.fn().mockResolvedValue({ allowed: true }) }))

// Synthetic reference fragments exercise reissue, not the complete business profile.
const profiles = [
  { family: 'PRODAT', code: 'Z01', version: '97A:UN:E2SE6A', tail: "UNT+3+MSG'" },
  { family: 'UTILTS', code: 'E66', version: '02B:UN:E5SE5A', tail: "IDE+24+OBJ'UNT+4+MSG'" },
]
it.each(profiles.flatMap(profile => ['CONN', 'DATA'].map(command => ({ ...profile, command }))))(
  'R16 $family $code timeout at $command holds the original, a stale worker cannot replay and manual renewal requires fresh references',
  async ({ family, code, version, tail, command }) => {
  vi.clearAllMocks()
  const uuid = (n: number) => '12345678-1234-4123-8123-00000000000' + n
  const companyId = uuid(1), outboxId = uuid(2), actorUserId = uuid(3)
  const raw = `UNB+UNOC:3+54321:14+91101:14+261208:1200+ORIG++23-DDQ-${family}'UNH+MSG+${family}:D:${version}'BGM+${code}+DOC+9'${tail}UNZ+1+ORIG'`
  const message = { id: uuid(4), company_id: companyId, environment: 'test', direction: 'outbound', status: 'prepared',
    message_family: family, message_code: code, raw_payload: raw, interchange_reference: 'ORIG',
    canonical_rule_pack_id: uuid(5), rule_profile_version_id: uuid(6), rule_profile_key: code, rule_profile_version: 'test',
    rule_pack_checksum: 'a'.repeat(64), rule_pack_snapshot: { synthetic: true }, related_message_id: null }
  const row = { id: outboxId, company_id: companyId, environment: 'test', ediel_message_id: message.id, status: 'sending',
    locked_by: 'worker1', locked_at: new Date().toISOString(), current_send_attempt_id: uuid(7) }
  const writes: unknown[] = []
  m.get.mockResolvedValue(message)
  m.from.mockImplementation((table: string) => {
    if (table === 'ediel_send_locks') return { select() { return this }, eq() { return this }, limit: async () => ({ data: [], error: null }) }
    if (!['ediel_outbox','ediel_messages'].includes(table)) throw Error('unexpected relation ' + table)
    const source: Record<string, unknown> = table === 'ediel_outbox' ? row : message
    const filters = new Map<string, unknown>()
    let patch: Record<string, unknown> | undefined
    return {
      select() { return this },
      eq(key: string, value: unknown) { filters.set(key, value); return this },
      update(values: Record<string, unknown>) { patch = values; return this },
      async maybeSingle() {
        if ([...filters].some(([key, value]) => source[key] !== value)) return { data: null, error: null }
        if (patch) {
          expect(table).toBe('ediel_outbox')
          expect(filters.get('current_send_attempt_id')).toBe(uuid(7))
          writes.push(patch)
          Object.assign(source, patch)
        }
        return { data: { ...source }, error: null }
      },
    }
  })
  m.send.mockRejectedValue(Object.assign(new Error('synthetic timeout'), { command, code: 'ETIMEDOUT' }))
  const attempt = { actorUserId, outboxItemId: outboxId, alreadyClaimed: true, workerId: 'worker1', sendAttemptId: uuid(7) }
  expect(await sendOutboxItem(attempt)).toMatchObject({ status: 'delivery_uncertain', messageId: null })
  expect(row).toMatchObject({ status: 'delivery_uncertain', locked_at: null, locked_by: null })
  for (const workerId of ['worker1', 'worker2']) {
    expect(await sendOutboxItem({ ...attempt, workerId })).toMatchObject({ status: 'blocked', error: 'outbox_item_not_claimed_by_worker' })
  }
  const manual = { actorUserId, companyId, outboxId, reason: 'synthetic review' }
  m.rpc.mockResolvedValue({ data: { state: 'not_applicable' }, error: null })
  await expect(requeueEdielOutboundWithNewInterchange(manual, () => 'ORIG')).rejects.toThrow('ediel_interchange_reference_invalid')
  expect(m.rpc.mock.calls.map(call => call[0])).toEqual(['ediel_requeue_bound_outbound_v1'])
  m.rpc.mockReset()
  expect(m.witness).not.toHaveBeenCalled()
  m.witness.mockResolvedValue({ witnessId: uuid(8) })
  m.rpc.mockResolvedValueOnce({ data: { state: 'not_applicable' }, error: null }).mockResolvedValue({ data: null, error: { message: 'synthetic_stop_at_db_boundary' } })
  let sequence = 0
  await expect(requeueEdielOutboundWithNewInterchange(manual, () => 'NEW' + ++sequence)).rejects.toThrow('synthetic_stop_at_db_boundary')
  expect(m.rpc.mock.calls.map(call => call[0])).toEqual(['ediel_requeue_bound_outbound_v1', 'ediel_requeue_outbound_new_interchange_v1'])
  expect(m.rpc).toHaveBeenLastCalledWith('ediel_requeue_outbound_new_interchange_v1', expect.objectContaining({
    p_company_id: companyId, p_actor_user_id: actorUserId, p_outbox_id: outboxId, p_owner_witness_id: uuid(8),
    p_new_interchange_reference: 'NEW1', p_new_raw_payload: raw.replaceAll('ORIG','NEW1').replaceAll('MSG','NEW2').replaceAll('DOC','NEW3').replaceAll('OBJ','NEW4'),
  }))
  expect(message.raw_payload).toBe(raw)
  expect(writes).toEqual([
    expect.objectContaining({ route_contract_snapshot: expect.any(Object) }),
    expect.objectContaining({ status: 'delivery_uncertain', locked_at: null, locked_by: null }),
  ])
  expect(writes[0]).not.toHaveProperty('status')
  expect(m.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    message_family: family, message_code: code, raw_payload: raw,
  }), expect.objectContaining({ actorUserId }))
  expect(m.project).not.toHaveBeenCalled()
})
