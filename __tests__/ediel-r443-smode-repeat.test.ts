// r443: R21 (R44.3 rad 298)
// 21-dagarsregeln (Z13-UPPREPNING-FRIST, H s. 202, Svk18) vid själva sändningsreservationen:
// låst per bolag, miljö, motpart och kund, med varje tidigare ej godkänd utgående Z13 för samma
// anläggning (skickad, avslagen eller reserverad Z13S och övriga Z13, t.ex. Z13V i P 26.A, oavsett
// ändamål), ny prövning när en spärr släpps och ny F302-prövning vid sändning. Ny begäran tillåts
// från sändningsdagen + 22 (svensk dag); en obesvarad tidigare begäran hålls för en person.
// PGlite kör S-lägets framåtmigreringar; samtidiga anrop körs som serialiserade transaktioner.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  activate, at, caseB, claim, companyA, companyB, createSmodeDb, customerA, customerB, markSent, operatorA, operatorB,
  prepare, preparedMessage, releaseHolds, rows, seedCases, serial, z13s, type Row,
} from './helpers/smodeDb'

const MIDNIGHT = '2027-03-31T22:00:00Z' // 00:00 CEST 1 april
const START = '202705150000'
let db: PGlite
const request = (result: Row) => result.request as Row
const ready = async (reference: string, now = MIDNIGHT, patch: Record<string, string> = {}) =>
  request(await prepare(db, now, z13s(reference, patch[302] ?? START, patch)))
const state = async (id: unknown) => (await serial(() => db.query<Row>(`SELECT status, hold_reason, hold_until::text, outbox_message_id
  FROM public.ediel_energy_sharing_s_requests WHERE id = $1`, [id]))).rows[0]
const sentCount = async () => (await rows(db, 'ediel_energy_sharing_s_requests')).filter(row => row.status === 'sent').length

/** Tidigare utgående PRODAT Z13 (t.ex. Z13V i P 26.A), sänd vid sentAt. */
function priorZ13(sentAt: string, patch: { company?: string, customer?: string, receiver?: string, purpose?: string | null } = {}) {
  return serial(() => db.query(`INSERT INTO public.ediel_messages (company_id, direction, message_family, message_code, environment, status,
      customer_id, receiver_ediel_id, message_sent_at, parsed_payload) VALUES ($1,'outbound','PRODAT','Z13','test','sent',$2,$3,$4,$5)`,
  [patch.company ?? companyA, patch.customer ?? customerA, patch.receiver ?? '22222', sentAt,
    JSON.stringify(patch.purpose === null ? {} : { requestedCapability: patch.purpose ?? 'energy_sharing' })]))
}

