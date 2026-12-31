// krav utanför masterplanens register: ID-03, AT-12, AT-17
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
import { buildAckDraftForSource } from '@/lib/ediel/ack'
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

// Handboken 30 rad 49, 111, 131 och 138: okänd avsändare (40/110) och dubblett (40/103) avvisar hela meddelandet med BGM 27 och utan SG4.
describe('hela meddelandet avvisas utan uppgifter om anläggning eller kund', () => {
  const [, , ...lines] = z10(), second = lines.map(part => JSON.parse(JSON.stringify(part).replaceAll('735123456789012345', '735123456789012352')) as typeof part)
  const two = (sequence: string) => raw([...z10(), ...second.map(part => part[0] === 'LIN' ? [part[0], sequence, ...part.slice(2)] as typeof part : JSON.parse(JSON.stringify(part).replace(/("LI",")/, '$1B')) as typeof part)], 'Z10').replace('+S+R+', '+88001:ZZ+54321:ZZ+')
  const answer = async (value: string) => {
    const { decision } = await decide(value), plan = decision.responsePlan.find(item => item.family === 'APERAK')!
    const wire = String(buildAckDraftForSource({ sourceMessage: message(value), ackFamily: 'APERAK', outcome: 'negative', applicationErrors: plan.applicationErrors }).rawPayload)
    return { wire, erc: [...wire.matchAll(/ERC\+(\d+)[^']*'FTX\+AAO\+\+(\d+)/g)].map(own => `${own[1]}/${own[2]}`), functional: decision.functionalDecision, header: decision.prodatApplicationValidation?.headerDecision, objects: decision.prodatApplicationValidation?.objects.map(own => own.applicationDecision) }
  }
  const whole = async (value: string, code: string) => {
    const { wire, erc, objects, functional, header } = await answer(value)
    expect(erc).toEqual([code])
    // Databasens effekter kräver 'accepted' här. En helavvisning får aldrig bära det värdet.
    expect(functional).toBe('not_applicable')
    expect(header).not.toBe('accepted')
    expect(wire).toContain('BGM+++27\'')
    expect(wire).not.toMatch(/RFF\+(Z07|LI)|kundid|7351234567890123/)
    expect(objects?.length).toBeGreaterThan(0)
    expect(objects).not.toContain('accepted')
  }
  it('okänd avsändare: en anläggning', () => whole(agent, '40/110'))
  it('okänd avsändare: två anläggningar ger ändå ett svar', () => whole(two('2'), '40/110'))
  it('okänd avsändare: ett eget fel på en anläggning lämnas inte ut', () => whole(two('2').replace("RFF+LI:B", "RFF+XX:B"), '40/110'))
  it('okänd avsändare: fel radnummer lämnar inte heller ut anläggningen', () => whole(two('5'), '40/110'))
  it('okänd avsändare och okänd transaktionstyp: inget svar som nämner anläggningen, en människa avgör', async () => {
    const unknown = agent.replace(/(CCI\+\+Z13'CAV\+)E58/, '$1Q99')
    expect(unknown).not.toBe(agent)
    expect(await decide(unknown)).toMatchObject({ answers: ['CONTRL'], decision: { applicationDecision: 'manual_review' } })
    state.sender = { relation: 'registered', known: true }
    expect(await decide(unknown)).toMatchObject({ outcome: 'negative', errors: ['42/223'] })
  })
  it('dubblett av meddelandet från en känd avsändare', () => {
    state.tables = { ...state.tables, ediel_messages: [{ id: 'first', raw_payload: own.replace(/(UNB\+(?:[^+]*\+){4})[^+']*/, '$1EARLIER'), created_at: '2026-01-01T00:00:00Z', syntax_check_status: 'passed', contrl_status: 'positive' }] }
    return whole(own, '40/103')
  })
  it('motprov: okänd anläggning från en känd avsändare är fortfarande ett svar per anläggning', async () => {
    state.tables = {}
    const { wire, erc } = await answer(own)
    expect(erc).toEqual(['40/105'])
    expect(wire).toContain('BGM+++34\'')
    expect(wire).toContain('RFF+Z07:735123456789012345\'')
  })
})
