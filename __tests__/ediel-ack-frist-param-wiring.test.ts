// ediel-defect: A-KVITTENSKLOCKOR
// ediel-rule: ACK-FRIST-30MIN
// Kopplingstest: varje ställe som räknar kvittensfristen ska läsa regelregistret.
// param() byts mot en spion som ger 45 minuter för ACK-FRIST-30MIN; ett ställe som
// fortfarande har 30 hårdkodat ger fel svar här.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  calls: [] as Array<{ id: string; key: string; at: string }>,
  rpc: vi.fn(),
  lt: [] as Array<[string, string]>,
}))

vi.mock('@/lib/ediel/rules/registry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ediel/rules/registry')>()
  const param = ((id: string, key: string, at: Date | string) => {
    io.calls.push({ id, key, at: at instanceof Date ? at.toISOString() : String(at) })
    if (id === 'ACK-FRIST-30MIN' && key === 'langd') return 45
    return (actual.param as (i: string, k: string, a: Date | string) => unknown)(id, key, at)
  }) as typeof actual.param
  return { ...actual, param }
})

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: io.rpc,
    from: () => {
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'in', 'is', 'not', 'eq']) chain[method] = () => chain
      chain.lt = (column: string, value: string) => {
        io.lt.push([column, value])
        return chain
      }
      chain.limit = async () => ({ data: [{ id: 'request-1', company_id: 'company-1' }], error: null })
      chain.upsert = async () => ({ error: null })
      return chain
    },
  },
}))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: vi.fn() }))

import { computeCanonicalAckDueAt, computeOutboundAckDueAt } from '@/lib/ediel/core/ackPolicy'
import { buildAckTimerPlan } from '@/lib/ediel/sla/createAckTimers'
import { EDIEL_ACK_DEADLINE_MINUTES, EDIEL_INSTRUCTION_SPECS } from '@/lib/ediel/specRegistry'
import { EDIEL_TECHNICAL_ACK_EXPECTATION_CONSTRAINTS, prepareEdielTechnicalExpectationPlan } from '@/lib/ediel/technicalExpectations'
import { buildAckPolicy } from '@/lib/routes/routeReadiness'
import { createInboundOverdueTasks } from '@/lib/inbound-mail/inboundOverdueMonitor'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'

const ACK = 'ACK-FRIST-30MIN'
const langdAnrop = () => io.calls.filter((call) => call.id === ACK && call.key === 'langd')

beforeEach(() => {
  io.calls.length = 0
  io.lt.length = 0
  io.rpc.mockReset()
  io.rpc.mockResolvedValue({ data: true, error: null })
})

describe('kvittensfristen läses ur registret', () => {
  it('specRegistry: konstanten och katalograderna', () => {
    expect(EDIEL_ACK_DEADLINE_MINUTES).toBe(45)
    const delfor = EDIEL_INSTRUCTION_SPECS.find((spec) => spec.code === 'DELFOR')
    expect(delfor?.ackDeadlineMinutes).toBe(45)
    const prodatMedKvittens = EDIEL_INSTRUCTION_SPECS.filter((spec) => spec.family === 'PRODAT' && spec.ackDeadlineMinutes !== null)
    expect(prodatMedKvittens.length).toBeGreaterThan(0)
    expect(prodatMedKvittens.every((spec) => spec.ackDeadlineMinutes === 45)).toBe(true)
  })

  it('ackPolicy: inkommande och utgående frist räknas vid ankaret', () => {
    expect(computeCanonicalAckDueAt('2026-09-30T12:00:00Z')).toBe('2026-09-30T12:45:00.000Z')
    expect(langdAnrop().at(-1)?.at).toBe('2026-09-30T12:00:00.000Z')
    expect(computeOutboundAckDueAt('2026-12-31T22:59:00Z')).toBe('2026-12-31T23:44:00.000Z')
  })

  it('createAckTimers: CONTRL- och APERAK-klockan', () => {
    const plan = buildAckTimerPlan({ message_received_at: '2026-09-30T12:00:00Z', created_at: '2026-09-30T12:02:00Z' } as EdielMessageRow)
    expect(plan.contrlDueAt).toBe('2026-09-30T12:45:00.000Z')
    expect(plan.aperakDueAt).toBe('2026-09-30T12:45:00.000Z')
    expect(langdAnrop().at(-1)?.at).toBe('2026-09-30T12:00:00.000Z')
  })

  it('technicalExpectations: avsändarbevakningens offset', () => {
    expect(EDIEL_TECHNICAL_ACK_EXPECTATION_CONSTRAINTS.offset).toBe(45)
    const message = { direction: 'outbound', message_family: 'PRODAT', message_code: 'Z01' } as EdielMessageRow
    const policy = {
      direction: 'outbound', family: 'PRODAT', code: 'Z01', ackRule: { technicalAck: 'CONTRL' },
      guide: { guideRevision: '26-A' }, referenceDate: '2026-12-31', profileKey: null, sourceTrace: [],
    } as unknown as CanonicalEdielPolicy
    io.calls.length = 0
    expect(prepareEdielTechnicalExpectationPlan(message, policy)?.offset).toBe(45)
    expect(langdAnrop().at(-1)?.at).toBe('2026-12-31T12:00:00Z')
  })

  it('routeReadiness: ackPolicy i ruttbeslutet', () => {
    expect(buildAckPolicy({ family: 'PRODAT', code: 'Z01', at: '2026-09-30T12:00:00Z' }).ackDeadlineMinutes).toBe(45)
  })

  it('inboundOverdueMonitor: brytpunkten och uppgiftens frist', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-30T13:00:00.000Z'))
    try {
      await createInboundOverdueTasks()
    } finally {
      vi.useRealTimers()
    }
    expect(io.lt[0]).toEqual(['sent_at', '2026-09-30T12:15:00.000Z'])
    const ack = io.rpc.mock.calls.find((call) => (call[1] as { p_monitor: string }).p_monitor === 'ack_overdue')
    expect((ack?.[1] as { p_deadline_minutes: number }).p_deadline_minutes).toBe(45)
  })
})
