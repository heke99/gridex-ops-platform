// r4456: SIM-65. Värdena i en E66 bedöms i omgångar, inte med ett anrop per kvart.
import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { evaluateGatesTogether } from '@/lib/inbound-mail/e66GateBatch'
import { readyNextDurableE66 } from '@/lib/inbound-mail/readyDurableE66'

const io = vi.hoisted(() => ({ rpc: vi.fn(), evaluate: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/inbound-mail/finishReplacedE66', () => ({ finishReplacedE66: vi.fn() }))
vi.mock('@/lib/billing/sourceBasis', () => ({ loadQualifiedBillingValues: async () => new Map() }))
vi.mock('@/lib/billing/meterValueBillingMatcher', () => ({ updateMeterValueBillingReadiness: io.evaluate }))

const scope = { companyId: randomUUID(), mailboxId: randomUUID(), actorUserId: randomUUID(), environment: 'test' as const }
const sourceId = randomUUID(), lease = randomUUID(), point = randomUUID()
let meters: string[], normalized: string[], periods: string[], saved: string[], refused: number | null, sealed: boolean

type Gate = { source_message_id: string; supply_period_id: string; nr: number }
beforeEach(() => {
  meters = Array.from({ length: 150 }, () => randomUUID())
  normalized = meters.map(() => randomUUID())
  periods = meters.map(() => 'period-1')
  saved = []
  refused = null
  sealed = false
  io.evaluate.mockReset().mockImplementation(async ({ meterValue, commitBillingGate }) => {
    const nr = meters.indexOf(meterValue.id)
    // Värdena blir klara i oordning.
    await new Promise(resolve => setTimeout(resolve, (nr * 7) % 5))
    await commitBillingGate({
      p_company_id: scope.companyId, p_metering_value_id: meters[nr], p_normalized_value_id: normalized[nr],
      p_gate: { source_message_id: sourceId, supply_period_id: periods[nr], nr },
    })
    return 'billable'
  })
  const save = (next: number, rows: Array<{ id: string; gate: Gate }>) => {
    if (next !== saved.length) return { data: null, error: { message: 'e66_readiness_unavailable' } }
    if (rows.some(row => row.gate.nr === refused)) return { data: null, error: { message: 'hinder' } }
    rows.forEach((row, i) => expect(row.id).toBe(meters[next + i]))
    saved.push(...rows.map(row => row.id))
    return { data: { nextOrdinal: saved.length }, error: null }
  }
  io.rpc.mockReset().mockImplementation(async (name: string, args: Record<string, never>) => {
    switch (name) {
      case 'gridex_claim_e66_readiness_v1':
        return { data: { kind: 'claimed', phase: 'readiness', sourceId, leaseToken: lease, leaseUntil: new Date(Date.now() + 60_000).toISOString(), replaced: false, nextOrdinal: saved.length }, error: null }
      case 'gridex_read_e66_readiness_batch_v1':
        return { data: { sourceId, observationCount: meters.length, nextOrdinal: saved.length, values: meters.slice(saved.length, saved.length + args.p_limit).map((id, i) => ({
          ordinal: saved.length + i, normalizedId: normalized[saved.length + i],
          meter: { id, company_id: scope.companyId, metering_point_id: point, period_start: 'a', period_end: 'b', source_ediel_message_id: sourceId },
        })) }, error: null }
      case 'gridex_commit_e66_readiness_v1': return save(args.p_next, [{ id: args.p_metering_id, gate: args.p_gate }])
      case 'gridex_commit_e66_readiness_batch_v1': {
        const rows = args.p_values as Array<{ meteringId: string; gate: Gate }>
        expect(new Set(rows.map(row => row.gate.supply_period_id)).size).toBe(1)
        return save(args.p_next, rows.map(row => ({ id: row.meteringId, gate: row.gate })))
      }
      case 'gridex_seal_e66_with_request_handoff_v1': sealed = true; return { data: { state: 'complete', observationCount: meters.length }, error: null }
      case 'gridex_yield_e66_readiness_v1': return { data: true, error: null }
      default: throw new Error(name)
    }
  })
})
const calls = (name: string) => io.rpc.mock.calls.filter(call => call[0] === name).length

it('sparar 150 värden i ett fåtal anrop och i rätt ordning', async () => {
  let state = ''
  for (let turn = 0; turn < 20 && state !== 'sealed'; turn += 1) state = (await readyNextDurableE66(scope, { maxValues: 16, budgetMs: 12_000 })).state
  expect([saved, sealed]).toEqual([meters, true])
  expect(calls('gridex_commit_e66_readiness_v1') + calls('gridex_commit_e66_readiness_batch_v1')).toBeLessThanOrEqual(10)
})

it('blir klar med filen i samma tur när tiden räcker', async () => {
  expect(await readyNextDurableE66(scope, { maxValues: 1024, budgetMs: 12_000 })).toMatchObject({ state: 'sealed', nextOrdinal: 150 })
  expect(calls('gridex_claim_e66_readiness_v1')).toBe(1)
  expect(calls('gridex_commit_e66_readiness_batch_v1')).toBe(3)
})

it('ett värde med hinder stoppar sig själv och de efter, aldrig de före', async () => {
  refused = 20
  await expect(readyNextDurableE66(scope, { maxValues: 1024, budgetMs: 12_000 })).rejects.toThrow('hinder')
  expect(saved).toEqual(meters.slice(0, 20))
  expect(sealed).toBe(false)
})

it('byter leveransperiod mellan omgångarna', async () => {
  periods = meters.map((_, nr) => nr < 10 ? 'period-1' : 'period-2')
  expect((await readyNextDurableE66(scope, { maxValues: 1024, budgetMs: 12_000 })).state).toBe('sealed')
  expect(saved).toEqual(meters)
})

it('ett värde som inte går att bedöma lämnar resten osparat och svaret säger varför', async () => {
  const evaluate = io.evaluate.getMockImplementation()!
  io.evaluate.mockImplementation(async input => {
    if (input.meterValue.id === meters[3]) throw new Error('saknas')
    return evaluate(input)
  })
  await expect(readyNextDurableE66(scope, { maxValues: 1024, budgetMs: 12_000 })).rejects.toThrow('saknas')
  expect(saved).toEqual(meters.slice(0, 3))
})

it('ett nekat värde bedöms om, får sitt eget svar och går vidare ensamt', async () => {
  const groups: number[][] = [], order: string[] = []
  let alone = 0
  const result = await evaluateGatesTogether([0, 1, 2, 3], async (nr, commit: (command: string) => Promise<unknown>) => {
    let receipt: unknown
    try { receipt = await commit('godkänd') } catch { receipt = await commit('stoppad') }
    expect(alone += 1).toBe(1)
    await new Promise(resolve => setTimeout(resolve, 2))
    order.push(`${nr}`)
    alone -= 1
    return receipt
  }, async decisions => {
    groups.push(decisions.map(decision => decision.index))
    for (const { index, command, done, refused } of decisions) {
      if (command === 'godkänd' && index % 2) refused(new Error('hinder'))
      else done(`${command} ${index}`)
    }
  })
  expect(groups).toEqual([[0, 1, 2, 3], [1, 3]])
  expect(result).toEqual(['godkänd 0', 'stoppad 1', 'godkänd 2', 'stoppad 3'])
  expect(order).toEqual(['0', '2', '1', '3'])
})

it('startar inga nya värden när tiden är slut men sparar de påbörjade tillsammans', async () => {
  let now = 0
  const sent: number[] = []
  const saved = await evaluateGatesTogether([0, 1, 2, 3, 4], async (nr, commit: (command: number) => Promise<unknown>) => {
    now += 10
    return commit(nr)
  }, async decisions => {
    sent.push(decisions.length)
    for (const { command, done } of decisions) done(command)
  }, () => now >= 30)
  expect([saved, sent]).toEqual([[0, 1, 2], [3]])
})

it('tiden prövas också medan värdena läser: högst en omgång på åtta blir klar efter gränsen', async () => {
  const sent: number[] = []
  let now = 0, started = 0, reading = 0, most = 0
  const saved = await evaluateGatesTogether(Array.from({ length: 32 }, (_, nr) => nr), async (nr, commit: (command: number) => Promise<unknown>) => {
    started += 1
    most = Math.max(most, reading += 1)
    // Klockan går bara medan värdet väntar på sina svar, som i drift.
    await new Promise(resolve => setTimeout(resolve, 1))
    now += 1
    reading -= 1
    return commit(nr)
  }, async decisions => {
    sent.push(decisions.length)
    for (const { command, done } of decisions) done(command)
  }, () => now >= 10)
  expect([started, sent, most]).toEqual([16, [16], 8])
  expect(saved).toEqual(Array.from({ length: 16 }, (_, nr) => nr))
})

it('räcker tiden sparas hela gruppen fortfarande i ett anrop, även när ett värde faller tidigt', async () => {
  const sent: number[] = []
  const all = (fails: number | null) => evaluateGatesTogether(Array.from({ length: 32 }, (_, nr) => nr), async (nr, commit: (command: number) => Promise<unknown>) => {
    await new Promise(resolve => setTimeout(resolve, nr % 3))
    if (nr === fails) throw new Error('saknas')
    return commit(nr)
  }, async decisions => {
    sent.push(decisions.length)
    for (const { command, done } of decisions) done(command)
  })
  expect(await all(null)).toHaveLength(32)
  await expect(all(2)).rejects.toThrow('saknas')
  expect(sent).toEqual([32, 31])
})

it('en ensam serie slutar också vid tidsgränsen och fortsätter där den var', async () => {
  const evaluate = io.evaluate.getMockImplementation()!
  let late = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => late)
  try {
    io.evaluate.mockImplementation(async input => { const status = evaluate(input); await new Promise(resolve => setTimeout(resolve, 1)); late += 1_000; return status })
    expect(await readyNextDurableE66(scope, { maxValues: 1024, budgetMs: 5_000 })).toMatchObject({ state: 'progress', nextOrdinal: 8 })
    expect(saved).toEqual(meters.slice(0, 8))
    late = 0
    io.evaluate.mockImplementation(evaluate)
    expect(await readyNextDurableE66(scope, { maxValues: 1024, budgetMs: 12_000 })).toMatchObject({ state: 'sealed', nextOrdinal: 150 })
  } finally { clock.mockRestore() }
})
