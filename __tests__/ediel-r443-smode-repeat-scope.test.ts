// r443: R21 (R44.3 rad 298), D43.1
// 21-dagarsregeln för Z13S enligt källan (20261223700200): H s. 202 §11.3.4–11.3.6 och Svk18.
//  1. Godkänd tidigare begäran startar ingen period; nekad (aktivt/passivt) spärrar till och med
//     D+21; obesvarad inom sin period hålls för en person (källan tyst, D03), som kan dra tillbaka
//     eller släppa, men aldrig förbi en nekad.
//  2. Nyckeln är motpart, kund och anläggning (tillkommande anläggningar får begäras direkt);
//     profil (Z13V/S17 → Z13S/S19), ändamål och avtal skiljer inte.
//  3. En begäran 31 mars hålls till och med 21 april och släpps 22 april 00:00 svensk tid, också
//     när startpunkten ligger över sommartidsomställningen.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  activate, at, caseA, companyA, createSmodeDb, customerA, markSent, operatorA, pointA, prepare, releaseHolds, rows, seedCases,
  serial, uid, z13s, type Row,
} from './helpers/smodeDb'

const caseC = uid(35), pointC = '735999999999999009'
const MAR31 = '2027-03-31T10:00:00Z' // 12:00 CEST 31 mars
const APR1 = '2027-04-01T08:00:00Z' // 10:00 CEST 1 april
let db: PGlite
const request = (result: Row) => result.request as Row
const state = async (id: unknown) => (await serial(() => db.query<Row>(`SELECT status, hold_reason, hold_until::text, repeat_decision
  FROM public.ediel_energy_sharing_s_requests WHERE id = $1`, [id]))).rows[0]
const decide = (id: unknown, decision: string, ref = 'person-beslut-1', now = APR1) =>
  at<Row>(db, now, `SELECT public.gridex_ediel_smode_decide_repeat_hold_v1($1,$2,'test',$3,$4,$5) result`, [companyA, operatorA, id, decision, ref])

