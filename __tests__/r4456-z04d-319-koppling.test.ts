// r4456: PM.13, NY.24, NY.62
// Fält 319 i mottagen Z04D genom det riktiga inkommande flödet mot hela databasschemat i PGlite: uppgiften till
// handläggaren och att en omkörning upprepar det sparade beslutet i stället för att slå upp referensen igen. Inget sänds.
import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { consumptionCustomer } from './helpers/productionReceiptStack'
import { pendingConsumption } from './helpers/productionReference'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { clientA, clientB, companies, gridex, noticeWire, receive, smtpEnvironment, startSupplyReceptionStack, type Company } from './helpers/supplyReceptionStack'

type Reply = { data: unknown; error: { code?: string; message: string } | null }
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, replies: {} as Record<string, Reply>, calls: [] as string[], pauseLookup: null as null | (() => Promise<void>), broken: null as string | null }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    io.calls.push(name)
    const reply = name in io.replies ? Promise.resolve(io.replies[name]) : client.rpc(name, args)
    const pause = name === LOOKUP && io.pauseLookup
    if (pause) io.pauseLookup = null
    const result = pause ? reply.then(async value => { await pause(); return value }) : reply
    return Object.assign(result, { abortSignal: () => result })
  } } }
})
// Ett avbrott mellan beslut och svar: det valda svaret kan inte sparas.
vi.mock('@/lib/ediel/core/kernel', async original => {
  const real = await original<typeof import('@/lib/ediel/core/kernel')>()
  return { ...real, createCanonicalAckMessage: async (input: Parameters<typeof real.createCanonicalAckMessage>[0]) => {
    if (io.broken === input.ackFamily) throw new Error('synthetic_answer_failure')
    return real.createCanonicalAckMessage(input)
  } }
})

import { readRetainedProdatDocumentHold } from '@/lib/ediel/ack/retainedProdatDocumentHold'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { getEdielMessageById } from '@/lib/ediel/db'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { decideZ04DReferences } from '@/lib/ediel/prodat/receivedZ04DReferenceLookup'

const T = 120_000, LOOKUP = 'ediel_first_production_reference_v1', TASK = 'ediel_ensure_production_reference_task_v1'
const rows = async <R,>(sql: string, params: unknown[] = []) => (await io.db.query<R>(sql, params)).rows
let facility = 0
const facilities = () => { facility += 1; const own = `7351234567${String(facility).padStart(4, '0')}`; return { point: `${own}1000`, consumptionPoint: `${own}9000`, other: `${own}8000` } }
type Facilities = ReturnType<typeof facilities>
const notice = (c: Company, f: Facilities, count = 1) => noticeWire(c, { subtype: 'D', document: '202612221200', start: '202701150000', point: f.point, consumptionPoint: f.consumptionPoint, count })
/** Ändrar originalet och räknar om UNT, så att bara det avsedda felet finns. */
function changed(wire: string, from: string | RegExp, to: string) {
  const next = wire.replace(from, to), tags = next.split("'").map(segment => segment.slice(0, 3))
  expect(next).not.toBe(wire)
  return next.replace(/UNT\+\d+/, `UNT+${tags.indexOf('UNT') - tags.indexOf('UNH') + 1}`)
}
const without319 = (wire: string, f: Facilities) => changed(wire, `RFF+Z07:${f.consumptionPoint}'`, '')
/** Den andra anläggningen får en egen referens. */
const second319 = (wire: string, f: Facilities) => { const at = wire.lastIndexOf(f.consumptionPoint); return wire.slice(0, at) + f.other + wire.slice(at + f.consumptionPoint.length) }
const again = (c: Company, id: string) => processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: id })
async function arrive(c: Company, wire: string) { const id = await receive(io.db, c, wire); await again(c, id); return id }
const answers = (id: string) => rows<{ id: string; family: string; outcome: string; company: string; wire: string }>(`select id, message_family family, ack_outcome outcome, company_id company, raw_payload wire
  from ediel_messages where related_message_id=$1 and direction='outbound' order by 2, 1`, [id])
const aperak = async (id: string) => (await answers(id)).filter(a => a.family === 'APERAK')
const tasks = (id: string) => rows<{ id: string; company: string; status: string; description: string }>(`select id, company_id company, status, description from customer_operation_tasks
  where task_type='ediel_production_reference' and metadata->>'edielMessageId'=$1`, [id])