beforeAll(async () => {
  db = await createSmodeDb()
  await seedCases(db)
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_relations;
    DELETE FROM public.ediel_energy_sharing_s_requests; DELETE FROM public.ediel_energy_sharing_s_activations;
    DELETE FROM public.ediel_outbox; DELETE FROM public.ediel_messages;`)
  await activate(db, companyA, '11111')
})

describe('R21 vid sändningsreservationen', { timeout: 30_000 }, () => {
  it('samtidiga reservationer till samma motpart, kund och anläggning: en går till utkorgen, de andra hålls för en person', async () => {
    const [first, second, third] = [await ready('C-1'), await ready('C-2'), await ready('C-3')]
    const results = await Promise.all([first, second, third].map(entry => markSent(db, MIDNIGHT, String(entry.id))))
    expect(results.map(result => result.result).sort()).toEqual(['held', 'held', 'sent'])
    expect(await rows(db, 'ediel_outbox')).toHaveLength(1)
    for (const held of results.filter(result => result.result === 'held')) {
      expect(request(held)).toMatchObject({ status: 'held', hold_reason: 'repeat_answer_pending', hold_until: '2027-04-23', outbox_message_id: null })
    }
    // Dubbelkörning ändrar ingenting.
    for (const entry of [first, second, third]) {
      const before = await state(entry.id)
      if (before.status === 'held') await expect(markSent(db, MIDNIGHT, String(entry.id))).rejects.toThrow('ediel_smode_request_not_ready')
    }
    expect(await rows(db, 'ediel_outbox')).toHaveLength(1)
    expect(await sentCount()).toBe(1)
  })

  it('låset per motpart och kund hålls under reservationen och gäller bara samma nyckel', async () => {
    const same = await ready('L-1')
    const other = await ready('L-2', MIDNIGHT, { 208: '33333' })
    const [m1, m2] = [await preparedMessage(db, companyA, {}, { requestId: String(same.id) }), await preparedMessage(db, companyA, {}, { requestId: String(other.id) })]
    const advisory = () => db.query<{ n: number }>(`SELECT count(*)::int n FROM pg_locks WHERE locktype = 'advisory' AND granted`)
    await serial(async () => {
      await db.exec(`BEGIN; SELECT set_config('test.now', '${MIDNIGHT}', true)`)
      try {
        expect((await advisory()).rows[0].n).toBe(0)
        await db.query(`SELECT public.gridex_ediel_smode_outbox_claim_v1($1,$2,'test',$3,$4)`, [companyA, operatorA, same.id, m1])
        expect((await advisory()).rows[0].n).toBe(1)
        await db.query(`SELECT public.gridex_ediel_smode_outbox_claim_v1($1,$2,'test',$3,$4)`, [companyA, operatorA, other.id, m2])
        expect((await advisory()).rows[0].n).toBe(2)
      } finally {
        await db.exec('ROLLBACK')
      }
    })
    expect(await state(same.id)).toMatchObject({ status: 'ready', outbox_message_id: null })
  })

  it('två spärrade poster släpps en i taget och skickas aldrig samma dag', async () => {
    await markSent(db, MIDNIGHT, String((await ready('S-1')).id))
    const h1 = await ready('S-2', '2027-04-05T08:00:00Z')
    const h2 = await ready('S-3', '2027-04-05T08:00:00Z')
    for (const held of [h1, h2]) expect(held).toMatchObject({ status: 'held', hold_reason: 'repeat_answer_pending', hold_until: '2027-04-23' })
    expect(await releaseHolds(db, '2027-04-22T21:59:59Z')).toBe(0) // 23:59:59 CEST 22 april, sista dag i perioden
    const day21 = '2027-04-22T22:00:00Z' // 00:00 CEST 23 april
    expect(await releaseHolds(db, day21)).toBe(1)
    expect(await releaseHolds(db, day21)).toBe(0) // den andra väntar på den släppta
    const [released, waiting] = (await state(h1.id)).status === 'ready' ? [h1, h2] : [h2, h1]
    expect(await state(waiting.id)).toMatchObject({ status: 'held', hold_until: '2027-04-23' })
    // Samtidig sändning av båda: bara den släppta kan reserveras.
    const both = await Promise.allSettled([markSent(db, day21, String(released.id)), markSent(db, day21, String(waiting.id))])
    expect(both[0]).toMatchObject({ status: 'fulfilled', value: { result: 'sent' } })
    expect(both[1]).toMatchObject({ status: 'rejected', reason: expect.objectContaining({ message: 'ediel_smode_request_not_ready' }) })
    // Ny prövning när spärren släpps: den skickade posten ger en ny dag.
    expect(await releaseHolds(db, day21)).toBe(0)
    expect(await state(waiting.id)).toMatchObject({ status: 'held', hold_reason: 'repeat_answer_pending', hold_until: '2027-05-15' })
    expect(await releaseHolds(db, '2027-05-14T21:59:59Z')).toBe(0)
    expect(await releaseHolds(db, '2027-05-14T22:00:00Z')).toBe(1)
    expect((await markSent(db, '2027-05-14T22:00:00Z', String(waiting.id))).result).toBe('sent')
    const sentDays = (await rows(db, 'ediel_energy_sharing_s_requests')).filter(row => row.status === 'sent')
      .map(row => new Date(String(row.sent_at)).toISOString())
    expect(sentDays.sort()).toEqual(['2027-03-31T22:00:00.000Z', '2027-04-22T22:00:00.000Z', '2027-05-14T22:00:00.000Z'])
  })

  it('en tidigare Z13 räknas oavsett ändamål och profil; annan motpart, kund eller bolag räknas inte', async () => {
    await priorZ13('2027-03-31T10:00:00Z', { receiver: '33333' })
    await priorZ13('2027-03-31T10:00:00Z', { customer: customerB })
    await priorZ13('2027-03-31T10:00:00Z', { company: companyB })
    const free = await ready('V-0')
    expect(free.status).toBe('ready')
    // Z13V för datadelning (S17) 31 mars (P 26.A), sänd 12:00 CEST, utan känt utfall: hålls för en person.
    await priorZ13('2027-03-31T10:00:00Z', { purpose: null })
    expect(await ready('V-1')).toMatchObject({ status: 'held', hold_reason: 'repeat_answer_pending', hold_until: '2027-04-22' })
    // Posten som redan var fri prövas på nytt vid reservationen.
    expect(request(await markSent(db, MIDNIGHT, String(free.id)))).toMatchObject({ status: 'held', hold_until: '2027-04-22' })
    expect(await rows(db, 'ediel_outbox')).toHaveLength(0)
    // Hålls till och med 21 april; perioden för en Z13 31 mars slutar 21 april (Svk18).
    expect(await releaseHolds(db, '2027-04-21T21:59:59Z')).toBe(0) // 23:59:59 CEST 21 april
    expect(await releaseHolds(db, '2027-04-21T22:00:00Z')).toBe(1) // 00:00 CEST 22 april
  })

  it('ett meddelande bundet till en godkänd Z13S spärrar inte en ny', async () => {
    const first = await ready('G-1', MIDNIGHT, { 302: '202704010000' })
    const sent = request(await markSent(db, MIDNIGHT, String(first.id)))
    await serial(() => db.query(`UPDATE public.ediel_messages SET message_sent_at = $2, customer_id = $3, receiver_ediel_id = '22222',
      parsed_payload = '{"requestedCapability":"energy_sharing"}' WHERE id = $1`, [sent.outbox_message_id, MIDNIGHT, customerA]))
    expect(await ready('G-0', '2027-04-02T08:00:00Z')).toMatchObject({ status: 'held' })
    await at(db, '2027-04-02T08:00:00Z', `SELECT public.gridex_ediel_smode_record_response_v1($1,$2,'test','Z14S','svar-g1',$3) result`, [companyA, operatorA,
      JSON.stringify({ 207: '22222', 208: '11111', 209: '735999999999999001', 217: 'Z04', 222: 'W', 223: 'S19', 226: 'G-1', 260: 'AAA',
        302: '202704010000', 322: 'A74', 323: 'B71', 325: 'right-g1', 326: '202704020900', 506: '8716867000030', 508: '15:806', 513: 'E17' })])
    expect(await ready('G-2', '2027-04-02T08:00:00Z')).toMatchObject({ status: 'ready' })
  })

  it.each([
    ['dag 21 00:00', '2027-04-21T22:00:00Z', 'held'], // 00:00 CEST 22 april, sista dag i perioden
    ['dag 21 23:59:59', '2027-04-22T21:59:59Z', 'held'], // 23:59:59 CEST 22 april
    ['dag 22', '2027-04-22T22:00:00Z', 'ready'], // 00:00 CEST 23 april
  ])('%s efter en Z13S sänd 00:30 CEST 1 april (UTC 31 mars), vid skapande och vid reservation', async (_label, instant, expected) => {
    const prior = await ready('P-1')
    const pending = await ready('Q-1')
    expect((await markSent(db, '2027-03-31T22:30:00Z', String(prior.id))).result).toBe('sent')
    const created = await ready('R-1', instant)
    expect(created.status).toBe(expected)
    if (expected === 'held') expect(created.hold_until).toBe('2027-04-23')
    const reserved = await markSent(db, instant, String(pending.id))
    expect(reserved.result).toBe(expected === 'held' ? 'held' : 'sent')
    if (expected === 'held') expect(request(reserved)).toMatchObject({ hold_reason: 'repeat_answer_pending', hold_until: '2027-04-23' })
  })

  it('F302 prövas på nytt vid reservationen; retroaktiv post släpps aldrig av spärrsläppet', async () => {
    const late = await ready('F-1', MIDNIGHT, { 302: '202704010000' })
    const onDay = await ready('F-2', MIDNIGHT, { 302: '202704010000', 208: '33333' })
    expect([late.status, onDay.status]).toEqual(['ready', 'ready'])
    expect((await markSent(db, '2027-04-01T21:59:59Z', String(onDay.id))).result).toBe('sent') // 23:59:59 CEST 1 april
    const held = await markSent(db, '2027-04-01T22:00:00Z', String(late.id)) // 00:00 CEST 2 april
    expect(request(held)).toMatchObject({ status: 'held', hold_reason: 'retroactive_sak_s07', hold_until: null, outbox_message_id: null })
    expect(await releaseHolds(db, '2027-06-01T08:00:00Z')).toBe(0)
    expect(await state(late.id)).toMatchObject({ status: 'held', hold_reason: 'retroactive_sak_s07' })
  })

  it('annat bolags begäran till samma motpart påverkas inte och kan inte reservera A:s post', async () => {
    await activate(db, companyB, '11111')
    const a = await ready('T-1')
    expect((await markSent(db, MIDNIGHT, String(a.id))).result).toBe('sent')
    const b = request(await prepare(db, MIDNIGHT, z13s('T-1', START), companyB, operatorB, caseB))
    expect(b.status).toBe('ready')
    expect((await markSent(db, MIDNIGHT, String(b.id), companyB, operatorB)).result).toBe('sent')
    const a2 = await ready('T-2')
    await expect(claim(db, MIDNIGHT, String(a2.id), await preparedMessage(db, companyB), companyB, operatorB)).rejects.toThrow('ediel_smode_request_not_found')
    expect(await state(a2.id)).toMatchObject({ status: 'held', hold_until: '2027-04-23' })
  })
})
