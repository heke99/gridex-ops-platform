// r443: T25, J02, M08, R14, R03, R09 (R44.3 rad 26, 47, 120, 247, 280, 286)
// Lagringen av interna regelprövningar: idempotent, bolagsbunden, låsta uppgifter,
// personligt avgörande och ingen effekt utåt. Kör migreringen i PGlite.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { asUser, callRpc, colleagueA, companyA, companyB, createRuleReviewDb, operatorA, operatorB, outsider, uid, type Row } from './helpers/ruleReviewDb'

let db: PGlite
beforeAll(async () => { db = await createRuleReviewDb() }, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => { await db.exec('BEGIN') })
afterEach(async () => { await db.exec('ROLLBACK') })

const review = (patch: Row = {}) => ({ environment: 'test', ruleId: 'Sak.S07', subjectType: 'energy_sharing_case', subjectKey: uid(31),
  status: 'action_required', inputRefs: { source: 'synthetic' }, outcome: { status: 'investigate', canSend: false }, ruleEdition: 'R44.3:test',
  lockedFacts: { requestedStart: '202704010000' }, ...patch })
const record = (patch: Row = {}, company = companyA, actor: string | null = null) =>
  callRpc(db, 'gridex_ediel_rule_review_record_v1', { p_company_id: company, p_actor_user_id: actor, p_review: review(patch) })
const act = (id: string, action: string, input: Row, actor = operatorA, company = companyA) =>
  callRpc(db, 'gridex_ediel_rule_review_act_v1', { p_company_id: company, p_actor_user_id: actor, p_review_id: id, p_action: action, p_input: input })
const idOf = (receipt: { data: unknown }) => (receipt.data as { id: string }).id
const events = async () => (await db.query<{ event_type: string }>('SELECT event_type FROM ediel_rule_review_events ORDER BY created_at')).rows.map(row => row.event_type)

it('sparar en prövning en gång och loggar bara verkliga ändringar', async () => {
  const first = await record()
  expect(first).toMatchObject({ error: null, data: { result: 'created', status: 'action_required' } })
  expect(await record()).toMatchObject({ data: { result: 'unchanged', id: idOf(first) } })
  expect(await record({ outcome: { status: 'continue_checks', canSend: false }, status: 'observed' })).toMatchObject({ data: { result: 'changed', id: idOf(first) } })
  expect((await db.query('SELECT id FROM ediel_rule_reviews')).rows).toHaveLength(1)
  expect(await events()).toEqual(['created', 'reviewed'])
})

it('låsta uppgifter kan inte ändras och effekt utåt kan inte sparas', async () => {
  await record()
  expect((await record({ lockedFacts: { requestedStart: '202704040000' } })).error).toMatchObject({ message: 'ediel_rule_review_locked_fact_changed' })
  expect((await record({ lockedFacts: {} })).error).toMatchObject({ message: 'ediel_rule_review_locked_fact_changed' })
  // En ny uppgift, t.ex. styrkt mottagningstid, får läggas till men är sedan låst.
  expect((await record({ lockedFacts: { requestedStart: '202704010000', k02: 'a' } })).error).toBeNull()
  expect((await record({ lockedFacts: { requestedStart: '202704010000', k02: 'b' } })).error).toMatchObject({ message: 'ediel_rule_review_locked_fact_changed' })
  for (const outcome of [{ canSend: true }, { grantAccess: true }]) {
    expect((await record({ subjectKey: uid(32), outcome })).error).toMatchObject({ code: '23514' })
  }
})

