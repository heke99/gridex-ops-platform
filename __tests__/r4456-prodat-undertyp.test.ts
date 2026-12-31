// r4456: R5.22, KQ7, FK-PF-Z02L-223, FK-PF-Z04L-223, FK-PF-Z05L-223, FK-PF-Z06E-223, FK-PF-Z10M-223, FK-PF-Z14V-223, FK-PF-Z15V-223
// Undertypen (223) saknas, är okänd eller skiljer sig: från mejl till svar i hela databasen, utan verkan hos någon kund.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { mailIn, mailWire, startProdatMailStack, type MailObject, type MailWire } from './helpers/prodatMailStack'
import { clientA, clientB, ownPoint, smtpEnvironment } from './helpers/supplyReceptionStack'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, sendMail: vi.fn() }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: io.sendMail }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = Promise.resolve(client.rpc(name, args))
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { hasProdatSubtypeProblem } from '@/lib/ediel/prodat/prodatSubtypeProblem'

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startProdatMailStack()
}, 300_000)
afterAll(() => io.db?.close())

const T = 180_000
const rows = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await io.db.query<R>(sql, params)).rows
const company = (code: string) => code === 'Z14' || code === 'Z15' ? clientB : clientA
const effects = () => rows(`select (select count(*) from customers) customers,(select count(*) from customer_sites) sites,(select count(*) from metering_points) points,
  (select count(*) from customer_contracts) contracts,(select count(*) from supplier_switch_requests) switches,(select count(*) from customer_authorization_documents) documents`)
const answers = (id: string) => rows<{ company_id: string; family: string; outcome: string; raw: string }>(
  `select company_id,message_family family,ack_outcome outcome,raw_payload raw from ediel_messages where related_message_id=$1 order by message_family desc`, [id])
/** `APERAK negative 34 42/223@<rad>` */
const read = async (id: string) => (await answers(id)).map(answer => [answer.family, answer.outcome, ...answer.family === 'APERAK'
  ? [answer.raw.match(/'BGM\+[^']*\+(\d+)'/)?.[1], ...answer.raw.split(/(?=ERC\+)/).slice(1).map(group =>
    `${group.match(/ERC\+(\d+)/)![1]}/${group.match(/FTX\+AAO\+\+(\d+)/)?.[1]}@${group.match(/RFF\+LI:([^']+)/)?.[1]?.split('-')[1]}`)] : []].join(' '))
const tasks = (id: string) => rows<{ company_id: string; type: string; status: string; minutes: number; reason: string | null; open: number[] }>(`select t.company_id,t.task_type "type",t.status,
  (extract(epoch from t.due_at-m.message_received_at)/60)::int minutes,t.metadata->>'heldReason' reason,t.metadata->'openLines' "open"
  from customer_operation_tasks t join ediel_messages m on m.id::text=t.metadata->>'edielMessageId' where m.id=$1`, [id])
const review = (own: { id: string }, reason: string | null, open: number[]) => ({ company_id: own.id, type: 'ediel_answer_review', status: 'open', minutes: 30, reason, open })

async function receive(input: MailWire, change: (wire: string) => string = wire => wire, own = company(input.code)) {
  const before = await effects(), id = await mailIn(io.db, own, change(mailWire(own, input)))
  if (!id) throw Error('originalet_sparades_inte')
  const process = () => processInboundEdielMessage({ actorUserId: own.actor, edielMessageId: id })
  await process()
  const first = await read(id), created = await tasks(id)
  await process()
  expect(await read(id)).toEqual(first)
  expect(await tasks(id)).toEqual(created)
  expect(await effects()).toEqual(before)
  expect((await answers(id)).every(answer => answer.company_id === own.id)).toBe(true)
  return { id, own, answer: first, tasks: created }
}
const objects = (...reasons: (string | null)[]): MailObject[] => reasons.map(reason => ({ reason }))