const supplyTasks = (id: string) => rows<{ company: string; status: string }>(`select company_id company, status from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [id])
const holds = (id: string) => rows<{ message: string }>(`select message from ediel_message_events where ediel_message_id=$1 and payload->>'productionReferenceDecision'='held'`, [id])
const lookups = () => io.calls.filter(name => name === LOOKUP || name === 'ediel_match_production_reference_v1').length
const as = async (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
/** Beslutet tas men svaret kan inte sparas. */
async function decideOnly(c: Company, wire: string) {
  const id = await receive(io.db, c, wire)
  io.broken = 'APERAK'
  try { await again(c, id) } finally { io.broken = null }
  expect(await aperak(id)).toEqual([])
  return id
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startSupplyReceptionStack(async db => {
    await db.exec('set check_function_bodies = on')
    for (const name of ['20261227000000_ediel_supply_reception', '20261229000000_ediel_production_direction_and_consumption_link',
      '20270120330000_ediel_match_production_reference', '20270120335000_ediel_saved_production_reference', '20270120433001_ediel_first_production_reference']) await applyForwardMigration(db, name)
    await applyForwardMigration(db, '20270120602000_ediel_prodat_receive_every_subtype')
  })
  await io.db.exec(addProductionConstraints(false))
}, 300_000)
afterEach(() => { io.replies = {}; io.calls = []; io.broken = null })
afterAll(async () => { vi.unstubAllEnvs(); expect(delivery).not.toHaveBeenCalled(); await io.db?.close() })

describe('uppgiften till handläggaren', () => {
  it('okänt id i ett helt negativt svar ger 42/319 och en enda uppgift, även efter omkörning', async () => {
    const f = facilities(), id = await arrive(clientB, notice(clientB, f)), first = await answers(id)
    expect(first).toMatchObject([{ family: 'APERAK', outcome: 'negative', company: clientB.id }, { family: 'CONTRL', outcome: 'positive' }])
    expect(first[0].wire).toMatch(/ERC\+42.*FTX\+AAO\+\+319/)
    expect(first[0].wire).not.toContain('ERC+100')
    const own = await tasks(id)
    expect(own).toMatchObject([{ company: clientB.id, status: 'open' }])
    expect(own[0].description).toContain('Anläggningen finns inte hos bolaget.')
    expect(own[0].description).not.toContain(f.consumptionPoint)
    // Handläggarens egna ändringar står kvar.
    await as(`update customer_operation_tasks set status='in_progress' where id='${own[0].id}'`)
    await again(clientB, id); await again(clientB, id)
    expect(await tasks(id)).toEqual([{ ...own[0], status: 'in_progress' }])
    expect(await answers(id)).toEqual(first)
  }, T)

  it('saknat fält ger 41/319 och en enda uppgift', async () => {
    const f = facilities(), id = await arrive(clientA, without319(notice(clientA, f), f)), first = await answers(id)
    expect(first[0].wire).toMatch(/ERC\+41.*FTX\+AAO\+\+319/)
    await again(clientA, id)
    const own = await tasks(id)
    expect(own).toMatchObject([{ company: clientA.id, status: 'open' }])
    expect(own[0].description).toContain('Fältet saknas.')
    expect(await answers(id)).toEqual(first)
  }, T)

  it('en godtagen och en avvisad anläggning ger båda svaren, mottagningen och uppgiften om den avvisade raden', async () => {
    const f = facilities()
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const id = await arrive(clientA, second319(notice(clientA, f, 2), f)), first = await answers(id)
    expect(first[0].wire).toMatch(/ERC\+42.*FTX\+AAO\+\+319.*ERC\+100/)
    await again(clientA, id)
    const own = await tasks(id)
    expect(own).toHaveLength(1)
    expect(own[0].description).toContain('Rad 2,')
    expect(own[0].description).not.toContain('Rad 1,')
    expect(await supplyTasks(id)).toHaveLength(1)
    expect(await answers(id)).toEqual(first)
  }, T)

  it('känd referens ger ingen sådan uppgift', async () => {
    const f = facilities()
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const id = await arrive(clientA, notice(clientA, f))
    expect(await aperak(id)).toMatchObject([{ outcome: 'positive' }])
    expect(await tasks(id)).toEqual([])
  }, T)

  it('en uppgift som inte kan sparas syns som fel, ändrar inte svaret och skapas vid nästa körning', async () => {
    const f = facilities(), id = await receive(io.db, clientB, notice(clientB, f))
    io.replies[TASK] = { data: null, error: { message: 'unavailable' } }
    await expect(again(clientB, id)).rejects.toThrow('production_reference_task_unavailable')
    const first = await answers(id)
    expect(first).toMatchObject([{ family: 'APERAK', outcome: 'negative' }, { family: 'CONTRL' }])
    expect(await tasks(id)).toEqual([])
    io.replies = {}
    await again(clientB, id)
    expect(await tasks(id)).toHaveLength(1)
    expect(await answers(id)).toEqual(first)
  }, T)
})

it('en förhandsvisning i lästransaktion låser inget beslut och en främmande källa får inte skriva', async () => {
  const c = gridex, f = facilities(), wire = notice(c, f), id = await receive(io.db, c, wire)
  const hash = createHash('sha256').update(wire).digest('hex')
  const stored = () => rows('select lines from gridex_received_sources.production_reference_decisions where source_message_id=$1', [id])
  const result = await io.db.transaction(async tx => {
    await tx.exec('set transaction read only; set local role service_role')
    return tx.query(`select public.ediel_first_production_reference_v1($1,$2,'test',$3,false) #>> '{decision,lines,0,result}' as checked`,
      [c.id,id,hash])
  })
  expect(result.rows).toEqual([{ checked: 'unknown' }])
  const args = { p_company_id: c.id, p_message_id: id, p_environment: 'test', p_payload_hash: hash, p_commit: true }
  for (const change of [{ p_company_id: clientA.id }, { p_environment: 'production' }, { p_payload_hash: '0'.repeat(64) }]) {
    const reply = await pgliteServiceClient(() => io.db).rpc(LOOKUP, { ...args, ...change })
    expect(reply.error).toMatchObject({ code: '42501' })
  }
  expect(await stored()).toEqual([])
  await pendingConsumption(io.db, c, f.consumptionPoint)
  await again(c, id)
  expect(await stored()).toEqual([{ lines: [{ lineIndex: 0, result: 'known' }] }])
  expect(await aperak(id)).toMatchObject([{ outcome: 'positive' }])
  expect(await tasks(id)).toEqual([])
  expect(await rows(`select rolname from pg_roles where rolname in ('service_role','anon','authenticated')
    and has_table_privilege(rolname,'gridex_received_sources.production_reference_decisions','select,insert,update,delete')`)).toEqual([])
}, T)

