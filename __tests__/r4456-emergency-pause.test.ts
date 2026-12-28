// r4456: NY.53, NY.58, NY.68
// Tre bolag delar teknisk avsändare. Transporten stannar vid databasens
// sändbeslut. Kvittensens original läggs in med mottagningens bevis.
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { isCaptured } from './helpers/forwardMigration'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { AGENT_CLIENTS, BUILD, createProductionActivationDatabase, installHistoricalAttestationReader, outboundMessage, prepareAgentClients, PRODAT_ROUTE } from './helpers/productionActivationDatabase'
import { APPROVER, GRIDEX, approve, register, seed, uid } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '', smtp: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(Error('redirect'), { url }) }, unstable_rethrow: (error: { url?: string }) => { if (error?.url) throw error } }))
vi.mock('@/lib/supabase/server', async () => ({ createSupabaseServerClient: async () => (await import('@/lib/supabase/service')).supabaseService }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<object>(), requirePlatformAdminActionAccess: async () => ({ userId: io.user }), isPlatformAdminContext: () => true }))
vi.mock('@/lib/ediel/actionAccess', async original => ({ ...await original<object>(), requireEdielProductionPauseActionAccess: async () => ({ userId: io.user }) }))
vi.mock('@/lib/ediel/ruleEditionReadiness', async original => ({ ...await original<object>(), readEdielRuleEditionReadiness: async () => ({ status: 'match', message: 'ok' }) }))

vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: async (message: { id: string; company_id: string; environment: string }) => {
  const { rows } = await io.db.query<{ open: boolean }>('select gridex_ediel_responses.message_send_open_v1($1,$2,$3) as open', [message.company_id, message.environment, message.id])
  if (!rows[0].open) throw Object.assign(new Error('ediel_transport_actor_not_authorized'), { code: '42501' })
  io.smtp(message.id)
  const at = new Date().toISOString()
  await io.db.exec(`set session_replication_role = replica; update ediel_messages set status='sent',message_sent_at='${at}' where id='${message.id}'; set session_replication_role = origin;`)
  return { messageId: '<x@example.invalid>', dispatchObservedAt: at, delivery: 'new_acceptance' }
} }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/ediel/transport/smtpThrottle', () => ({ takeEdielSmtpToken: async () => ({ allowed: true, reason: 'token' }) }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: async () => undefined }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => { return { fingerprint: 'prov' } } }))

import { claimEdielOutboxItemsWithProgress } from '@/lib/ediel/outbox/claimOutboxItems'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { original, queue, response } from './helpers/responseStatusDatabase'
type Client = (typeof AGENT_CLIENTS)[number]
const [A, B] = AGENT_CLIENTS
let db: PGlite
// Varje prov godkänner två bolag från början till slut.
vi.setConfig({ testTimeout: 30_000 })
beforeAll(async () => {
  io.user = APPROVER
  for (const [key, value] of Object.entries(BUILD)) vi.stubEnv(key, value)
  // Den privata upplåsningsfunktionen saknas i schemaexporten. Prova
  // alla tre byten tillsammans även efter att de publika är fångade.
  const migration = '20270120545200_resume_paused_business.sql'
  const capture = isCaptured(migration) ? '36336ff53cc281bc7ac855c88347a65c31b929c2' : undefined
  db = await createProductionActivationDatabase(capture)
  io.db = db
  if (capture) await installHistoricalAttestationReader(db)
  await prepareAgentClients(db)
  await db.exec(addProductionConstraints(false))
  await db.exec(readFileSync('supabase/migrations/' + migration, 'utf8'))
  // PB.04 (20261229100000) requires receipt terms for each supplier independently.
  for (const company of [GRIDEX, A.company, B.company]) {
    await db.query("select public.ediel_save_production_terms_v1($1,$2,'receipt_terms',$3)", [company, APPROVER,
      JSON.stringify({ termsText: 'Syntetiska mottagningsvillkor', priceModel: { model: 'synthetic' }, validFrom: '2026-01-01', noticeScope: 'none' })])
  }
  await import('@/app/admin/platform/go-live/approval-actions'); await import('@/app/admin/platform/actor-testing/actions')
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await db?.close() })
async function submit(action: (data: FormData) => Promise<unknown>, values: Record<string, string>) {
  const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value)
  try { await action(data) } catch (error) {
    if (!(error as { url?: string }).url) throw error
    const url = new URL((error as { url: string }).url, 'https://x.test'); return { status: url.searchParams.get('status'), message: url.searchParams.get('message') ?? '' }
  }
  throw Error('ingen omdirigering')
}
const press = async (c: Client, change: Record<string, string> = {}) => submit((await import('@/app/admin/platform/go-live/approval-actions')).approveCompanyProductionAction,
  { company_id: c.company, capability: 'supplier|PRODAT|Z03', route_profile_id: c.route, ...change })