describe('undertypen saknas eller är okänd', () => {
  it.each(['Z02', 'Z04', 'Z05', 'Z06', 'Z10', 'Z14', 'Z15'])('%s: varje felaktig anläggning avvisas på sin egen rad', async code => {
    const { answer, tasks } = await receive({ code, objects: objects(null, 'Z99', 'Z01') })
    expect(answer).toEqual(['CONTRL positive', 'APERAK negative 34 41/223@1 42/223@2 42/223@3'])
    expect(tasks).toEqual([])
  }, T)
  it('en undertyp som hör till en annan kod är okänd i den här', async () => {
    expect((await receive({ code: 'Z05', objects: objects('S17') })).answer).toEqual(['CONTRL positive', 'APERAK negative 34 42/223@1'])
  }, T)
  it('ett tomt värde är samma sak som att fältet saknas', async () => {
    expect((await receive({ code: 'Z05', objects: objects('Z22') }, wire => wire.replace("CAV+Z22'", "CAV+:::Z22'"))).answer).toEqual(['CONTRL positive', 'APERAK negative 34 41/223@1'])
  }, T)
  it('ett värde som är längre än fältet tillåter är ett syntaxfel: bara negativ CONTRL', async () => {
    expect((await receive({ code: 'Z05', objects: objects('A'.repeat(60)) })).answer).toEqual(['CONTRL negative'])
  }, T)
  it('rätta anläggningar i samma meddelande avvisas inte: de får sin vanliga behandling, här en uppgift', async () => {
    const { answer, tasks, own } = await receive({ code: 'Z05', objects: objects('Z22', null, 'Z22') })
    expect(answer).toEqual(['CONTRL positive', 'APERAK negative 34 41/223@2'])
    expect(tasks).toEqual([review(own, null, [1, 3])])
  }, T)
})