function barrier() {
  let release!: () => void
  const ready = new Promise<void>(resolve => { release = resolve })
  return { ready, release }
}

it.each(['known', 'unknown'])('två samtidiga prövningar behåller det först sparade beslutet (%s)', async winner => {
  const c = clientA, f = facilities(), id = await receive(io.db, c, notice(c, f))
  if (winner === 'known') await pendingConsumption(io.db, c, f.consumptionPoint)
  // Pausa när 319 sparats men innan någon fullständig prövning har sparats.
  const lookedUp = barrier(), resume = barrier()
  io.pauseLookup = () => { lookedUp.release(); return resume.ready }
  const delayed = again(c, id).then(() => null, (error: unknown) => error)
  await Promise.race([lookedUp.ready, delayed.then(error => { throw error ?? new Error('lookup missing') })])
  try {
    if (winner === 'unknown') await pendingConsumption(io.db, c, f.consumptionPoint)
    else await as(`update website_customer_applications set status='cancelled' where company_id='${c.id}' and external_customer_id='${f.consumptionPoint}'`)
    const original = (await getEdielMessageById(id))!
    const preview = await decideZ04DReferences(original)
    expect(preview.issues).toHaveLength(winner === 'known' ? 0 : 1)
    await expect(decideZ04DReferences(original, true)).rejects.toThrow('production_reference_decision_unproven')
    await again(c, id)
  } finally { resume.release() }
  const conflict = await delayed
  expect(lookups()).toBe(3)
  const decisions = () => rows(`select distinct o->'reasonCodes' ? 'PRODAT_CONSUMPTION_REFERENCE_UNKNOWN' as unknown
    from gridex_received_sources.prodat_application_facets f,
    lateral jsonb_array_elements(f.application_facts_text::jsonb->'objects') o where f.source_message_id=$1`, [id])
  expect(await decisions()).toEqual([{ unknown: winner === 'unknown' }])
  expect(conflict).toBeNull()
  await again(c, id)
  expect(lookups()).toBe(3)
  expect(await decisions()).toEqual([{ unknown: winner === 'unknown' }])
  expect(await aperak(id)).toMatchObject([{ company: c.id, outcome: winner === 'known' ? 'positive' : 'negative' }])
  expect(await tasks(id)).toHaveLength(winner === 'known' ? 0 : 1)
}, T)

