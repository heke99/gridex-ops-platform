// r443: D43.2, D43.3, D43.4, D43.5 (R44.3 rad 146–149)
// S-läge, del 2: Z14S mot skickad Z13S, beständigt Z14N-avslag, Z15S-avslut för rätt
// relation och utgående Z18S med bevakning. PGlite med energidelningsregistret ur
// supabase/schema.sql och framåtmigreringarna 20261222100000/20261222100100; syntetiska
// data. Endast behörighetsfunktioner, auth.uid() och klockan är ersatta.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SharingProof, SharingTransaction } from '@/lib/ediel/energySharing/profileReview'
import { prepareSModeEnd, recordSModeResponse } from '@/lib/ediel/energySharing/sMode'
import {
  activate, at, caseB, claim, companyA, companyB, createSmodeDb, markSent, operatorA, operatorB, pointA, pointA2, pointB,
  prepare, rows, seedCases, z13s, type Row,
} from './helpers/smodeDb'

const MIDNIGHT = '2027-03-31T22:00:00Z' // 00:00 CEST 1 april
const AFTER = '2027-04-02T08:00:00Z'
let db: PGlite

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
  await activate(db, companyB, '11111')
})

async function sent(reference: string, now = MIDNIGHT, company = companyA) {
  const actor = company === companyA ? operatorA : operatorB
  const created = (await prepare(db, now, z13s(reference, '202704010000'), company, actor, company === companyA ? undefined : caseB)).request as Row
  await markSent(db, now, String(created.id), company, actor)
  return created
}
const respond = (profile: string, source: string, fields: Record<string, string>, now = AFTER, company = companyA) =>
  at<Row>(db, now, `SELECT public.gridex_ediel_smode_record_response_v1($1,$2,'test',$3,$4,$5) result`,
    [company, company === companyA ? operatorA : operatorB, profile, source, JSON.stringify(fields)])
const z14s = (reference: string, patch: Record<string, string> = {}) => ({
  207: '22222', 208: '11111', 209: pointA, 217: 'Z04', 222: 'W', 223: 'S19', 226: reference, 260: 'AAA', 302: '202704010000',
  322: 'A74', 323: 'B71', 325: 'right-' + reference, 326: '202704020900', 506: '8716867000030', 508: '15:806', 513: 'E17', ...patch,
}) as Record<string, string>
const z14n = (reference: string, reason: string, patch: Record<string, string> = {}) =>
  ({ 207: '22222', 208: '11111', 223: 'Z96', 226: reference, 322: reason, ...patch }) as Record<string, string>
const z15s = (permission: string, patch: Record<string, string> = {}) => ({
  207: '22222', 208: '11111', 209: pointA, 223: 'S19', 226: 'Z15-' + permission, 260: 'AAA', 322: 'A75', 324: 'B77',
  325: permission, 327: '202705010000', ...patch,
}) as Record<string, string>
const z18s = (permission: string, patch: Record<string, string> = {}) => ({
  207: '11111', 208: '22222', 209: pointA, 223: 'S19', 226: 'Z18-' + permission, 260: 'AAA', 324: 'B77', 325: permission,
  327: '202705010000', ...patch,
}) as Record<string, string>
const current = (permission: string, now: string, company = companyA) =>
  at<boolean>(db, now, `SELECT public.gridex_ediel_smode_relation_current_v1($1,'test',$2) result`, [company, permission])
const prepareEnd = (fields: Record<string, string>, now = AFTER) =>
  at<Row>(db, now, `SELECT public.gridex_ediel_smode_prepare_z18s_v1($1,$2,'test',$3) result`, [companyA, operatorA, JSON.stringify(fields)])
const monitors = (now: string) =>
  at<Row[]>(db, now, `SELECT public.gridex_ediel_smode_overdue_end_monitors_v1($1,$2,'test') result`, [companyA, operatorA])
async function approved(reference: string, patch: Record<string, string> = {}) {
  await sent(reference)
  const result = await respond('Z14S', 'svar-' + reference, z14s(reference, patch))
  expect(result.result).toBe('approved')
  return result
}

