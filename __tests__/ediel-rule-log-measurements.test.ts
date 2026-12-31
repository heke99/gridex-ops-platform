// Mätning av regler i läget logg per bolag (lib/ediel/measurement/loggMatning.ts):
// aggregering, tenant-isolering i läsningen och att läget logg aldrig ändrar
// kvittens eller affärseffekt, inte heller när sparandet fallerar.
import { describe, expect, it, vi } from 'vitest'
import {
  aggregateEdielRuleLog, edielRuleLogRows, readEdielRuleLogSummary, recordEdielRuleLogMeasurements, recordRuntimeRuleLog,
  type EdielRuleLogStoredRow,
} from '@/lib/ediel/measurement/loggMatning'
import type { tenantDb } from '@/lib/supabase/tenantDb'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { energyHandoffMessage } from './helpers/utiltsObservationHandoff'

const X = '00000000-0000-4000-8000-000000000001'
const Y = '00000000-0000-4000-8000-000000000002'
const row = (company: string, message: string, rule: string, outcome: 'would_reject' | 'passed', error_code = '', counterparty: string | null = 'A', measured_at = '2026-12-10T00:00:00Z'): EdielRuleLogStoredRow =>
  ({ company_id: company, ediel_message_id: message, rule_id: rule, counterparty, outcome, error_code, measured_at })

/** Minnesdatabas med samma bolagsfilter som tenantDb: select filtrerar, upsert stämplar company_id. */
function fakeTenantDb(stored: Record<string, unknown>[], opts: { failUpsert?: boolean } = {}) {
  const calls: { companyId: string; unscoped: boolean }[] = []
  const chain = (rows: Record<string, unknown>[]) => ({
    gte: (c: string, v: string) => ({ order: () => ({ order: () => ({ range: async (from: number, to: number) => ({ data: rows.filter(r => String(r[c]) >= v).slice(from, Math.min(to + 1, from + 1000)), error: null }) }) }) }),
  })
  const db = ((companyId: string) => ({
    companyId,
    from: () => ({
      select: () => { calls.push({ companyId, unscoped: false }); return chain(stored.filter(r => r.company_id === companyId)) },
    }),
    unscoped: () => ({ from: () => ({ select: () => { calls.push({ companyId, unscoped: true }); return chain(stored) } }) }),
  })) as unknown as typeof tenantDb
  const write = async (companyId: string, values: readonly Record<string, unknown>[]) => {
    if (opts.failUpsert) throw new Error('db down')
    for (const v of values) stored.push({ ...v, company_id: companyId })
    return { error: null }
  }
  return { db, calls, write }
}

describe('raderna per meddelande', () => {
  it('ger skulle avvisa per felkod och godkänt för bedömda regler utan fel, utan payload', () => {
    const rows = edielRuleLogRows({
      message: { id: 'm1', company_id: X, message_code: 'E66', sender_ediel_id: '7359992890047' },
      bedomda: ['UTILTS-MOTT-202-KOD', 'UTILTS-MOTT-206-SVENSK-OFFSET'],
      underkanda: [{ ruleId: 'UTILTS-MOTT-206-SVENSK-OFFSET', vidFel: 'ERC 42' }, { ruleId: 'UTILTS-MOTT-206-SVENSK-OFFSET', vidFel: 'ERC 42' }],
      measuredAt: '2026-12-10T00:00:00Z',
    })
    expect(rows).toEqual([
      { ediel_message_id: 'm1', counterparty: '7359992890047', message_code: 'E66', measured_at: '2026-12-10T00:00:00Z', rule_id: 'UTILTS-MOTT-206-SVENSK-OFFSET', outcome: 'would_reject', error_code: 'ERC 42' },
      { ediel_message_id: 'm1', counterparty: '7359992890047', message_code: 'E66', measured_at: '2026-12-10T00:00:00Z', rule_id: 'UTILTS-MOTT-202-KOD', outcome: 'passed', error_code: '' },
    ])
  })
})

describe('aggregering per regel', () => {
  it('räknar bedömda och skulle avvisa per meddelande, fördelar per motpart och felkod och sorterar på andel', () => {
    const s = aggregateEdielRuleLog([
      row(X, 'm1', 'R-A', 'would_reject', 'ERC 42', 'A', '2026-12-01T00:00:00Z'),
      row(X, 'm1', 'R-A', 'would_reject', 'ERC 47', 'A', '2026-12-01T00:00:00Z'),
      row(X, 'm2', 'R-A', 'would_reject', 'ERC 42', 'B', '2026-12-03T00:00:00Z'),
      row(X, 'm3', 'R-A', 'passed'), row(X, 'm4', 'R-A', 'passed'),
      row(X, 'm1', 'R-B', 'would_reject', 'ERC 42', null, '2026-12-02T00:00:00Z'),
      row(X, 'm2', 'R-B', 'passed'),
      row(X, 'm1', 'R-C', 'passed'),
    ])
    expect(s.map(r => [r.ruleId, r.assessed, r.wouldReject, r.rejectShare])).toEqual([['R-A', 4, 2, 0.5], ['R-B', 2, 1, 0.5], ['R-C', 1, 0, 0]])
    const a = s.find(r => r.ruleId === 'R-A')!
    expect(a.byCounterparty).toEqual([{ counterparty: 'A', wouldReject: 1 }, { counterparty: 'B', wouldReject: 1 }])
    expect(a.byErrorCode).toEqual([{ errorCode: 'ERC 42', wouldReject: 2 }, { errorCode: 'ERC 47', wouldReject: 1 }])
    expect(a.latestMessageIds).toEqual(['m2', 'm1'])
    expect(s.find(r => r.ruleId === 'R-B')!.byCounterparty).toEqual([{ counterparty: 'okänd', wouldReject: 1 }])
  })
})

