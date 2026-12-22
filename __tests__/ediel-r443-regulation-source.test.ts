// r443: J12 (R44.3 rad 130)
// Den lagrade källan för EIFS 2025:1 och den nya kontrollen mot Ei genom adminsidans riktiga
// åtgärder. Tabellen och funktionerna kommer ur framåtmigreringen. Ersatta portar: transport
// och inloggning. Effekten på mätreglerna prövas i ediel-r443-metering-deadline-reviews.test.ts.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { callRpc, companyA, companyB, createRuleReviewDb, operatorA, operatorB, tableReader, type Row } from './helpers/ruleReviewDb'

const port = vi.hoisted(() => ({ db: null as PGlite | null, user: '', company: '' }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => callRpc(port.db!, name, args),
  from: (table: string) => tableReader(() => port.db!, ['ediel_rule_reviews'])(table) } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: port.user, companyId: port.company }) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => port.company }))

import { documentRuleReviewAction, resolveRuleReviewAction } from '@/app/admin/ediel/rule-reviews/actions'
import { regulationApplies, regulationReader, selectRegulationSource } from '@/lib/ediel/operations/regulationSourceReview'
import { RULE_REVIEW_ERRORS, RULE_REVIEW_LABELS, RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'
import { EIFS_2025_1_PROVISIONS, EIFS_2025_1_SOURCE as SOURCE } from '@/lib/ediel/rulebook/eifs20251'

let db: PGlite
const NOW = '2027-01-07T10:00:00Z'
beforeAll(async () => { db = port.db = await createRuleReviewDb() }, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) }); port.user = operatorA; port.company = companyA; await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK'); vi.useRealTimers() })

const reviews = async () => (await db.query<Row>(`SELECT id, company_id, status, outcome, documentation, input_refs FROM ediel_rule_reviews WHERE rule_id = 'J12' ORDER BY company_id`)).rows
const select = (now = NOW, company = companyA) => regulationReader({ now })(company, 'production')
const submit = async (action: (form: FormData) => Promise<void>, fields: Row) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, String(value))
  try { await action(data) } catch (error) { return (error as Error).message }
  throw Error('åtgärden ska avslutas med redirect')
}
const form = { checked_at: '2027-01-07T09:00', transfer: 'Ei:s sida Föreskrifter el', applicable: 'yes', amendment: 'none', reference: 'register 2027-01-04' }

it('källan anger lydelse, datum, hash, överföring och ändringsläge och kan inte ändras', () => {
  expect(SOURCE).toMatchObject({ designation: 'EIFS 2025:1', decided: '2025-04-08', published: '2025-05-02', effectiveFrom: '2025-06-01', replaces: 'EIFS 2023:1',
    transfer: { effectiveFrom: '2027-01-01', newAuthority: '2026:1522' }, amendment: { status: 'none', registerDate: '2026-11-13' } })
  for (const hash of [SOURCE.sha256, SOURCE.amendment.sha256]) expect(hash).toMatch(/^[0-9a-f]{64}$/)
  for (const url of [SOURCE.page, SOURCE.locator, SOURCE.transfer.locator, SOURCE.amendment.locator]) expect(new URL(url).host).toBe('ei.se')
  expect(SOURCE.transfer.wording).toContain('gäller oförändrat')
  for (const ordinance of SOURCE.authorisations) expect(SOURCE.transfer.ordinances).toContain(ordinance)
  expect(Object.keys(EIFS_2025_1_PROVISIONS)).toHaveLength(13)
  expect(() => { (SOURCE.amendment as { status: string }).status = 'decided' }).toThrow(TypeError)
})

it('före den svenska midnatten läses och sparas inget; från den begärs en kontroll', async () => {
  expect(await select('2026-12-31T22:59:59.999Z')).toEqual({ decision: 'outside', result: 'before_transfer' })
  expect(await reviews()).toEqual([])
  expect(await select('2026-12-31T23:00:00Z')).toEqual({ decision: 'continue_review', result: 'regulation_recheck_due' })
  expect(await reviews()).toMatchObject([{ status: 'action_required', input_refs: { sourceUrl: SOURCE.locator, sourceSha256: SOURCE.sha256 } }])
})