/** V-flödets Z13 (t.ex. Z13V S17 31 mars) med tillstånd i given status, för en punkt eller (null) alla. */
async function vFlow(sentAt: string, status: string, point: string | null = pointA) {
  return serial(async () => {
    const message = (await db.query<{ id: string }>(`INSERT INTO public.ediel_messages (company_id, direction, message_family, message_code,
      environment, status, customer_id, receiver_ediel_id, message_sent_at, parsed_payload)
      VALUES ($1,'outbound','PRODAT','Z13','test','sent',$2,'22222',$3,'{}') RETURNING id`, [companyA, customerA, sentAt])).rows[0].id
    let mp: string | null = null
    if (point) {
      // En anläggning per mätpunkt (site_id är NOT NULL i produktionen).
      mp = (await db.query<{ id: string }>(`INSERT INTO public.metering_points (company_id, metering_point_id, site_id) VALUES ($1,$2,md5('site:'||$2)::uuid) RETURNING id`,
        [companyA, point])).rows[0].id
    }
    const permission = (await db.query<{ id: string }>(`INSERT INTO public.metering_permissions (company_id, customer_id, metering_point_id,
      status, outbound_z13_message_id) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [companyA, customerA, mp, status, message])).rows[0].id
    return permission
  })
}
const setPermission = (id: string, status: string) =>
  serial(() => db.query(`UPDATE public.metering_permissions SET status = $2 WHERE id = $1`, [id, status]))

beforeAll(async () => {
  db = await createSmodeDb()
  await seedCases(db)
  // Ärende C: samma kund, en annan anläggning.
  await db.query(`INSERT INTO public.energy_sharing_cases (id, company_id, customer_id, metering_point_id, status, notified_at, confirmed_at, created_by)
    VALUES ($1,$2,$3,$4,'bekraftad','2027-01-10T10:00:00Z','2027-01-20T10:00:00Z',$5)`, [caseC, companyA, customerA, pointC, operatorA])
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_relations;
    DELETE FROM public.ediel_energy_sharing_s_requests; DELETE FROM public.ediel_energy_sharing_s_activations;
    DELETE FROM public.ediel_outbox; DELETE FROM public.metering_permissions; DELETE FROM public.metering_points;
    DELETE FROM public.ediel_messages;`)
  await activate(db, companyA, '11111')
})

describe('21-dagarsregeln: godkänd, nekad och obesvarad tidigare begäran', { timeout: 30_000 }, () => {
  it.each([
    ['approved', null, null], ['active', null, null], ['ended', null, null],
    ['rejected_active', 'repeat_21_days', '2027-04-22'], ['rejected_passive_timeout', 'repeat_21_days', '2027-04-22'],
    ['z13_sent', 'repeat_answer_pending', '2027-04-22'], ['waiting_for_customer_approval', 'repeat_answer_pending', '2027-04-22'],
    ['partially_approved', 'repeat_answer_pending', '2027-04-22'], ['z14_received', 'repeat_answer_pending', '2027-04-22'],
  ])('tidigare Z13V 31 mars i status %s', async (status, reason, until) => {
    await vFlow(MAR31, status)
    const created = request(await prepare(db, APR1, z13s('A-1')))
    expect(created).toMatchObject(reason ? { status: 'held', hold_reason: reason, hold_until: until } : { status: 'ready', hold_reason: null })
  })

  it('obesvarad avgörs när svaret kommer: godkänd → fri, nekad → till och med 21 april', async () => {
    const approvedLater = await vFlow(MAR31, 'z13_sent')
    const a = request(await prepare(db, APR1, z13s('B-1', '202705010000')))
    expect(a).toMatchObject({ status: 'held', hold_reason: 'repeat_answer_pending' })
    expect(await releaseHolds(db, '2027-04-05T08:00:00Z')).toBe(0) // fortfarande obesvarad
    await setPermission(approvedLater, 'approved')
    expect(await releaseHolds(db, '2027-04-06T08:00:00Z')).toBe(1)
    expect((await markSent(db, '2027-04-06T08:00:00Z', String(a.id))).result).toBe('sent')

    await db.exec(`DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_requests;`)
    const deniedLater = await vFlow(MAR31, 'waiting_for_customer_approval')
    const b = request(await prepare(db, APR1, z13s('B-2')))
    await setPermission(deniedLater, 'rejected_active')
    expect(await releaseHolds(db, '2027-04-06T08:00:00Z')).toBe(0)
    expect(await state(b.id)).toMatchObject({ status: 'held', hold_reason: 'repeat_21_days', hold_until: '2027-04-22' })
    expect(await releaseHolds(db, '2027-04-21T21:59:59Z')).toBe(0) // 23:59:59 CEST 21 april
    expect(await releaseHolds(db, '2027-04-21T22:00:00Z')).toBe(1) // 00:00 CEST 22 april
  })

  it('personen kan dra tillbaka eller släppa förbi en obesvarad, men aldrig förbi en nekad', async () => {
    await vFlow(MAR31, 'z13_sent')
    const w = request(await prepare(db, APR1, z13s('P-1')))
    expect(await decide(w.id, 'withdraw', 'kunden-avstar')).toMatchObject({ result: 'withdraw', request: { status: 'withdrawn' } })
    expect(await decide(w.id, 'withdraw', 'kunden-avstar')).toMatchObject({ result: 'existing' })
    await expect(decide(w.id, 'release')).rejects.toThrow('ediel_smode_repeat_already_decided')
    expect(await releaseHolds(db, '2027-05-01T08:00:00Z')).toBe(0)
    expect(await state(w.id)).toMatchObject({ status: 'withdrawn' })

    const r = request(await prepare(db, APR1, z13s('P-2')))
    await expect(decide(r.id, 'release', '')).rejects.toThrow('ediel_smode_invalid_command')
    expect(await decide(r.id, 'release')).toMatchObject({ result: 'release', request: { status: 'ready', repeat_decision: 'release' } })
    expect((await markSent(db, APR1, String(r.id))).result).toBe('sent')

    // En nekad begäran för samma anläggning: personens släpp lämnar posten spärrad till dag 22.
    await db.exec(`DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_requests;`)
    await vFlow('2027-03-30T10:00:00Z', 'rejected_active')
    const d = request(await prepare(db, APR1, z13s('P-3')))
    expect(d).toMatchObject({ status: 'held', hold_reason: 'repeat_answer_pending', hold_until: '2027-04-22' })
    expect(await decide(d.id, 'release')).toMatchObject({ request: { status: 'held', hold_reason: 'repeat_21_days', hold_until: '2027-04-21' } })
    await expect(decide(d.id, 'withdraw', 'annat')).rejects.toThrow('ediel_smode_repeat_already_decided')
    // Bara en post som hålls för en person kan beslutas.
    const plain = request(await prepare(db, APR1, z13s('P-4', '202704050000', { 208: '33333' })))
    await expect(decide(plain.id, 'release')).rejects.toThrow('ediel_smode_repeat_not_held_for_person')
  })
})

describe('rad 298: nyckeln är motpart, kund och anläggning', { timeout: 30_000 }, () => {
  it('Z13V/S17 31 mars och Z13S/S19 1 april för olika anläggningar går båda; samma anläggning hålls, oavsett profil, ändamål eller avtal', async () => {
    const v = await vFlow(MAR31, 'z13_sent', pointA)
    const other = request(await prepare(db, APR1, z13s('R-1'), companyA, operatorA, caseC))
    expect(other).toMatchObject({ status: 'ready' })
    expect((await markSent(db, APR1, String(other.id))).result).toBe('sent')
    for (const [ref, patch] of [['R-2', {}], ['R-3', { 323: 'B72' }], ['R-4', { 261: 'nytt-avtal' }], ['R-5', { 222: 'D', 513: 'E18' }]] as const) {
      expect(request(await prepare(db, APR1, z13s(ref, '202704050000', patch)))).toMatchObject({ status: 'held', hold_reason: 'repeat_answer_pending', hold_until: '2027-04-22' })
    }
    // Ärende C:s sända Z13S spärrar inte ärende A:s anläggningar och omvänt.
    await setPermission(v, 'rejected_active')
    expect(await releaseHolds(db, '2027-04-02T08:00:00Z')).toBe(0)
    expect((await rows(db, 'ediel_energy_sharing_s_requests', companyA)).filter(r => r.case_id === caseA).map(r => r.hold_reason))
      .toEqual(['repeat_21_days', 'repeat_21_days', 'repeat_21_days', 'repeat_21_days'])
    // Upprepning av 31 mars-frågan hålls till och med 21 april; 22 april släpps en i taget.
    expect(await releaseHolds(db, '2027-04-21T21:59:59Z')).toBe(0)
    expect(await releaseHolds(db, '2027-04-21T22:00:00Z')).toBe(1)
    expect(await releaseHolds(db, '2027-04-21T22:00:00Z')).toBe(0)
  })

  it('V-tillstånd utan punkt gäller alla anläggningar; samma punkt i annan skrivform räknas', async () => {
    await vFlow(MAR31, 'rejected_active', null)
    expect(request(await prepare(db, APR1, z13s('N-1'), companyA, operatorA, caseC))).toMatchObject({ status: 'held', hold_reason: 'repeat_21_days' })
    await db.exec(`DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_requests;
      DELETE FROM public.metering_permissions; DELETE FROM public.metering_points; DELETE FROM public.ediel_messages;`)
    await vFlow(MAR31, 'rejected_active', `735 999-999 999 999 009`)
    expect(request(await prepare(db, APR1, z13s('N-2'), companyA, operatorA, caseC))).toMatchObject({ status: 'held', hold_reason: 'repeat_21_days' })
    expect(request(await prepare(db, APR1, z13s('N-3')))).toMatchObject({ status: 'ready' })
  })

  it('samtidig reservation: olika anläggningar går båda, samma anläggning en', async () => {
    const [a, c] = [request(await prepare(db, APR1, z13s('K-1'))), request(await prepare(db, APR1, z13s('K-2'), companyA, operatorA, caseC))]
    const a2 = request(await prepare(db, APR1, z13s('K-3')))
    const results = await Promise.all([a, c, a2].map(entry => markSent(db, APR1, String(entry.id))))
    expect(results[1].result).toBe('sent')
    expect([results[0].result, results[2].result].sort()).toEqual(['held', 'sent'])
    expect(await rows(db, 'ediel_outbox')).toHaveLength(2)
  })

  it('samtidigt personbeslut och bevakning ger ett utfall', async () => {
    const v = await vFlow(MAR31, 'z13_sent')
    const entry = request(await prepare(db, APR1, z13s('C-1')))
    await setPermission(v, 'approved')
    const [decided, released] = await Promise.allSettled([decide(entry.id, 'withdraw', 'dra-tillbaka'), releaseHolds(db, APR1)])
    const final = await state(entry.id)
    if (decided.status === 'fulfilled') {
      expect(final).toMatchObject({ status: 'withdrawn' })
      expect(released).toMatchObject({ status: 'fulfilled', value: 0 })
    } else {
      expect(final).toMatchObject({ status: 'ready', repeat_decision: null })
      expect(decided.reason.message).toBe('ediel_smode_repeat_not_held_for_person')
    }
  })
})

describe('startpunkten i svensk kalenderdag', { timeout: 30_000 }, () => {
  it.each([
    ['27 mars 23:59:59 CET', '2027-03-27T22:59:59Z', '2027-04-18'],
    ['28 mars 00:30 CET (natten för sommartid)', '2027-03-27T23:30:00Z', '2027-04-19'],
    ['31 mars 23:59:59 CEST', '2027-03-31T21:59:59Z', '2027-04-22'],
    ['1 april 00:00 CEST', '2027-03-31T22:00:00Z', '2027-04-23'],
  ])('nekad Z13 sänd %s', async (_label, sentAt, until) => {
    await vFlow(sentAt, 'rejected_passive_timeout')
    expect(request(await prepare(db, '2027-04-02T08:00:00Z', z13s('D-1', '202704050000')))).toMatchObject({ status: 'held', hold_reason: 'repeat_21_days', hold_until: until })
  })

  it('S-läget är stängt 2027-03-31 23:59:59 svensk tid och öppet 00:00', async () => {
    await expect(prepare(db, '2027-03-31T21:59:59Z', z13s('X-1'))).rejects.toThrow('ediel_smode_before_effective_date')
    await expect(releaseHolds(db, '2027-03-31T21:59:59Z')).rejects.toThrow('ediel_smode_before_effective_date')
    expect(request(await prepare(db, '2027-03-31T22:00:00Z', z13s('X-1')))).toMatchObject({ status: 'ready' })
  })
})
