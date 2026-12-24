// r4456: NY.19, NY.35, NY.51, NY.60, SV.08, NY.48, NY.49, J04
// Mottagen Z04A och Z04D genom det riktiga inkommande flödet mot hela databasschemat i PGlite. Tre bolag:
// Gridex egen elhandel och två uppdragsbolag. Inget sänds; försändelsen stannar i den egna utkorgen.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { pendingConsumption } from './helpers/productionReference'
import { seed } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { clientA, clientB, companies, gridex, noticeWire, ownPoint, ownReference, productionProduct, receive, smtpEnvironment, startSupplyReceptionStack, type Company, type Notice } from './helpers/supplyReceptionStack'

type Reply = { data: unknown; error: { code?: string; message: string } | null }
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, replies: {} as Record<string, Reply> }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: client.from, rpc: (name: string, args?: Record<string, unknown>) => {
    const reply = name in io.replies ? Promise.resolve(io.replies[name]) : client.rpc(name, args)
    return Object.assign(reply, { abortSignal: () => reply })
  } } }
})

import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { recordSupplyReception } from '@/lib/ediel/lastResort/noticeTask'
import { readSupplyReceptionNotice, supplyReceptionPeriod, supplyReceptionTask } from '@/lib/ediel/lastResort/supplyReception'

const T = 120_000
const MIGRATION = '20261227000000_ediel_supply_reception'
const rows = async <R,>(sql: string, params: unknown[] = []) => (await io.db.query<R>(sql, params)).rows
const swedishMonth = { document: '202612221200', start: '202701150000' }
const notice = (c: Company, n: Partial<Notice> & Pick<Notice, 'subtype'>) => noticeWire(c, { ...swedishMonth, ...n })

/** Ersätter ett ställe i filen och räknar om UNT, så att bara det avsedda felet finns. */
function changed(wire: string, from: string | RegExp, to: string) {
  const next = wire.replace(from, to)
  expect(next).not.toBe(wire)
  const tags = next.split("'").map(segment => segment.slice(0, 3))
  return next.replace(/UNT\+\d+/, `UNT+${tags.indexOf('UNT') - tags.indexOf('UNH') + 1}`)
}
async function arrive(c: Company, wire: string, receivedAt?: string) {
  const messageId = await receive(io.db, c, wire, receivedAt)
  await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: messageId })
  return messageId
}
const again = (c: Company, messageId: string) => processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: messageId })
const answers = (messageId: string) => rows<{ id: string; family: string; outcome: string; company: string; wire: string; outbox: string }>(
  `select m.id, m.message_family family, m.ack_outcome outcome, m.company_id company, m.raw_payload wire, o.status outbox
   from ediel_messages m left join ediel_outbox o on o.ediel_message_id=m.id where m.related_message_id=$1 and m.direction='outbound' order by 2, 1`, [messageId])
type Task = { id: string; company: string; type: string; status: string; priority: string; title: string; description: string; due: Date; periods: string[] }
const tasks = (messageId: string) => rows<Task>(`select id, company_id company, task_type type, status, priority, title, description, due_at due, metadata->'receptionPeriods' periods
   from customer_operation_tasks where metadata->>'lastResortMessageId'=$1`, [messageId])
const summary = async (messageId: string) => (await answers(messageId)).map(a => `${a.family}:${a.outcome}:${a.outbox}`)
const bothPositive = ['APERAK:positive:queued', 'CONTRL:positive:queued']
/** Samma spärr som avsändningen prövar innan något lämnar utkorgen. */
const sendable = (messageId: string) => rows(`select public.ediel_require_current_prodat_bilateral_ack_source_v1(company_id,id) ok from ediel_messages
  where related_message_id=$1 and direction='outbound' and message_family='APERAK'`, [messageId])

/** Antal rader per tabell i public: visar vad ett meddelande skapar, utan att någon tabell behöver pekas ut. */
async function counts() {
  const tables = await rows<{ t: string }>(`select c.relname t from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') order by 1`)
  return new Map(await Promise.all(tables.map(async ({ t }) => [t, (await rows<{ n: number }>(`select count(*)::int n from public."${t}"`))[0].n] as const)))
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  io.db = await startSupplyReceptionStack(async db => {
    await applyForwardMigration(db, MIGRATION)
    await applyForwardMigration(db, '20270110120000_last_resort_role.sql')
    await applyForwardMigration(db, '20270120520000_last_resort_area_hold')
    await applyForwardMigration(db, '20270120330000_ediel_match_production_reference')
    await applyForwardMigration(db, '20270120335000_ediel_saved_production_reference')
    await applyForwardMigration(db, '20270120433001_ediel_first_production_reference')
  })
  for (const c of companies) await pendingConsumption(io.db, c, '735123456789012352')
}, 300_000)
afterEach(() => { io.replies = {} })
afterAll(async () => { vi.unstubAllEnvs(); expect(delivery).not.toHaveBeenCalled(); await io.db?.close() })