describe('tenant-isolering i läsningen', () => {
  const stored = [row(X, 'mx', 'R-A', 'would_reject', 'ERC 42'), row(Y, 'my', 'R-A', 'passed'), row(Y, 'my2', 'R-Y', 'would_reject', 'ERC 1')]
  const now = new Date('2026-12-11T00:00:00Z')
  it('X ser inte Y', async () => {
    const { db, calls } = fakeTenantDb(stored)
    const { summaries } = await readEdielRuleLogSummary({ companyId: X, periodDays: 7, now }, db)
    expect(summaries.map(s => [s.ruleId, s.assessed, s.latestMessageIds])).toEqual([['R-A', 1, ['mx']]])
    expect(calls).toEqual([{ companyId: X, unscoped: false }])
  })
  it('bara uttrycklig plattformsadmin läser alla bolag', async () => {
    const { db, calls } = fakeTenantDb(stored)
    const { summaries } = await readEdielRuleLogSummary({ companyId: X, periodDays: 28, now, allCompanies: { isPlatformAdmin: true } }, db)
    expect(summaries.map(s => [s.ruleId, s.assessed])).toEqual([['R-Y', 1], ['R-A', 2]])
    expect(calls).toEqual([{ companyId: X, unscoped: true }])
  })
  it('avvisar andra perioder än 7, 14 och 28 dagar', async () => {
    await expect(readEdielRuleLogSummary({ companyId: X, periodDays: 30 as 28, now }, fakeTenantDb(stored).db)).rejects.toThrow('ediel_rule_log_period_invalid')
  })
  it('sparar i meddelandets bolag och hoppar över meddelanden utan bolag', async () => {
    const saved: Record<string, unknown>[] = []
    const { write } = fakeTenantDb(saved)
    const message = { id: 'm1', company_id: Y, message_code: 'E66', sender_ediel_id: 'S' }
    expect(await recordEdielRuleLogMeasurements({ message, bedomda: ['R-A'], underkanda: [], measuredAt: '2026-12-10T00:00:00Z' }, write)).toEqual({ status: 'recorded', rows: 1 })
    expect(saved.map(r => r.company_id)).toEqual([Y])
    expect(await recordEdielRuleLogMeasurements({ message: { ...message, company_id: null }, bedomda: ['R-A'], underkanda: [] }, write)).toEqual({ status: 'skipped', rows: 0 })
  })
})

describe('läget logg ändrar aldrig kvittens eller affärseffekt', () => {
  // Fixturen har +0200 från svensk avsändare; UTILTS-MOTT-206-SVENSK-OFFSET är i läget logg.
  const loggFel = energyHandoffMessage()
  const utan = energyHandoffMessage()
  utan.raw_payload = utan.raw_payload!.replace('DTM+735:?+0200:406', 'DTM+735:?+0100:406')

  it('ett underkänt logg-utfall mäts men kvittensplan, dispositioner och fel är desamma', () => {
    const med = runUtiltsRuntimeForMessage(loggFel)
    const bas = runUtiltsRuntimeForMessage(utan)
    expect((med.regelMatning ?? []).map(m => m.ruleId)).toContain('UTILTS-MOTT-206-SVENSK-OFFSET')
    expect(med.regelBedomda).toContain('UTILTS-MOTT-206-SVENSK-OFFSET')
    expect(med.ackPlan).toEqual(bas.ackPlan)
    expect(med.transactionDispositions).toEqual(bas.transactionDispositions)
    expect(med.validation.issues.filter(i => i.severity === 'error')).toEqual([])
  })

  it('ett fel vid sparandet kastar inte och lämnar runtime orörd', async () => {
    const runtime = runUtiltsRuntimeForMessage(loggFel)
    const fore = structuredClone({ ackPlan: runtime.ackPlan, transactionDispositions: runtime.transactionDispositions })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await recordRuntimeRuleLog({ ...loggFel, company_id: X }, runtime, {}, fakeTenantDb([], { failUpsert: true }).write)
    warn.mockRestore()
    expect(result).toEqual({ status: 'failed', rows: 0 })
    expect({ ackPlan: runtime.ackPlan, transactionDispositions: runtime.transactionDispositions }).toEqual(fore)
  })

  it('ett lyckat sparande ger skulle avvisa för loggregeln i meddelandets bolag', async () => {
    const saved: Record<string, unknown>[] = []
    const runtime = runUtiltsRuntimeForMessage(loggFel)
    await recordRuntimeRuleLog({ ...loggFel, company_id: X }, runtime, {}, fakeTenantDb(saved).write)
    expect(saved).toContainEqual(expect.objectContaining({ company_id: X, rule_id: 'UTILTS-MOTT-206-SVENSK-OFFSET', outcome: 'would_reject', ediel_message_id: loggFel.id }))
    expect(saved.every(r => !('raw_payload' in r) && !('payload' in r))).toBe(true)
  })
})

describe('många mätningar', () => {
  it('räknar alla rader även när databasen lämnar högst 1 000 per svar (OPS-016)', async () => {
    const stored = Array.from({ length: 2_501 }, (_, n) => ({ ...row(X, `m${n}`, 'R-1', n === 2_500 ? 'would_reject' : 'passed'), id: `id-${n}` }))
    const { db } = fakeTenantDb(stored)
    const result = await readEdielRuleLogSummary({ companyId: X, periodDays: 28, now: new Date('2026-12-11T00:00:00Z') }, db)
    expect(result.summaries[0]).toMatchObject({ assessed: 2_501, wouldReject: 1 })
    expect(result.truncated).toBe(false)
  })
})
