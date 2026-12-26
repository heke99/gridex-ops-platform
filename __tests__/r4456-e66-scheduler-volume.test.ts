// r4456: 6.3, NY.54, TR.08
// Fördelningen av mottagna E66 vid stor volym. Riktig databas, syntetiska rader utan verkligt innehåll.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const id = (prefix: string, n: number) => `${prefix}000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const MAILBOX = id('69', 1), ACTOR = id('99', 1)
/** Databasbilden för samling 14, alltså före ändringarna som jämförs. Senare bilder innehåller dem redan. */
const BEFORE = 'fe88a9102'
let db: PGlite
const seed = (sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
type Plan = { scopes: { companyId: string; mailboxId: string }[]; ownedSources: string[] }
const plan = (limit: number, sources: string[] = [], company: string | null = null) => db.transaction(async tx => {
  await tx.exec('set local role service_role')
  const { rows } = await tx.query<{ r: Plan }>('select gridex_prepare_e66_scheduler_v1($1,$2,$3,$4,$5,$6) r', ['production', [MAILBOX], company, ACTOR, sources, limit])
  return { ...rows[0].r, companies: rows[0].r.scopes.map(own => Number(own.companyId.slice(-12))) }
})
/** Filer från-till för ett bolag. Lägst nummer är äldst. */
const files = (company: number, from: number, to: number, phase = 'qualification') => seed(`
  insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,inbound_email_message_id)
    select ('66000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'${id('10', company)}','production','inbound','UTILTS','E66','prov'||i,('68000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid from generate_series(${from},${to}) i;
  insert into gridex_ediel_inbound_receptions.receptions(id,parse_result_id,actor_user_id,received_at,scope,transport_source_snapshot,source_message_id,company_id,environment,inbound_email_message_id,classification,canonical_payload_hash,received_payload_hash)
    select ('67'||substr(m.id::text,3))::uuid,gen_random_uuid(),'${ACTOR}',now(),'{}','{}',m.id,m.company_id,'production',m.inbound_email_message_id,'first_reception',h,h
    from ediel_messages m cross join lateral (select encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') h) x where m.id between '${id('66', from)}' and '${id('66', to)}';
  insert into gridex_e66_intake.work(source_id,reception_id,company_id,environment,mailbox_id,mail_id,payload_sha256,phase,ready_at)
    select r.source_message_id,r.id,r.company_id,'production','${MAILBOX}',r.inbound_email_message_id,r.canonical_payload_hash,'${phase}',now()-interval '1 day'+interval '1 second'*right(r.source_message_id::text,12)::bigint
    from gridex_ediel_inbound_receptions.receptions r where r.source_message_id between '${id('66', from)}' and '${id('66', to)}'`)

beforeAll(async () => {
  db = await createFullCanonicalDatabase(BEFORE)
  await prepareServiceRole(db)
  await seed(`insert into companies(id,name,status) select ('10000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Prov '||n,'active' from generate_series(1,20) n;
    insert into ediel_mailboxes(id,mailbox_name,email_address,environment,is_shared_platform_mailbox,poll_interval_minutes) values('${MAILBOX}','prov','prov@example.test','production',true,5)`)
  await db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid,p_company_id uuid,p_permission text) returns boolean language sql stable as
    $$ select p_company_id <> '${id('10', 20)}' $$`)
  await files(1, 1, 300); await files(2, 301, 301); await files(3, 302, 303); await files(20, 304, 304); await files(4, 305, 306, 'complete')
}, 240_000)
afterAll(async () => { await db?.close() })

it('ger samma svar som förut, och tar alla bolag med arbete', async () => {
  const sources = [1, 301, 304, 305].map(n => id('66', n)), before = await plan(12, sources)
  expect(before.companies).toEqual([1, 2, 3])
  // Bolag 20 saknar behörighet och bolag 4 har bara färdiga filer. Den färdiga filen ägs ändå av stegen.
  expect(before.ownedSources).toEqual([1, 301, 305].map(n => id('66', n)))
  await expect(plan(100)).rejects.toThrow('e66_scheduler_scope_required')
  for (const name of ['20270120656001_ediel_unsent_outbox_retry', '20270120656101_ediel_smtp_mailbox_hold', '20270120663001_ediel_outbox_turns']) await db.exec(readFileSync(`supabase/migrations/${name}.sql`, 'utf8'))
  expect(await plan(12, sources)).toEqual(before)
  expect((await plan(2)).companies).toEqual([1, 2])
  expect((await plan(12, [], id('10', 3))).companies).toEqual([3])
  await expect(plan(101)).rejects.toThrow('e66_scheduler_scope_required')
}, 120_000)
it('den gemensamma brevlådan läses vid varje start', async () => {
  expect((await db.query('select poll_interval_minutes n from ediel_mailboxes')).rows).toEqual([{ n: 1 }])
})
it('en fil som en annan körning håller hindrar inte de andra filerna, och släpps när tiden har gått ut', async () => {
  const lease = (seconds: number) => seed(`update gridex_e66_intake.work set lease_actor='${ACTOR}',lease_token=gen_random_uuid(),lease_until=now()+interval '${seconds} seconds' where company_id in ('${id('10', 2)}') or source_id='${id('66', 1)}'`)
  await lease(60)
  expect((await plan(100)).companies).toEqual([1, 3])
  await lease(-1)
  expect((await plan(100)).companies).toEqual([1, 2, 3])
})
it('läser fördelningen snabbt med 10 000 filer från 17 bolag', async () => {
  for (let company = 5; company < 19; company += 1) await files(company, company * 1000, company * 1000 + 699)
  await db.exec('analyze gridex_e66_intake.work; analyze ediel_messages; analyze gridex_ediel_inbound_receptions.receptions')
  const start = performance.now(), { companies } = await plan(100)
  expect(companies).toEqual([1, 2, 3, ...Array.from({ length: 14 }, (_, i) => i + 5)])
  // Förut över en minut. Gränsen är vid för att tåla en belastad maskin.
  expect(performance.now() - start).toBeLessThan(5_000)
}, 240_000)