describe('D43.2 Z14S mot skickad Z13S', { timeout: 30_000 }, () => {
  it('matchande svar ger relation, redovisar inkommande F327 som ignorerad och ger ingen åtkomst i sig', async () => {
    const request = await sent('Q-1')
    const result = await respond('Z14S', 'svar-1', z14s('Q-1', { 327: '202705010000' }))
    expect(result).toMatchObject({ result: 'approved', ignored: ['327'], grantAccess: false, requestId: request.id })
    const [relation] = await rows(db, 'ediel_energy_sharing_s_relations')
    expect(relation).toMatchObject({ company_id: companyA, permission_ref: 'right-Q-1', metering_point_id: pointA, grid_area: 'AAA',
      relation_start: '202704010000', decision_time: '202704020900', end_at: null })
    expect((await rows(db, 'ediel_energy_sharing_s_requests'))[0].status).toBe('approved')
    // F302 202704010000 är normaltid UTC+1, dvs. 01:00 CEST: rätten gäller först då.
    expect(await current('right-Q-1', '2027-03-31T22:59:59Z')).toBe(false)
    expect(await current('right-Q-1', '2027-03-31T23:00:00Z')).toBe(true)
    expect(await current('right-Q-1', AFTER, companyB)).toBe(false)
  })

  it('godtar en ingående punkt ur ärendets punktregister', async () => {
    await sent('Q-2')
    expect((await respond('Z14S', 'svar-2', z14s('Q-2', { 209: pointA2 }))).result).toBe('approved')
  })

  it.each([
    [{ 226: 'OTHER' }, 'no_matching_request'], [{ 207: '33333' }, 'parties'], [{ 208: '99999' }, 'parties'],
    [{ 223: 'S17' }, 'profile'], [{ 223: 'S18' }, 'profile'], [{ 302: '202704020000' }, 'request'], [{ 217: 'E' }, 'request'],
    [{ 222: 'M' }, 'request'], [{ 506: '8716867000031' }, 'request'], [{ 513: 'E18' }, 'request'], [{ 323: 'B72' }, 'request'],
    [{ 321: '202706010000' }, 'request'], [{ 322: 'A75' }, 'approval'], [{ 508: '60:806' }, 'approval'], [{ 326: '202702300000' }, 'approval'],
    [{ 209: pointB }, 'relation'], [{ 260: 'AAAA' }, 'relation'], [{ 325: '' }, 'relation'], [{ 999: 'x' }, 'field_unknown'],
  ])('ändrat svarsfält %j ger utredning utan relation', async (patch, reason) => {
    await sent('Q-3')
    const result = await respond('Z14S', 'svar-3', z14s('Q-3', patch as Record<string, string>))
    expect(result).toMatchObject({ result: 'investigate', reason, grantAccess: false })
    expect(await rows(db, 'ediel_energy_sharing_s_relations')).toHaveLength(0)
    expect((await rows(db, 'ediel_energy_sharing_s_requests'))[0].status).toBe('sent')
  })

  it('ej skickad begäran, annat bolags referens och upprepad F325 ger utredning; samma källa är idempotent', async () => {
    await prepare(db, MIDNIGHT, z13s('Q-4', '202704010000'))
    expect(await respond('Z14S', 'svar-4', z14s('Q-4'))).toMatchObject({ result: 'investigate', reason: 'request_not_open' })
    await sent('Q-5', MIDNIGHT, companyB)
    expect(await respond('Z14S', 'svar-5', z14s('Q-5'))).toMatchObject({ result: 'investigate', reason: 'no_matching_request' })
    await approved('Q-6')
    expect(await respond('Z14S', 'svar-Q-6', z14s('Q-6'))).toMatchObject({ result: 'duplicate' })
    await expect(respond('Z14S', 'svar-Q-6', z14s('Q-6', { 209: pointA2 }))).rejects.toThrow('ediel_smode_source_conflict')
    expect(await respond('Z14S', 'svar-6b', z14s('Q-6', { 209: pointA2 }))).toMatchObject({ result: 'investigate', reason: 'permission_exists' })
  })
})

