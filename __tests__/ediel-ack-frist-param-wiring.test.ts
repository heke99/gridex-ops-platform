// ediel-defect: A-KVITTENSKLOCKOR
// ediel-rule: ACK-FRIST-30MIN
// Kopplingstest: varje ställe som räknar kvittensfristen ska läsa regelregistret,
// vid rätt tidpunkt. param() byts mot en spion: 45 minuter för kalenderdagar före
// 2026-12-31 och 20 minuter därefter (Stockholm). Ett ställe som har 30 hårdkodat,
// eller som läser fristen vid fel tidpunkt, ger fel svar här.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  calls: [] as Array<{ id: string; key: string; at: string }>,
  rpc: vi.fn(),
  lt: [] as Array<[string, string]>,
  ackRows: [] as Array<Record<string, unknown>>,
  registered: [] as Array<Record<string, unknown>>,
  perioder: null as null | Array<{ params: { langd: number; enhet: string } }>,
}))

vi.mock('@/lib/ediel/rules/registry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ediel/rules/registry')>()
  const { stockholmDateForInstant } = await import('@/lib/time/stockholm')
  const param = ((id: string, key: string, at: Date | string) => {
    const iso = at instanceof Date ? at.toISOString() : String(at)
    io.calls.push({ id, key, at: iso })
    if (id === 'ACK-FRIST-30MIN' && key === 'langd') return stockholmDateForInstant(iso) >= '2026-12-31' ? 20 : 45
    return (actual.param as (i: string, k: string, a: Date | string) => unknown)(id, key, at)
  }) as typeof actual.param
  const getRule = ((id: string) => {
    const rule = (actual.getRule as (i: string) => Record<string, unknown>)(id)
    return io.perioder && id === 'ACK-FRIST-30MIN' ? { ...rule, perioder: io.perioder } : rule
  }) as typeof actual.getRule
  return { ...actual, param, getRule }
})

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: io.rpc,
    from: () => {
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'in', 'is', 'not', 'eq', 'order']) chain[method] = () => chain
      chain.lt = (column: string, value: string) => {
        io.lt.push([column, value])
        return chain
      }
      chain.limit = async () => ({ data: io.ackRows, error: null })
      chain.upsert = async () => ({ error: null })
      return chain
    },
  },
}))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: vi.fn(async () => null) }))
vi.mock('@/lib/ediel/actorTestingEngine', () => ({ syncActorTestingForMessage: vi.fn(async () => null) }))
vi.mock('@/lib/ediel/core/kernel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ediel/core/kernel')>()),
  resolveInboundAcceptedVersions: vi.fn(async () => []),
  resolveOutboundMessageVersion: vi.fn(async () => null),
  registerInboundCanonicalMessage: vi.fn(async ({ input }: { input: Record<string, unknown> }) => {
    io.registered.push(input)
    return { id: 'message-1', direction: 'inbound', status: 'received', message_family: input.messageFamily, message_code: input.messageCode,
      message_version: null, created_at: 'x', updated_at: 'x' }
  }),
}))

import { computeCanonicalAckDueAt, computeOutboundAckDueAt } from '@/lib/ediel/core/ackPolicy'
import { buildAckTimerPlan } from '@/lib/ediel/sla/createAckTimers'
import { EDIEL_ACK_DEADLINE_MINUTES, EDIEL_INSTRUCTION_SPECS, edielInstructionAckDeadlineMinutes } from '@/lib/ediel/specRegistry'
import { EDIEL_TECHNICAL_ACK_EXPECTATION_CONSTRAINTS, prepareEdielTechnicalExpectationPlan } from '@/lib/ediel/technicalExpectations'
import { buildAckPolicy } from '@/lib/routes/routeReadiness'
import { createInboundOverdueTasks } from '@/lib/inbound-mail/inboundOverdueMonitor'
import { registerEdielFile } from '@/lib/ediel/fileEngine'
import { edielAckDeadlineShortestMinutes } from '@/lib/ediel/ackDeadline'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'

