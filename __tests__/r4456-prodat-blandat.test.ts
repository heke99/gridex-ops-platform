// r4456: NY.02, KQ7, R5.22, FK-PF-Z02L-209, FK-PF-Z04A-209, FK-PF-Z05L-209, FK-PF-Z15V-209, FK-PF-Z05L-223
// Rätta och felaktiga anläggningar i samma meddelande: varje felaktig avvisas ensam, de rätta behandlas som om de kommit
// ensamma, och det som inte besvaras har alltid en uppgift med svarstid.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { mailIn, mailWire, startProdatMailStack, type MailObject } from './helpers/prodatMailStack'
import { clientA, clientB, noticeWire, smtpEnvironment, type Company } from './helpers/supplyReceptionStack'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, sendMail: vi.fn(), slow: null as string | null, reads: 0 }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: io.sendMail }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    if (name === 'gridex_read_outbound_acks_for_source_v2') io.reads += 1
    const reply = Promise.resolve(name === io.slow ? new Promise(done => setTimeout(done, 2_300)).then(() => client.rpc(name, args)) : client.rpc(name, args))
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { createAckDraftForMessage } from '@/lib/ediel/orchestrator'

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startProdatMailStack(['20261230900000_ediel_prodat_receive_every_subtype'])
}, 300_000)
afterAll(() => io.db?.close())
beforeEach(() => { io.slow = null })

const T = 180_000
const rows = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await io.db.query<R>(sql, params)).rows
const answers = (id: string) => rows<{ id: string; family: string; outcome: string; raw: string }>(
  `select id,message_family family,ack_outcome outcome,raw_payload raw from ediel_messages where related_message_id=$1 and company_id=(select company_id from ediel_messages where id=$1) order by message_family desc,created_at`, [id])
/** `APERAK negative 34 2 41/209`: utfall, funktion och varje svarad rad. */
const read = async (id: string) => (await answers(id)).map(answer => [answer.family, answer.outcome, ...answer.family === 'APERAK' ? [answer.raw.match(/'BGM\+[^']*\+(\d+)'/)?.[1],
  ...answer.raw.split(/(?=ERC\+)/).slice(1).map(group => {
    const field = group.match(/FTX\+AAO\+\+(\d+)/)?.[1]
    return `${group.match(/RFF\+LI:([^']+)/)?.[1]?.split('-')[1] ?? 1} ${group.match(/ERC\+(\d+)/)![1]}${field ? `/${field}` : ''}`
  })] : []].join(' '))
/** Svaren rad för rad. Bara ett APERAK får finnas, så varje rad har exakt ett svar. */
const perLine = (found: string[]) => {
  expect(found.slice(0, 1)).toEqual(['CONTRL positive'])
  expect(found.length).toBeLessThanOrEqual(2)
  const lines: Record<string, string[]> = {}
  for (const [, line, code] of (found[1] ?? '').replace(/^APERAK \w+ \d+/, '').matchAll(/(\d+) (\S+)/g)) (lines[line] ??= []).push(code)
  return lines
}
/** De uppgifter som bär meddelandet, med minuter till svarstiden och vilka rader som saknar svar. */
const tasks = (id: string) => rows<{ company_id: string; type: string; status: string; minutes: number; lines: number[] | null; text: string }>(`select t.company_id,t.task_type "type",t.status,
  (extract(epoch from t.due_at-m.message_received_at)/60)::int minutes,t.metadata->'openLines' lines,t.description "text" from customer_operation_tasks t
  join ediel_messages m on m.id::text=coalesce(t.metadata->>'edielMessageId',t.metadata->>'lastResortMessageId') where m.id=$1`, [id])
const review = (own: Company, lines: number[]) => [expect.objectContaining({ company_id: own.id, type: 'ediel_answer_review', status: 'open', minutes: 30, lines })]
const effects = () => rows(`select (select count(*) from customers) customers,(select count(*) from customer_sites) sites,(select count(*) from metering_points) points,(select count(*) from customer_supply_periods) periods,
  (select count(*) from customer_contracts) contracts,(select count(*) from supplier_switch_requests) switches,(select count(*) from customer_authorization_documents) documents`)
const company = (code: string) => code === 'Z14' || code === 'Z15' ? clientB : clientA
async function arrive(own: Company, wire: string) {
  const before = await effects(), id = await mailIn(io.db, own, wire)
  if (!id) throw Error('originalet_sparades_inte')
  const process = () => processInboundEdielMessage({ actorUserId: own.actor, edielMessageId: id })
  await process()
  const first = await answers(id), created = await tasks(id)
  await process()
  expect(await answers(id)).toEqual(first)
  expect(await tasks(id)).toEqual(created)
  expect(await effects()).toEqual(before)
  return id
}