const pause = async (c: Client) => submit((await import('@/app/admin/platform/actor-testing/actions')).pauseProductionEdielAction, { company_id: c.company, reason: 'Prov' })
const live = async (...clients: Client[]) => { for (const c of clients) { const result = await press(c); expect([result.status, result.message]).toEqual(['live', expect.any(String)]) } }
const start = new Date(Date.now() + 21 * 86400000).toISOString().slice(0,10).replaceAll('-', '')
const wire = (n: number, legal: string, sender = '54321') => `UNB+UNOC:3+${sender}:ZZ+91101:ZZ+261224:1200+I${n}++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC${n}+9'NAD+FR+${legal}:SVK:260'NAD+DO+91101:SVK:260'CCI++Z13'CAV+Z22'DTM+92:${start}0000:203'UNT+8+1'UNZ+1+I${n}'`
const business = (c: Client, n: number, change: { legal?: string; route?: string; sender?: string } = {}) => outboundMessage(db, n, { family: 'PRODAT', code: 'Z03', company: c.company, route: change.route ?? c.route, sender: change.sender, raw: wire(n, change.legal ?? c.ediel, change.sender) })
const G = { company: GRIDEX, ediel: '54321', route: PRODAT_ROUTE } as Client
const take = () => claimEdielOutboxItemsWithProgress({ environment: 'production', workerId: 'prov' })
const deliver = (id: string) => sendOutboxItem({ actorUserId: APPROVER, outboxItemId: id, workerId: 'prov', alreadyClaimed: true })
const resume = async (digest: string) => submit((await import('@/app/admin/platform/go-live/approval-actions')).resumeCompanyProductionAction,
  {company_id:A.company, capability:'supplier|PRODAT|Z03', route_profile_id:A.route, confirmation:'RESUME PRODUCTION', confirm_held_messages:digest})

