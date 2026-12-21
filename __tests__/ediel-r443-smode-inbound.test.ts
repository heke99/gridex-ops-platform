// r443: D43.2, D43.3, D43.4, D43.5 (R44.3 rad 146–149)
// S-läge: inkommande Z14S/Z14N/Z15S/Z18S. Den riktiga extraheringen ur tråden (befintlig
// PRODAT-parser, registrets fältplacering) och databasens hållning för en person
// (20261222100500) körs; personens beslut kör den befintliga record_response_v1.
// PGlite med energidelningsregistret ur supabase/schema.sql och S-lägets framåtmigreringar.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import type { EdielMessageRow } from '@/lib/ediel/types'
import {
  activate, at, companyA, companyB, createSmodeDb, markSent, operatorA, operatorB, pointA, prepare, rows, seedCases, serial, z13s, type Row,
} from './helpers/smodeDb'

const io = vi.hoisted(() => ({ now: '', actor: '', company: '', permissions: [] as string[], db: null as unknown as PGlite }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`) } }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: vi.fn(async () => io.company) }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: vi.fn(async () => { throw new Error('not_platform_admin') }),
  requireAdminActionAccess: vi.fn(async (requirement: { allOf: string[] }) => {
    if (!requirement.allOf.every(p => io.permissions.includes(p))) throw new Error('Forbidden')
    return { userId: io.actor, companyId: io.company, permissions: io.permissions }
  }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (fn: string, args: Record<string, unknown>) => {
  const { at } = await import('./helpers/smodeDb')
  const keys = Object.keys(args)
  try {
    return { data: await at(io.db, io.now, `SELECT public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) result`, keys.map(k => args[k])), error: null }
  } catch (error) { return { data: null, error: { message: (error as Error).message } } }
} } }))
const { sModeInboundTransactions, holdInboundSModeTransactions, decideSModeInbound } = await import('@/lib/ediel/energySharing/sModeInbound')
const { decideSModeInboundAction } = await import('@/app/admin/ediel/energy-sharing/s-mode-actions')

const BEFORE = '2027-03-31T21:59:59Z' // 23:59:59 CEST 31 mars
const MIDNIGHT = '2027-03-31T22:00:00Z' // 00:00 CEST 1 april
const AFTER = '2027-04-02T08:00:00Z'
const LATE = '2027-10-31T02:30:00Z' // efter omställningen till normaltid
let db: PGlite

const calls: string[] = []
const rpcAt = (now: string) => vi.fn(async (fn: string, args: Record<string, unknown>) => {
  calls.push(fn)
  const keys = Object.keys(args)
  try {
    const data = await at(db, now, `SELECT public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) result`,
      keys.map(k => typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k]))
    return { data, error: null }
  } catch (error) {
    return { data: null, error: { message: (error as Error).message } }
  }
})

/** Tråden byggs med registrets fältplacering (prodatFaltPlacering) för varje fält. */
function wire(code: 'Z14' | 'Z15' | 'Z18', reason: string, line: string[], parties = ['22222', '11111']) {
  return EdifactEnvelopeCodec.encode({ sender: parties[0], senderQualifier: '14', receiver: parties[1], receiverQualifier: '14', environment: 'test',
    applicationReference: '23-DGI-PRODAT', interchangeReference: 'SRC', acknowledgementRequest: true, createdAt: new Date('2027-04-02T07:00:00Z'),
    messages: [{ messageReference: 'M', messageTypeToken: 'PRODAT:D:97A:UN:E2SE7A', businessSegments: [`BGM+${code}+D-1+9+AB`, 'DTM+137:202704020800:203',
      'DTM+ZZZ:1:805', `NAD+FR+${parties[0]}:160:SVK+++++++SE`, `NAD+DO+${parties[1]}:160:SVK+++++++SE`, ...line.map(s => s.replace('{reason}', reason))] }] })
}
const z14sLine = ['LIN+1++735999999999999001::9', 'DTM+90:202704010000:203', 'DTM+693:202704020900:203', 'DTM+354:15:806',
  'CCI++Z04', 'CAV+Z04', 'CCI++Z12', 'CAV+:::W', 'CCI++Z13', 'CAV+{reason}', 'CCI++Z14', 'CAV+::::8716867000030', 'CCI++Z22', 'CAV+E17',
  'CCI++Z23', 'CAV+A74', 'CCI++Z24', 'CAV+B71', 'RFF+LI:C-1', 'RFF+Z05:AAA', 'RFF+Z09:right-C-1']
const z14nLine = (reference: string, point = false) => [`LIN+1${point ? '++735999999999999001::9' : ''}`, 'CCI++Z13', 'CAV+{reason}', 'CCI++Z23', 'CAV+A13', `RFF+LI:${reference}`]
const z18sLine = ['LIN+1++735999999999999001::9', 'DTM+164:202705010000:203', 'CCI++Z13', 'CAV+{reason}', 'CCI++Z25', 'CAV+B77',
  'RFF+LI:C-1', 'RFF+Z05:AAA', 'RFF+Z09:right-C-1']

async function inbound(company: string, code: 'Z14' | 'Z15' | 'Z18', raw: string): Promise<EdielMessageRow> {
  const { rows: [row] } = await serial(() => db.query<Row>(`INSERT INTO public.ediel_messages (company_id, direction, message_family, message_code, environment, status, raw_payload)
    VALUES ($1,'inbound','PRODAT',$2,'test','received',$3) RETURNING *`, [company, code, raw]))
  return row as unknown as EdielMessageRow
}
const sent = async () => {
  await activate(db, companyA, '11111')
  const created = await prepare(db, MIDNIGHT, z13s('C-1', '202704010000'))
  const request = created.request as Row
  await markSent(db, MIDNIGHT, String(request.id))
  return request
}
const hold = (now: string, message: EdielMessageRow, actor = operatorA) =>
  holdInboundSModeTransactions(rpcAt(now), { actorUserId: actor, message, now: new Date(now) })

beforeAll(async () => { db = await createSmodeDb(); io.db = db; await seedCases(db) }, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  calls.length = 0
  await db.exec(`DELETE FROM public.ediel_energy_sharing_s_inbound; DELETE FROM public.ediel_energy_sharing_s_events;
    DELETE FROM public.ediel_energy_sharing_s_relations; DELETE FROM public.ediel_energy_sharing_s_requests;
    DELETE FROM public.ediel_energy_sharing_s_activations; DELETE FROM public.ediel_outbox; DELETE FROM public.ediel_messages;`)
})

describe('extraheringen ur tråden', { timeout: 30_000 }, () => {
  it('Z14S ger registrets fält; Z14 med Z96 är Z14N-kandidat; övriga orsaker lämnas till den ordinarie behandlingen', () => {
    const message = (code: 'Z14' | 'Z15' | 'Z18', raw: string, direction = 'inbound') =>
      ({ id: 'm', company_id: companyA, environment: 'test', direction, message_family: 'PRODAT', message_code: code, raw_payload: raw }) as unknown as EdielMessageRow
    expect(sModeInboundTransactions(message('Z14', wire('Z14', 'S19', z14sLine)))).toEqual([{ lineNo: 0, profile: 'Z14S', fields: {
      207: '22222', 208: '11111', 209: pointA, 217: 'Z04', 222: 'W', 223: 'S19', 226: 'C-1', 260: 'AAA', 302: '202704010000',
      322: 'A74', 323: 'B71', 325: 'right-C-1', 326: '202704020900', 506: '8716867000030', 508: '15:806', 513: 'E17' } }])
    expect(sModeInboundTransactions(message('Z14', wire('Z14', 'Z96', z14nLine('C-1'))))).toEqual([{ lineNo: 0, profile: 'Z14N',
      fields: { 207: '22222', 208: '11111', 223: 'Z96', 226: 'C-1', 322: 'A13' } }])
    expect(sModeInboundTransactions(message('Z18', wire('Z18', 'S19', z18sLine)))[0]).toMatchObject({ profile: 'Z18S',
      fields: { 223: 'S19', 324: 'B77', 325: 'right-C-1', 327: '202705010000' } })
    expect(sModeInboundTransactions(message('Z14', wire('Z14', 'S17', z14sLine)))).toEqual([])
    expect(sModeInboundTransactions(message('Z14', wire('Z14', 'S19', z14sLine), 'outbound'))).toEqual([])
  })
})

describe('hållning för en person', { timeout: 30_000 }, () => {
  it('före 2027-04-01 00:00 svensk tid anropas inte databasen; vid gränsen och efter hålls svaret och inget tillämpas', async () => {
    await sent()
    const message = await inbound(companyA, 'Z14', wire('Z14', 'S19', z14sLine))
    expect(await hold(BEFORE, message)).toEqual({ held: false, results: [] })
    expect(calls).toEqual([])
    const first = await hold(MIDNIGHT, message)
    expect(first).toMatchObject({ held: true, results: [{ lineNo: 0, profile: 'Z14S', result: 'held' }] })
    // Omkörning (t.ex. ny pollning) ger samma ärende; inget dubbleras.
    expect(await hold(AFTER, message)).toMatchObject({ held: true, results: [{ result: 'existing', inboundId: first.results[0].inboundId }] })
    expect(await rows(db, 'ediel_energy_sharing_s_inbound')).toEqual([expect.objectContaining({ company_id: companyA, profile: 'Z14S',
      status: 'held', hold_reason: 'awaiting_person', ediel_message_id: message.id })])
    expect(await rows(db, 'ediel_energy_sharing_s_relations')).toHaveLength(0)
    expect((await rows(db, 'ediel_energy_sharing_s_events')).filter(e => ['Z14S', 'Z14N', 'Z15S'].includes(String(e.profile)))).toEqual([])
  })

  it('personens beslut är beviset: apply kör registrets prövning och ger relationen; omkörning är idempotent', async () => {
    const request = await sent()
    const message = await inbound(companyA, 'Z14', wire('Z14', 'S19', z14sLine))
    const id = String((await hold(AFTER, message)).results[0].inboundId)
    const decide = (decision: 'apply' | 'dismiss', ref = 'granskat-underlag-1', actor = operatorA, company = companyA, now = AFTER) =>
      decideSModeInbound(rpcAt(now), { companyId: company, actorUserId: actor, environment: 'test', inboundId: id, decision, decisionRef: ref })
    await expect(decide('apply', ' ')).rejects.toThrow('ediel_smode_invalid_command')
    await expect(decide('apply', 'x', operatorB, companyA)).rejects.toThrow('ediel_smode_forbidden')
    await expect(decide('apply', 'x', operatorB, companyB)).rejects.toThrow('ediel_smode_activation_evidence_missing')
    const applied = await decide('apply')
    expect(applied).toMatchObject({ result: 'applied', response: { result: 'approved', grantAccess: false, requestId: request.id } })
    expect(await decide('apply')).toMatchObject({ result: 'existing' })
    await expect(decide('dismiss')).rejects.toThrow('ediel_smode_inbound_already_decided')
    expect(await rows(db, 'ediel_energy_sharing_s_relations')).toEqual([expect.objectContaining({ company_id: companyA, permission_ref: 'right-C-1' })])
    expect(await rows(db, 'ediel_energy_sharing_s_inbound')).toEqual([expect.objectContaining({ status: 'applied', decided_by: operatorA,
      decision_ref: 'granskat-underlag-1' })])
  })

  it('utan bolagets aktiveringsbevis skrivs inget och den befintliga behandlingen gäller', async () => {
    await sent()
    const message = await inbound(companyB, 'Z14', wire('Z14', 'S19', z14sLine))
    expect(await hold(AFTER, message, operatorB)).toEqual({ held: false, results: [{ lineNo: 0, profile: 'Z14S', result: 'not_active', inboundId: null }] })
    expect(await rows(db, 'ediel_energy_sharing_s_inbound')).toHaveLength(0)
    // Ett annat bolags meddelande kan inte hållas i A.
    await expect(holdInboundSModeTransactions(rpcAt(AFTER), { actorUserId: operatorA, now: new Date(AFTER), message: { ...message, company_id: companyA } }))
      .rejects.toThrow('ediel_smode_inbound_message_invalid')
  })

  it('Z14N: bara mot en egen Z13S-referens; med A209 hålls svaret tills ägaren svarat', async () => {
    await sent()
    expect(await hold(AFTER, await inbound(companyA, 'Z14', wire('Z14', 'Z96', z14nLine('ANNAN')))))
      .toMatchObject({ held: false, results: [{ profile: 'Z14N', result: 'not_smode' }] })
    const plain = await hold(AFTER, await inbound(companyA, 'Z14', wire('Z14', 'Z96', z14nLine('C-1'))))
    expect(plain).toMatchObject({ held: true, results: [{ profile: 'Z14N', result: 'held' }] })
    const withPoint = await hold(AFTER, await inbound(companyA, 'Z14', wire('Z14', 'Z96', z14nLine('C-1', true))))
    const held = await rows(db, 'ediel_energy_sharing_s_inbound')
    expect(held.map(r => r.hold_reason).sort()).toEqual(['a209_owner_question', 'awaiting_person'])
    for (const decision of ['apply', 'dismiss'] as const) {
      await expect(decideSModeInbound(rpcAt(AFTER), { companyId: companyA, actorUserId: operatorA, environment: 'test',
        inboundId: String(withPoint.results[0].inboundId), decision, decisionRef: 'r' })).rejects.toThrow('ediel_smode_inbound_owner_question_open')
    }
    // Avslaget utan A209 tillämpas först genom personens beslut.
    expect(await decideSModeInbound(rpcAt(AFTER), { companyId: companyA, actorUserId: operatorA, environment: 'test',
      inboundId: String(plain.results[0].inboundId), decision: 'apply', decisionRef: 'aktivt-nej' })).toMatchObject({ response: { result: 'denied' } })
  })

  it('mottagen Z18S saknar källdefinierad verkan: den hålls och kan bara avslutas av en person; samma över omställningen', async () => {
    await sent()
    const message = await inbound(companyA, 'Z18', wire('Z18', 'S19', z18sLine))
    const result = await hold(LATE, message)
    expect(result).toMatchObject({ held: true, results: [{ profile: 'Z18S', result: 'held' }] })
    const id = String(result.results[0].inboundId)
    const base = { companyId: companyA, actorUserId: operatorA, environment: 'test' as const, inboundId: id }
    await expect(decideSModeInbound(rpcAt(LATE), { ...base, decision: 'apply', decisionRef: 'r' })).rejects.toThrow('ediel_smode_inbound_no_source_effect')
    expect(await decideSModeInbound(rpcAt(LATE), { ...base, decision: 'dismiss', decisionRef: 'felriktat' })).toMatchObject({ result: 'dismissed' })
    expect(await rows(db, 'ediel_energy_sharing_s_inbound')).toEqual([expect.objectContaining({ hold_reason: 'inbound_z18s_without_source_effect', status: 'dismissed' })])
    expect(await rows(db, 'ediel_energy_sharing_s_relations')).toHaveLength(0)
  })
})

describe('personens åtgärd i administrationen', { timeout: 30_000 }, () => {
  const form = (values: Record<string, string>) => { const data = new FormData(); for (const [k, v] of Object.entries(values)) data.append(k, v); return data }
  const act = (values: Record<string, string>, actor = operatorA, company = companyA, permissions = ['ediel.energy_sharing.manage']) => {
    Object.assign(io, { now: AFTER, actor, company, permissions })
    return decideSModeInboundAction(form(values)).then(() => 'no-redirect', (error: Error) => error.message)
  }
  it('kräver behörigheten, valt bolag och ett giltigt beslut; databasen prövar på nytt', async () => {
    await sent()
    const message = await inbound(companyA, 'Z14', wire('Z14', 'S19', z14sLine))
    const id = String((await hold(AFTER, message)).results[0].inboundId)
    const valid = { inbound_id: id, environment: 'test', decision: 'apply', decision_ref: 'granskat-underlag' }
    expect(await act(valid, operatorA, companyA, [])).toBe('Forbidden')
    expect(await act({ ...valid, decision: 'approve' })).toBe('REDIRECT:/admin/ediel/energy-sharing?error=ediel_smode_invalid_command')
    expect(await act({ ...valid, environment: 'staging' })).toBe('REDIRECT:/admin/ediel/energy-sharing?error=ediel_smode_invalid_command')
    // Annat bolags person ser inte A:s ärende.
    expect(await act(valid, operatorB, companyB)).toBe('REDIRECT:/admin/ediel/energy-sharing?error=ediel_smode_activation_evidence_missing')
    expect(await rows(db, 'ediel_energy_sharing_s_relations')).toHaveLength(0)
    expect(await act(valid)).toBe('REDIRECT:/admin/ediel/energy-sharing?ok=1')
    expect(await rows(db, 'ediel_energy_sharing_s_relations')).toEqual([expect.objectContaining({ company_id: companyA })])
  })
})