describe('regeln väljs av leveransens startdatum', () => {
  it.each([
    // fält 205, fält 210, regel. Tiderna är svensk normaltid: 2300 den 30 juni är 1 juli svensk sommartid.
    ['202612221200', '202612310000', 'before_2027'],
    ['202612221200', '202701010000', 'transition'],
    ['202706281200', '202706300000', 'transition'],
    ['202706281200', '202706302259', 'transition'],
    ['202706281200', '202706302300', 'crosses_2027_07_01'],
    ['202706281200', '202707030000', 'crosses_2027_07_01'],
    ['202707021200', '202706250000', 'crosses_2027_07_01'],
    ['202707011000', '202706302300', 'last_resort'],
    ['202707011000', '202707030000', 'last_resort'],
  ] as const)('%s och %s ger %s i både servern och databasen', async (document, start, period) => {
    const wire = noticeWire(clientA, { subtype: 'A', document, start }), read = readSupplyReceptionNotice(wire)!
    expect(read.subtype).toBe('A')
    expect(supplyReceptionPeriod('A', read.documentDay, read.startDays[0])).toBe(period)
    expect(await rows('select period from gridex_received_sources.supply_reception_objects_v1($1)', [wire])).toEqual([{ period }])
    const production = noticeWire(clientA, { subtype: 'D', document, start }), own = readSupplyReceptionNotice(production)!
    expect(own.subtype).toBe('D')
    expect(supplyReceptionPeriod('D', own.documentDay, own.startDays[0])).toBe('mandatory_purchase')
    expect(await rows('select period from gridex_received_sources.supply_reception_objects_v1($1)', [production])).toEqual([{ period: 'mandatory_purchase' }])
  })

  it('ett datum som inte kan läsas avgörs av en handläggare, och andra undertyper ger inget', async () => {
    const wire = changed(notice(clientA, { subtype: 'A' }), 'DTM+92:202701150000', 'DTM+92:202702300000')
    const read = readSupplyReceptionNotice(wire)!
    expect(read.subtype).toBe('A')
    expect(supplyReceptionPeriod('A', read.documentDay, read.startDays[0])).toBe('undetermined')
    expect(await rows('select period from gridex_received_sources.supply_reception_objects_v1($1)', [wire])).toEqual([{ period: 'undetermined' }])
    // Leverantörsbyte (Z04L, Z04LK), makulering och hävning är inte anmälningar om anvisning eller mottagning.
    for (const reason of ['Z22', 'Z23', 'Z24', 'Z25']) {
      const other = notice(clientA, { subtype: 'A', reason })
      expect(readSupplyReceptionNotice(other), reason).toBeNull()
      expect(await rows('select period from gridex_received_sources.supply_reception_objects_v1($1)', [other]), reason).toEqual([])
    }
  })

  it('uppgiften säger vad som ska göras och senast när', () => {
    const read = (n: Partial<Notice> & Pick<Notice, 'subtype'>) => readSupplyReceptionNotice(notice(clientA, n))!
    const at = '2027-01-10T09:00:00Z'
    // Dagens slut i Sverige när svaret redan går; svarstiden när ingen har svarat.
    expect(supplyReceptionTask(read({ subtype: 'A' }), 'ground_missing', 'positive', at)).toMatchObject({ dueAt: '2027-01-10T22:59:59.999Z', title: 'Ta hand om anvisningen av leverantör (Z04A)' })
    const unanswered = supplyReceptionTask(read({ subtype: 'A' }), 'ground_missing', 'missing', at)
    expect(unanswered.dueAt).toBe('2027-01-10T09:30:00.000Z')
    expect(unanswered.description).toContain('inte besvarat')
    const production = supplyReceptionTask(read({ subtype: 'D' }), 'ground_missing', 'positive', at).description
    expect(production).toContain('Svara inte nej för att bolaget saknar öppna produktionsavtal')
    // NY.59, NY.62: grunden för Z04A gäller inte Z04D. Handläggaren slutför mottagningen från uppgiften.
    expect(production).toContain('Välj Registrera mottagningen här på uppgiften. Inget nytt svar sänds.')
    expect(production).not.toContain('Registrera underlaget')
    expect(unanswered.description).toContain('Leveransen startar inte av sig själv')
    expect(production).not.toContain('nytt Z04')
    expect(supplyReceptionTask(read({ subtype: 'D' }), 'supply_started', 'positive', at).description).toContain('Leveransen är registrerad.')
    // Ett sparat svar som inte är köat är inte besvarat, och många olika dagar ryms i uppgiften.
    expect(supplyReceptionTask(read({ subtype: 'A' }), 'ground_missing', 'unsent', at)).toMatchObject({ dueAt: '2027-01-10T09:30:00.000Z', description: expect.stringContaining('har inte lagts i utskickskön') })
    const many = { ...read({ subtype: 'A' }), startDays: Array.from({ length: 300 }, (_, day) => new Date(Date.UTC(2027, 0, day + 1)).toISOString().slice(0, 10)) }
    const long = supplyReceptionTask(many, 'ground_missing', 'missing', at).description
    expect(long).toContain('Startdag: 2027-01-01 till 2027-10-27.')
    expect(long.length).toBeLessThan(2000)
  })
})

