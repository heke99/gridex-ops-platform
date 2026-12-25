// r4456: 12.4, TR.27–30, A-BLANK-CRLF
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { companies, noticeWire, receive, smtpEnvironment, startSupplyReceptionStack } from './helpers/supplyReceptionStack'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { msg } from './fixtures/prodat-prior-flow'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name:string, args?:Record<string,unknown>) => {
    const reply = client.rpc(name, args)
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})

beforeAll(async () => {
  for (const [k,v] of Object.entries(smtpEnvironment)) vi.stubEnv(k,v)
  io.db = await startSupplyReceptionStack(async db => {
    for (const file of ['20270103140000_ediel_test_system_traffic','20270103150000_ediel_file_contrl_every_family','20270120563001_received_prodat_blank_endings']) await applyForwardMigration(db,file)
    await applyForwardMigration(db, '20270120602000_ediel_prodat_receive_every_subtype')
  })
},300000)
afterAll(async () => { vi.unstubAllEnvs(); expect(delivery).not.toHaveBeenCalled(); await io.db?.close() })

it.each(['reference','UD','IT'])('receives and answers a Z04A with NAD %s', async party => {
  const c = companies[['reference','UD','IT'].indexOf(party)]
  const clean = noticeWire(c,{document:'202612221200',start:'202701150000',subtype:'A'})
  const raw = clean.split("'").map(segment => segment.startsWith('NAD+'+party+'+') ? segment.replace(/\+SE$/, '+  ') : segment).join("'")
  if (party !== 'reference') expect(raw).not.toBe(clean)
  const id = await receive(io.db,c,raw)
  await processInboundEdielMessage({ actorUserId:c.actor, edielMessageId:id })
  const {rows} = await io.db.query("select message_family,ack_outcome from ediel_messages where related_message_id=$1 order by 1",[id])
  expect(rows).toEqual([{message_family:'APERAK',ack_outcome:'positive'}, {message_family:'CONTRL',ack_outcome:'positive'}])
},120000)

it('leaves other messages, party identities and non-blank or escaped data untouched', async () => {
  const clean = noticeWire(companies[0], { document: '202612221200', start: '202701150000', subtype: 'A' })
  const modify = (role: string, value: string) => clean.split("'").map(segment =>
    segment.startsWith('NAD+' + role + '+') ? segment.replace(/\+SE$/, value) : segment).join("'")
  const blank = modify('UD', '+   ')
  const read = async (wire: string) => (await io.db.query<{value: string}>(
    'select gridex_received_sources.received_prodat_spacing_v1($1) as value', [wire])).rows[0].value
  expect(await read(blank)).toBe(modify('UD', '+'))
  for (const raw of [
    modify('FR', '+  '), modify('DO', '+  '), modify('IT', '+S '), modify('UD', '+? '),
    modify('IT', '?+  '), blank.replace('BGM+Z04', 'BGM+Z03'), blank.replace('PRODAT:D:', 'UTILTS:D:'),
    blank.replace('BGM+Z04', 'BGM+Z02'),
  ]) {
    expect(raw).not.toBe(blank)
    expect(await read(raw)).toBe(raw)
  }
})

// FK-PF-Z14N-209 permits an omitted identity. The physical line number remains required.
it.each(['LIN+1', 'LIN+1 ', 'LIN+1+ ', 'LIN+1++  ', 'LIN+ '])('Z14N application plan for %s', async line => {
  const source = msg('Z14', 'Z96', 'N-CASE')
  source.raw_payload = source.raw_payload!.replace("LIN+1'", line + "'")
  expect(source.raw_payload).toContain(line + "'")
  const decision = resolveCanonicalRuntimeDecision(source)
  expect(decision.syntaxDecision).toBe('accepted')
  expect(decision.responsePlan.filter(item => item.family === 'APERAK').map(item => item.outcome))
    .toEqual([line === 'LIN+ ' ? 'negative' : 'positive'])
  const read = async (wire: string) => (await io.db.query<{value: string}>(
    'select gridex_received_sources.received_prodat_spacing_v1($1) as value', [wire])).rows[0].value
  expect(await read(source.raw_payload)).toBe(line === 'LIN+ ' ? source.raw_payload : source.raw_payload.replace(line + "'", "LIN+1'"))
  const other = source.raw_payload.replace('CAV+Z96', 'CAV+S17')
  expect(other).not.toBe(source.raw_payload)
  expect(await read(other)).toBe(other)
})