describe('D43.3 Z14N avslag', { timeout: 30_000 }, () => {
  it('A13 ger beständigt avslag som varken senare Z14S eller ny kvittering ändrar', async () => {
    const request = await sent('N-1')
    const result = await respond('Z14N', 'nej-1', z14n('N-1', 'A13', { 209: pointA, 325: 'x' }))
    expect(result).toMatchObject({ result: 'denied', ignored: ['209', '325'], grantAccess: false })
    expect(await respond('Z14S', 'svar-n1', z14s('N-1'))).toMatchObject({ result: 'investigate', reason: 'denial_final' })
    const bound = (await rows(db, 'ediel_energy_sharing_s_requests'))[0]
    expect(await claim(db, AFTER, String(request.id), String(bound.outbox_message_id))).toMatchObject({ result: 'existing', request: { status: 'denied' } })
    expect(await respond('Z14N', 'nej-1b', z14n('N-1', 'A13'))).toMatchObject({ result: 'investigate', reason: 'denial_final' })
    expect(await rows(db, 'ediel_energy_sharing_s_relations')).toHaveLength(0)
    expect(await current('right-N-1', AFTER)).toBe(false)
    // Avslaget är ej godkänt: en ny Z13S hålls till och med sändningsdagen + 21 (Svk18).
    expect((await prepare(db, AFTER, z13s('N-2', '202704030000'))).request).toMatchObject({ status: 'held', hold_reason: 'repeat_21_days', hold_until: '2027-04-23' })
  })

  it('A76 kräver 21 dagar utan godkännande räknat i svensk tid', async () => {
    await sent('N-3') // 00:00 CEST 1 april
    expect(await respond('Z14N', 'nej-3a', z14n('N-3', 'A76'), '2027-04-21T21:59:59Z')).toMatchObject({ result: 'investigate', reason: 'a76_before_21_days' })
    expect(await respond('Z14N', 'nej-3b', z14n('N-3', 'A76'), '2027-04-21T22:00:00Z')).toMatchObject({ result: 'denied' })
  })

  it.each([[{ 223: 'S19' }, 'denial_requires_z96'], [{ 322: 'A74' }, 'denial_reason'], [{ 207: '33333' }, 'parties']])(
    'otillräckligt underlag %j går till utredning', async (patch, reason) => {
      await sent('N-4')
      expect(await respond('Z14N', 'nej-4', z14n('N-4', 'A13', patch))).toMatchObject({ result: 'investigate', reason })
      expect((await rows(db, 'ediel_energy_sharing_s_requests'))[0].status).toBe('sent')
    })
})

