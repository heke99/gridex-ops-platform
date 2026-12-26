// r4456: 6.3, NY.54, SV.04, TR.08
// Utkorgens tur: kvittenser först, bolagen turas om, ordningen per motpart behålls. Riktig databas. Inget sänds.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = (n: number) => id(n), ACTOR = id(99), RUN = id(98)
let db: PGlite
const seed = (sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
type Item = { n: number; company?: number; family?: string; code?: string; to?: string; priority?: number; source?: number; status?: string }
const put = (items: readonly Item[]) => seed(items.map(own => `
  insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,receiver_ediel_id)
    values('${id(own.n + 100000)}','${company(own.company ?? 1)}','production','outbound','edifact','${own.family ?? 'PRODAT'}','${own.code ?? 'Z03'}','queued','prov','${own.to ?? '91100'}');
  insert into ediel_outbox(id,company_id,ediel_message_id,source_message_id,status,priority,lock_key,message_family,message_code,environment,created_at)
    values('${id(own.n)}','${company(own.company ?? 1)}','${id(own.n + 100000)}',${own.source ? `'${id(own.source + 200000)}'` : 'null'},'${own.status ?? 'queued'}',${own.priority ?? 100},'k${own.n}',
      '${own.family ?? 'PRODAT'}','${own.code ?? 'Z03'}','production','2027-07-05T10:00:00Z'::timestamptz + interval '1 second' * ${own.n});`).join('\n'))
/** En hämtning i körjournalen, som den schemalagda körningen gör. */
const claim = async () => db.transaction(async tx => {
  // Provets svar saknar den kedja som spärrarna prövar vid avsändning. Här prövas turordningen.
  await tx.exec('set local session_replication_role = replica; set local role service_role')
  const { rows } = await tx.query<{ r: { items: { id: string }[] } }>(`select gridex_claim_ediel_outbox_batch_v1('${RUN}','worker') r`)
  return rows[0].r.items.map(row => Number(row.id.slice(-12)))[0] ?? null
})
const done = (n: number, status = 'sent') => seed(`update ediel_outbox set status='${status}',locked_at=null,locked_by=null where id='${id(n)}'`)
const drain = async () => {
  const order: number[] = []
  for (;;) { const next = await claim(); if (next === null) return order; order.push(next); await done(next) }
}
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await db.exec(readFileSync('supabase/migrations/20261223700300_ediel_rule_edition_z13s_repeat.sql', 'utf8'))
  for (const name of ['20270120656001_ediel_unsent_outbox_retry', '20270120656101_ediel_smtp_mailbox_hold', '20270120663001_ediel_outbox_turns', '20270120679001_answers_in_arrival_order']) await applyForwardMigration(db, name)
}, 240_000)
afterAll(async () => { await db?.close() })
beforeEach(() => seed(`delete from ediel_smtp_throttle_waits; delete from ediel_outbox; delete from ediel_messages; delete from companies;
  delete from gridex_ediel_outbox_batches.items; delete from gridex_ediel_outbox_batches.runs;
  insert into gridex_ediel_outbox_batches.runs(id,actor_user_id,environment,dispatch_fence_version) values('${RUN}','${ACTOR}','production',1);
  insert into companies(id,name,status) select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Prov '||n,'active' from generate_series(1,6) n`))

it('kvittenser går före egna affärsmeddelanden, också när affärsmeddelandena är äldre och har högre prioritet', async () => {
  await put([{ n: 1, priority: 50 }, { n: 2, priority: 50, family: 'UTILTS', code: 'S02', to: '91200' }, { n: 3, family: 'CONTRL', code: 'CONTRL', source: 1 },
    { n: 4, family: 'APERAK', code: 'APERAK', source: 1 }, { n: 5, family: 'UTILTS', code: 'ERR', source: 1 }])
  expect(await drain()).toEqual([3, 4, 5, 1, 2])
})

it('APERAK sänds inte före CONTRL för samma fil men väntar inte på andra filer', async () => {
  await put([{ n: 1, family: 'APERAK', code: 'APERAK', source: 1 }, { n: 2, family: 'APERAK', code: 'APERAK', source: 2 }, { n: 3, family: 'CONTRL', code: 'CONTRL', source: 1 }])
  expect(await claim()).toBe(2)
  expect(await claim()).toBe(3)
  // CONTRL är på väg ut.
  expect(await claim()).toBeNull()
  await done(3)
  expect(await claim()).toBe(1)
})

it('bolag med lite trafik får sin tur direkt fast ett annat har tusen äldre kvittenser', async () => {
  await put([...Array.from({ length: 1000 }, (_, i): Item => ({ n: i + 1, family: 'APERAK', code: 'APERAK', source: i + 1 })),
    ...[2, 3, 4, 5].map((own): Item => ({ n: 2000 + own, company: own, family: 'APERAK', code: 'APERAK', source: 2000 + own })), { n: 2010, company: 2, family: 'APERAK', code: 'APERAK', source: 2010 }])
  const order: number[] = []
  for (let i = 0; i < 9; i += 1) { const next = await claim(); order.push(next!); await done(next!) }
  expect(order).toEqual([1, 2002, 2003, 2004, 2005, 2, 2010, 3, 4])
}, 60_000)

it('egna affärsmeddelanden till en motpart går i köordning också när flera sänds samtidigt', async () => {
  await put([{ n: 1 }, { n: 2 }, { n: 3, to: '91200' }, { n: 4 }, { n: 5, to: '91200' }, { n: 6, company: 2 }])
  // 2 och 4 väntar på 1, och 5 på 3. Ett annat bolags meddelande till samma motpart påverkas inte.
  expect([await claim(), await claim(), await claim(), await claim()]).toEqual([1, 6, 3, null])
  await done(1)
  expect([await claim(), await claim()]).toEqual([2, null])
  await done(3, 'failed')
  expect([await claim(), await claim()]).toEqual([5, null])
  await done(2)
  expect(await claim()).toBe(4)
})