describe('en giltig anmälan får alltid svar och uppgift', () => {
  it.each(companies.flatMap(c => (['A', 'D'] as const).map(subtype => ({ c, subtype, name: c.key }))))('$name: Z04$subtype utan underlag', async ({ c, subtype }) => {
    const messageId = await arrive(c, notice(c, { subtype }), '2026-12-22T11:05:00Z')
    const sent = await answers(messageId), own = await tasks(messageId)
    expect(sent.map(a => `${a.family}:${a.outcome}:${a.outbox}`)).toEqual(bothPositive)
    expect(sent.every(a => a.company === c.id)).toBe(true)
    expect(sent[0].wire).toContain('ERC+100::260')
    expect(await sendable(messageId)).toHaveLength(1)
    expect(own).toHaveLength(1)
    expect(own[0]).toMatchObject({ company: c.id, type: 'ediel_supply_reception', status: 'open', priority: 'high', periods: [subtype === 'A' ? 'transition' : 'mandatory_purchase'] })
    expect(new Date(own[0].due).toISOString()).toBe('2026-12-22T22:59:59.999Z')
    // Omkörning: samma svar, samma uppgift och samma kvitto.
    await again(c, messageId)
    expect(await answers(messageId)).toEqual(sent)
    expect((await tasks(messageId)).map(task => task.id)).toEqual([own[0].id])
    expect(await rows('select count(*)::int n from gridex_received_sources.supply_reception_receipts where source_message_id=$1', [messageId])).toEqual([{ n: 1 }])
  }, T)

  it('Z04D tas emot när produktionsavtal är av och när det är på, även från en stor anläggning', async () => {
    for (const [c, status] of [[clientA, 'active'], [clientB, 'paused']] as const) {
      await productionProduct(io.db, c, status)
      const messageId = await arrive(c, notice(c, { subtype: 'D', annualKwh: '9000000' }))
      expect(await summary(messageId)).toEqual(bothPositive)
      expect(await tasks(messageId)).toMatchObject([{ company: c.id, periods: ['mandatory_purchase'] }])
    }
  }, T)

  it('svaret skapar ingen kund, inget avtal, ingen leverans, ingen faktura och inget utskick', async () => {
    const before = await counts()
    for (const subtype of ['A', 'D'] as const) expect(await summary(await arrive(gridex, notice(gridex, { subtype })))).toEqual(bothPositive)
    const after = await counts()
    const grown = [...after].filter(([table, n]) => n !== before.get(table)).map(([table]) => table)
    expect(grown).toContain('customer_operation_tasks')
    // Bara meddelandet, uppgiften och deras spårning får växa.
    expect(grown.filter(table => !/^(ediel_|inbound_|customer_operation_tasks$|audit_logs$)/.test(table))).toEqual([])
    expect(await rows(`select (select count(*)::int from gridex_received_sources.supply_object_effect_receipts) effects,
      (select count(*)::int from customer_supply_periods) periods`)).toEqual([{ effects: 0, periods: 0 }])
  }, T)

  it('från 1 juli 2027 blir uppgiften ett ärende om sistahandsleverans, efter startdatumet och inte mottagningsdagen', async () => {
    const last = await arrive(clientB, noticeWire(clientB, { subtype: 'A', document: '202707011000', start: '202706302300' }))
    expect(await summary(last)).toEqual(bothPositive)
    expect(await tasks(last)).toMatchObject([{ type: 'last_resort_notice', priority: 'critical', periods: ['last_resort'], title: 'Registrera anmälan om sistahandsleverans' }])
  }, T)

  it('datum som pekar på olika regler går till en handläggare, med svar i tid', async () => {
    const crossing = await arrive(clientB, noticeWire(clientB, { subtype: 'A', document: '202706281000', start: '202707030000' }))
    expect(await summary(crossing)).toEqual(bothPositive)
    expect(await tasks(crossing)).toMatchObject([{ type: 'ediel_supply_reception', periods: ['crosses_2027_07_01'], title: 'Avgör vilken regel som gäller för Z04A' }])
  }, T)

  it('utelämnade avläsningsfält håller inte anmälan', async () => {
    let wire = notice(clientA, { subtype: 'D' })
    for (const code of ['Z16', 'Z02', 'Z05']) wire = changed(wire, new RegExp(`CCI\\+\\+${code}'CAV\\+[^']*'`), '')
    const messageId = await arrive(clientA, wire)
    expect(await summary(messageId)).toEqual(bothPositive)
    expect(await tasks(messageId)).toHaveLength(1)
  }, T)
})