describe('D43.4 Z15S avslut för verifierad relation', { timeout: 30_000 }, () => {
  it('S19, rätt relation, B77 och A75 avslutar vid F327 bara den relationen', async () => {
    await approved('E-1')
    await approved('E-2', { 209: pointA2 })
    await sent('E-3', MIDNIGHT, companyB)
    await respond('Z14S', 'svar-E-3', z14s('E-3', { 209: pointB, 325: 'right-E-1' }), AFTER, companyB)
    const result = await respond('Z15S', 'slut-1', z15s('right-E-1', { 217: 'Z04', 508: '15:806' }))
    expect(result).toMatchObject({ result: 'ended', ignored: ['217', '508'], grantAccess: false })
    // F327 202705010000 = 2027-04-30T23:00Z (normaltid UTC+1).
    expect(await current('right-E-1', '2027-04-30T22:59:59Z')).toBe(true)
    expect(await current('right-E-1', '2027-04-30T23:00:00Z')).toBe(false)
    expect(await current('right-E-2', '2027-05-02T08:00:00Z')).toBe(true)
    expect(await current('right-E-1', '2027-05-02T08:00:00Z', companyB)).toBe(true)
    expect(await respond('Z15S', 'slut-1b', z15s('right-E-1'))).toMatchObject({ result: 'investigate', reason: 'already_ended' })
  })

  it('E37 godtas på inkommande Z15S', async () => {
    await approved('E-4')
    expect(await respond('Z15S', 'slut-4', z15s('right-E-4', { 324: 'E37' }))).toMatchObject({ result: 'ended' })
  })

  it.each([
    [{ 322: 'A74' }, 'termination'], [{ 324: 'ABC' }, 'termination'], [{ 327: '202703010000' }, 'termination'],
    [{ 327: '202702300000' }, 'termination'], [{ 209: pointA2 }, 'relation'], [{ 260: 'BBB' }, 'relation'],
    [{ 223: 'S17' }, 'profile'], [{ 207: '33333' }, 'parties'], [{ 325: 'unknown' }, 'no_matching_relation'],
  ])('%j stoppas och relationen ändras inte', async (patch, reason) => {
    await approved('E-5')
    expect(await respond('Z15S', 'slut-5', z15s('right-E-5', patch as Record<string, string>))).toMatchObject({ result: 'investigate', reason })
    expect((await rows(db, 'ediel_energy_sharing_s_relations'))[0]).toMatchObject({ end_at: null, end_source: null })
  })
})

describe('D43.5 Z18S eget avslut', { timeout: 30_000 }, () => {
  it('giltig profil ger köpost och bevakning utan sändningsrätt; rätten upphör vid F327; uteblivet svar listas', async () => {
    await approved('S-1')
    const result = await prepareEnd(z18s('right-S-1'))
    expect(result).toMatchObject({ result: 'monitoring', monitorEnd: true, canSend: false })
    const relation = result.relation as Row
    expect(String(relation.end_queue_key)).toMatch(/^smode-z18s-[0-9a-f]{64}$/)
    expect(await prepareEnd(z18s('right-S-1'))).toMatchObject({ result: 'existing' })
    await expect(prepareEnd(z18s('right-S-1', { 226: 'Z18-other' }))).rejects.toThrow('ediel_smode_relation_already_ending')
    expect(await current('right-S-1', '2027-04-30T22:59:59Z')).toBe(true)
    expect(await current('right-S-1', '2027-04-30T23:00:00Z')).toBe(false)
    expect(await monitors('2027-04-30T22:59:59Z')).toEqual([])
    expect(await monitors('2027-04-30T23:00:00Z')).toEqual([{ relationId: relation.id, permissionRef: 'right-S-1',
      endTime: '202705010000', endQueueKey: relation.end_queue_key }])
    expect(await respond('Z15S', 'slut-S-1', z15s('right-S-1'), '2027-05-02T08:00:00Z')).toMatchObject({ result: 'ended' })
    expect(await monitors('2027-05-02T08:00:00Z')).toEqual([])
  })

  it.each([[{ 222: '' }], [{ 222: 'W' }], [{ 506: '' }], [{ 506: '8716867000030' }], [{ 217: 'Z04' }], [{ 508: '15:806' }], [{ 322: 'A75' }]])(
    'fält %j stoppas utan bevakning', async patch => {
      await approved('S-2')
      await expect(prepareEnd(z18s('right-S-2', patch as Record<string, string>))).rejects.toThrow('ediel_smode_field_not_allowed')
      expect((await rows(db, 'ediel_energy_sharing_s_relations'))[0]).toMatchObject({ end_source: null, end_queue_key: null })
    })

  it('E37, fel relation och okänd F325 stoppas', async () => {
    await approved('S-3')
    await expect(prepareEnd(z18s('right-S-3', { 324: 'E37' }))).rejects.toThrow('ediel_smode_end_reason_invalid')
    await expect(prepareEnd(z18s('right-S-3', { 209: pointA2 }))).rejects.toThrow('ediel_smode_relation_mismatch')
    await expect(prepareEnd(z18s('right-S-3', { 207: '22222', 208: '11111' }))).rejects.toThrow('ediel_smode_relation_mismatch')
    await expect(prepareEnd(z18s('other'))).rejects.toThrow('ediel_smode_relation_not_found')
    await expect(prepareEnd(z18s('right-S-3', { 327: '202703010000' }))).rejects.toThrow('ediel_smode_fields_invalid')
  })

  it('delat tillstånd: Z18S för uppdrag A avslutar bara A:s F325 på samma punkt', async () => {
    await approved('S-A')
    await approved('S-B')
    await prepareEnd(z18s('right-S-A'))
    expect(await current('right-S-A', '2027-05-02T08:00:00Z')).toBe(false)
    expect(await current('right-S-B', '2027-05-02T08:00:00Z')).toBe(true)
    await expect(prepareEnd(z18s('right-S-B', { 226: 'Z18-right-S-A' }))).rejects.toThrow('ediel_smode_reference_conflict')
    expect(await prepareEnd(z18s('right-S-B'))).toMatchObject({ result: 'monitoring' })
  })
})

