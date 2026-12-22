// r443: D43.6, R21 (R44.3 rad 150, 298)
// Handläggarens beslut om bakåtdaterad S19 (Sak.S07): bara en post som hålls för
// retroactive_sak_s07, bara med referens till ett uttryckligt besked, utan att ändra fält eller
// undertyp. Godkänt prövas mot 21-dagarsregeln; avslag skickas aldrig. Sändningsreservationen
// håller inte längre en godkänd bakåtdaterad post för F302. PGlite med energidelningsregistret ur
// supabase/schema.sql och S-lägets framåtmigreringar; syntetiska data.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { decideSModeRetroactive } from '@/lib/ediel/energySharing/sMode'
import {
  activate, at, claim, companyA, companyB, createSmodeDb, customerA, operatorA, operatorB, prepare, preparedMessage, rows,
  seedCases, serial, z13s, type Row,
} from './helpers/smodeDb'

const BEFORE = '2027-03-31T21:59:59Z'
const AFTER = '2027-04-10T08:00:00Z' // 10 april: F302 1 april är bakåtdaterad
let db: PGlite

const rpcAt = (now: string) => async (fn: string, args: Record<string, unknown>) => {
  const keys = Object.keys(args)
  try {
    return { data: await at(db, now, `SELECT public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) result`,
      keys.map(k => args[k])), error: null }
  } catch (error) {
    return { data: null, error: { message: (error as Error).message } }
  }
}
const decide = (requestId: unknown, decision: 'approved' | 'rejected', decisionRef = 'besked-2027-04-09-punkt-1', now = AFTER,
  company = companyA, actor = operatorA) =>
  decideSModeRetroactive(rpcAt(now), { companyId: company, actorUserId: actor, environment: 'test', requestId: String(requestId), decision, decisionRef })
const retro = async (reference: string) => {
  const created = (await prepare(db, AFTER, z13s(reference, '202704010000'))).request as Row
  expect(created).toMatchObject({ status: 'held', hold_reason: 'retroactive_sak_s07' })
  return created
}
const state = async (id: unknown) => (await serial(() => db.query<Row>(`SELECT status, hold_reason, hold_until::text, fields, transaction_type,
  requested_start, retro_decision, retro_decision_ref, retro_decided_by, outbox_message_id FROM public.ediel_energy_sharing_s_requests WHERE id = $1`, [id]))).rows[0]
/** Tidigare skickad utgående PRODAT Z13 för samma kund och motpart (t.ex. VH eller V). */
const priorZ13 = (sentAt: string, purpose: string) => serial(() => db.query(`INSERT INTO public.ediel_messages (company_id, direction, message_family,
  message_code, environment, status, customer_id, receiver_ediel_id, message_sent_at, parsed_payload)
  VALUES ($1,'outbound','PRODAT','Z13','test','sent',$2,'22222',$3,$4)`, [companyA, customerA, sentAt, JSON.stringify({ requestedCapability: purpose })]))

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