const ACK = 'ACK-FRIST-30MIN'
const langdAnrop = () => io.calls.filter((call) => call.id === ACK && call.key === 'langd')
const PRODAT =
  "UNA:+.? 'UNB+UNOC:3+7359999000001:14+7359999000002:14+261230:1000+REF1'" +
  "UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03::260+DOC1+9'UNT+3+1'UNZ+1+REF1'"

beforeEach(() => {
  io.calls.length = 0
  io.lt.length = 0
  io.registered.length = 0
  io.ackRows = []
  io.perioder = null
  io.rpc.mockReset()
  io.rpc.mockResolvedValue({ data: true, error: null })
})

describe('kvittensfristen läses ur registret', () => {
  it('specRegistry: katalogens frist läses när den används, vid den tidpunkt som anges', () => {
    const delfor = EDIEL_INSTRUCTION_SPECS.find((spec) => spec.code === 'DELFOR')!
    expect(delfor.ackDeadline).toEqual({ ruleId: ACK })
    expect(edielInstructionAckDeadlineMinutes(delfor, '2026-12-30T12:00:00Z')).toBe(45)
    expect(edielInstructionAckDeadlineMinutes(delfor, '2026-12-31T12:00:00Z')).toBe(20)
    const quotes = EDIEL_INSTRUCTION_SPECS.find((spec) => spec.code === 'QUOTES')!
    expect(edielInstructionAckDeadlineMinutes(quotes, '2026-12-31T12:00:00Z')).toBe(6)
    const prodat = EDIEL_INSTRUCTION_SPECS.filter((spec) => spec.family === 'PRODAT' && spec.ackDeadline !== null)
    expect(prodat.length).toBeGreaterThan(0)
    expect(prodat.every((spec) => edielInstructionAckDeadlineMinutes(spec, '2026-12-30T12:00:00Z') === 45)).toBe(true)
  })

  it('technicalExpectations: konstantens offset räknas deterministiskt vid projektionens referensdag', () => {
    // 2026-10-21 ligger före spionens gräns; klockan läses aldrig.
    expect(EDIEL_TECHNICAL_ACK_EXPECTATION_CONSTRAINTS.offset).toBe(45)
    expect(EDIEL_ACK_DEADLINE_MINUTES).toBe(45)
  })

  it('technicalExpectations: planens offset räknas vid policyns referensdag', () => {
    const message = { direction: 'outbound', message_family: 'PRODAT', message_code: 'Z01' } as EdielMessageRow
    const policy = (referenceDate: string) => ({
      direction: 'outbound', family: 'PRODAT', code: 'Z01', ackRule: { technicalAck: 'CONTRL' },
      guide: { guideRevision: '26-A' }, referenceDate, profileKey: null, sourceTrace: [],
    }) as unknown as CanonicalEdielPolicy
    expect(prepareEdielTechnicalExpectationPlan(message, policy('2026-12-30'))?.offset).toBe(45)
    expect(prepareEdielTechnicalExpectationPlan(message, policy('2026-12-31'))?.offset).toBe(20)
  })

  it('ackPolicy: inkommande och utgående frist räknas vid ankaret', () => {
    expect(computeCanonicalAckDueAt('2026-09-30T12:00:00Z')).toBe('2026-09-30T12:45:00.000Z')
    expect(langdAnrop().at(-1)?.at).toBe('2026-09-30T12:00:00.000Z')
    // Midnatt i Stockholm: 23:59 lokal tid 12-30 ger 45 min, 00:00 lokal tid 12-31 ger 20 min.
    expect(computeOutboundAckDueAt('2026-12-30T22:59:00Z')).toBe('2026-12-30T23:44:00.000Z')
    expect(computeOutboundAckDueAt('2026-12-30T23:00:00Z')).toBe('2026-12-30T23:20:00.000Z')
  })

  it('createAckTimers: CONTRL- och APERAK-klockan', () => {
    const plan = buildAckTimerPlan({ message_received_at: '2026-09-30T12:00:00Z', created_at: '2026-09-30T12:02:00Z' } as EdielMessageRow)
    expect(plan.contrlDueAt).toBe('2026-09-30T12:45:00.000Z')
    expect(plan.aperakDueAt).toBe('2026-09-30T12:45:00.000Z')
    expect(langdAnrop().at(-1)?.at).toBe('2026-09-30T12:00:00.000Z')
  })

  it('routeReadiness: ackPolicy i ruttbeslutet', () => {
    expect(buildAckPolicy({ family: 'PRODAT', code: 'Z01', at: '2026-09-30T12:00:00Z' }).ackDeadlineMinutes).toBe(45)
    expect(buildAckPolicy({ family: 'PRODAT', code: 'Z01', at: '2026-12-31T12:00:00Z' }).ackDeadlineMinutes).toBe(20)
  })

  it('fileEngine.registerEdielFile: ackDueAt är registreringstiden plus fristen', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-30T10:00:00.000Z'))
      await registerEdielFile({ actorUserId: 'user-1', direction: 'inbound', mode: 'production_dry_run', rawPayload: PRODAT })
      vi.setSystemTime(new Date('2026-12-31T10:00:00.000Z'))
      await registerEdielFile({ actorUserId: 'user-1', direction: 'inbound', mode: 'production_dry_run', rawPayload: PRODAT })
    } finally {
      vi.useRealTimers()
    }
    expect(io.registered.map((input) => [input.messageReceivedAt, input.ackDueAt])).toEqual([
      ['2026-12-30T10:00:00.000Z', '2026-12-30T10:45:00.000Z'],
      ['2026-12-31T10:00:00.000Z', '2026-12-31T10:20:00.000Z'],
    ])
  })

  it('inboundOverdueMonitor: fristen räknas vid varje rads sent_at', async () => {
    io.ackRows = [
      { id: 'gammal-period', company_id: 'company-1', sent_at: '2026-12-30T10:00:00Z' }, // 45 min: försenad
      { id: 'ny-period-sen', company_id: 'company-1', sent_at: '2027-01-01T12:30:00Z' }, // 20 min: försenad
      { id: 'ny-period-i-tid', company_id: 'company-1', sent_at: '2027-01-01T12:45:00Z' }, // 20 min: inte än
      { id: 'utan-ankare', company_id: 'company-1', sent_at: null },
    ]
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-01-01T13:00:00.000Z'))
    try {
      await createInboundOverdueTasks()
    } finally {
      vi.useRealTimers()
    }
    const ack = io.rpc.mock.calls
      .map((call) => call[1] as { p_monitor: string; p_request_id: string; p_deadline_minutes: number })
      .filter((args) => args.p_monitor === 'ack_overdue')
      .map((args) => [args.p_request_id, args.p_deadline_minutes])
    expect(ack).toEqual([['gammal-period', 45], ['ny-period-sen', 20]])
    expect(langdAnrop().map((call) => call.at)).toEqual(
      expect.arrayContaining(['2026-12-30T10:00:00.000Z', '2027-01-01T12:30:00.000Z', '2027-01-01T12:45:00.000Z']),
    )
  })

  it('förfiltreringens kortaste frist räknas om till minuter och kastar för okänd enhet', () => {
    expect(edielAckDeadlineShortestMinutes()).toBe(30)
    io.perioder = [{ params: { langd: 1, enhet: 'timmar' } }, { params: { langd: 45, enhet: 'minuter' } }]
    expect(edielAckDeadlineShortestMinutes()).toBe(45)
    io.perioder = [{ params: { langd: 2, enhet: 'timmar' } }, { params: { langd: 150, enhet: 'minuter' } }]
    expect(edielAckDeadlineShortestMinutes()).toBe(120)
    io.perioder = [{ params: { langd: 1, enhet: 'kalenderdagar' } }]
    expect(() => edielAckDeadlineShortestMinutes()).toThrow('ediel_ack_deadline_unit_unsupported:kalenderdagar')
  })
})