describe('operativ anropare för svar och eget avslut', { timeout: 30_000 }, () => {
  const scope = { tenant: companyA, principal: '11111', counterpart: '22222', point: pointA, reference: 'Z18-right-OP', environment: 'test' } as const
  const proof: SharingProof = {
    scope, source: 'godkänd relation', direction: 'E17', at: AFTER, profile: 'Z18S', edition: 'P27', role: 'DGI',
    purpose: 'energy_sharing', quarter: true, partyAndMandateVerified: true, communicationVerified: true, permissionBasisVerified: true,
    agreement: 'avtal', grid: 'AAA', permission: 'right-OP', customerPurpose: 'B71', requested: '202704010000', fixedEnd: null,
    relationStart: '202704010000', decisionTime: '202704020900', original: 'Z13S', termination: { reason: 'B77', time: '202705010000', status: 'A75' },
  }
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    const keys = Object.keys(args)
    return { data: await at(db, AFTER, `SELECT public.${fn}(${keys.map((k, n) => `${k} => $${n + 1}`).join(', ')}) result`,
      keys.map(k => typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k])), error: null }
  })

  it('Z18S går till databasen först när granskaren ger bevakning', async () => {
    await approved('OP')
    rpc.mockClear()
    const tx: SharingTransaction = { at: AFTER, profile: 'Z18S', fields: z18s('right-OP') }
    const command = { companyId: companyA, actorUserId: operatorA, environment: 'test' as const, scope, proof, tx }
    expect(await prepareSModeEnd(rpc, { ...command, tx: { ...tx, fields: { ...tx.fields, 222: '' } } })).toMatchObject({ result: 'investigate' })
    expect(rpc).not.toHaveBeenCalled()
    const done = await prepareSModeEnd(rpc, command)
    expect(done).toMatchObject({ result: 'recorded', review: { reason: 'D43.5', monitorEnd: true, canSend: false }, data: { result: 'monitoring' } })
    // Granskarens utredning av ett inkommande svar sparas, men avslutar inte relationen.
    const z15: SharingTransaction = { at: AFTER, profile: 'Z15S', fields: { ...z15s('right-OP'), 322: 'A74' } }
    rpc.mockClear()
    expect(await recordSModeResponse(rpc, { ...command, sourceReference: 'slut-op', tx: z15,
      scope: { ...scope, reference: 'Z15-right-OP' }, proof: { ...proof, profile: 'Z15S', scope: { ...scope, reference: 'Z15-right-OP' } } }))
      .toMatchObject({ result: 'investigate', data: { result: 'investigate', event: { reason: 'review:termination', source_reference: 'slut-op' } } })
    expect(rpc.mock.calls.map(([fn]) => fn)).toEqual(['gridex_ediel_smode_record_review_hold_v1'])
    expect((await rows(db, 'ediel_energy_sharing_s_relations'))[0]).toMatchObject({ end_source: 'Z18S', end_confirmed_at: null })
  })
})