describe('omkörningen upprepar det sparade beslutet', () => {
  it.each(['kund', 'ansökan'])('anläggningen blir känd genom %s mellan beslut och svar: svaret är fortfarande 42/319', async kind => {
    const f = facilities(), id = await decideOnly(clientB, notice(clientB, f))
    expect(lookups()).toBe(1)
    expect(await tasks(id)).toHaveLength(1)
    if (kind === 'kund') await consumptionCustomer(io.db, clientB, f.consumptionPoint)
    else await pendingConsumption(io.db, clientB, f.consumptionPoint)
    await again(clientB, id)
    expect(lookups()).toBe(1)
    const sent = await aperak(id)
    expect(sent).toMatchObject([{ outcome: 'negative', company: clientB.id }])
    expect(sent[0].wire).toMatch(/ERC\+42.*FTX\+AAO\+\+319/)
    expect(sent[0].wire).not.toContain('ERC+100')
    expect(await tasks(id)).toHaveLength(1)
    // Ett nytt meddelande om samma anläggning prövas mot dagens register.
    const next = await arrive(clientB, notice(clientB, { ...f, point: facilities().point }))
    expect(await aperak(next)).toMatchObject([{ outcome: 'positive' }])
  }, T)

  it('anläggningen försvinner ur registret mellan beslut och svar: svaret är fortfarande positivt', async () => {
    const f = facilities()
    await pendingConsumption(io.db, clientA, f.consumptionPoint)
    const id = await decideOnly(clientA, notice(clientA, f))
    await as(`update website_customer_applications set status='cancelled' where company_id='${clientA.id}' and external_customer_id='${f.consumptionPoint}'`)
    await again(clientA, id)
    expect(lookups()).toBe(1)
    expect(await aperak(id)).toMatchObject([{ outcome: 'positive' }])
    expect(await tasks(id)).toEqual([])
  }, T)

  it('ett blandat meddelande behåller beslutet för varje anläggning', async () => {
    const f = facilities()
    await consumptionCustomer(io.db, clientA, f.consumptionPoint)
    const id = await decideOnly(clientA, second319(notice(clientA, f, 2), f))
    await consumptionCustomer(io.db, clientA, f.other)
    await again(clientA, id)
    expect((await aperak(id))[0].wire).toMatch(/ERC\+42.*FTX\+AAO\+\+319.*ERC\+100/)
    expect(await tasks(id)).toHaveLength(1)
  }, T)

  it('ett första försök som stoppades före beslutet får slå upp referensen', async () => {
    const f = facilities(), id = await receive(io.db, clientB, notice(clientB, f))
    io.replies[LOOKUP] = { data: null, error: { message: 'unavailable' } }
    await expect(again(clientB, id)).rejects.toThrow('production_reference_unavailable')
    expect(await aperak(id)).toEqual([])
    io.replies = {}
    await again(clientB, id)
    expect((await aperak(id))[0].wire).toContain('ERC+42')
  }, T)
})

