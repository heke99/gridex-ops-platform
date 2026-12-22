// r4456: 0.3
// R44.5.6 ligger bredvid R44.3. En sparad regelprövning behåller utgåvan den skapades med, även när
// aktiv utgåva byts, processen startas om eller underlaget ändras. Bara en ny prövning får den
// aktiva. Ett avgjort ärende rörs inte av ett utgåvebyte. Kör migreringarna i PGlite med det riktiga
// lagret och det riktiga jobbet; mandatets underlag, bolagets identitet och transporten är ersatta.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { RuleEdition } from '@/lib/ediel/rulebook/r443'
import type { RuleReviewRecord } from '@/lib/ediel/reviews/ruleReviewStore'
import { asUser, callRpc, colleagueA, companyA, companyB, createRuleReviewDb, migration, operatorA, operatorB, uid, type Row } from './helpers/ruleReviewDb'

const port = vi.hoisted(() => ({ db: null as PGlite | null, edition: 'R44.3', mandateState: 'valid' }))
vi.mock('@/lib/ediel/rulebook/r443', async original => {
  const real = await original<object>()
  return { ...real, get activeRuleEdition() { return port.edition } }
})
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw Error('oväntad tabelläsning') },
  rpc: async (name: string, args: Row) => name === 'gridex_producer_mandate_basis_v1' ? { data: mandateBasis(args), error: null }
    : callRpc(port.db!, name, args, ['gridex_ediel_rule_review_open_v1']) } }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async original => ({ ...await original<object>(),
  resolveCanonicalTenantEdielIdentity: async () => ({ legalEdielId: '21660', legalActorId: uid(70), roleCodes: [] }) }))

const R443 = 'R44.3:8292f9c28a11147c', R4456 = 'R44.5.6:d139bf090d2c9c25'
const pointA = uid(31), pointB = uid(32)
const mandateBasis = (args: Row) => ({ mandateId: args.p_mandate_id, environment: 'test', producerCustomerId: uid(21),
  meteringPointId: args.p_company_id === companyA ? pointA : pointB, operations: ['start', 'end'], documentReference: 'uppdragsavtal-1',
  validFrom: '2027-01-01', validTo: '2027-12-31', pointReference: '735999000000000001', gridOwnerEdielId: '91100', state: port.mandateState })

/** En nystartad process där utgåvan är aktiv. */
async function start(edition: RuleEdition) {
  port.edition = edition
  vi.resetModules()
  return { ...await import('@/lib/ediel/reviews/ruleReviewStore'), ...await import('@/lib/ediel/operations/producerMandates') }
}