describe('det som paketet inte ger svar på går till en person i tid', () => {
  it('olika giltiga undertyper: inget påhittat fel', async () => {
    const { answer, tasks, own } = await receive({ code: 'Z05', objects: objects('Z22', 'Z23') })
    expect(answer).toEqual(['CONTRL positive'])
    expect(tasks).toEqual([review(own, 'different_subtypes', [1, 2])])
  }, T)
  it('Z04A och Z04D får sin vanliga uppgift, inte två', async () => {
    const { id, answer, tasks: own } = await receive({ code: 'Z04', objects: objects('Z26', 'Z70') })
    expect(answer).toEqual(['CONTRL positive'])
    expect(own).toEqual([])
    expect(await rows(`select task_type "type",title from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [id])).toMatchObject([{ title: 'Avgör en anmälan om både leverans och mottagning av el' }])
  }, T)
  it.each<[string, (wire: string) => string]>([
    ['två undertyper i samma uppgift', wire => recount(wire.replace("CAV+Z99'", "CAV+Z22'CAV+Z23'"))],
    ['två undertyper på samma anläggning', wire => recount(wire.replace("CAV+Z99'", "CAV+Z99'CCI++Z13'CAV+Z22'"))],
  ])('%s', async (_name, change) => {
    const { answer, tasks, own } = await receive({ code: 'Z05', objects: objects('Z99', 'Z22') }, change)
    expect(answer).toEqual(['CONTRL positive'])
    expect(tasks).toMatchObject([{ company_id: own.id, type: 'ediel_answer_review', open: [1, 2], minutes: 30 }])
  }, T)
})
describe('ett annat fel bredvid den okända undertypen', () => {
  // En rätt rad ger meddelandet dess undertyp. Då avvisas den felaktiga raden med alla sina fel, precis som reglerna säger.
  it('fel radnummer avvisar hela meddelandet', async () => {
    const { answer, tasks } = await receive({ code: 'Z05', objects: objects('Z99', 'Z22') }, wire => wire.replace('LIN+2+', 'LIN+3+'))
    expect(answer).toEqual(['CONTRL positive', 'APERAK negative 27 42/314@2 42/223@1'])
    expect(tasks).toEqual([])
  }, T)
  it('saknad ärendereferens och saknad anläggning avvisas på samma rad, och den rätta raden har en uppgift', async () => {
    const noReference = await receive({ code: 'Z05', objects: objects('Z99', 'Z22') }, wire => recount(wire.replace(/RFF\+LI:[^']*-1'/, '')))
    expect(noReference.answer).toEqual(['CONTRL positive', 'APERAK negative 34 41/226@undefined 42/223@undefined'])
    const noPoint = await receive({ code: 'Z05', objects: objects('Z99', 'Z22') }, wire => wire.replace(/LIN\+1\+\+[^']*'/, "LIN+1'"))
    expect(noPoint.answer).toEqual(['CONTRL positive', 'APERAK negative 34 41/209@1 42/223@1'])
    for (const { own, tasks } of [noReference, noPoint]) expect(tasks).toEqual([review(own, null, [2])])
  }, T)
})
it('fel processreferens och okänd undertyp: en person avgör', async () => {
  const { answer, tasks } = await receive({ code: 'Z05', objects: objects('Z99'), application: '23-DGI-PRODAT' }, undefined, clientB)
  expect(answer).toEqual(['CONTRL positive'])
  expect(tasks).toEqual([review(clientB, 'application_reference', [1])])
}, T)
const recount = (wire: string) => wire.replace(/UNT\+\d+\+/, `UNT+${wire.slice(wire.indexOf('UNH+'), wire.indexOf('UNZ+')).split("'").length - 1}+`)

it('samma mejl en gång till ger samma original, svar och uppgift', async () => {
  const wire = mailWire(clientA, { code: 'Z05', objects: objects('Z22', 'Z23') })
  const first = await mailIn(io.db, clientA, wire)
  const again = await mailIn(io.db, clientA, wire).catch(() => null)
  expect(first).toBeTruthy()
  expect([null, first]).toContain(again)
  expect(await tasks(first!)).toHaveLength(1)
  expect(await rows(`select count(*)::int n from ediel_messages where raw_payload=$1`, [wire])).toEqual([{ n: 1 }])
}, T)

it('ett annat bolag kan varken behandla originalet eller läsa grunden', async () => {
  const id = await mailIn(io.db, clientA, mailWire(clientA, { code: 'Z05', objects: objects(null) }))
  await expect(processInboundEdielMessage({ actorUserId: clientB.actor, edielMessageId: id! })).rejects.toThrow()
  expect(await answers(id!)).toEqual([])
  await io.db.exec('set role service_role')
  try { await expect(io.db.query('select ediel_read_prodat_common_header_rejection_v1($1,$2,$3)', [clientB.id, 'test', id])).rejects.toThrow('ediel_common_header_rejection_basis_required') }
  finally { await io.db.exec('reset role') }
}, T)

it('databasen godtar bara ett svar som nämner just de avvisade anläggningarna', async () => {
  const { id } = await receive({ code: 'Z05', objects: objects(null, 'Z99') })
  const [answer] = await rows<{ id: string; raw: string }>(`select id,raw_payload raw from ediel_messages where related_message_id=$1 and message_family='APERAK'`, [id])
  const [source] = await rows<{ e: unknown }>('select evidence e from gridex_ediel_header_negative_birth.receipts where source_message_id=$1', [id])
  const check = (raw: string) => io.db.query(`select gridex_ediel_header_negative_birth.assert_ack_v1(jsonb_populate_record(m,jsonb_build_object('raw_payload',$2::text)),$3::jsonb) from ediel_messages m where id=$1`, [answer.id, raw, JSON.stringify(source.e)])
  await check(answer.raw)
  const groups = answer.raw.split(/(?=ERC\+)/), swapped = (from: string, to: string) => recount(answer.raw.replace(from, to))
  for (const bad of [swapped(groups[1], ''), swapped(groups[1] + groups[2].split('UNT+')[0], groups[2].split('UNT+')[0] + groups[1]), swapped('ERC+41', 'ERC+42'), swapped(groups[1], groups[1] + groups[1]),
    swapped(ownPoint(1), ownPoint(0)), swapped('Z99', 'Z98'), swapped(/RFF\+LI:[^']*-2'/.exec(answer.raw)![0], '')]) {
    expect(bad).not.toBe(answer.raw)
    await expect(check(bad)).rejects.toThrow(/assigned_prodat_negative/)
  }
}, T)

it('koden och databasen väljer samma meddelanden, och de nya funktionerna är stängda', async () => {
  const wires = ['Z02', 'Z04', 'Z05', 'Z06', 'Z10', 'Z14', 'Z15'].flatMap(code => [objects(null), objects('Z22'), objects('Z22', 'Z22'), objects('Z22', 'Z23'), objects('S17', 'S17'), objects('S17', null), objects('Z96'), objects('E34'), objects('E58'), objects('z22'), objects('L')]
    .map(own => mailWire(clientA, { code, objects: own })))
  for (const code of ['Z01', 'Z03', 'Z13']) wires.push(mailWire(clientA, { code: 'Z05', objects: objects(null) }).replace('BGM+Z05+', `BGM+${code}+`))
  wires.push(mailWire(clientA, { code: 'Z04', objects: [{ reason: 'Z24', point: ownPoint(0), register: '1:1' }, { reason: null, point: ownPoint(0), register: '1:2', references: [] }] }))
  for (const wire of wires) {
    const [{ chosen }] = await rows<{ chosen: boolean }>('select gridex_ediel_header_negative_birth.classify_subtypes_v1($1) is not null chosen', [wire])
    expect([wire.match(/BGM\+[^+]+/)![0], ...wire.match(/CCI\+\+Z13'CAV\+[^']*/g) ?? [], hasProdatSubtypeProblem(wire)]).toEqual([wire.match(/BGM\+[^+]+/)![0], ...wire.match(/CCI\+\+Z13'CAV\+[^']*/g) ?? [], chosen])
  }
  for (const name of ['gridex_ediel_header_negative_birth.classify_subtypes_v1(text)', 'gridex_ediel_header_negative_birth.subtype_evidence_v1(jsonb,jsonb)', 'gridex_ediel_header_negative_birth.first_subtype_group_v1(jsonb,jsonb)',
    'gridex_received_sources.prodat_open_installations_v1(uuid,uuid)', 'gridex_received_sources.record_prodat_answer_review_v1(uuid,uuid,boolean)', 'gridex_received_sources.settle_prodat_answer_review_v1()']) for (const role of ['anon', 'authenticated', 'service_role'])
    expect(await rows('select has_function_privilege($1,$2,\'execute\') ok', [role, name])).toEqual([{ ok: false }])
  for (const [role, ok] of [['anon', false], ['authenticated', false], ['service_role', true]])
    expect(await rows('select has_function_privilege($1,$2,\'execute\') ok', [role, 'public.ediel_record_prodat_answer_review_v1(uuid,uuid)'])).toEqual([{ ok }])
}, T)

it.each([
  ['270331', 'E2SE7A', false], ['270401', 'E2SE7A', true],
  ['270414', 'E2SE6A', true], ['270415', 'E2SE6A', false],
  ['270415', 'E2SE7A', true], ['270415', 'E2SE8A', false],
] as const)('även flera fel på 223 följer utgåvan på UNB-dagen %s för %s', async (day, edition, allowed) => {
  const raw = mailWire(clientA, {code:'Z05', objects:objects('Z99','Z99')})
    .replace('E2SE6A',edition).replace(/\+\d{6}:(\d{4})\+/, `+${day}:$1+`)
  expect(raw).toContain(`+${day}:`)
  const result = await rows(`select jsonb_array_length(gridex_ediel_header_negative_birth.classify_subtypes_v1($1)->'faultyObjects') n`,[raw])
  expect(result).toEqual([{n: allowed ? 2 : null}])
}, T)
