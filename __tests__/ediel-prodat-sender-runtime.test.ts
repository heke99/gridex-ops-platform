// masterplan: ID-03, AT-12, AT-17
// SIM-02 och SIM-12 genom hela bedömningen. Modulerna för ombud och egna fakta är de riktiga; bara databasen är påhittad.
import { beforeEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ tables: {} as Record<string, unknown[]>, down: '', sender: {} as object }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => state.down === 'registret' ? { data: null, error: { message: 'nere' } } : { data: state.sender, error: null }, from: (table: string) => {
  const query: Record<string, unknown> = { then: (done: (value: unknown) => unknown) => Promise.resolve(state.down === table ? { data: null, error: { message: 'nere' } } : { data: state.tables[table] ?? [], error: null }).then(done) }
  for (const name of ['select', 'eq', 'ilike', 'in', 'or', 'neq', 'lt', 'like', 'order', 'limit']) query[name] = () => query
  return query
} } }))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', () => ({ resolveCanonicalRulePack: async () => ({ profileKey: 'p', sourceHash: 's', messageProfileId: 'm', rulePackId: 'r' }) }))
import { resolveCanonicalRuntimeDecisionWithRegistry } from '@/lib/ediel/core/runtimeDecision'
import { raw } from './fixtures/prodat-register'
import { source, z10 } from './fixtures/prodat-identity'

const from = (transport: string) => raw(z10(), 'Z10').replace('+S+R+', `+${transport}:ZZ+54321:ZZ+`), agent = from('88001'), own = from('12345')
const message = (value: string) => ({ ...source(value, 'Z10'), company_id: '00000000-0000-4000-8000-000000000002', environment: 'production' as const })
const decide = async (value: string) => {
  const decision = await resolveCanonicalRuntimeDecisionWithRegistry(message(value)), answer = decision.responsePlan.find(plan => plan.family === 'APERAK')
  return { decision, answers: decision.responsePlan.map(plan => plan.family), errors: answer?.applicationErrors?.map(error => `${error.ercCode}/${error.fieldCode}`) ?? [], outcome: answer?.outcome }
}
beforeEach(() => { state.tables = { metering_points: [{ id: 'x' }] }; state.down = ''; state.sender = { relation: 'missing', known: false } })

describe('ombudet', () => {
  it('okänd avsändare får 40/110', async () => { expect(await decide(agent)).toMatchObject({ outcome: 'negative', errors: ['40/110'], decision: { applicationDecision: 'rejected' } }) })
  it('känd avsändare utan godkänt ombud: bara CONTRL, en människa avgör. När ombudet är godkänt får samma meddelande sitt vanliga svar', async () => {
    state.sender = { relation: 'missing', known: true }
    expect(await decide(agent)).toMatchObject({ answers: ['CONTRL'], decision: { applicationDecision: 'manual_review', functionalDecision: 'not_applicable', issues: [{ code: 'PRODAT_SENDER_TRANSPORT_UNDECIDED' }] } })
    state.sender = { relation: 'registered', known: true }
    expect(await decide(agent)).toMatchObject({ answers: ['CONTRL', 'APERAK'], outcome: 'positive', errors: [], decision: { applicationDecision: 'accepted' } })
  })
  it('registret svarar inte: behandlingen avbryts och görs om', async () => { state.down = 'registret'; await expect(decide(agent)).rejects.toThrow('prodat_sender_transport_unavailable') })
})
describe('egna fakta', () => {
  it('okänd anläggning får 40/105, känd får positivt svar', async () => {
    expect(await decide(own)).toMatchObject({ outcome: 'positive', errors: [] })
    state.tables = {}
    expect(await decide(own)).toMatchObject({ outcome: 'negative', errors: ['40/105'] })
  })
  it('databasen svarar inte: behandlingen avbryts och görs om', async () => { state.down = 'ediel_messages'; await expect(decide(own)).rejects.toThrow('prodat_own_facts_unavailable') })
})