it('en rad som väntar på nytt försök håller kvar de senare till samma motpart men inga kvittenser', async () => {
  await put([{ n: 1 }, { n: 2 }, { n: 3, to: '91200' }, { n: 4, family: 'APERAK', code: 'APERAK' }])
  await seed(`insert into ediel_smtp_throttle_waits(outbox_id,company_id,environment,counterparty,not_before) values('${id(1)}','${company(1)}','production','ediel:91100',now()+interval '1 minute')`)
  expect(await drain()).toEqual([4, 3])
  await seed(`update ediel_smtp_throttle_waits set not_before=now()-interval '1 second'`)
  expect(await drain()).toEqual([1, 2])
})

it('en rad vars körning dog släpps efter tio minuter och stoppar inte motparten för alltid', async () => {
  await put([{ n: 1 }, { n: 2 }])
  expect([await claim(), await claim()]).toEqual([1, null])
  await seed(`update ediel_outbox set locked_at=now()-interval '11 minutes' where id='${id(1)}'`)
  // Ingen sändning hann börja. Raden köas om med en minuts väntan, och ordningen till motparten står kvar.
  expect(await claim()).toBeNull()
  expect((await db.query<{ status: string }>(`select status from ediel_outbox where id='${id(1)}'`)).rows).toEqual([{ status: 'queued' }])
  await seed(`update ediel_smtp_throttle_waits set not_before=now()-interval '1 second'`)
  expect(await drain()).toEqual([1, 2])
})

it('när brevlådan väntar hämtas inget, och den väntan räknas inte som bolagets tur', async () => {
  await put([{ n: 1, family: 'CONTRL', code: 'CONTRL' }, { n: 2, company: 2, family: 'CONTRL', code: 'CONTRL' }])
  expect(await claim()).toBe(1)
  await done(1, 'queued')
  await seed(`update gridex_ediel_outbox_batches.runs set stop_code='smtp_unavailable'; insert into gridex_ediel_transport.mailbox_hold_v1(last_error,not_before) values('prov',now()+interval '1 minute')`)
  expect(await claim()).toBeNull()
  await seed('delete from gridex_ediel_transport.mailbox_hold_v1')
  expect(await claim()).toBe(1)
})

it('den äldsta filens CONTRL går först också när svaren skapades i en annan ordning', async () => {
  await put([{ n: 1, company: 2, family: 'CONTRL', code: 'CONTRL', source: 2 }, { n: 2, family: 'CONTRL', code: 'CONTRL', source: 3 }, { n: 3, family: 'CONTRL', code: 'CONTRL', source: 1 }])
  await seed([[1, 1], [2, 2], [3, 1]].map(([file, own]) => `insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,message_received_at)
    values('${id(file + 200000)}','${company(own)}','production','inbound','edifact','PRODAT','Z03','received','prov','2027-07-05T09:5${file}:00Z')`).join(';'))
  // Fil 1 och 3 hör till bolag 1. Bolagen turas sedan om.
  expect(await drain()).toEqual([3, 1, 2])
})

it.each(['är låst', 'väntar på nytt försök'])('en CONTRL som %s får inte ge bolagets senare svar förtur', async mode => {
  await put([{ n: 1, family: 'CONTRL' }, { n: 2, company: 2, family: 'CONTRL' }, { n: 3, family: 'CONTRL' }])
  if (mode === 'är låst') await seed(`update ediel_outbox set locked_at=now(), locked_by='annan' where id='${id(1)}'`)
  else await seed(`insert into ediel_smtp_throttle_waits(outbox_id,company_id,environment,counterparty,not_before)
    values('${id(1)}','${company(1)}','production','ediel:91100',now()+interval '1 minute')`)
  expect(await drain()).toEqual([2, 3])
})

it.each([21, 200, 201])('jämför samma 200 tillgängliga CONTRL för bolagsval och hämtning, brådskande svar på plats %i', async position => {
  await put([...Array.from({ length: position }, (_, i): Item =>
    ({ n: i + 2, family: 'CONTRL', source: i === position - 1 ? 1 : undefined })),
    { n: 1, company: 2, family: 'CONTRL' }])
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,message_received_at)
    values('${id(200001)}','${company(1)}','production','inbound','edifact','PRODAT','Z03','received','prov','2027-07-05T09:59:00Z')`)
  expect(await claim()).toBe(position <= 200 ? position + 1 : 1)
})

it('fel i ett bolags regeluppslag lämnar övriga bolags svarstider intakta', async () => {
  await put([{ n: 1, family: 'CONTRL', source: 1 }, { n: 2, company: 2, family: 'CONTRL' }, { n: 3, company: 2, family: 'CONTRL', source: 3 }])
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,message_received_at)
    values('${id(200001)}','${company(1)}','production','inbound','edifact','PRODAT','Z03','received','prov','-infinity'),
          ('${id(200003)}','${company(2)}','production','inbound','edifact','PRODAT','Z03','received','prov','2027-07-05T09:59:00Z')`)
  expect(await drain()).toEqual([3, 1, 2])
})

it('bara servicerollen når de nya funktionerna', async () => {
  for (const role of ['anon', 'authenticated']) for (const call of [`gridex_ediel_outbox_claim.next_v1('production',null,true,'{}',now())`, `gridex_ediel_outbox_claim.last_turn_v1('production',null)`])
    await expect(db.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query(`select ${call}`) })).rejects.toThrow(/permission denied/)
})