const codes = [['Z02', 'Z22'], ['Z04', 'Z22'], ['Z05', 'Z22'], ['Z05', 'Z23'], ['Z06', 'E34'], ['Z10', 'E58'], ['Z14', 'S17'], ['Z15', 'Z24']] as const

describe('NY.02: en felaktig anläggning avvisas ensam', () => {
  it.each(codes)('%s %s: raden utan anläggning (209) avvisas och de rätta får sin vanliga behandling', async (code, reason) => {
    const own = company(code), alone = perLine(await read(await arrive(own, mailWire(own, { code, objects: [{ reason }] }))))
    const id = await arrive(own, mailWire(own, { code, objects: [{ reason }, { reason, point: null }, { reason }] })), found = perLine(await read(id))
    // De rätta raderna får precis det svar de hade fått ensamma. Den felaktiga får sitt eget fel.
    expect([found[1], found[3]]).toEqual([alone[1], alone[1]])
    expect(found[2]).toContain('41/209')
    expect((await tasks(id)).map(task => [task.type, task.minutes, task.lines])).toEqual(alone[1] ? [] : [['ediel_answer_review', 30, [1, 3]]])
  }, T)

  it.each(codes)('%s %s: raderna med saknad och okänd undertyp (223) avvisas och den rätta behandlas', async (code, reason) => {
    const own = company(code), alone = perLine(await read(await arrive(own, mailWire(own, { code, objects: [{ reason }] }))))
    const id = await arrive(own, mailWire(own, { code, objects: [{ reason: null }, { reason }, { reason: 'Z99' }] })), found = perLine(await read(id))
    expect(found[1]).toContain('41/223')
    expect(found[3]).toContain('42/223')
    expect(found[2]).toEqual(alone[1])
    expect((await tasks(id)).map(task => [task.type, task.minutes, task.lines])).toEqual(alone[1] ? [] : [['ediel_answer_review', 30, [2]]])
  }, T)

  it.each([['Z02', 'Z22'], ['Z05', 'Z22'], ['Z15', 'Z24']] as const)('%s: en rad utan både anläggning och undertyp avvisas med båda felen, och de rätta behandlas', async (code, reason) => {
    const own = company(code), alone = perLine(await read(await arrive(own, mailWire(own, { code, objects: [{ reason }] }))))
    const found = perLine(await read(await arrive(own, mailWire(own, { code, objects: [{ reason }, { reason: null, point: null }, { reason }] }))))
    expect(found[2]).toEqual(expect.arrayContaining(['41/209', '41/223']))
    expect([found[1], found[3]]).toEqual([alone[1], alone[1]])
  }, T)

  it.each(['Z04A', 'Z05'] as const)('%s: sparade svar läses lika få gånger för 20 anläggningar som för 3', async code => {
    const wire = (count: number) => code === 'Z05' ? mailWire(clientA, { code, objects: Array.from({ length: count }, () => ({ reason: 'Z22', point: null })) })
      : noticeWire(clientA, { subtype: 'A', count, reference: `LAS${count}`, document: '202612221200', start: '202701150000' })
    const reads: number[][] = []
    for (const count of [3, 20]) {
      const id = (await mailIn(io.db, clientA, wire(count)))!, own: number[] = []
      for (let run = 0; run < 2; run += 1) { io.reads = 0; await processInboundEdielMessage({ actorUserId: clientA.actor, edielMessageId: id }); own.push(io.reads) }
      expect((await answers(id)).at(-1)!.raw.match(/ERC\+/g)).toHaveLength(count)
      reads.push(own)
    }
    expect(reads[1]).toEqual(reads[0])
  }, T)

  it.each(['A', 'D'] as const)('Z04%s: de rätta raderna får sitt positiva svar i samma APERAK som den avvisade', async subtype => {
    const wire = noticeWire(clientA, { subtype, count: 3, reference: `BLAND${subtype}`, document: '202612221200', start: '202701150000' })
    const id = await arrive(clientA, wire.replace(/LIN\+2\+\+[^']*'/, "LIN+2'"))
    expect(await read(id)).toEqual(['CONTRL positive', 'APERAK negative 34 2 41/209 1 100 3 100'])
    expect(await rows('select count(*)::int n from gridex_received_sources.supply_reception_receipts where source_message_id=$1', [id])).toEqual([{ n: 2 }])
  }, T)
})

describe('inget svar uteblir utan uppgift', () => {
  it.each([['Z05', 'Z22'], ['Z15', 'Z24'], ['Z02', 'Z22']] as const)('%s: dubbel ärendereferens ger ingen kod men en uppgift, och raden bredvid behandlas', async (code, reason) => {
    const own = company(code), object: MailObject = { reason, references: ['DUBBEL-A', 'DUBBEL-B'] }
    const id = await arrive(own, mailWire(own, { code, objects: [object, { reason }] }))
    expect(await read(id)).toEqual(['CONTRL positive'])
    expect(await tasks(id)).toEqual(review(own, [1, 2]))
    // Bredvid en felaktig rad: den felaktiga avvisas, och raden med dubbel referens väntar på en person.
    const mixed = await arrive(own, mailWire(own, { code, objects: [object, { reason }, { reason, point: null }] }))
    expect(await read(mixed)).toEqual(['CONTRL positive', 'APERAK negative 34 3 41/209'])
    expect(await tasks(mixed)).toEqual(review(own, [1, 2]))
  }, T)

  it('hinner databasen inte läsa grunden i tid finns en uppgift, och en omkörning ger svaret och stänger den', async () => {
    const id = (await mailIn(io.db, clientA, mailWire(clientA, { code: 'Z05', objects: [{ reason: 'Z99' }, { reason: null }] })))!
    const process = () => processInboundEdielMessage({ actorUserId: clientA.actor, edielMessageId: id })
    io.slow = 'ediel_read_prodat_common_header_rejection_v1'
    await process()
    expect(await read(id)).toEqual(['CONTRL positive'])
    expect(await tasks(id)).toEqual(review(clientA, [1, 2]))
    io.slow = null
    await process()
    expect(await read(id)).toEqual(['CONTRL positive', 'APERAK negative 34 1 42/223 2 41/223'])
    expect((await tasks(id)).map(task => task.status)).toEqual(['done'])
  }, T)

  it('en rad utan både anläggning och entydig ärendereferens kan inte namnges: hela meddelandet har en uppgift', async () => {
    const id = (await mailIn(io.db, clientA, mailWire(clientA, { code: 'Z05', objects: [{ reason: 'Z22' }, { reason: 'Z22', point: null, references: ['DUBBEL-C', 'DUBBEL-D'] }] })))!
    await expect(processInboundEdielMessage({ actorUserId: clientA.actor, edielMessageId: id })).rejects.toThrow('prodat_canonical_source_validation_unconfirmed')
    expect(await read(id)).toEqual(['CONTRL positive'])
    expect(await tasks(id)).toEqual(review(clientA, [1, 2]))
  }, T)

  it('olika giltiga undertyper: svaret kan inte skickas från Gridex, och uppgiften säger det', async () => {
    const id = await arrive(clientA, mailWire(clientA, { code: 'Z05', objects: [{ reason: 'Z22' }, { reason: 'Z23' }] }))
    for (const outcome of ['positive', 'negative'] as const)
      await expect(createAckDraftForMessage({ actorUserId: clientA.actor, sourceMessageId: id, ackFamily: 'APERAK', outcome })).rejects.toThrow('ediel_existing_ack_original_read_unavailable')
    expect(await read(id)).toEqual(['CONTRL positive'])
    const [task] = await tasks(id)
    expect([task.lines, task.text]).toEqual([[1, 2], expect.stringContaining('Gridex kan inte skicka svaret på det här meddelandet.')])
  }, T)

  it('kan uppgiften inte skapas syns felet', async () => {
    const id = (await mailIn(io.db, clientA, mailWire(clientA, { code: 'Z05', objects: [{ reason: 'Z22' }] })))!
    await io.db.exec(`alter table customer_operation_tasks add constraint prov_stopp check (task_type<>'ediel_answer_review') not valid`)
    try { await expect(processInboundEdielMessage({ actorUserId: clientA.actor, edielMessageId: id })).rejects.toThrow('prodat_answer_review_failed') }
    finally { await io.db.exec('alter table customer_operation_tasks drop constraint prov_stopp') }
  }, T)

  it('uppgiften skapas bara för bolagets eget meddelande, och bara av servern', async () => {
    const id = await arrive(clientA, mailWire(clientA, { code: 'Z05', objects: [{ reason: 'Z22' }] }))
    await expect(io.db.query('select ediel_record_prodat_answer_review_v1($1,$2)', [clientB.id, id])).rejects.toThrow('prodat_answer_review_message_not_in_company')
    for (const role of ['anon', 'authenticated']) expect(await rows(`select has_function_privilege($1,'public.ediel_record_prodat_answer_review_v1(uuid,uuid)','execute') ok`, [role])).toEqual([{ ok: false }])
  }, T)

  it('ett syntaxfel har negativ CONTRL som hela svaret och ger ingen uppgift', async () => {
    const id = await arrive(clientA, mailWire(clientA, { code: 'Z05', objects: [{ reason: 'Z22' }] }).replace(/UNT\+\d+\+/, 'UNT+3+'))
    expect(await read(id)).toEqual(['CONTRL negative'])
    expect(await tasks(id)).toEqual([])
  }, T)
})
