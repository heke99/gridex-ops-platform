// ediel-defect: V2-KORRELATION, G2-D-Z15C-693, G-Z13-TREVECKOR
// PRODAT-mottagningens regler i läget logg (Z14/Z15 mot eget original) sparas per bolag i
// ediel_rule_log_measurements, både godkända och underkända utfall. Sparandet styr inget.
import { describe, expect, it, vi } from 'vitest'
import { loadPriorPermissionFlow } from '@/lib/ediel/prodat/loadPriorPermissionFlow'
import { assessPriorPermissionFlow } from '@/lib/ediel/prodat/prodatPriorPermissionFlow'
import { priorPermissionRegelBedomning } from '@/lib/ediel/prodat/priorPermissionRegelMatning'
import type { EdielRuleLogWriter } from '@/lib/ediel/measurement/loggMatning'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { msg, prior, scopeRecords } from './fixtures/prodat-prior-flow'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw Error('NO_LIVE_DB') } } }))

const KORRELATION = 'PRODAT-MOTT-KORRELATION-ORIGINAL'
const TREVECKOR = 'Z14-326-TREVECKOR'

function fakeDb(rows: EdielMessageRow[]) {
  const r = scopeRecords()
  const metadata: Record<string, unknown[]> = { tenant_ediel_profiles: r.profiles, tenant_actor_identifiers: r.identifiers, tenant_actor_roles: r.roles, tenant_counterparty_relations: r.relations, platform_actor_identifiers: r.actors }
  return { from: (table: string) => {
    const ops: unknown[][] = []
    const q: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => {
      let data = ((table === 'ediel_messages' ? rows : metadata[table]) as Record<string, unknown>[]).filter((row) => ops.every(([op, k, v]) =>
        op === 'eq' ? row[String(k)] === v : op === 'in' ? (v as unknown[]).includes(row[String(k)]) : op === 'lte' ? String(row[String(k)]) <= String(v) : op === 'not' ? !['cancelled', 'failed'].includes(String(row[String(k)])) : true))
      const range = ops.find((o) => o[0] === 'range')
      if (range) data = data.slice(Number(range[1]), Number(range[2]) + 1)
      return done({ data, error: null })
    } }
    for (const op of ['select', 'eq', 'in', 'not', 'lte', 'order', 'limit', 'range']) q[op] = (...v: unknown[]) => { ops.push([op, ...v]); return q }
    return q
  } } as unknown as SupabaseClient
}

const capture = () => {
  const calls: Array<{ companyId: string; rows: readonly Record<string, unknown>[] }> = []
  const write: EdielRuleLogWriter = async (companyId, rows) => { calls.push({ companyId, rows }); return { error: null } }
  return { calls, write }
}

describe('PRODAT Z14/Z15 regler i läget logg sparas per bolag', () => {
  it('ett korrelerat Z14 sparar godkända utfall (passed) i meddelandets bolag', async () => {
    const message = msg('Z14', 'S17')
    const { calls, write } = capture()
    const context = await loadPriorPermissionFlow(message, fakeDb([prior()]), write)
    expect(context.kind).toBe('correlated')
    expect(calls).toHaveLength(1)
    expect(calls[0].companyId).toBe(message.company_id)
    expect(calls[0].rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ ediel_message_id: message.id, rule_id: KORRELATION, outcome: 'passed', error_code: '', message_code: 'Z14', measured_at: message.message_received_at }),
      expect.objectContaining({ rule_id: TREVECKOR, outcome: 'passed' }),
    ]))
  })

  it('ett Z14 utan eget original sparar would_reject med regelns felkod', async () => {
    const message = msg('Z14', 'S17')
    const { calls, write } = capture()
    const context = await loadPriorPermissionFlow(message, fakeDb([]), write)
    expect(context).toMatchObject({ kind: 'internal_review', reason: 'unmatched' })
    expect(calls[0].rows).toEqual([expect.objectContaining({ rule_id: KORRELATION, outcome: 'would_reject', error_code: 'ERC 42' })])
  })

  it('en skrivare som kastar eller ger fel ändrar inte kontexten (kvittensunderlaget)', async () => {
    const message = msg('Z14', 'S17')
    const utan = await loadPriorPermissionFlow(message, fakeDb([prior()]), async () => ({ error: null }))
    const kastar = await loadPriorPermissionFlow(message, fakeDb([prior()]), async () => { throw new Error('db_down') })
    const fel = await loadPriorPermissionFlow(message, fakeDb([prior()]), async () => ({ error: { message: 'synthetic' } }))
    expect(kastar).toEqual(utan)
    expect(fel).toEqual(utan)
  })

  it('ett meddelande utan bolag skriver ingenting', async () => {
    const { calls, write } = capture()
    await loadPriorPermissionFlow({ ...msg('Z14', 'S17'), company_id: null }, fakeDb([prior()]), write)
    expect(calls).toEqual([])
  })

  it('bedömningen ger samma underkända utfall som mätningen och de godkända reglerna separat', () => {
    const message = msg('Z14', 'S17')
    const context = assessPriorPermissionFlow(message, scopeRecords(), [prior()])
    const b = priorPermissionRegelBedomning(context, [prior()], '2026-09-20T00:00:00Z')
    expect(b.underkanda).toEqual([])
    expect([...b.bedomda].sort()).toEqual([KORRELATION, TREVECKOR])
  })
})