describe('hellre stopp än gissning', () => {
  it('ett besvarat original utan sparat beslut stoppas, syns för handläggaren och får inget nytt svar', async () => {
    const f = facilities(), id = await receive(io.db, clientB, notice(clientB, f))
    await as(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,related_message_id,ack_outcome)
      values ('${randomUUID()}','${clientB.id}','test','outbound','edifact','APERAK','APERAK','sent','${id}','negative')`)
    await expect(again(clientB, id)).rejects.toThrow('production_reference_decision_unproven')
    expect(lookups()).toBe(0)
    expect(await aperak(id)).toHaveLength(1)
    expect(await holds(id)).toEqual([{ message: expect.stringContaining('En handläggare måste granska') }])
  }, T)

  it.each(['original', 'beslut'])('fel kontrollsumma på %s stoppar utan ny uppslagning', async kind => {
    const f = facilities(), id = await decideOnly(clientB, notice(clientB, f)), message = (await getEdielMessageById(id))!
    io.calls = []
    if (kind === 'original') await expect(decideZ04DReferences({ ...message, raw_payload: message.raw_payload!.replace(f.consumptionPoint, f.other) })).rejects.toThrow('production_reference_decision_unproven')
    else {
      const real = await pgliteServiceClient(() => io.db).rpc('ediel_read_production_reference_decision_v1', { p_company_id: clientB.id, p_message_id: id, p_environment: 'test' })
      const data = real.data as { decision: object }
      io.replies.ediel_read_production_reference_decision_v1 = { data: { ...data, decision: { ...data.decision, payloadHash: '0'.repeat(64) } }, error: null }
      await expect(again(clientB, id)).rejects.toThrow('production_reference_decision_unproven')
      expect(await holds(id)).toHaveLength(1)
      expect(await supplyTasks(id)).toMatchObject([{ company: clientB.id, status: 'open' }])
    }
    expect(lookups()).toBe(0)
    expect(await aperak(id)).toEqual([])
  }, T)

  it('omprövningen före sändning kräver ett sparat beslut och kan aldrig slå upp referensen', async () => {
    const f = facilities(), wire = notice(clientB, f), id = await receive(io.db, clientB, wire), message = (await getEdielMessageById(id))!
    await expect(decideZ04DReferences(message, true)).rejects.toThrow('production_reference_decision_unproven')
    await again(clientB, id)
    await consumptionCustomer(io.db, clientB, f.consumptionPoint)
    io.calls = []
    expect((await decideZ04DReferences(message, true)).issues).toMatchObject([{ code: 'PRODAT_CONSUMPTION_REFERENCE_UNKNOWN' }])
    expect(lookups()).toBe(0)
  }, T)

  it('ett original utan dokumentreferens hålls på det sparade beslutet när anläggningen har blivit känd', async () => {
    const f = facilities(), wire = notice(clientB, f).replace(/BGM\+Z04\+[^+']*\+/, 'BGM+Z04++')
    const id = await arrive(clientB, wire), first = await answers(id)
    expect(first.map(a => a.family)).toEqual(['CONTRL'])
    await consumptionCustomer(io.db, clientB, f.consumptionPoint)
    io.calls = []
    const message = (await getEdielMessageById(id))!
    expect(await readRetainedProdatDocumentHold({ actorUserId: clientB.actor, sourceMessage: message, syntax: validateEdifactSyntax(message) })).toBe(true)
    expect(io.calls).toContain('ediel_read_production_reference_decision_v1')
    await again(clientB, id)
    expect(lookups()).toBe(0)
    expect(await answers(id)).toEqual(first)
    expect(await tasks(id)).toHaveLength(1)
    // Utan sparat beslut hålls samma original för handläggaren.
    const real = await pgliteServiceClient(() => io.db).rpc('ediel_read_production_reference_decision_v1', { p_company_id: clientB.id, p_message_id: id, p_environment: 'test' })
    io.replies.ediel_read_production_reference_decision_v1 = { data: { ...real.data as object, decision: null }, error: null }
    await expect(again(clientB, id)).rejects.toThrow('production_reference_decision_unproven')
    expect(lookups()).toBe(0)
    expect(await holds(id)).toHaveLength(1)
  }, T)
})

it('tre bolag hålls isär: samma referens är känd hos ett och okänd hos de andra', async () => {
  const f = facilities()
  await consumptionCustomer(io.db, clientA, f.consumptionPoint)
  const ids = new Map<Company, string>()
  for (const c of companies) ids.set(c, await arrive(c, notice(c, { ...f, point: facilities().point })))
  for (const c of companies) {
    const id = ids.get(c)!, known = c === clientA
    expect(await aperak(id)).toMatchObject([{ outcome: known ? 'positive' : 'negative', company: c.id }])
    expect((await tasks(id)).map(t => t.company)).toEqual(known ? [] : [c.id])
    const other = c === gridex ? clientB : gridex, client = pgliteServiceClient(() => io.db)
    for (const name of ['ediel_read_production_reference_decision_v1', TASK]) {
      const read = (company: Company, environment = 'test') => client.rpc(name, { p_company_id: company.id, p_message_id: id, p_environment: environment })
      expect((await read(other)).error).toMatchObject({ code: '42501' })
      expect((await read(c, 'production')).error).toMatchObject({ code: '42501' })
      expect((await read(c)).error).toBeNull()
    }
  }
  expect(await rows(`select p.proname, p.provolatile, has_function_privilege('service_role',p.oid,'execute') service, has_function_privilege('authenticated',p.oid,'execute') signed_in, has_function_privilege('anon',p.oid,'execute') anonymous
    from pg_proc p where p.proname in ('ediel_first_production_reference_v1','ediel_read_production_reference_decision_v1','ediel_ensure_production_reference_task_v1','production_reference_faults_v1') order by 1`)).toEqual([
    { proname: 'ediel_ensure_production_reference_task_v1', provolatile: 'v', service: true, signed_in: false, anonymous: false },
    { proname: 'ediel_first_production_reference_v1', provolatile: 'v', service: true, signed_in: false, anonymous: false },
    { proname: 'ediel_read_production_reference_decision_v1', provolatile: 'v', service: true, signed_in: false, anonymous: false },
    { proname: 'production_reference_faults_v1', provolatile: 'i', service: false, signed_in: false, anonymous: false }])
}, T)
