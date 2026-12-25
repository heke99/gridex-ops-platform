// r4456: 6.5, 10.3, M02, M05, M08, M13, B.Q20, J12, J13, T25, T05, KQ7
// Verkliga regelsvar och SQL. Bara aktörsregistret, kandidaterna och transporten är ersatta.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { regulationReference, selectRegulationSource } from '@/lib/ediel/operations/regulationSourceReview'
import { changes, watch } from './helpers/ruleReviewVerdicts'
import { EIFS_2025_1_SOURCE as source } from '@/lib/ediel/rulebook/eifs20251'
import { actOnRuleReview, openRuleReviews, readRuleReview, recordRuleReview, ruleEditionReference, type RuleReviewRecord } from '@/lib/ediel/reviews/ruleReviewStore'
import { runMeteringDeadlineReviews } from '@/lib/metering/meteringDeadlineReviews'
import { asUser, callRpc, companyA, companyB, createRuleReviewDb, operatorA, tableReader, uid, type Row } from './helpers/ruleReviewDb'

const gridex = uid(3), subjectKey = uid(41), subjectType = 'metering_series_watch'
const old = ruleEditionReference('R44.3'), next = ruleEditionReference('R44.5.6')
const port = vi.hoisted(() => ({ db: null as PGlite | null, days: [] as Row[] }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => tableReader(() => port.db!, ['ediel_rule_reviews'])(table),
  rpc: (name: string, args: Row) => name.startsWith('gridex_metering_') && name.endsWith('_candidates_v1')
    ? { data: name === 'gridex_metering_day_candidates_v1' ? port.days : [], error: null }
    : callRpc(port.db!, name, args, ['gridex_ediel_rule_review_open_v1']),
} }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({
  resolveCanonicalTenantEdielIdentity: async ({ companyId }: { companyId: string }) =>
    ({ legalEdielId: companyId === gridex ? '21660' : companyId === companyA ? '11111' : '22222' }),
}))

let db: PGlite
beforeAll(async () => {
  db = port.db = await createRuleReviewDb()
  await db.query('INSERT INTO companies VALUES ($1)', [gridex])
}, 60_000)
beforeEach(async () => { port.days = []; await db.exec('BEGIN') })
afterEach(async () => { vi.restoreAllMocks(); await db.exec('ROLLBACK') })
afterAll(async () => { await db.close() })

const review: RuleReviewRecord = { environment: 'test', ruleId: 'M05', subjectType, subjectKey, status: 'late',
  outcome: watch, inputRefs: { ...regulationReference('M05'), watchId: subjectKey } }

async function seed(company: string, ruleEdition: string, record = review) {
  const { data, error } = await callRpc(db, 'gridex_ediel_rule_review_record_v1', {
    p_company_id: company, p_actor_user_id: null, p_review: { ...record, ruleEdition },
  })
  expect(error).toBeNull()
  return (data as { id: string }).id
}
const resolve = (id: string) => actOnRuleReview(companyA, operatorA, id, { action: 'resolve', input: { note: 'Kontrollerat', reference: 'svar' } })

it('lämnar ut den egna utgåvan i kön och vid enskild läsning, även när tre bolag har samma objekt', async () => {
  for (const [company, edition] of [[companyA, old], [companyB, next], [gridex, next]]) await seed(company, edition)
  for (const [company, edition] of [[companyA, old], [companyB, next], [gridex, next]]) {
    const rows = await openRuleReviews(['M05'], [subjectType], 10, company)
    expect(rows).toMatchObject([{ company_id: company, rule_edition: edition }])
    expect(await readRuleReview(company, rows[0].id)).toMatchObject({ company_id: company, rule_edition: edition })
    expect(await readRuleReview(company === companyA ? companyB : companyA, rows[0].id)).toBeNull()
  }
  await expect(asUser(db, operatorA, () => db.query("SELECT * FROM gridex_ediel_rule_review_open_v1('{M05}','{metering_series_watch}',10)"))).rejects.toMatchObject({ code: '42501' })
})

it('bevarar avgjord mätprövning när bara kontrollsumman ändras vid utgåvebyte, men öppnar vid ändrad källa', async () => {
  const regulation = regulationReference('M05').regulation!
  const previous = { ...review, inputRefs: { ...review.inputRefs, regulation: { ...regulation, sha256: 'a'.repeat(64) } } }
  const id = await seed(companyA, next, previous)
  await resolve(id)
  expect(await recordRuleReview(companyA, null, review)).toMatchObject({ result: 'unchanged', status: 'resolved' })
  expect(await readRuleReview(companyA, id)).toMatchObject({ input_refs: previous.inputRefs, rule_edition: next })
  expect(await recordRuleReview(companyA, null, { ...review, inputRefs: { ...review.inputRefs, watchId: uid(99) } }))
    .toMatchObject({ result: 'changed', status: 'late' })
})