let db: PGlite
beforeAll(async () => {
  db = port.db = await createRuleReviewDb()
  await db.exec((await import('node:fs')).readFileSync('__tests__/tmp03-muta.sql', 'utf8'))
  await db.query(`INSERT INTO metering_points (id, company_id, customer_id, metering_point_id, site_id) VALUES ($1,$2,$5,'735999000000000001',$7), ($3,$4,$6,'735999000000000001',$8)`,
    [pointA, companyA, pointB, companyB, uid(21), uid(22), uid(71), uid(72)])
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => { port.edition = 'R44.3'; port.mandateState = 'valid'; await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK') })

const review = (patch: Partial<RuleReviewRecord> = {}): RuleReviewRecord => ({ environment: 'test', ruleId: 'M05', subjectType: 'metering_series_watch', subjectKey: uid(41),
  status: 'action_required', inputRefs: { source: 'synthetic' }, outcome: { result: 'missing', canSend: false }, lockedFacts: { day: '2027-01-04' }, ...patch })
const rows = async () => (await db.query<Row>('SELECT * FROM ediel_rule_reviews ORDER BY first_reviewed_at, company_id, subject_type')).rows
/** Raden utan prövningstiden, som bara styr turordningen i nästa körning. */
const content = async () => (await rows()).map(row => ({ ...row, last_reviewed_at: null }))
const history = async (company = companyA) => (await db.query<Row>(`SELECT event_type, rule_edition FROM ediel_rule_review_events
  WHERE company_id = $1 ORDER BY created_at`, [company])).rows.map(row => `${row.event_type} ${row.rule_edition}`)

it('båda utgåvorna är registrerade och R44.3 är fortfarande den aktiva', async () => {
  const { activeRuleEdition, manifest, ruleManifests } = await vi.importActual<typeof import('@/lib/ediel/rulebook/r443')>('@/lib/ediel/rulebook/r443')
  expect(activeRuleEdition).toBe('R44.3')
  expect(manifest).toBe(ruleManifests['R44.3'])
  for (const sha of Object.values(ruleManifests)) expect(sha).toMatch(/^[0-9a-f]{64}$/)
  const { RULE_REVIEW_EDITION, ruleEditionReference } = await start(activeRuleEdition)
  // Värdet på redan sparade rader får inte ändras.
  expect(RULE_REVIEW_EDITION).toBe(R443)
  expect(ruleEditionReference('R44.5.6')).toBe(R4456)
})

it.each(['watch', 'action_required', 'late', 'observed'] as const)('en prövning med status %s behåller R44.3 när R44.5.6 är aktiv', async status => {
  await (await start('R44.3')).recordRuleReview(companyA, null, review({ status }))
  const before = await content()
  expect(before).toMatchObject([{ status, rule_edition: R443 }])
  const next = await start('R44.5.6')
  // Första körningen, nästa natt och efter en omstart.
  expect(await next.recordRuleReview(companyA, null, review({ status }))).toMatchObject({ result: 'unchanged' })
  expect(await next.recordRuleReview(companyA, null, review({ status }))).toMatchObject({ result: 'unchanged' })
  expect(await (await start('R44.5.6')).recordRuleReview(companyA, null, review({ status }))).toMatchObject({ result: 'unchanged' })
  expect(await content()).toEqual(before)
  expect(await history()).toEqual([`created ${R443}`])
})

it('en ny prövning får den aktiva utgåvan och behåller den om R44.3 aktiveras igen', async () => {
  await (await start('R44.3')).recordRuleReview(companyA, null, review())
  await (await start('R44.5.6')).recordRuleReview(companyA, null, review({ subjectKey: uid(42) }))
  await (await start('R44.3')).recordRuleReview(companyA, null, review({ subjectKey: uid(42), outcome: { result: 'late', canSend: false } }))
  const { rows: saved } = await db.query('SELECT subject_key, rule_edition FROM ediel_rule_reviews ORDER BY subject_key')
  expect(saved).toEqual([{ subject_key: uid(41), rule_edition: R443 }, { subject_key: uid(42), rule_edition: R4456 }])
  expect(await history()).toEqual([`created ${R443}`, `created ${R4456}`, `reviewed ${R4456}`])
})

it('ändrade fakta på en öppen prövning sparas men utgåvan står kvar', async () => {
  await (await start('R44.3')).recordRuleReview(companyA, null, review({ status: 'watch' }))
  const next = await start('R44.5.6')
  const changed = review({ status: 'late', dueOn: '2027-01-16', inputRefs: { source: 'ny' }, outcome: { result: 'late', canSend: false } })
  expect(await next.recordRuleReview(companyA, null, changed)).toMatchObject({ result: 'changed', status: 'late' })
  expect(await rows()).toMatchObject([{ status: 'late', input_refs: { source: 'ny' }, outcome: { result: 'late' }, rule_edition: R443 }])
  // Samma fakta igen är ingen ändring, och fakta kan ändras flera gånger.
  expect(await next.recordRuleReview(companyA, null, changed)).toMatchObject({ result: 'unchanged' })
  expect(await next.recordRuleReview(companyA, null, review({ status: 'observed', inputRefs: { source: 'ny' } }))).toMatchObject({ result: 'changed' })
  expect(await history()).toEqual([`created ${R443}`, `reviewed ${R443}`, `reviewed ${R443}`])
})

async function decide() {
  const first = await start('R44.3')
  const { id } = await first.recordRuleReview(companyA, null, review())
  await first.actOnRuleReview(companyA, operatorA, id, { action: 'resolve', input: { note: 'Klart.', reference: 'besked-1' } })
  return { before: await content(), next: await start('R44.5.6') }
}

it('ett avgjort ärende rörs inte av ett utgåvebyte, inte heller när den nya utgåvan ger ett annat utfall', async () => {
  const { before, next } = await decide()
  expect(before).toMatchObject([{ status: 'resolved', resolution: 'Klart.', resolved_by: operatorA, rule_edition: R443 }])
  for (const patch of [{}, { status: 'late', outcome: { result: 'late', canSend: false } }, { status: 'observed', dueOn: '2027-01-20', outcome: { result: 'on_time', canSend: false } }] as const) {
    expect(await next.recordRuleReview(companyA, null, review(patch))).toMatchObject({ result: 'unchanged', status: 'resolved' })
  }
  expect(await content()).toEqual(before)
  expect(await history()).toEqual([`created ${R443}`, `resolved ${R443}`])
})

// Reglernas bedömning och klockan får inte öppna ett avgjort ärende efter ett byte. Listan är funktionens egen.
it.each(['result', 'final', 'status', 'rule', 'question', 'route', 'externalCode', 'watch', 'standaloneChecks', 'date', 'at', 'before', 'target', 'nominalDate',
  'advisoryDate', 'deadline', 'limitAt', 'months', 'nominalYears', 'calendar', 'assessment', 'missing', 'missingSteps', 'awaitsRegistration', 'alarm', 'decision',
  'rulesSelected', 'regulationHeld'])('en annan bedömning (%s) enligt den nya utgåvan rör inte ett avgjort ärende', async key => {
  const { before, next } = await decide()
  const outcome = { ...review().outcome, [key]: { new: 'edition' } }
  expect(await next.recordRuleReview(companyA, null, review({ status: 'late', outcome }))).toMatchObject({ result: 'unchanged' })
  expect(await content()).toEqual(before)
})

// Nycklarna i dag, och en som ingen har tänkt på: fakta jämförs utan att någon lägger till dem i en lista.
it.each(['kind', 'dailyQuarter', 'settlementMethod', 'measurementMethod', 'reason', 'confirmationMessageId', 'confirmationReceivedAt', 'availabilityMessageId',
  'aperakMessageId', 'steps', 'enNyFaktanyckel'])('ett nytt faktum som bara finns i utfallet (%s) öppnar ett avgjort ärende igen efter ett byte', async key => {
  const { next } = await decide()
  const outcome = { ...review().outcome, [key]: 'nytt' }
  expect(await next.recordRuleReview(companyA, null, review({ outcome }))).toMatchObject({ result: 'changed', status: 'action_required' })
  expect(await rows()).toMatchObject([{ status: 'action_required', outcome: { [key]: 'nytt' }, resolution: null, rule_edition: R443 }])
  expect(await next.recordRuleReview(companyA, null, review({ outcome }))).toMatchObject({ result: 'unchanged' })
  expect(await history()).toEqual([`created ${R443}`, `resolved ${R443}`, `reopened ${R443}`])
})

it('ett nytt låst faktum öppnar ett avgjort ärende igen efter ett byte', async () => {
  const { next } = await decide()
  const lockedFacts = { ...review().lockedFacts, k02: '2027-01-04T09:00:00Z' }
  expect(await next.recordRuleReview(companyA, null, review({ lockedFacts }))).toMatchObject({ result: 'changed', status: 'action_required' })
  expect(await rows()).toMatchObject([{ status: 'action_required', locked_facts: lockedFacts, rule_edition: R443 }])
})

it('utan utgåvebyte öppnas ett avgjort ärende som förut när bedömningen blir en annan', async () => {
  await decide()
  const same = await start('R44.3')
  expect(await same.recordRuleReview(companyA, null, review({ status: 'late', outcome: { result: 'late', canSend: false } }))).toMatchObject({ result: 'changed', status: 'late' })
  expect(await rows()).toMatchObject([{ status: 'late', resolution: null, rule_edition: R443 }])
  expect(await history()).toEqual([`created ${R443}`, `resolved ${R443}`, `reopened ${R443}`])
})

it('nytt underlag som kräver åtgärd öppnar ett avgjort ärende igen, i sin egen utgåva', async () => {
  const { next } = await decide()
  expect(await next.recordRuleReview(companyA, null, review({ inputRefs: { source: 'avvikande' } }))).toMatchObject({ result: 'changed', status: 'action_required' })
  expect(await rows()).toMatchObject([{ status: 'action_required', resolution: null, rule_edition: R443 }])
  expect(await history()).toEqual([`created ${R443}`, `resolved ${R443}`, `reopened ${R443}`])
})

it('rader som sparades före migreringen ser inte ändrade ut efter den', async () => {
  // Den tidigare funktionen räknade utgåvan i radens hash. En ny hash hade öppnat avgjorda ärenden igen.
  const [previous] = /CREATE FUNCTION public\.gridex_ediel_rule_review_record_v1[\s\S]*?\n\$\$;/.exec(migration('20261223200100_ediel_rule_reviews.sql'))!
  await db.exec(previous.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'))
  const first = await start('R44.3')
  const { id } = await first.recordRuleReview(companyA, null, review())
  await first.actOnRuleReview(companyA, operatorA, id, { action: 'resolve', input: { note: 'Klart.', reference: 'besked-1' } })
  await first.recordRuleReview(companyA, null, review({ subjectKey: uid(42), status: 'late' }))
  const before = await content()
  await db.exec(migration('20261226900000_ediel_rule_review_edition_kept.sql'))
  for (const edition of ['R44.3', 'R44.5.6'] as const) {
    const next = await start(edition)
    expect(await next.recordRuleReview(companyA, null, review())).toMatchObject({ result: 'unchanged', status: 'resolved' })
    expect(await next.recordRuleReview(companyA, null, review({ subjectKey: uid(42), status: 'late' }))).toMatchObject({ result: 'unchanged' })
  }
  expect(await content()).toEqual(before)
})

it('en gammal och en ny process som kör växelvis ger en rad som aldrig byter utgåva', async () => {
  const old = await start('R44.3'), next = await start('R44.5.6')
  expect(old.RULE_REVIEW_EDITION).toBe(R443)
  expect(next.RULE_REVIEW_EDITION).toBe(R4456)
  for (const [key, first, second] of [[uid(41), old, next], [uid(42), next, old]] as const) {
    for (const [instance, source] of [[first, 'a'], [second, 'a'], [first, 'b'], [second, 'b'], [first, 'b']] as const) {
      await instance.recordRuleReview(companyA, null, review({ subjectKey: key, inputRefs: { source } }))
    }
  }
  expect(await history()).toEqual([`created ${R443}`, `reviewed ${R443}`, `created ${R4456}`, `reviewed ${R4456}`])
  expect(await rows()).toHaveLength(2)
})

it('ett annat bolags prövning av samma objekt har sin egen utgåva', async () => {
  await (await start('R44.3')).recordRuleReview(companyA, null, review())
  const next = await start('R44.5.6')
  expect(await next.recordRuleReview(companyB, null, review())).toMatchObject({ result: 'created' })
  expect(await next.recordRuleReview(companyA, null, review({ outcome: { result: 'late', canSend: false } }))).toMatchObject({ result: 'changed' })
  const own = (user: string) => asUser(db, user, async () => (await db.query('SELECT company_id, rule_edition FROM ediel_rule_reviews')).rows)
  expect(await own(operatorA)).toEqual([{ company_id: companyA, rule_edition: R443 }])
  expect(await own(operatorB)).toEqual([{ company_id: companyB, rule_edition: R4456 }])
  expect(await history(companyB)).toEqual([`created ${R4456}`])
})

it.each([undefined, null, '', 'R4'])('en prövning utan giltig utgåva (%s) avvisas, även på en befintlig rad', async ruleEdition => {
  await (await start('R44.3')).recordRuleReview(companyA, null, review())
  const before = await rows()
  for (const subjectKey of [uid(41), uid(42)]) {
    const { error } = await callRpc(db, 'gridex_ediel_rule_review_record_v1', { p_company_id: companyA, p_actor_user_id: null, p_review: { ...review({ subjectKey }), ruleEdition } })
    expect(error).toMatchObject({ code: '22023', message: 'ediel_rule_review_invalid' })
  }
  expect(await rows()).toEqual(before)
})

it('nattjobbet prövar om öppna R44.3-ärenden utan att byta utgåva, och nya ärenden får R44.5.6', async () => {
  const now = new Date('2027-02-10T09:00:00Z'), mandate = uid(51)
  const apply = (jobs: Awaited<ReturnType<typeof start>>, companyId: string, actorUserId: string, requestedOn: string) =>
    jobs.applyForProducer({ companyId, actorUserId, mandateId: mandate, operation: 'end', requestedOn, responsibleUserId: null, now })
  const old = await start('R44.3')
  await apply(old, companyA, operatorA, '2027-03-01')
  const decided = await apply(old, companyA, operatorA, '2027-04-01')
  await old.actOnRuleReview(companyA, colleagueA, decided.id, { action: 'resolve', input: { note: 'Klart.', reference: 'besked-1' } })
  const before = await content()

  const next = await start('R44.5.6')
  expect(await next.reexamineProducerCases({ now })).toEqual({ reviewed: 1, changed: 0, failed: 0 })
  expect(await content()).toEqual(before)
  await apply(next, companyB, operatorB, '2027-03-01')

  // Mandatet löper ut: underlaget på de öppna ärendena ändras.
  port.mandateState = 'expired'
  expect(await next.reexamineProducerCases({ now })).toEqual({ reviewed: 2, changed: 2, failed: 0 })
  const { rows: after } = await db.query(`SELECT company_id, status, input_refs ->> 'mandateState' AS state, rule_edition FROM ediel_rule_reviews ORDER BY company_id, status`)
  expect(after).toEqual([
    { company_id: companyA, status: 'action_required', state: 'expired', rule_edition: R443 },
    { company_id: companyA, status: 'resolved', state: 'valid', rule_edition: R443 },
    { company_id: companyB, status: 'action_required', state: 'expired', rule_edition: R4456 },
  ])
  expect((await content()).filter(row => row.status === 'resolved')).toEqual(before.filter(row => row.status === 'resolved'))
  expect((await history()).every(event => event.endsWith(R443))).toBe(true)
})