it('avgörs bara av en behörig person i bolaget, med besked som grund', async () => {
  const id = idOf(await record())
  for (const [actor, company] of [[outsider, companyA], [operatorB, companyA]] as const) {
    expect((await act(id, 'resolve', { note: 'x', reference: 'y' }, actor, company)).error).toMatchObject({ message: 'ediel_rule_review_forbidden' })
  }
  expect((await act(id, 'resolve', { note: 'x', reference: 'y' }, operatorB, companyB)).error).toMatchObject({ message: 'ediel_rule_review_not_found' })
  expect((await act(id, 'resolve', { note: 'Startdatumet står kvar.' })).error).toMatchObject({ message: 'ediel_rule_review_reference_required' })
  expect((await act(id, 'assign', { responsibleUserId: operatorB })).error).toMatchObject({ message: 'ediel_rule_review_responsible_invalid' })
  expect((await act(id, 'assign', { responsibleUserId: colleagueA })).data).toMatchObject({ result: 'assigned' })
  expect((await act(id, 'resolve', { note: 'Startdatumet står kvar.', reference: 'besked-1' })).data).toMatchObject({ result: 'resolved' })
  expect((await db.query('SELECT status, responsible_user_id, resolved_by, resolution_reference FROM ediel_rule_reviews')).rows)
    .toEqual([{ status: 'resolved', responsible_user_id: colleagueA, resolved_by: operatorA, resolution_reference: 'besked-1' }])
})

it('ett avgörande står kvar tills nytt underlag kräver åtgärd', async () => {
  const id = idOf(await record())
  await act(id, 'resolve', { note: 'Klart.', reference: 'besked-1' })
  expect(await record()).toMatchObject({ data: { result: 'unchanged', status: 'resolved' } })
  expect(await record({ status: 'observed', inputRefs: { source: 'ny' } })).toMatchObject({ data: { result: 'changed', status: 'resolved' } })
  expect(await record({ inputRefs: { source: 'avvikande' } })).toMatchObject({ data: { status: 'action_required' } })
  expect(await events()).toEqual(['created', 'resolved', 'reviewed', 'reopened'])
})

it('ett annat bolag ser inget och ingen klient kan skriva', async () => {
  await record()
  await record({ subjectKey: uid(33) }, companyB)
  const visible = (user: string) => asUser(db, user, async () => ({
    reviews: (await db.query('SELECT company_id FROM ediel_rule_reviews')).rows,
    events: (await db.query('SELECT company_id FROM ediel_rule_review_events')).rows,
  }))
  expect(await visible(operatorA)).toEqual({ reviews: [{ company_id: companyA }], events: [{ company_id: companyA }] })
  expect(await visible(operatorB)).toEqual({ reviews: [{ company_id: companyB }], events: [{ company_id: companyB }] })
  expect(await visible(outsider)).toEqual({ reviews: [], events: [] })
  for (const sql of ['UPDATE ediel_rule_reviews SET status=status', 'DELETE FROM ediel_rule_review_events']) {
    await expect(asUser(db, operatorA, () => db.query(sql))).rejects.toThrow(/permission denied/)
  }
})

it('tabellerna är klassade, har restriktivt bolagsskydd och funktionerna är stängda för klienter', async () => {
  const tables = ['ediel_rule_reviews', 'ediel_rule_review_events']
  const { rows } = await db.query<Row>(`SELECT c.relname, c.relrowsecurity AND c.relforcerowsecurity AS secured, k.kind, EXISTS (
      SELECT FROM pg_policy p WHERE p.polrelid = c.oid AND NOT p.polpermissive AND p.polcmd = '*' AND pg_get_expr(p.polqual, p.polrelid) LIKE '%company_id%') AS guarded
    FROM pg_class c LEFT JOIN platform_table_classification k ON k.table_name = c.relname WHERE c.relname = ANY($1)`, [tables])
  expect(rows).toHaveLength(2)
  for (const row of rows) expect(row).toMatchObject({ secured: true, kind: 'tenant', guarded: true })
  const open = await db.query(`SELECT p.proname FROM pg_proc p WHERE p.proname LIKE 'gridex_ediel_rule_review_%' AND (p.proconfig IS NULL
    OR has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))`)
  expect(open.rows).toEqual([])
})