it('skiljer J12:s kontrollsummor från nya uppgifter i omkontrollen', async () => {
  const selection = selectRegulationSource({ companyId: companyA, environment: 'test', now: '2027-01-02T10:00:00Z', recheck: null })
  const refs = { designation: source.designation, sourceSha256: source.sha256, registerSha256: source.amendment.sha256, recheck: null }
  const item: RuleReviewRecord = { ...review, ruleId: 'J12', subjectType: 'regulation_source', subjectKey: source.designation + ':test',
    status: 'action_required', inputRefs: refs, outcome: { ...selection, rulesSelected: selection.decision !== 'held' } }
  const id = await seed(companyA, next, { ...item, inputRefs: { ...refs, sourceSha256: 'b'.repeat(64), registerSha256: 'c'.repeat(64) } })
  await resolve(id)
  expect(await recordRuleReview(companyA, null, item)).toMatchObject({ result: 'unchanged', status: 'resolved' })
  expect(await recordRuleReview(companyA, null, { ...item, inputRefs: { ...refs, recheck: { reference: 'kontroll' } } }))
    .toMatchObject({ result: 'changed', status: 'action_required' })
})

it.each(changes)('ändrad bedömning i $ruleId, $key öppnar inte efter utgåvebyte', async ({ ruleId, subjectType, outcome, key }) => {
  const item: RuleReviewRecord = { environment: 'test', subjectKey, ruleId, subjectType, status: 'action_required', inputRefs: {}, outcome }
  const id = await seed(companyA, next, item)
  await resolve(id)
  const before = await readRuleReview(companyA, id)
  expect(await recordRuleReview(companyA, null, { ...item, outcome: { ...outcome, [key]: 'annan bedömning' } }))
    .toMatchObject({ result: 'unchanged', status: 'resolved' })
  expect(await readRuleReview(companyA, id)).toEqual(before)
})

async function day(companyId: string, n: number) {
  const point = uid(400 + n)
  await db.query("INSERT INTO metering_points(id,company_id,customer_id,metering_point_id,site_id) VALUES ($1,$2,$3,'735999000000000001',$4)",
    [point, companyId, uid(500 + n), uid(600 + n)])
  port.days.push({ scope: { companyId, supplyPeriodId: uid(700 + n), customerId: uid(500 + n), siteId: uid(600 + n),
    meteringPointId: point, pointReference: 'punkt', direction: 'consumption', gridAreaId: null, gridOwnerEdielId: '91100',
    environment: 'test', startsAt: '2026-01-01T00:00:00Z', endsAt: null, startKind: null, class: { kind: 'daily_withdrawal_quarter', dailyQuarter: true } },
    watchId: subjectKey, day: '2026-12-01', status: 'forsenad', firstReceivedAt: null, finalReceivedAt: null, receivedMessageId: null, reviews: {} })
  return point
}
const run = () => runMeteringDeadlineReviews({ now: new Date('2026-12-30T12:00:00Z'), actorUserId: null })

it('väljer separat för M02 och M05 på samma objekt, även när de tre bolagen blandar utgåvor', async () => {
  const a = await day(companyA, 1), b = await day(companyB, 2)
  await day(gridex, 3)
  await seed(companyA, next, { ...review, meteringPointId: a })
  await seed(companyB, next, { ...review, meteringPointId: b, ruleId: 'M02' })
  const { reviewRulesFor } = await import('@/lib/ediel/reviews/reviewRules')
  const oldEngine = vi.spyOn(reviewRulesFor(old), 'reviewMetering')
  const nextEngine = vi.spyOn(reviewRulesFor(next), 'reviewMetering')
  expect(await run()).toMatchObject({ reviewed: 6, failed: 0 })
  const calls = (spy: typeof oldEngine) => spy.mock.calls.map(([basis, input]) => [basis.company, input.event.rule])
  expect(calls(nextEngine)).toEqual([[companyA, 'M05'], [companyB, 'M02']])
  expect(calls(oldEngine)).toEqual([[companyA, 'M02'], [companyB, 'M05'], [gridex, 'M02'], [gridex, 'M05']])
})

it('okänd kontrollsumma för utgåvan får inte ersättas med den aktiva utgåvans regler', async () => {
  const point = await day(companyA, 1)
  await day(companyB, 2)
  const id = await seed(companyA, 'R44.3:0000000000000000', { ...review, ruleId: 'M02', meteringPointId: point })
  const before = await readRuleReview(companyA, id)
  expect(await run()).toMatchObject({ reviewed: 2, failed: 1 })
  expect(await readRuleReview(companyA, id)).toEqual(before)
  expect(await openRuleReviews(['M02'], [subjectType], 10, companyB)).toHaveLength(1)
})

it('avvisar ett utfall om en annan process redan sparat regeln under en annan utgåva', async () => {
  const id = await seed(companyA, next)
  const before = await readRuleReview(companyA, id)
  await expect(recordRuleReview(companyA, null, { ...review, evaluatedEdition: old, status: 'watch' }))
    .rejects.toMatchObject({ code: '40001', message: 'ediel_rule_review_edition_changed' })
  expect(await readRuleReview(companyA, id)).toEqual(before)
  expect(await recordRuleReview(companyA, null, { ...review, evaluatedEdition: next, status: 'watch' }))
    .toMatchObject({ result: 'changed', status: 'watch' })
})

it.each([
  [old, { sha256: 'a'.repeat(64) }],
  [next, { sha256: 'a'.repeat(64), section: 'annan paragraf' }],
  [next, { sha256: 'a'.repeat(64), nyaFakta: true }],
  [next, { sha256: null }],
] as const)('en ändrad uppgift under %s, %j, ska prövas', async (edition, change) => {
  await resolve(await seed(companyA, edition))
  const regulation = { ...regulationReference('M05').regulation, ...change }
  expect(await recordRuleReview(companyA, null, { ...review, inputRefs: { ...review.inputRefs, regulation } }))
    .toMatchObject({ result: 'changed', status: 'late' })
})