/** Byter förekomst nummer `own` (från 0) av ett ställe som finns en gång per anläggning. */
function changedOwn(wire: string, own: number, from: RegExp, to: string) {
  let seen = -1
  return changed(wire, new RegExp(from.source, 'g'), ((found: string) => { seen += 1; return seen === own ? to : found }) as unknown as string)
}
/** Svarets grupper: kod, fält, anläggning och radreferens. */
const groups = (wire: string) => wire.split(/(?=ERC\+)/).slice(1).map(group =>
  [/ERC\+(\d+)/, /FTX\+AAO\+\+(\d*)/, /RFF\+Z07:(\d+)/, /RFF\+LI:([^']+)/].map(part => part.exec(group)?.[1] ?? '').join(' '))
const accepted = (own: number, reference: string) => `100  ${ownPoint(own)} ${ownReference(own, reference)}`

describe('flera anläggningar i samma meddelande', () => {
  it.each([['A', 2], ['A', 3], ['D', 2], ['D', 3]] as const)('Z04%s med %i anläggningar får ett APERAK som omfattar alla', async (subtype, count) => {
    const reference = `M${subtype}${count}`, messageId = await arrive(clientA, notice(clientA, { subtype, count, reference }))
    const sent = await answers(messageId), own = await tasks(messageId)
    expect(sent.map(a => `${a.family}:${a.outcome}:${a.outbox}`)).toEqual(bothPositive)
    expect(groups(sent[0].wire)).toEqual(Array.from({ length: count }, (_, position) => accepted(position, reference)))
    expect(await sendable(messageId)).toHaveLength(1)
    expect(own).toMatchObject([{ priority: 'high', description: expect.stringContaining(`Meddelandet gäller ${count} anläggningar.`) }])
    await again(clientA, messageId)
    expect(await answers(messageId)).toEqual(sent)
    expect(await tasks(messageId)).toEqual(own)
    expect(await rows('select count(*)::int n from gridex_received_sources.supply_reception_receipts where source_message_id=$1', [messageId])).toEqual([{ n: count }])
  }, T)

  it.each([['A', 2, 1, '210'], ['D', 2, 1, '214'], ['A', 3, 0, '210'], ['D', 3, 1, '210'], ['A', 3, 2, '214']] as const)('ett blandat Z04%s med %i anläggningar: nummer %i utan fält %s avvisas och resten godtas i samma svar', async (subtype, count, wrong, field) => {
    const reference = `B${subtype}${count}${field}`, own210 = /DTM\+92:[^']*'/, own214 = /CCI\+\+Z02'CAV\+[^']*'/
    const messageId = await arrive(clientB, changedOwn(notice(clientB, { subtype, count, reference }), wrong, field === '210' ? own210 : own214, ''))
    const sent = await answers(messageId), own = await tasks(messageId)
    expect(sent.map(a => `${a.family}:${a.outcome}:${a.outbox}`)).toEqual(['APERAK:negative:queued', 'CONTRL:positive:queued'])
    expect(groups(sent[0].wire).sort()).toEqual([...Array.from({ length: count }, (_, position) => position).filter(position => position !== wrong).map(position => accepted(position, reference)),
      `41 ${field} ${ownPoint(wrong)} ${ownReference(wrong, reference)}`])
    expect(own).toHaveLength(1)
    expect(own[0].description).toContain('godtar vissa anläggningar och avvisar andra')
    // Bara de godtagna anläggningarna har kvitto.
    expect(await rows('select count(*)::int n from gridex_received_sources.supply_reception_receipts where source_message_id=$1', [messageId])).toEqual([{ n: count - 1 }])
    await again(clientB, messageId)
    expect(await answers(messageId)).toEqual(sent)
    expect(await tasks(messageId)).toEqual(own)
  }, T)

  it('ett blandat svar godtar bara en anläggning vars id och radreferens har ett eget kvitto', async () => {
    const reference = 'SPARR', messageId = await arrive(clientB, changedOwn(notice(clientB, { subtype: 'A', count: 3, reference }), 1, /DTM\+92:[^']*'/, ''))
    const [answer] = await answers(messageId)
    // Bara den här spärren prövas: den föregående, som jämför med det frysta svaret, är urkopplad i en transaktion som rullas tillbaka.
    const guard = (wire: string) => io.db.transaction(async tx => {
      await tx.exec(`create or replace function gridex_ediel_ack_guide.require_before_mixed_object_results_v1(m public.ediel_messages) returns void language sql as 'select'`)
      const { rows: passed } = await tx.query(`select gridex_ediel_ack_guide.require_before_prodat_scope_v1(jsonb_populate_record(m, jsonb_build_object('raw_payload',$2::text))) from ediel_messages m where id=$1`, [answer.id, wire])
      await tx.rollback()
      return passed
    })
    await expect(guard(answer.wire)).resolves.toHaveLength(1)
    // Den avvisade anläggningen har inget kvitto, och en radreferens kan inte lånas av en annan anläggning.
    const swapped = answer.wire.replaceAll(`${ownPoint(0)}'RFF+LI:${reference}'`, '@@').replace(`${ownPoint(1)}'RFF+LI:${reference}-2'`, `${ownPoint(0)}'RFF+LI:${reference}'`).replace('@@', `${ownPoint(1)}'RFF+LI:${reference}-2'`)
    expect(groups(swapped)).toContain(accepted(1, reference))
    await expect(guard(swapped)).rejects.toThrow('prodat_mixed_ack_own_commit_mismatch')
    await expect(guard(answer.wire.replace("RFF+LI:SPARR'", "RFF+LI:SPARR-3'"))).rejects.toThrow('prodat_mixed_ack_own_commit_mismatch')
  }, T)

  it('fler anläggningar än systemet kan pröva ger en uppgift, och går inte den att skapa syns båda felen', async () => {
    const wire = (reference: string, count = 17) => notice(clientA, { subtype: 'A', count, reference }), messageId = await receive(io.db, clientA, wire('MANGA'))
    await expect(again(clientA, messageId)).rejects.toThrow('prodat_canonical_source_validation_unconfirmed')
    expect(await summary(messageId)).toEqual(['CONTRL:positive:queued'])
    const own = await tasks(messageId)
    expect(own).toMatchObject([{ company: clientA.id, status: 'open', priority: 'critical', periods: ['transition'] }])
    expect(own[0].description).toContain('Meddelandet gäller 17 anläggningar.')
    expect(own[0].description).toContain('inte besvarat')
    // Över databasens gräns för segment kan inte ens anläggningarna läsas där. Uppgiften skapas ändå.
    const largest = await receive(io.db, clientA, wire('MANGA160', 160))
    await expect(again(clientA, largest)).rejects.toThrow('prodat_canonical_source_validation_unconfirmed')
    expect(await tasks(largest)).toMatchObject([{ priority: 'critical', periods: [], description: expect.stringContaining('Meddelandet gäller 160 anläggningar.') }])
    io.replies = { ediel_record_supply_reception_v1: { data: null, error: { message: 'synthetic_reception_failure' } } }
    const failing = await receive(io.db, clientA, wire('MANGA2'))
    await expect(again(clientA, failing)).rejects.toThrow('prodat_canonical_source_validation_unconfirmed')
    expect(await rows(`select event_status status, message from ediel_message_events where ediel_message_id=$1 and message like 'Uppgiften till handläggare%'`, [failing]))
      .toEqual([{ status: 'error', message: expect.stringContaining('synthetic_reception_failure') }])
  }, T)

  it('Z04A och Z04D i samma meddelande går till en person', async () => {
    const messageId = await receive(io.db, clientB, changedOwn(notice(clientB, { subtype: 'A', count: 2 }), 1, /CAV\+Z26'/, "CAV+Z70'"))
    await expect(again(clientB, messageId)).rejects.toThrow('prodat_canonical_source_validation_unconfirmed')
    expect((await answers(messageId)).filter(a => a.family === 'APERAK')).toEqual([])
    expect(await tasks(messageId)).toMatchObject([{ company: clientB.id, title: 'Avgör en anmälan med både Z04A och Z04D', priority: 'critical', periods: ['mandatory_purchase', 'transition'] }])
  }, T)
})

describe('uppgiften följer det svar som faktiskt finns', () => {
  it('ett svar som är sparat men inte köat räknas inte som besvarat', async () => {
    await io.db.exec(`create function pg_temp.stop() returns trigger language plpgsql as $$ begin if new.message_family='APERAK' then raise exception 'synthetic_outbox_failure'; end if; return new; end $$;
      create trigger synthetic_stop before insert on public.ediel_outbox for each row execute function pg_temp.stop()`)
    const messageId = await arrive(clientA, notice(clientA, { subtype: 'A' }), '2026-12-22T11:05:00Z').finally(() => io.db.exec('drop trigger synthetic_stop on public.ediel_outbox'))
    expect(await summary(messageId)).toEqual(['APERAK:positive:null', 'CONTRL:positive:queued'])
    const [unsent] = await tasks(messageId)
    expect(unsent).toMatchObject({ priority: 'critical', description: expect.stringContaining('har inte lagts i utskickskön') })
    expect(unsent.description).not.toContain('besvaras med')
    expect(new Date(unsent.due).toISOString()).toBe('2026-12-22T11:35:00.000Z')
    // Omkörningen lägger tillbaka samma svar som förberett. Utkorgen hämtar det själv, så ingen ombeds sända det.
    await again(clientA, messageId)
    expect(await summary(messageId)).toEqual(['APERAK:positive:prepared', 'CONTRL:positive:queued'])
    const [prepared] = await tasks(messageId)
    expect(prepared).toMatchObject({ id: unsent.id, priority: 'high', description: expect.stringContaining('besvaras med ett positivt APERAK') })
    expect(prepared.description).not.toContain('plattformsadministratör sänder')
    expect(await rows(`select status from gridex_ediel_outbox_claim.claim_v1('test',$1,50,'prov','10 minutes'::interval) c cross join lateral unnest(c.items) o where o.source_message_id=$2 and o.message_family='APERAK'`, [clientA.id, messageId])).toEqual([{ status: 'sending' }])
  }, T)

  it('ett svar med osäker leverans ska kontrolleras och inte sändas igen', async () => {
    const messageId = await arrive(clientB, notice(clientB, { subtype: 'D' }), '2026-12-22T11:05:00Z')
    await rows('begin'); await rows('set local session_replication_role = replica')
    await rows(`update ediel_outbox set status='delivery_uncertain' where source_message_id=$1 and message_family='APERAK'`, [messageId]); await rows('commit')
    await again(clientB, messageId)
    expect(await summary(messageId)).toEqual(['APERAK:positive:delivery_uncertain', 'CONTRL:positive:queued'])
    const own = await tasks(messageId)
    expect(own).toMatchObject([{ company: clientB.id, status: 'open', priority: 'critical' }])
    expect(own[0].description).toContain('Kontrollera om svaret har gått fram. Sänd det inte igen.')
    expect(own[0].description).not.toContain('plattformsadministratör sänder')
    expect(new Date(own[0].due).toISOString()).toBe('2026-12-22T11:35:00.000Z')
  }, T)

  it('en omkörning som misslyckas säger inte att ett besvarat meddelande är obesvarat', async () => {
    const messageId = await arrive(clientA, notice(clientA, { subtype: 'D' })), sent = await answers(messageId), own = await tasks(messageId)
    const failed = async () => { io.replies = { gridex_record_prodat_source_validation_v6: { data: null, error: { message: 'synthetic_validation_failure' } } }
      await expect(again(clientA, messageId)).rejects.toThrow(); io.replies = {} }
    await failed()
    expect(await tasks(messageId)).toEqual(own)
    // Saknas uppgiften skapas den med det svar som finns.
    await rows('delete from customer_operation_tasks where id=$1', [own[0].id])
    await failed()
    expect(await tasks(messageId)).toMatchObject([{ priority: 'high', description: expect.stringContaining('besvaras med ett positivt APERAK') }])
    expect(await answers(messageId)).toEqual(sent)
  }, T)

  it.each([['title', 'Min egen rubrik'], ['description', 'Jag har ringt nätföretaget.'], ['priority', 'low']] as const)('omkörning skriver inte över handläggarens %s', async (field, value) => {
    io.replies = { ediel_read_prodat_structural_final_response_v1: { data: null, error: { message: 'synthetic_answer_failure' } } }
    const messageId = await arrive(clientB, notice(clientB, { subtype: 'A' })), [before] = await tasks(messageId)
    expect(before).toMatchObject({ priority: 'critical', description: expect.stringContaining('inte besvarat') })
    await rows(`update customer_operation_tasks set ${field}=$2, status='in_progress' where id=$1`, [before.id, value])
    io.replies = {}
    await again(clientB, messageId)
    expect(await summary(messageId)).toEqual(bothPositive)
    const [after] = await tasks(messageId)
    expect(after).toMatchObject({ id: before.id, status: 'in_progress', [field]: value })
    // Det handläggaren inte har rört får det nya läget.
    if (field !== 'description') expect(after.description).toContain('besvaras med ett positivt APERAK')
    if (field !== 'priority') expect(after.priority).toBe('high')
    await again(clientB, messageId)
    expect(await tasks(messageId)).toEqual([after])
  }, T)

  it('ett bolag utan giltig roll som elleverantör svarar inte, men en person får veta det', async () => {
    const role = (until: string) => rows(`update tenant_actor_roles set valid_to=${until} where company_id=$1`, [clientB.id])
    await io.db.exec('begin; set local session_replication_role = replica'); await role(`now()-interval '1 second'`); await io.db.exec('commit')
    try {
      for (const subtype of ['A', 'D'] as const) {
        const messageId = await arrive(clientB, notice(clientB, { subtype }), '2026-12-22T11:05:00Z')
        expect((await answers(messageId)).filter(a => a.family === 'APERAK')).toEqual([])
        const own = await tasks(messageId)
        expect(own).toMatchObject([{ company: clientB.id, status: 'open', priority: 'critical' }])
        expect(own[0].description).toContain('kunde inte fastställa bolagets Ediel-id och roll')
        expect(own[0].description).toContain('Svaret ska vara sänt senast 2026-12-22 kl. 12:35 svensk tid. En plattformsadministratör sänder det.')
        expect(await rows('select 1 from gridex_received_sources.supply_reception_receipts where source_message_id=$1', [messageId])).toEqual([])
        await again(clientB, messageId)
        expect(await tasks(messageId)).toEqual(own)
      }
    } finally { await io.db.exec('begin; set local session_replication_role = replica'); await role('null'); await io.db.exec('commit') }
  }, T)

  it('uppgiften säger vad systemet inte har kontrollerat', async () => {
    const text = async (subtype: 'A' | 'D') => (await tasks(await arrive(clientA, notice(clientA, { subtype }), '2026-12-22T11:05:00Z')))[0].description
    expect(await text('A')).toContain('Systemet har inte kontrollerat att bolaget är anvisat.')
    const production = await text('D')
    expect(production).toContain('Kontrollera att uttagspunkten i fält 319 hör till samma kund.')
    expect(production).toContain('Uppgiften ska vara klar senast 2026-12-22 kl. 23:59 svensk tid.')
  }, T)

  it('saknas fält 259 när mätaruppgifter finns står det i uppgiften', async () => {
    const without = await arrive(clientA, changed(notice(clientA, { subtype: 'A' }), /CCI\+\+Z16'CAV\+[^']*'/, '')), withAll = await arrive(clientA, notice(clientA, { subtype: 'A' }))
    expect(await summary(without)).toEqual(bothPositive)
    expect((await tasks(without))[0].description).toContain('Fält 259 saknas trots att')
    expect((await tasks(withAll))[0].description).not.toContain('259')
  }, T)
})

describe('felaktiga meddelanden avvisas som förut', () => {
  it.each([
    ['fält 209 med okänd kod', /(LIN\+1\+\+\d+:::)9'/, "$177'", /ERC\+42::260/],
    ['fält 210 saknas', /DTM\+92:[^']*'/, '', /ERC\+41::260/],
    ['fel ordning i fält 314', 'LIN+1+', 'LIN+2+', /ERC\+42::260/],
    ['fält 214 saknas när avläsningar följer', /CCI\+\+Z02'CAV\+[^']*'/, '', /ERC\+41::260/],
  ] as const)('%s', async (_name, from, to, code) => {
    for (const subtype of ['A', 'D'] as const) {
      const messageId = await arrive(clientA, changed(notice(clientA, { subtype }), from, to)), sent = await answers(messageId)
      expect(sent.map(a => `${a.family}:${a.outcome}`)).toEqual(['APERAK:negative', 'CONTRL:positive'])
      expect(sent[0].wire).toMatch(code)
      expect(sent[0].wire).not.toContain('ERC+100')
      expect(await tasks(messageId)).toEqual([])
      expect(await rows('select 1 from gridex_received_sources.supply_reception_receipts where source_message_id=$1', [messageId])).toEqual([])
    }
  }, T)
})

describe('när något går fel', () => {
  it.each(['A', 'D'] as const)('ett Z04%s utan anläggnings-id som inte kan besvaras automatiskt går till en handläggare inom svarstiden', async subtype => {
    const withoutId = (line: string) => changed(notice(clientA, { subtype }), /LIN\+1\+\+[^']*'/, line)
    // Raden finns men är tom: prövningen avvisar, men svaret kan inte adresseras till något objekt.
    const messageId = await arrive(clientA, withoutId("LIN+1++'"), '2026-12-22T11:05:00Z')
    // Själva raden saknar fältet: prövningen kan inte fastställas och felet syns.
    const unconfirmed = await receive(io.db, clientA, withoutId("LIN+1'"), '2026-12-22T11:05:00Z')
    await expect(again(clientA, unconfirmed)).rejects.toThrow('prodat_canonical_source_validation_unconfirmed')
    for (const id of [messageId, unconfirmed]) {
      expect(await summary(id)).toEqual(['CONTRL:positive:queued'])
      const own = await tasks(id)
      expect(own).toMatchObject([{ company: clientA.id, status: 'open', priority: 'critical' }])
      expect(own[0].description).toContain('inte besvarat')
      expect(new Date(own[0].due).toISOString()).toBe('2026-12-22T11:35:00.000Z')
    }
    await again(clientA, messageId)
    expect(await tasks(messageId)).toHaveLength(1)
  }, T)

  it('ett databasfel i verkställandet stoppar varken svar eller uppgift', async () => {
    io.replies = { ediel_apply_supply_source_v1: { data: null, error: { code: '23514', message: 'synthetic_apply_failure' } } }
    const messageId = await arrive(clientA, notice(clientA, { subtype: 'A' }))
    expect(await summary(messageId)).toEqual(bothPositive)
    expect(await tasks(messageId)).toHaveLength(1)
  }, T)

  it('ett fel i serverns verkställande rapporteras efter svaret och uppgiften', async () => {
    io.replies = { ediel_apply_supply_source_v1: { data: { applied: true, commits: 'oläsbart' }, error: null } }
    const messageId = await receive(io.db, clientA, notice(clientA, { subtype: 'D' }))
    await expect(again(clientA, messageId)).rejects.toThrow('normal_supply_commit_scope_invalid')
    expect(await summary(messageId)).toEqual(bothPositive)
    expect(await tasks(messageId)).toHaveLength(1)
  }, T)

  it('kan svaret inte skapas säger uppgiften att det saknas, med svarstiden som sluttid, tills nästa körning svarar', async () => {
    io.replies = { ediel_read_prodat_structural_final_response_v1: { data: null, error: { message: 'synthetic_answer_failure' } } }
    const messageId = await arrive(clientB, notice(clientB, { subtype: 'D' }), '2026-12-22T11:05:00Z')
    expect(await summary(messageId)).toEqual(['CONTRL:positive:queued'])
    const [unanswered, ...others] = await tasks(messageId)
    expect(others).toEqual([])
    expect(unanswered.description).toContain('inte besvarat')
    expect(new Date(unanswered.due).toISOString()).toBe('2026-12-22T11:35:00.000Z')
    io.replies = {}
    await again(clientB, messageId)
    expect(await summary(messageId)).toEqual(bothPositive)
    const own = await tasks(messageId)
    expect(own).toMatchObject([{ id: unanswered.id }])
    expect(own[0].description).toContain('besvaras med ett positivt APERAK')
    expect(new Date(own[0].due).toISOString()).toBe('2026-12-22T22:59:59.999Z')
  }, T)

  it('utan kvitto går inget positivt svar, felet syns och nästa körning svarar', async () => {
    io.replies = { ediel_record_supply_reception_v1: { data: null, error: { message: 'synthetic_reception_failure' } } }
    const messageId = await receive(io.db, clientA, notice(clientA, { subtype: 'A' }))
    await expect(again(clientA, messageId)).rejects.toThrow('synthetic_reception_failure')
    expect((await answers(messageId)).filter(a => a.family === 'APERAK')).toEqual([])
    io.replies = {}
    await again(clientA, messageId)
    expect(await summary(messageId)).toEqual(bothPositive)
    expect(await tasks(messageId)).toHaveLength(1)
  }, T)
})

describe('bolag och behörighet', () => {
  it('ett bolag kan inte ta emot ett annat bolags meddelande', async () => {
    const wire = notice(clientA, { subtype: 'A' }), messageId = await receive(io.db, clientA, wire)
    await expect(recordSupplyReception({ companyId: clientB.id, messageId, rawPayload: wire, receivedAt: new Date().toISOString(), state: 'ground_missing', answer: 'missing', refresh: true })).rejects.toThrow('supply_reception_message_not_in_company')
    await expect(processInboundEdielMessage({ actorUserId: clientB.actor, edielMessageId: messageId })).rejects.toThrow()
    expect(await tasks(messageId)).toEqual([])
    expect((await answers(messageId)).filter(a => a.family === 'APERAK')).toEqual([])
  }, T)

  it.each([['L', 'Z22'], ['LK', 'Z23']] as const)('ett Z04%s ger varken kvitto, uppgift eller positivt svar genom den här vägen', async (_subtype, reason) => {
    const wire = notice(clientA, { subtype: 'A', reason }), messageId = await receive(io.db, clientA, wire)
    const receipts = () => rows('select 1 from gridex_received_sources.supply_reception_receipts where source_message_id=$1', [messageId])
    await again(clientA, messageId)
    // Utan ett eget sänt Z03 hålls svaret i sak. Ett kvitto på mottagningen får inte ersätta det.
    expect(await summary(messageId)).toEqual(['CONTRL:positive:queued'])
    expect(await recordSupplyReception({ companyId: clientA.id, messageId, rawPayload: wire, receivedAt: new Date().toISOString(), state: 'ground_missing', answer: 'missing', refresh: true })).toBeNull()
    await expect(rows('select ediel_record_supply_reception_v1($1,$2,$3,$4,$5::timestamptz,$6,$7)', [clientA.id, messageId, 't', 'd', new Date(Date.now() + 600_000).toISOString(), true, true])).rejects.toThrow('supply_reception_subtype_required')
    expect(await tasks(messageId)).toEqual([])
    expect(await receipts()).toEqual([])
  }, T)

  it('en uppgift utan fastställd prövning ger inget kvitto och inget svar', async () => {
    const wire = notice(clientA, { subtype: 'A' }), messageId = await receive(io.db, clientA, wire)
    expect(await recordSupplyReception({ companyId: clientA.id, messageId, rawPayload: wire, receivedAt: new Date().toISOString(), state: 'ground_missing', answer: 'missing', refresh: true })).toMatchObject({ answerable: false, taskStatus: 'created' })
    expect(await tasks(messageId)).toMatchObject([{ priority: 'critical' }])
  }, T)

  it('bara servern får registrera, och kvittot kan inte ändras', async () => {
    const access = await rows(`select has_function_privilege('anon',p.oid,'execute') anon, has_function_privilege('authenticated',p.oid,'execute') authenticated, has_function_privilege('service_role',p.oid,'execute') service
      from pg_proc p where p.proname='ediel_record_supply_reception_v1'`)
    expect(access).toEqual([{ anon: false, authenticated: false, service: true }])
    expect(await rows(`select r, p from unnest(array['anon','authenticated','service_role']) r, unnest(array['SELECT','INSERT','UPDATE','DELETE']) p
      where has_table_privilege(r,'gridex_received_sources.supply_reception_receipts',p)`)).toEqual([])
    expect(await rows(`select relrowsecurity rls, relforcerowsecurity forced from pg_class where oid='gridex_received_sources.supply_reception_receipts'::regclass`)).toEqual([{ rls: true, forced: true }])
    for (const statement of ['update gridex_received_sources.supply_reception_receipts set first_line_index=1', 'delete from gridex_received_sources.supply_reception_receipts', 'truncate gridex_received_sources.supply_reception_receipts'])
      await expect(io.db.exec(statement)).rejects.toThrow()
  })

  it('en uppgift utan kund måste bära sitt meddelande, och migreringen kan köras om', async () => {
    const insert = (metadata: Record<string, unknown>) => rows(`insert into customer_operation_tasks(company_id,task_type,title,metadata) values ($1,'ediel_supply_reception','t',$2::jsonb)`, [clientA.id, JSON.stringify(metadata)])
    await expect(insert({ createdBy: 'ediel_supply_reception' })).rejects.toThrow('customer_operation_tasks_customer_id_state_check')
    await expect(insert({ createdBy: 'manual', lastResortMessageId: 'x', lastResortTaskKey: 'notice:x' })).rejects.toThrow('customer_operation_tasks_customer_id_state_check')
    const definition = () => rows(`select pg_get_constraintdef(oid) d from pg_constraint where conname='customer_operation_tasks_customer_id_state_check'`)
    const before = await definition()
    await applyForwardMigration(io.db, MIGRATION)
    expect(await definition()).toEqual(before)
  }, T)
})

describe('NY.48 beslut per nätområde och mottagare', () => {
  const future = { document: '202707011000', start: '202707020000', subtype: 'A' } as const
  function lookup(decision: string, c = clientA) {
    io.replies.gridex_last_resort_lookup_v1 = { data: { companyId: c.id, environment: 'test',
      gridArea: 'TES', day: '2027-07-01', decision, enabled: false }, error: null }
  }
  it.each(['other','never'])('avvisar bara styrkt hinder %s med 42/260', async decision => {
    lookup(decision)
    const reference = decision.toUpperCase()
    const id = await arrive(clientA, noticeWire(clientA, { ...future, reference }))
    expect(await summary(id)).toEqual(['APERAK:negative:queued','CONTRL:positive:queued'])
    expect(groups((await answers(id))[0].wire)).toEqual([`42 260 ${ownPoint(0)} ${ownReference(0, reference)}`])
    lookup('own')
    await again(clientA, id)
    expect(await summary(id)).toEqual(['APERAK:negative:queued','CONTRL:positive:queued'])
  }, T)
  it('avvisar bara rätt anläggning när ett annat område saknar beslut', async () => {
    lookup('other')
    const reference = 'OMRADEN'
    const wire = changedOwn(noticeWire(clientA, { ...future, reference, count: 2 }), 1, /RFF\+Z05:TES/, 'RFF+Z05:ABC')
    const id = await arrive(clientA, wire)
    expect(groups((await answers(id))[0].wire).sort()).toEqual([accepted(1, reference), `42 260 ${ownPoint(0)} ${ownReference(0, reference)}`])
  }, T)
  it('håller isär bolag, roll, regelbyte och Z04D', async () => {
    lookup('other')
    for (const c of [gridex, clientB]) expect(await summary(await arrive(c, noticeWire(c, future)))).toEqual(bothPositive)
    for (const n of [{ ...future, subtype: 'D' as const }, { ...future, document: '202706301000' }]) {
      expect(await summary(await arrive(clientA, noticeWire(clientA, n)))).toEqual(bothPositive)
    }
    for (const state of ['own', 'unknown']) {
      lookup(state)
      const id = await arrive(clientA, noticeWire(clientA, future))
      expect(await summary(id)).toEqual(bothPositive)
      expect(await tasks(id)).toMatchObject([{ priority: 'critical' }])
    }
  }, T)
})

it('NY.48 läser nätföretag och bolag från meddelandet och kontrollerar verkligt områdesbeslut', async () => {
  const c = clientA
  await seed(io.db, `update companies set test_ediel_id='${c.ediel}', organization_number='5560000001' where id='${c.id}'`)
  await io.db.query(`insert into last_resort_roles(company_id,environment,grid_owner_id,grid_areas,valid_from,source_reference,mode,actor_user_id)
    values ($1,'test',$2,array['TES'],'2027-07-01','Bekräftat av bolaget','never',$3)`, [c.id, c.grid, c.actor])
  for (const company of companies) {
    const id = await arrive(company, noticeWire(company, { subtype: 'A', document: '202707011000', start: '202707020000' }))
    const [answer] = await answers(id)
    expect(answer.company).toBe(company.id)
    if (company === c) expect(groups(answer.wire)[0]).toMatch(/^42 260 /)
    else expect(answer.outcome).toBe('positive')
  }
}, T)