describe('D43.6 beslut om bakåtdaterad S19', { timeout: 30_000 }, () => {
  it('utan beslut håller reservationen posten; VH för samma punkt följt av godkänd S19 reserveras utan ändrade fält', async () => {
    const entry = await retro('R-1')
    // Utan beslut kan posten inte reserveras.
    await expect(claim(db, AFTER, String(entry.id), await preparedMessage(db))).rejects.toThrow('ediel_smode_request_not_ready')
    // En tidigare VH (historik, S18) för samma kund och motpart räknas också (H s. 202 gäller PRODAT Z13);
    // dess utfall är okänt, så posten hålls för en person, som släpper den.
    await priorZ13('2027-04-05T08:00:00Z', 'history')
    const before = await state(entry.id)
    const decided = await decide(entry.id, 'approved')
    expect(decided).toMatchObject({ result: 'approved', request: { status: 'held', hold_reason: 'repeat_answer_pending', hold_until: '2027-04-27',
      retro_decision: 'approved', retro_decision_ref: 'besked-2027-04-09-punkt-1', retro_decided_by: operatorA } })
    expect(await at(db, AFTER, `SELECT public.gridex_ediel_smode_decide_repeat_hold_v1($1,$2,'test',$3,'release','vh-annan-fraga') result`,
      [companyA, operatorA, entry.id])).toMatchObject({ result: 'release', request: { status: 'ready', hold_reason: null, repeat_decision: 'release' } })
    const after = await state(entry.id)
    expect({ fields: after.fields, type: after.transaction_type, start: after.requested_start })
      .toEqual({ fields: before.fields, type: 'S19', start: '202704010000' })
    // Reservationen prövar F302 på nytt men håller inte en godkänd post.
    const message = await preparedMessage(db, companyA, {}, { requestId: String(entry.id) })
    expect(await claim(db, AFTER, String(entry.id), message)).toMatchObject({ result: 'claimed', request: { status: 'ready', outbox_message_id: message } })
    const events = (await rows(db, 'ediel_energy_sharing_s_events')).map(event => `${event.outcome}:${event.reason}`)
    expect(events).toEqual(expect.arrayContaining(['held:retroactive_decision:approved', 'released:repeat_person:release', 'claimed:outbox_message']))
  })

  it('godkänd bakåtdaterad S19 hålls av 21-dagarsregeln efter en tidigare energidelnings-Z13', async () => {
    const entry = await retro('R-2')
    await priorZ13('2027-04-05T08:00:00Z', 'energy_sharing')
    expect(await decide(entry.id, 'approved')).toMatchObject({ result: 'approved',
      request: { status: 'held', hold_reason: 'repeat_answer_pending', hold_until: '2027-04-27', retro_decision: 'approved' } })
    // Släppet dag 22 sker genom den vanliga bevakningen; F302 håller den inte igen.
    expect(await at(db, '2027-04-26T21:59:59Z', `SELECT public.gridex_ediel_smode_release_holds_v1($1,$2,'test') result`, [companyA, operatorA])).toBe(0)
    expect(await at(db, '2027-04-26T22:00:00Z', `SELECT public.gridex_ediel_smode_release_holds_v1($1,$2,'test') result`, [companyA, operatorA])).toBe(1)
    expect(await claim(db, '2027-04-26T22:00:00Z', String(entry.id), await preparedMessage(db, companyA, {}, { requestId: String(entry.id) }))).toMatchObject({ result: 'claimed' })
  })

  it('avslag skickas aldrig; beslutet är slutligt och idempotent', async () => {
    const entry = await retro('R-3')
    expect(await decide(entry.id, 'rejected', 'besked-nej')).toMatchObject({ result: 'rejected', request: { status: 'withdrawn', retro_decision: 'rejected' } })
    expect(await decide(entry.id, 'rejected', 'besked-nej')).toMatchObject({ result: 'existing' })
    await expect(decide(entry.id, 'approved')).rejects.toThrow('ediel_smode_retroactive_already_decided')
    await expect(claim(db, AFTER, String(entry.id), await preparedMessage(db))).rejects.toThrow('ediel_smode_request_not_ready')
    expect(await state(entry.id)).toMatchObject({ status: 'withdrawn', outbox_message_id: null })
  })

  it('bara en post som hålls för Sak.S07, med beskedets referens, i rätt bolag och från 2027-04-01', async () => {
    const entry = await retro('R-4')
    await expect(decide(entry.id, 'approved', '')).rejects.toThrow('ediel_smode_invalid_command')
    await expect(decide(entry.id, 'approved', ' mellanslag ')).rejects.toThrow('ediel_smode_invalid_command')
    await expect(decideSModeRetroactive(rpcAt(AFTER), { companyId: companyA, actorUserId: operatorA, environment: 'test',
      requestId: String(entry.id), decision: 'maybe' as never, decisionRef: 'x' })).rejects.toThrow('ediel_smode_invalid_command')
    // Annat bolags handläggare och annat bolag ser inte posten.
    await expect(decide(entry.id, 'approved', 'x', AFTER, companyA, operatorB)).rejects.toThrow('ediel_smode_forbidden')
    await activate(db, companyB, '11111')
    await expect(decide(entry.id, 'approved', 'x', AFTER, companyB, operatorB)).rejects.toThrow('ediel_smode_request_not_found')
    await expect(decide(entry.id, 'approved', 'x', BEFORE)).rejects.toThrow('ediel_smode_before_effective_date')
    // En post som inte är bakåtdaterad tas inte emot.
    const normal = (await prepare(db, AFTER, z13s('R-5', '202705010000'))).request as Row
    expect(normal.status).toBe('ready')
    await expect(decide(normal.id, 'approved')).rejects.toThrow('ediel_smode_retroactive_not_held')
    expect(await state(entry.id)).toMatchObject({ status: 'held', hold_reason: 'retroactive_sak_s07', retro_decision: null })
  })
})
