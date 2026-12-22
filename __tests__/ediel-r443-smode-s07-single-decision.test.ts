// r443: D43.6, R14, R03 (R44.3 rad 150, 247, 280)
// Sak.S07: ett beslut styr både regelprövningen (ediel_rule_reviews, sharing_start) och S-posten.
// Granskning av delivery2, punkt 5. PGlite med regelprövningarna (20261223200100) och S-lägets
// framåtmigreringar; syntetiska data.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  activate, at, caseA, companyA, createSmodeDb, operatorA, prepare, seedCases, serial, z13s, type Row,
} from './helpers/smodeDb'

const AFTER = '2027-04-10T08:00:00Z' // F302 1 april är bakåtdaterad
const REF = 'besked-2027-04-09-punkt-1'
let db: PGlite

const decide = (requestId: unknown, decision: 'approved' | 'rejected', ref = REF, actor = operatorA) =>
  at(db, AFTER, `SELECT public.gridex_ediel_smode_decide_retroactive_v1($1,$2,'test',$3,$4,$5) result`, [companyA, actor, requestId, decision, ref])
const actOnReview = (reviewId: unknown, reference: string | null = REF) =>
  serial(() => db.query<Row>(`SELECT public.gridex_ediel_rule_review_act_v1($1,$2,$3,'resolve',$4) result`,
    [companyA, operatorA, reviewId, JSON.stringify({ note: 'Avgjort i regelprövningen.', ...(reference ? { reference } : {}) })]))
const review = async (subjectKey: string, requestedStart: string, status = 'action_required', ref: string | null = null) =>
  (await serial(() => db.query<Row>(`INSERT INTO public.ediel_rule_reviews (company_id, environment, rule_id, subject_type, subject_key, status,
      input_refs, outcome, locked_facts, rule_edition, review_hash, resolved_at, resolved_by, resolution, resolution_reference)
    VALUES ($1,'test','Sak.S07','sharing_start',$2,$3,'{}','{"result":"earlier_start_question"}',$4,'ed-1',repeat('a',64),
      CASE WHEN $3 = 'resolved' THEN now() END, CASE WHEN $3 = 'resolved' THEN $5::uuid END, CASE WHEN $3 = 'resolved' THEN 'tidigare' END, $6)
    RETURNING id`, [companyA, subjectKey, status, JSON.stringify({ requestedStart }), operatorA, ref]))).rows[0].id
const reviewState = async (id: unknown) => (await serial(() => db.query<Row>(`SELECT status, resolution_reference, resolved_by
  FROM public.ediel_rule_reviews WHERE id = $1`, [id]))).rows[0]
const requestState = async (id: unknown) => (await serial(() => db.query<Row>(`SELECT status, hold_reason, retro_decision, retro_decision_ref
  FROM public.ediel_energy_sharing_s_requests WHERE id = $1`, [id]))).rows[0]
const events = async () => (await serial(() => db.query<Row>(`SELECT review_id, event_type, reference FROM public.ediel_rule_review_events
  ORDER BY created_at, id`))).rows
const held = async (reference: string, start = '202704010000') => {
  const created = (await prepare(db, AFTER, z13s(reference, start))).request as Row
  expect(created).toMatchObject({ status: 'held', hold_reason: 'retroactive_sak_s07' })
  return created
}

beforeAll(async () => {
  db = await createSmodeDb()
  await seedCases(db)
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`DELETE FROM public.ediel_rule_review_events; DELETE FROM public.ediel_rule_reviews;
    DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_relations;
    DELETE FROM public.ediel_energy_sharing_s_requests; DELETE FROM public.ediel_energy_sharing_s_activations;
    DELETE FROM public.test_permissions WHERE permission = 'metering.write'`)
  await db.query(`INSERT INTO public.test_permissions VALUES ($1,$2,'metering.write')`, [operatorA, companyA])
  await activate(db, companyA, '11111')
})