it('en hållen prövning stoppar bara föreskriftens regler och bara perioder från överföringen', () => {
  const held = { decision: 'held', result: 'regulation_not_proven' } as const
  expect(regulationApplies(held, 'M02', '2026-12-31')).toBe(true)
  expect(regulationApplies(held, 'M02', '2027-01-01')).toBe(false)
  expect(regulationApplies(held, 'M02', null)).toBe(false)
  expect(regulationApplies(held, 'M14', '2027-01-01')).toBe(true)
  expect(regulationApplies({ decision: 'continue_review', result: 'regulation_recheck_due' }, 'M02', '2027-01-01')).toBe(true)
})

it('en kontroll från ett annat bolag eller en annan miljö styrker ingenting', () => {
  const facts = { checkedAt: '2027-01-07T08:00:00Z', reference: 'register', transfer: 'Ei', applicable: true, amendment: 'none' } as const
  const decide = (companyId: string, environment: 'test' | 'production', checkedAt: string = facts.checkedAt) =>
    selectRegulationSource({ companyId: companyA, environment: 'production', now: NOW, recheck: { companyId, environment, facts: { ...facts, checkedAt } } }).result
  expect(decide(companyA, 'production')).toBe('regulation_rechecked')
  expect(decide(companyB, 'production')).toBe('regulation_not_proven')
  expect(decide(companyA, 'test')).toBe('regulation_not_proven')
  expect(decide(companyA, 'production', '2026-12-31T22:59:59Z')).toBe('regulation_recheck_due')
})

it('kontrollen registreras i formuläret; saknad överföring, ändring och bristande tillämplighet hålls', async () => {
  await select()
  const [{ id }] = await reviews()
  expect(await submit(documentRuleReviewAction, { ...form, review_id: id })).toBe('redirect:/admin/ediel/rule-reviews?ok=1')
  expect(await reviews()).toMatchObject([{ status: 'observed', documentation: { checkedAt: '2027-01-07T08:00:00.000Z', amendment: 'none' }, outcome: { result: 'regulation_rechecked' } }])
  for (const patch of [{ transfer: '' }, { amendment: 'decided' }, { amendment: 'unknown' }, { applicable: 'no' }]) {
    expect(await submit(documentRuleReviewAction, { ...form, ...patch, review_id: id })).toContain('ok=1')
    expect(await reviews()).toMatchObject([{ status: 'action_required', outcome: { result: 'regulation_not_proven', rulesSelected: false, canSend: false } }])
    expect((await select()).decision).toBe('held')
    expect(await submit(documentRuleReviewAction, { ...form, review_id: id })).toContain('ok=1')
    expect((await select()).decision).toBe('continue_review')
  }
})

it('en kontroll före årsskiftet, i framtiden eller utan uppgifter avvisas, och fritext avgör inte frågan', async () => {
  await select()
  const [before] = await reviews()
  for (const [patch, code] of [[{ checked_at: '2026-12-31T23:59' }, 'recheck_time_invalid'], [{ checked_at: '2027-01-07T11:01' }, 'recheck_time_invalid'],
    [{ amendment: '' }, 'ediel_rule_review_invalid'], [{ applicable: '' }, 'ediel_rule_review_invalid'], [{ reference: '' }, 'ediel_rule_review_invalid']] as const) {
    expect(await submit(documentRuleReviewAction, { ...form, ...patch, review_id: before.id })).toContain(code)
  }
  expect(await submit(resolveRuleReviewAction, { review_id: before.id, note: 'gäller nog', reference: 'x' })).toContain('ediel_rule_review_recheck_required')
  expect(await reviews()).toEqual([before])
  port.user = operatorB; port.company = companyB
  expect(await submit(documentRuleReviewAction, { ...form, review_id: before.id })).toContain('ediel_rule_review_not_found')
  expect(await reviews()).toEqual([before])
})

it('varje utfall och fel har en svensk text', () => {
  expect(RULE_REVIEW_LABELS.J12).toContain('EIFS 2025:1')
  for (const key of ['regulation_recheck_due', 'regulation_not_proven', 'regulation_rechecked', 'regulation_source_held']) expect(RULE_REVIEW_RESULTS[key]).toBeTruthy()
  for (const key of ['ediel_rule_review_recheck_required', 'ediel_rule_review_recheck_time_invalid']) expect(RULE_REVIEW_ERRORS[key]).toBeTruthy()
})
