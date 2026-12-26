// r4456: 6.3, SV.04
// Väntande CONTRL hämtas efter närmaste mål. Hela schemat med riktig hämtning. Inget sänds.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { CAPTURE_BEFORE_COLLECTION_12, createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { previewContrlPriority } from '@/lib/ediel/sla/contrlPriorityPreview'
import type { EdielMessageRow } from '@/lib/ediel/types'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2)
let db: PGlite
const seed = (sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
type Item = { n: number; company?: string; family?: string; priority?: number; created?: string; received?: string | null; mail?: string | null; unb?: string; una?: boolean; tail?: string }
const wire = (own: Item) => own.unb === undefined ? null
  : own.una ? `UNA:*.? ~UNB*UNOC:3*11111:14*22222:14*${own.unb}*I~UNZ*0*I~` : `UNB+UNOC:3+11111:14+22222:14+${own.unb}+I'UNZ+0+I'${own.tail ?? ''}`
const literal = (value: string | null | undefined) => value == null ? 'null' : `'${value.replaceAll("'", "''")}'`
async function put(items: readonly Item[]) {
  await seed(items.map(own => {
    const company = own.company ?? A, family = own.family ?? 'CONTRL'
    return `insert into inbound_email_messages(id,company_id,environment,received_at) values('${id(own.n + 3000)}','${company}','production',${literal(own.mail)});
      insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,message_received_at,inbound_email_message_id)
        values('${id(own.n + 2000)}','${company}','production','inbound','edifact','PRODAT','Z04','received',${literal(wire(own))},${literal(own.received)},'${id(own.n + 3000)}');
      insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,related_message_id)
        values('${id(own.n + 1000)}','${company}','production','outbound','edifact','${family}','${family}','queued','synthetic','${id(own.n + 2000)}');
      insert into ediel_outbox(id,company_id,ediel_message_id,source_message_id,status,priority,lock_key,message_family,environment,created_at)
        values('${id(own.n)}','${company}','${id(own.n + 1000)}','${id(own.n + 2000)}','queued',${own.priority ?? 100},'k${own.n}','${family}','production','${own.created ?? `2027-12-31T10:00:${String(own.n % 60).padStart(2, '0')}Z`}');`
  }).join('\n'))
}
const claim = async (limit = 1, company: string | null = null, role = 'service_role') => db.transaction(async tx => {
  // Provets svar saknar den kedja som spärrarna prövar vid avsändning. Här prövas ordningen. Hämtning med
  // riktiga svar och alla spärrar på finns i r4456-area-hold.test.ts.
  await tx.exec(`set local session_replication_role = replica; set local role ${role}`)
  const { rows } = await tx.query<{ id: string }>(`select id from public.claim_ediel_outbox_items('production',$1,${limit},'worker','10 minutes')`, [company])
  return rows.map(row => Number(row.id.slice(-12)))
})
const drain = async (company: string | null = null) => {
  const order: number[] = []
  for (;;) { const [next] = await claim(1, company); if (next === undefined) return order; order.push(next) }
}
/** Samma underlag genom den befintliga beräkningen, ett bolag i taget. */
const preview = (items: readonly Item[], company = A) => previewContrlPriority(company, 'production', items.filter(own => (own.company ?? A) === company).map(own => ({
  message: { id: String(own.n), company_id: company, environment: 'production', direction: 'inbound', requires_contrl: true, contrl_status: 'pending',
    raw_payload: wire(own), message_received_at: own.received ?? null } as EdielMessageRow, ediReceivedAt: own.mail ?? null }))).map(row => Number(row.messageId))

// Kön kom in i ordningen 10, 11, 12 men 12 är mest bråttom: avsändarens tid ligger nästan 30 minuter bakåt.
const summer: Item[] = [
  { n: 10, received: '2027-07-05T10:00:00Z', unb: '270705:1159' }, { n: 11, received: '2027-07-05T10:00:30Z', mail: '2027-07-05T09:59:50Z', unb: '270705:1159' },
  { n: 12, received: '2027-07-05T10:01:00Z', unb: '270705:1131', una: true }]
const winter: Item[] = [
  { n: 10, received: '2027-12-05T10:00:00Z', unb: '271205:1059' }, { n: 11, received: '2027-12-05T10:00:30Z', mail: '2027-12-05T09:59:50Z', unb: '271205:1059' },
  { n: 12, received: '2027-12-05T10:01:00Z', unb: '271205:1031' }]
const prepare = async () => {
  await prepareServiceRole(db)
  await db.exec(readFileSync('supabase/migrations/20261223700300_ediel_rule_edition_z13s_repeat.sql', 'utf8'))
}
beforeAll(async () => {
  db = await createFullCanonicalDatabase(); await prepare()
  for (const name of ['20270120656001_ediel_unsent_outbox_retry', '20270120656101_ediel_smtp_mailbox_hold', '20270120663001_ediel_outbox_turns']) await applyForwardMigration(db, name)
}, 180_000)
afterAll(async () => { await db?.close() })
const empty = async () => { await seed(`delete from ediel_outbox; delete from ediel_messages; delete from inbound_email_messages; delete from companies;
  insert into companies(id,name,status) values('${A}','Bolag A','active'),('${B}','Bolag B','active')`) }
beforeEach(empty)

it('före ändringen styr bara köns ordning', async () => {
  const migration = '20270120521000_ediel_outbox_contrl_order', current = db
  if (isCaptured(migration + '.sql')) {
    // Den nuvarande bilden innehåller redan ändringen. Läget före den finns bara i den tidigare bilden.
    db = await createFullCanonicalDatabase(CAPTURE_BEFORE_COLLECTION_12)
    try {
      await prepare(); await empty(); await put(summer)
      expect(await drain()).toEqual([10, 11, 12])
      await empty(); await put(summer)
      await db.exec(readFileSync(`supabase/migrations/${migration}.sql`, 'utf8'))
      expect(await drain()).toEqual([12, 11, 10])
    } finally { await db.close(); db = current }
  } else {
    await put(summer)
    expect(await drain()).toEqual([10, 11, 12])
  }
  await applyForwardMigration(db, migration)
}, 180_000)
it.each([['sommartid', summer], ['vintertid', winter]])('närmaste mål först, lika med den befintliga beräkningen, i %s', async (_name, items) => {
  await put(items)
  expect(preview(items)).toEqual([12, 11, 10])
  expect(await drain()).toEqual([12, 11, 10])
})
it('hämtning av flera ger samma ordning', async () => {
  await put(summer)
  expect(await claim(25)).toEqual([12, 11, 10])
})
it('saknade, ogiltiga och tvetydiga tider ger samma ordning som beräkningen', async () => {
  const items: Item[] = [
    { n: 10, received: '2027-07-05T10:00:00Z', unb: '270705:1159' }, { n: 11, created: '2027-07-05T10:00:10Z', unb: '270705:1150' }, { n: 12 },
    { n: 13, received: '2027-07-05T09:59:00Z', unb: '270230:1200' }, { n: 14, received: '2027-07-05T09:58:00Z' },
    { n: 15, received: '2027-10-31T01:10:00Z', unb: '271031:0230' }, { n: 16, received: '2027-10-31T01:09:00Z', unb: '271031:0200' },
    { n: 17, received: '2027-07-05T10:00:00.000002Z', unb: '270705:1159' }, { n: 18, received: '2027-07-05T10:00:00.000001Z', unb: '270705:1159' }]
  await put(items)
  const order = preview(items)
  // Beräkningen visar en post utan tider först för granskning. Kön räknar den från när svaret köades.
  expect(order[0]).toBe(12)
  expect(await drain()).toEqual([...order.slice(1), 12])
})
it('en fil med flera försändelser eller med stort innehåll läses bara från början', async () => {
  const items: Item[] = [{ n: 10, received: '2027-07-05T10:00:00Z', unb: '270705:1159' }, { n: 11, received: '2027-07-05T10:01:00Z', unb: '270705:1131', tail: "\r\nUNB+UNOC:3+11111:14+22222:14+270705:1131+J'UNZ+0+J'" },
    { n: 12, received: '2027-07-05T10:02:00Z', unb: '270705:1131', tail: ' '.repeat(3000) }]
  await put(items)
  // Kön använder den första försändelsens tid och läser aldrig resten av filen. Beräkningen räknar bara från mottagningen.
  expect(preview(items)).toEqual([12, 10, 11])
  expect(await drain()).toEqual([11, 12, 10])
})
it('en avsändare med fel klocka går inte förbi äldre poster för alltid', async () => {
  // 20 och framåt kommer en minut isär med en avsändartid ett dygn bakåt. 10 är äldst och har ett vanligt mål.
  const late = Array.from({ length: 8 }, (_, i): Item => ({ n: 20 + i, received: `2027-07-05T10:0${i + 1}:00Z`, created: `2027-07-05T10:0${i + 1}:01Z`, unb: '270704:1200' }))
  await put([{ n: 10, received: '2027-07-05T10:00:00Z', created: '2027-07-05T10:00:01Z', unb: '270705:1159' }, ...late])
  expect(await drain()).toEqual([20, 21, 10, 22, 23, 24, 25, 26, 27])
})
it('över 500 väntande: den äldsta blir aldrig kvar, och alla hämtas', async () => {
  const at = (second: number) => new Date(Date.parse('2027-07-05T10:00:00Z') + second * 1000).toISOString()
  // Den äldsta saknar egna tider. Alla andra är mer brådskande enligt avsändaren.
  await put([{ n: 1, created: at(0) }, ...Array.from({ length: 599 }, (_, i): Item => ({ n: i + 2, received: at(i + 1), created: at(i + 1), unb: '270705:1130' }))])
  const order: number[] = []
  for (let next = await claim(100); next.length; next = await claim(100)) order.push(...next)
  expect(order).toHaveLength(600)
  expect(new Set(order).size).toBe(600)
  // Målet är kötiden plus tre minuter, så högst de poster som kom inom tre minuter går före.
  expect(order.indexOf(1)).toBeLessThanOrEqual(180)
}, 60_000)
it('kvittenser går före egna affärsmeddelanden, och inom var grupp går prioriteten först', async () => {
  await put([{ ...summer[0], n: 10 }, { n: 11, family: 'APERAK' }, { ...summer[2], n: 12 }, { n: 13, family: 'PRODAT' },
    { ...summer[0], n: 14, priority: 50 }, { ...summer[2], n: 15, priority: 150 },
    { n: 16, family: 'PRODAT', priority: 50 }])
  expect(await drain()).toEqual([14, 12, 10, 11, 15, 16, 13])
})
it('varje bolags egen kö och den gemensamma kön följer samma ordning', async () => {
  const items = [...summer, ...summer.map(own => ({ ...own, n: own.n + 10, company: B }))]
  await put(items)
  expect(await drain(B)).toEqual(preview(items, B))
  expect((await db.query('select distinct company_id c from ediel_outbox where status=$1', ['sending'])).rows).toEqual([{ c: B }])
  expect(await drain()).toEqual([12, 11, 10])
})
it('bara ordningen ändras: innehåll, övriga fält och antal poster är orörda', async () => {
  await put(summer)
  const read = async () => (await db.query(`select id,company_id,ediel_message_id,source_message_id,priority,lock_key,message_family,payload,created_at from ediel_outbox order by id`)).rows
  const messages = async () => (await db.query('select id,raw_payload,status from ediel_messages order by id')).rows
  const before = [await read(), await messages()]
  expect(await claim()).toEqual([12])
  expect([await read(), await messages()]).toEqual(before)
  expect((await db.query(`select status, count(*)::int n from ediel_outbox group by 1 order by 1`)).rows).toEqual([{ status: 'queued', n: 2 }, { status: 'sending', n: 1 }])
})
it('ett fel i regelläsningen stoppar inte kön, och ett annat bolags original räknas inte', async () => {
  await put(summer)
  await seed(`update ediel_messages set company_id='${B}' where id='${id(2012)}'`)
  // Originalet hör inte till bolaget, så målet är okänt.
  expect(await claim()).toEqual([11])
  await db.exec(`alter function gridex_ediel_rules.param(text,text,timestamptz) rename to param_off`)
  try { expect(await drain()).toEqual([10, 12]) } finally { await db.exec(`alter function gridex_ediel_rules.param_off(text,text,timestamptz) rename to param`) }
})
it('en inloggad användare får inga tider', async () => {
  await put(summer)
  const read = (role: string) => db.transaction(async tx => { await tx.exec(`set local role ${role}`)
    return (await tx.query('select * from gridex_ediel_outbox_claim.contrl_target_v1($1::uuid[])', [[id(10), id(12)]])).rows.length })
  for (const role of ['anon', 'authenticated']) await expect(read(role)).rejects.toThrow(/permission denied for function contrl_target_v1/)
  expect(await read('service_role')).toBe(2)
  await expect(claim(1, null, 'authenticated')).rejects.toThrow(/permission denied|row-level security/)
})
it('körs inte mot en annan version av hämtningen', async () => {
  await expect(db.exec(readFileSync('supabase/migrations/20270120521000_ediel_outbox_contrl_order.sql', 'utf8'))).rejects.toThrow(/ediel_outbox_claim_prerequisite_changed/)
})