it('paus mellan köhämtning och transport, ny körning under pausen och bekräftad återstart', async () => {
  await register(db, GRIDEX); await approve(db, GRIDEX); await live(A, B, G)
  const { readProductionActivationOptions } = await import('@/lib/ediel/productionActivation')
  const ids: string[] = []
  for (const [i,c] of [A,B,G].entries()) ids.push(await queue(db, 800+i, await business(c, 900+i)))
  const delayed = await queue(db, 819, await business(A,919))
  const first = await take()
  expect(first.items.map(item => item.id).sort()).toEqual([...ids,delayed])
  expect((await pause(A)).status).toBe('blocked')
  expect(await deliver(ids[0])).toMatchObject({status:'blocked'})
  const decision = (await db.query<{snapshot:object}>('select operation_decision_snapshot snapshot from ediel_outbox where id=$1',[ids[0]])).rows[0].snapshot
  for (const id of ids.slice(1)) expect(await deliver(id)).toMatchObject({status:'sent'})
  const firstView = await readProductionActivationOptions(A.company, APPROVER)
  expect(firstView.heldMessages).toBe(1)
  await queue(db, 803, await business(A,903))
  await queue(db, 804, await business(A,904))
  await queue(db, 805, await business(A,905))
  for (const n of [806,807,808,809,818,813,814,815,816,817,820]) {
    const message = await business(A,n+100)
    if (n===808) await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'DTM+92:${start}','DTM+92:20260101') where id='${message}'`)
    if (n===809) await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'DTM+92:${start}','DTM+92:20260102') where id='${message}'`)
    if (n===820) await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'DTM+92:', 'DTM+137:') where id='${message}'`)
    await queue(db,n,message)
  }
  const input = { company:A.company, agent:G.ediel }
  await original(db, 910, 'Z04', input)
  for (const [i, kind] of (['CONTRL','APERAK'] as const).entries()) {
    await queue(db, 811+i, await response(db, 911+i, kind, 910, input), {source:uid(910)})
  }
  // Syntetisk profilsnapshot för de båda färdigbyggda svaren.
  await seed(db, `update ediel_messages set rule_profile_version_id='${uid(223)}',rule_pack_checksum=repeat('1',64)
    where company_id='${A.company}' and id in ('${uid(911)}','${uid(912)}')`)
  const during = await take()
  expect(during.items.map(item=>item.id).sort()).toEqual([uid(811),uid(812)])
  for (const item of during.items) expect(await deliver(item.id)).toMatchObject({status:'sent'})
  expect((await take()).items).toHaveLength(0)
  expect(io.smtp.mock.calls.map(x=>x[0]).sort()).toEqual([901,902,911,912].map(uid))

  // Både ordinarie och förseglad journal samt fel bolag, annan miljö,
  // ändrat underlag och avslutade rader ska lämnas orörda.
  await seed(db, `
    update ediel_outbox set blocked_reason='customer_processing_restricted' where id='${uid(804)}';
    insert into gridex_outbound_dispatch.events(message_id,attempt_id,company_id,environment,kind,facts)
      select ediel_message_id,coalesce(current_send_attempt_id,gen_random_uuid()),company_id,environment,'provider_call_entered','{}'
      from ediel_outbox where id='${uid(805)}';
    update ediel_outbox set status='delivery_uncertain' where id='${uid(806)}';
    insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at)
      values ('${uid(1007)}','${uid(907)}','${A.company}','production','${APPROVER}','{}','{}',now());
    insert into gridex_ediel_transport.reservations(message_id,attempt_id,state) values ('${uid(907)}','${uid(1007)}','entered');
    update ediel_outbox set company_id='${B.company}' where id='${uid(818)}';
    update ediel_outbox set environment='test' where id='${uid(813)}';
    update ediel_messages set status='cancelled' where id='${uid(914)}';
    update ediel_outbox set status='superseded' where id='${uid(815)}';
    update ediel_messages set status='sent',message_sent_at=now() where id='${uid(916)}';
    update ediel_outbox set immutable_payload_hash=repeat('c',64) where id='${uid(817)}'`)
  const untouched = async () => (await db.query('select * from ediel_outbox where id=any($1::uuid[]) order by id',[[804,805,806,807,818,813,814,815,816,817].map(uid)])).rows
  const before = await untouched()
  expect(before).toHaveLength(10)
  const options = await readProductionActivationOptions(A.company, APPROVER)
  expect(options.heldMessages).toBe(2)
  expect((await resume('')).status).toBe('blocked')
  expect((await resume(firstView.heldDigest!)).status).toBe('blocked')
  expect((await take()).items).toHaveLength(0)
  expect((await resume(options.heldDigest!)).status).toBe('live')
  // Ett tidigare avslutat ärende för samma meddelande får inte dölja ett nytt stopp.
  await db.query(`insert into ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,status)
    values ($1,$2,'ediel_pause_late_result','Tidigare granskning','resolved')`,[A.company,uid(919)])
  // Ett pausbeslut kan registreras först när administratören redan bekräftat.
  await db.query("select canonical_block_claimed_ediel_outbox_item($1,'prov','ediel_production_not_live','active',$2)",[delayed,decision])
  expect((await db.query(`select company_id,ediel_message_id,status from ediel_manual_review_items
    where issue_type='ediel_pause_late_result'`)).rows).toEqual([{company_id:A.company,ediel_message_id:uid(919),status:'open'}])
  expect((await readProductionActivationOptions(A.company, APPROVER)).heldMessages).toBe(0)
  await db.query(`update ediel_manual_review_items set status='in_review'
    where company_id=$1 and ediel_message_id=$2 and issue_type='ediel_pause_late_result'`,[A.company,uid(919)])
  expect((await readProductionActivationOptions(A.company, APPROVER)).heldMessages).toBe(0)
  const after = await take()
  expect(after.items.map(item=>item.id).sort()).toEqual([ids[0],uid(803)])
  for (const item of after.items) expect(await deliver(item.id)).toMatchObject({status:'sent'})
  expect((await take()).items).toHaveLength(0)
  expect(await untouched()).toEqual(before)
  expect((await db.query(`select company_id,ediel_message_id,status from ediel_manual_review_items
    where issue_type='ediel_resume_deadline' order by ediel_message_id`)).rows).toEqual(
      [908,909,920].map(n=>({company_id:A.company,ediel_message_id:uid(n),status:'open'})))
  expect(io.smtp.mock.calls.map(x=>x[0]).sort()).toEqual([900,901,902,903,911,912].map(uid))
},120_000)