describe('Sak.S07 avgörs med ett beslut', () => {
  it('godkänt S-beslut avgör postens och anmälans prövning med samma besked; annan start lämnas', async () => {
    const entry = await held('S07-1')
    const own = await review(`${caseA}:${entry.id}`, '202704010000')
    const notice = await review(String(caseA), '202704010000')
    const other = await review(`${caseA}:00000000-0000-4000-8000-000000000999`, '202703150000')
    const result = (await decide(entry.id, 'approved')) as Row
    expect(result).toMatchObject({ result: 'approved', reviewsResolved: 2 })
    expect(await requestState(entry.id)).toMatchObject({ status: 'ready', retro_decision: 'approved', retro_decision_ref: REF })
    expect(await reviewState(own)).toMatchObject({ status: 'resolved', resolution_reference: REF, resolved_by: operatorA })
    expect(await reviewState(notice)).toMatchObject({ status: 'resolved', resolution_reference: REF })
    expect(await reviewState(other)).toMatchObject({ status: 'action_required' })
    expect(await events())
      .toEqual(expect.arrayContaining([{ review_id: own, event_type: 'resolved', reference: REF }, { review_id: notice, event_type: 'resolved', reference: REF }]))
    // Samma beslut igen ändrar ingenting.
    expect(await decide(entry.id, 'approved')).toMatchObject({ result: 'existing' })
    expect(await events()).toHaveLength(2)
  }, 30_000)

  it('avslag drar tillbaka posten och avgör prövningen; inget skickas', async () => {
    const entry = await held('S07-2')
    const own = await review(`${caseA}:${entry.id}`, '202704010000')
    await decide(entry.id, 'rejected')
    expect(await requestState(entry.id)).toMatchObject({ status: 'withdrawn', retro_decision: 'rejected' })
    expect(await reviewState(own)).toMatchObject({ status: 'resolved', resolution_reference: REF })
  }, 30_000)

  it('prövningen kan inte avgöras vid sidan av medan posten hålls; efter S-beslutet är den redan avgjord', async () => {
    const entry = await held('S07-3')
    const own = await review(`${caseA}:${entry.id}`, '202704010000')
    const notice = await review(String(caseA), '202704010000')
    await expect(actOnReview(own)).rejects.toThrow('ediel_smode_s07_decided_by_request_decision')
    await expect(actOnReview(notice)).rejects.toThrow('ediel_smode_s07_decided_by_request_decision')
    expect(await reviewState(own)).toMatchObject({ status: 'action_required' })
    expect(await requestState(entry.id)).toMatchObject({ status: 'held', retro_decision: null })
    await decide(entry.id, 'approved')
    expect((await actOnReview(own, 'besked-annat')).rows[0].result).toMatchObject({ result: 'unchanged', status: 'resolved' })
    expect(await reviewState(own)).toMatchObject({ status: 'resolved', resolution_reference: REF })
  }, 30_000)

  it('en prövning utan hållen post avgörs som förut', async () => {
    const lone = await review(String(caseA), '202703010000')
    await actOnReview(lone, 'besked-annat')
    expect(await reviewState(lone)).toMatchObject({ status: 'resolved', resolution_reference: 'besked-annat' })
  }, 30_000)

  it('redan avgjord prövning med annat besked stoppar S-beslutet; samma besked godtas', async () => {
    const entry = await held('S07-4')
    await review(`${caseA}:${entry.id}`, '202704010000', 'resolved', 'besked-X')
    await expect(decide(entry.id, 'approved', 'besked-Y')).rejects.toThrow('ediel_smode_s07_reference_mismatch')
    expect(await requestState(entry.id)).toMatchObject({ status: 'held', retro_decision: null })
    expect(await decide(entry.id, 'approved', 'besked-X')).toMatchObject({ result: 'approved', reviewsResolved: 0 })
  }, 30_000)

  it('utan behörighet för prövningen ändras varken post eller prövning', async () => {
    const entry = await held('S07-5')
    const own = await review(`${caseA}:${entry.id}`, '202704010000')
    await db.exec(`DELETE FROM public.test_permissions WHERE permission = 'metering.write'`)
    await expect(decide(entry.id, 'approved')).rejects.toThrow('ediel_smode_s07_review_forbidden')
    expect(await requestState(entry.id)).toMatchObject({ status: 'held', retro_decision: null })
    expect(await reviewState(own)).toMatchObject({ status: 'action_required' })
  }, 30_000)

  it('S-beslut och avgörande i regelprövningen samtidigt: bara S-beslutets besked gäller', async () => {
    const entry = await held('S07-6')
    const own = await review(`${caseA}:${entry.id}`, '202704010000')
    // Båda låser prövningsraden; vilken ordning de än får avgörs prövningen bara med S-beslutets besked.
    const outcomes = await Promise.allSettled([actOnReview(own, 'besked-annat'), decide(entry.id, 'approved')])
    expect(outcomes[0].status).toBe('rejected')
    expect(outcomes[1].status).toBe('fulfilled')
    expect(await reviewState(own)).toMatchObject({ status: 'resolved', resolution_reference: REF })
    expect((await events()).filter(event => event.review_id === own).map(event => event.reference)).toEqual([REF])
  }, 30_000)
})
