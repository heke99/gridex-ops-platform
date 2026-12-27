// r4456: NY.03, TR-05, TF-15
// Ett affärsmeddelande som är bundet till sitt underlag köas om som samma fil. Databasen är riktig, uppgifterna påhittade.
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const MIGRATION = '20270120665001_ediel_requeue_keeps_origin'
const DECISION = '20270120665101_decided_contrl_after_ack_deadline.sql'
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, before: false }))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  // Före ändringen fanns bara vägen med en kopia och ny referens.
  return { supabaseService: { from: client.from.bind(client), rpc: (name: string, args: Record<string, unknown>) =>
    io.before && name === 'ediel_requeue_bound_outbound_v1' ? Promise.resolve({ data: { state: 'not_applicable' }, error: null }) : client.rpc(name, args) } }
})
vi.mock('@/lib/ediel/core/outboundOwnerWitness', () => ({ prepareEdielOutboundOwnerWitness: async () => ({ witnessId: '00000000-0000-4000-8000-000000000040' }) }))
import { requeueEdielOutboundWithNewInterchange } from '@/lib/ediel/outbox/requeueOutbound'
import { decideContrlAfterResend, readContrlAfterResend } from '@/lib/ediel/outbox/contrlAfterResend'
import { holdContrlAfterResend } from '@/lib/ediel/outbox/holdContrlAfterResend'
import { applyCanonicalInboundAckStatusUpdate } from '@/lib/inbound-mail/canonicalInboundAckStatusUpdater'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { SWITCH_AWAITING_CONFIRMATION, switchAckRejectionReason } from '@/lib/operations/types'
import { isRequeued, requeueRefusal, requeueText } from '@/lib/ediel/outbox/requeueReadiness'

const id = (n: number) => `66500000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = (n: number) => id(n), actor = (n: number) => id(10 + n)
const rows = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
async function seed(sql: string, args: unknown[] = []) {
  await io.db.exec('set session_replication_role=replica')
  try { return (await io.db.query<Record<string, string>>(sql, args)).rows } finally { await io.db.exec('set session_replication_role=origin') }
}
let serial = 0
const PARTIES = `'NAD+FR+4000:160:SVK'NAD+DO+54321:160:SVK`
const body: Record<string, string> = { Z09: `DTM+157:203001010000:203'CCI++Z13'CAV+Z27`, Z03: `DTM+92:203001010000:203'CCI++Z13'CAV+Z22`, Z08: `DTM+93:203001010000:203'CCI++Z13'CAV+Z23`,
  Z13: `CCI++Z13'CAV+S17`, Z18: `CCI++Z13'CAV+S17`, E73: `DTM+735:?+0100:406` }
type Made = { n: number; message: string; outbox: string; intent: string; request: string; event: string; reference: string; raw: string; code: string; scope: string }
const unh = (reference: string) => '1' + reference.slice(-13)
/** Ett eget meddelande vars rad i utkorgen har misslyckats, utan att filen har lämnat oss. */
async function failed(code: string, n = 1, over: { data?: string; app?: string; reference?: string; scope?: string; cancellation?: boolean } = {}): Promise<Made> {
  const reference = over.reference ?? `R${++serial}X${String(serial).padStart(4, '0')}`, family = code === 'E73' ? 'UTILTS' : 'PRODAT'
  const content = over.cancellation ? body.Z03.replace('Z22', 'Z24') : body[code]
  const raw = `UNB+UNOC:3+4000:ZZ+54321:ZZ+270120:0800+${reference}++${over.app ?? '23-DDQ-PRODAT'}'UNH+${unh(reference)}+${family}:D:97A:UN:E2SE6A'BGM+${code}+D${reference}+9${PARTIES}'LIN+1++735999100000000001:::9'${content}'UNT+${code === 'E73' ? 7 : 9}+${unh(reference)}'UNZ+1+${reference}'`
  const m = { n, message: randomUUID(), outbox: randomUUID(), intent: randomUUID(), request: randomUUID(), event: randomUUID(), reference, raw, code, scope: over.scope ?? id(90) }
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,immutable_rendered_at,immutable_payload_hash,intent_id,outbound_request_id,source_operation_id,
      customer_id,site_id,metering_point_id,communication_route_id,route_profile_id,sender_ediel_id,receiver_ediel_id,interchange_reference,transaction_reference,application_reference,canonical_rule_pack_id,rule_profile_version_id,rule_profile_key,rule_profile_version,rule_pack_checksum,rule_pack_snapshot,grid_owner_data_request_id,created_by)
    values($1,$2,'production','outbound','edifact',$3,$4,'queued',$5::text,now(),encode(sha256(convert_to($5::text,'UTF8')),'hex'),$6,$7,$8::uuid::text,$9,$9,$9,$9,$9,'4000','54321',$10,'T1',$11,$9,$9,'PROV','1',repeat('a',64),'{}',$12,$13)`,
  [m.message, company(n), family, code, raw, m.intent, m.request, m.event, m.scope, reference, over.app ?? '23-DDQ-PRODAT', over.data ?? null, actor(n)])
  await seed(`insert into ediel_outbox(id,company_id,ediel_message_id,status,last_error,lock_key,message_family,message_code,environment,intent_id) values($1,$2,$3,'failed','prov','prov:'||$1::uuid::text,$4,$5,'production',$6)`, [m.outbox, company(n), m.message, family, code, m.intent])
  return m
}
/** Kopplingen mellan en BRP-ändring och dess Z09B, som reservationen och bindningen skriver den. */
const bindBrp = (m: Made) => seed(`insert into gridex_brp_changes.origins(event_id,company_id,intent_id,outbound_request_id,actor_user_id,message_id,payload_hash,basis,intent_binding)
  values($1,$2,$3,$4,$5,$6,encode(sha256(convert_to($7::text,'UTF8')),'hex'),jsonb_build_object('environment','production','customerId',$8::text,'siteId',$8::text,'meteringPointId',$8::text),
    jsonb_build_object('route',$8::text,'routeProfile',$8::text,'sender','4000','receiver','54321','interchange',$9::text,'transaction','T1'))`,
[m.event, company(m.n), m.intent, m.request, actor(m.n), m.message, m.raw, m.scope, m.reference])
const z09b = async (n = 1, over?: { reference?: string; scope?: string }) => { const m = await failed('Z09', n, over); await bindBrp(m); return m }
const requeue = (m: Made, own: { companyId?: string; actorUserId?: string } = {}) =>
  requeueEdielOutboundWithNewInterchange({ companyId: company(m.n), outboxId: m.outbox, actorUserId: actor(m.n), reason: 'Adressen är rättad', ...own })
const bound = async (m: Made) => (await rows<{ ok: boolean }>(`select gridex_brp_changes.message_binding_v1(m,o) ok from ediel_messages m join gridex_brp_changes.origins o on o.message_id=m.id where m.id=$1`, [m.message]))[0]?.ok
const outbox = (m: Made) => rows(`select id,status from ediel_outbox where company_id=$1 and (ediel_message_id=$2 or payload->>'requeueOfMessageId'=$2::uuid::text) order by id`, [company(m.n), m.message])
/** Ett försök med sparat utfall, och reservationen som hör till. */
async function attempt(m: Made, classification: 'explicit_negative' | 'unknown' | 'accepted') {
  const attemptId = randomUUID()
  await seed(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,provider_result,classification)
    values($1,$2,$3,'production',$4,'{"kind":"worker"}','{}',now()-interval '1 hour',now()-interval '1 hour','{}',$5)`, [attemptId, m.message, company(m.n), actor(m.n), classification])
  await seed(`insert into gridex_ediel_transport.reservations(message_id,attempt_id,state) values($1,$2,'observed')`, [m.message, attemptId])
  if (classification === 'unknown') await seed(`update ediel_outbox set status='delivery_uncertain' where id=$1`, [m.outbox])
  if (classification === 'accepted') {
    await seed(`update ediel_outbox set status='sent',sent_at=now()-interval '1 hour' where id=$1`, [m.outbox])
    await seed(`update ediel_messages set status='sent',message_sent_at=now()-interval '1 hour' where id=$1`, [m.message])
  }
  return attemptId
}
const contact = (m: Made, outcome = 'missing') => seed(`insert into ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,payload) values($1,$2,'ediel_resend_contact','Kontakt',
  jsonb_build_object('attempts',jsonb_build_array(jsonb_build_object('outboxId',$3::text,'attemptId',null)),'contact',jsonb_build_object('recordedBy',$4::text,'channel','phone','confirmation','Filen saknas','outcome',$5::text,'contactedAt',now())))`,
[company(m.n), m.message, m.outbox, actor(m.n), outcome])

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await applyForwardMigration(io.db, '20270120656001_ediel_unsent_outbox_retry')
  await applyForwardMigration(io.db, '20270120656201_z09b_supply_start_notice_exemption')
  if (isCaptured(MIGRATION + '.sql')) await applyForwardMigration(io.db, DECISION)
  await insertMigrationReferenceRows(io.db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  for (const n of [1, 2]) {
    await seed('insert into auth.users(id) values($1)', [actor(n)])
    await seed(`insert into companies(id,name,status) values($1,$2,'active')`, [company(n), `Bolag ${n}`])
    await seed(`insert into user_profiles(id,user_status) values($1,'active')`, [actor(n)])
    await seed(`insert into company_memberships(company_id,user_id,status,is_active,accepted_at) values($1,$2,'active',true,now())`, [company(n), actor(n)])
  }
  // Behörighetens egna regler har egna prov. Här får handläggaren sända i sitt eget bolag.
  await io.db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid,p_company_id uuid,p_permission text) returns boolean language sql stable as
    $f$select (p_actor_user_id,p_company_id) in (('${actor(1)}','${company(1)}'),('${actor(2)}','${company(2)}')) and p_permission='communication.send'$f$`)
}, 300_000)
afterAll(async () => { await io.db?.close() })

it('före ändringen kan en Z09B inte köas om', async () => {
  try {
    if (isCaptured(MIGRATION + '.sql')) return
    io.before = true
    const change = await z09b()
    // Provets kopia saknar regelpaket och ägarvittne. Bara ändringens egen kontroll av kopian är på.
    await io.db.exec('alter table ediel_messages enable always trigger brp_bind_message; set session_replication_role=replica')
    await expect(requeue(change)).rejects.toThrow('brp_bound_message_immutable')
    await io.db.exec('set session_replication_role=origin; alter table ediel_messages enable trigger brp_bind_message')
    expect(await outbox(change)).toEqual([{ id: change.outbox, status: 'failed' }])
  } finally {
    io.before = false
    await applyForwardMigration(io.db, MIGRATION)
    if (!isCaptured(MIGRATION + '.sql')) await applyForwardMigration(io.db, DECISION)
    await applyForwardMigration(io.db, '20270120675001_method_watch_after_resend')
  }
}, 180_000)

describe.each([[1, 2], [2, 1]])('bolag %i', (n, other) => {
  it('en Z09B köas om som samma fil och behåller kopplingen till ändringen', async () => {
    const m = await z09b(n), attemptId = await attempt(m, 'explicit_negative')
    await rows(`insert into customer_operation_tasks(company_id,task_type,status,priority,title,metadata) values($1,'ediel_outbox_unsent','open','urgent','Osänt',jsonb_build_object('source','ediel_outbox_unsent','edielMessageId',$2::text,'environment','production'))`, [company(n), m.message])
    expect(await requeue(m)).toMatchObject({ messageId: m.message, outboxId: m.outbox, interchangeReference: m.reference, sameMessage: true })
    expect(await outbox(m)).toEqual([{ id: m.outbox, status: 'queued' }])
    expect(await bound(m)).toBe(true)
    expect(await rows('select raw_payload from ediel_messages where id=$1', [m.message])).toEqual([{ raw_payload: m.raw }])
    // Det gamla försöket står kvar. Bara reservationen är släppt.
    expect(await rows(`select r.state,a.classification from gridex_ediel_transport.reservations r join gridex_ediel_transport.attempts a on a.id=r.attempt_id where r.message_id=$1`, [m.message])).toEqual([{ state: 'released', classification: 'explicit_negative' }])
    expect(await rows(`select status from customer_operation_tasks where metadata->>'edielMessageId'=$1`, [m.message])).toEqual([{ status: 'done' }])
    expect(await rows(`select company_id,actor_user_id,entity_id,metadata->>'reason' reason,metadata->>'previousAttemptId' attempt from audit_logs where action='ediel_outbox.requeue_same_message' and entity_id=$1`, [m.outbox])).toEqual([
      { company_id: company(n), actor_user_id: actor(n), entity_id: m.outbox, reason: 'Adressen är rättad', attempt: attemptId }])
  })
  it('det andra bolaget kan inte köa om, varken i eget eller främmande namn', async () => {
    const m = await z09b(n)
    await expect(requeue(m, { companyId: company(other), actorUserId: actor(other) })).rejects.toThrow('ediel_requeue_outbox_not_found')
    await expect(requeue(m, { actorUserId: actor(other) })).rejects.toThrow('ediel_requeue_actor_forbidden')
    // Samma sak direkt mot databasen.
    const call = (c: number, a: number) => rows('select ediel_requeue_bound_outbound_v1($1,$2,$3,$4)', [company(c), m.outbox, actor(a), 'Försök'])
    await expect(call(other, other)).rejects.toThrow('ediel_requeue_outbox_not_found')
    await expect(call(other, n)).rejects.toThrow('ediel_requeue_actor_forbidden')
    expect(await outbox(m)).toEqual([{ id: m.outbox, status: 'failed' }])
  })
})

it('dubbelklick ger ett enda försök', async () => {
  const m = await z09b(), results = await Promise.allSettled([requeue(m), requeue(m)])
  expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
  await expect(requeue(m)).rejects.toThrow('ediel_requeue_status_not_requeueable')
  expect(await outbox(m)).toEqual([{ id: m.outbox, status: 'queued' }])
  expect(await rows(`select count(*)::int n from audit_logs where action='ediel_outbox.requeue_same_message' and entity_id=$1`, [m.outbox])).toEqual([{ n: 1 }])
})

it.each(['queued', 'prepared', 'sending'])('en annan rad för samma meddelande som är %s stoppar omkön', async status => {
  const m = await z09b()
  await seed(`insert into ediel_outbox(company_id,ediel_message_id,status,lock_key,message_family,message_code,environment) values($1,$2,$3,gen_random_uuid()::text,'PRODAT','Z09','production')`, [company(1), m.message, status])
  await expect(requeue(m)).rejects.toThrow('ediel_requeue_send_in_progress')
})

it('kan filen ha lämnat oss krävs att motparten har bekräftat att den saknas', async () => {
  const m = await z09b(); await attempt(m, 'unknown')
  await expect(requeue(m)).rejects.toThrow('ediel_requeue_contact_required')
  await contact(m, 'received')
  await expect(requeue(m)).rejects.toThrow('ediel_requeue_contact_not_sufficient')
  await seed('delete from ediel_manual_review_items where ediel_message_id=$1', [m.message]); await contact(m)
  expect(await requeue(m)).toMatchObject({ messageId: m.message, sameMessage: true })
  expect(await bound(m)).toBe(true)
  expect(await rows(`select metadata#>>'{contact,outcome}' outcome from audit_logs where action='ediel_outbox.requeue_same_message' and entity_id=$1`, [m.outbox])).toEqual([{ outcome: 'missing' }])
})

const requeues = (m: Made) => rows(`select company_id,may_have_left,previous_attempt_id,actor_user_id,previous_sent_at is not null sent from gridex_ediel_transport.same_file_requeues_v1 where message_id=$1`, [m.message])
it('har e-postservern tagit emot filen köas samma fil igen när motparten saknar den', async () => {
  const m = await z09b(), first = await attempt(m, 'accepted'), old = await rows('select * from gridex_ediel_transport.attempts where id=$1', [first])
  await expect(requeue(m)).rejects.toThrow('ediel_requeue_contact_required')
  await contact(m)
  const clicks = await Promise.allSettled([requeue(m), requeue(m)])
  expect(clicks.map(click => click.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(await outbox(m)).toEqual([{ id: m.outbox, status: 'queued' }]); expect(await bound(m)).toBe(true)
  expect(await rows('select * from gridex_ediel_transport.attempts where id=$1', [first])).toEqual(old)
  expect(await requeues(m)).toEqual([{ company_id: company(1), may_have_left: true, previous_attempt_id: first, actor_user_id: actor(1), sent: true }])
  // Meddelandet är fortfarande sänt, så ett sent svar på den första filen kan kopplas.
  expect(await rows('select status,message_sent_at is not null sent from ediel_messages where id=$1', [m.message])).toEqual([{ status: 'sent', sent: true }])
})
it('ett besked från före det senaste försöket räcker inte', async () => {
  const m = await z09b(); await attempt(m, 'accepted'); await contact(m)
  await seed(`update ediel_manual_review_items set payload=jsonb_set(payload,'{contact,contactedAt}',to_jsonb(now()-interval '2 hours')) where ediel_message_id=$1`, [m.message])
  await expect(requeue(m)).rejects.toThrow('ediel_requeue_contact_required')
})
it('en UTILTS-fil kräver också att motparten har godkänt en ny sändning', async () => {
  const m = await failed('E73', 1, { data: randomUUID(), app: '23-DGI-E66-T' }); await attempt(m, 'accepted'); await contact(m)
  const error = await requeue(m).catch((cause: unknown) => cause)
  expect(requeueText(requeueRefusal(error))).toMatch(/^En UTILTS-fil får sändas om bara efter överenskommelse/)
  await seed(`update ediel_manual_review_items set payload=jsonb_set(payload,'{contact,resendAgreed}','true') where ediel_message_id=$1`, [m.message])
  expect(await requeue(m)).toMatchObject({ messageId: m.message, sameMessage: true })
})

describe('nekande CONTRL efter en ny sändning', () => {
  const sources = ['supplier_switch_request', 'grid_owner_data_request'] as const
  type Source = typeof sources[number]
  type Answer = { reference?: string; sender?: string; receiver?: string; ucm?: string; shared?: boolean | 'wrapped' | 'escaped'; source?: Source; cancellation?: 'outbound_request' | 'ediel_message' }
  /** Samma fil är sänd två gånger, och mottagaren nekar en av dem. */
  async function rejectedTwice(n = 1, resent = true, overdue?: Answer) {
    const source = overdue?.source, sourceId = randomUUID()
    const cancellation = overdue?.cancellation
    const m = source === 'supplier_switch_request' || cancellation ? await failed('Z03', n, { scope: randomUUID(), cancellation: !!cancellation })
      : source === 'grid_owner_data_request' ? await failed('E73', n, { scope: randomUUID(), app: '23-DGI-E66-T', data: sourceId })
      : await z09b(n, overdue && { scope: id(200 + n), reference: overdue.reference })
    await attempt(m, 'accepted')
    if (overdue) {
      await seed('insert into customers(id,company_id) values($1,$2) on conflict do nothing', [m.scope, company(n)])
      if (cancellation) {
        const original = randomUUID()
        await seed(`insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status,outbound_z03_message_id)
          values($1,$2,$3,$3,$3,'Provbolag','cancellation_requested',$4)`, [sourceId, company(n), m.scope, original])
        await seed('update ediel_messages set switch_request_id=$2,original_message_id=$3 where id=$1', [m.message, sourceId, original])
        await seed(`insert into gridex_switch_cancellations.origins(id,company_id,switch_id,original_message_id,original_hash,intent_id,outbound_request_id,actor_user_id,message_id,payload_hash,basis,intent_binding)
          select gen_random_uuid(),company_id,switch_request_id,original_message_id::uuid,repeat('b',64),intent_id,outbound_request_id,created_by,id,immutable_payload_hash,'{}','{}'
          from ediel_messages where id=$1`, [m.message])
        await seed(`insert into customer_cases(company_id,customer_id,supplier_switch_request_id,cancellation_ediel_message_id,cancellation_required,cancellation_status,status,title)
          values($1,$2,$3,$4,true,$5,'awaiting_external_response','Prov')`, [company(n), m.scope, sourceId, m.message, cancellation === 'ediel_message' ? 'sent' : 'draft_created'])
      } else if (source === 'supplier_switch_request') {
        await seed(`insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status,outbound_z03_message_id)
          values($1,$2,$3,$3,$3,'Provbolag','submitted',$4)`, [sourceId, company(n), m.scope, m.message])
        await seed('update ediel_messages set switch_request_id=$2 where id=$1', [m.message, sourceId])
      } else if (source === 'grid_owner_data_request') {
        await seed(`insert into grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,request_scope,status)
          values($1,$2,$3,$3,$3,'meter_values','sent')`, [sourceId, company(n), m.scope])
      }
      await seed(`insert into outbound_requests(id,company_id,customer_id,site_id,metering_point_id,communication_route_id,request_type,message_family,message_code,status,sent_at,source_type,source_id,operation_id,payload)
        values($1,$2,$3,$3,$3,$3,$4,$5,$6,'sent',now()-interval '1 hour',$7,$8,$9,'{"environment":"production"}')`,
      [m.request, company(n), m.scope, m.code === 'Z03' ? 'supplier_switch' : source ? 'meter_values' : 'customer_masterdata',
        m.code === 'E73' ? 'UTILTS' : 'PRODAT', m.code, source ?? 'manual', source ? sourceId : m.intent, m.event])
      if (!source && !cancellation) expect(await rows('select gridex_brp_changes.request_binding_v1(r,o) ok from outbound_requests r join gridex_brp_changes.origins o on r.id=o.outbound_request_id where r.id=$1', [m.request])).toEqual([{ ok: true }])
      expect(await rows(`select gridex_record_inbound_overdue_task_v1($1,$2,'ack_overdue',now(),30) made`, [company(n), m.request])).toEqual([{ made: true }])
    }
    if (resent) {
      await contact(m)
      if (m.code === 'E73') await seed(`update ediel_manual_review_items set payload=jsonb_set(payload,'{contact,resendAgreed}','true') where ediel_message_id=$1`, [m.message])
      await requeue(m)
      const resentId = randomUUID()
      await seed(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,provider_result,classification)
        values($4,$1,$2,'production',$3,'{"kind":"worker"}',jsonb_build_object('originalHash',encode(sha256(convert_to($5,'UTF8')),'hex'),'to','motpart@example.invalid'),
          clock_timestamp(),clock_timestamp(),'{"accepted":["motpart@example.invalid"],"rejected":[]}','accepted')`, [m.message, company(n), actor(n), resentId, m.raw])
      await seed(`update ediel_outbox set status='sent',sent_at=a.observed_at,current_send_attempt_id=a.id from gridex_ediel_transport.attempts a where ediel_outbox.id=$1 and a.id=$2`, [m.outbox, resentId])
      await seed(`update ediel_messages set message_sent_at=a.observed_at from gridex_ediel_transport.attempts a where ediel_messages.id=$1 and a.id=$2`, [m.message, resentId])
    }
    const ref = m.reference.slice(0, 14), answerRef = 'C' + m.reference.slice(-13)
    if (overdue?.shared) {
      const peer = await failed('Z09', n, { reference: ref + 'B' })
      if (overdue.shared !== true) {
        const wire = peer.raw.replace(ref, ref.slice(0, 5) + (overdue.shared === 'wrapped' ? '\r\n' : '?') + ref.slice(5))
        await seed(`update ediel_messages set raw_payload=$2,immutable_payload_hash=encode(sha256(convert_to($2,'UTF8')),'hex') where id=$1`, [peer.message, wire])
      }
      await attempt(peer, 'accepted')
    }
    const ucm = overdue?.ucm ? `UCM+${overdue.ucm}+PRODAT:D:97A:UN:E2SE6A+4'` : ''
    const mail = randomUUID(), raw = `UNB+UNOC:3+54321:ZZ+4000:ZZ+270121:0800+${answerRef}'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+${ref}+${overdue?.sender ?? '4000'}:ZZ+${overdue?.receiver ?? '54321'}:ZZ+4'${ucm}UNT+${ucm ? 4 : 3}+1'UNZ+1+${answerRef}'`
    await seed(`insert into inbound_email_messages(id,company_id,environment) values($1,$2,'production')`, [mail, company(n)]).catch(() => undefined)
    await seed(`insert into customers(id,company_id) values($1,$2) on conflict do nothing`, [id(200 + n), company(n)]).catch(() => undefined)
    const receive = (inboundEmailMessageId = mail) => applyCanonicalInboundAckStatusUpdate({ companyId: company(n), environment: 'production', parsed: parseEdifactPayload(raw), inboundEmailMessageId, meteringPointMatch: { status: 'unmatched', entityType: null, entityId: null } as never,
      outboundMatch: (overdue && cancellation !== 'ediel_message'
        ? { status: 'matched', entityType: 'outbound_request', entityId: m.request, correlatedOutboundMessageId: m.message, candidates: [{ id: m.request, customer_id: m.scope, source_type: source ?? 'manual', source_id: source ? sourceId : m.intent }] }
        : { status: 'matched', entityType: 'ediel_message', entityId: m.message, candidates: [{ id: m.message, customer_id: cancellation ? m.scope : null }] }) as never })
    return { m, receive, sourceId }
  }
  const state = (m: Made) => rows(`select status,contrl_status,ack_outcome from ediel_messages where id=$1`, [m.message])
  const open = { status: 'sent', ack_outcome: null }
  const request = (m: Made) => rows('select status,failure_reason from outbound_requests where id=$1 and company_id=$2', [m.request, company(m.n)])
  async function overdueDecision(answer: Answer = {}) {
    const { m, receive, sourceId } = await rejectedTwice(1, true, answer)
    const got = await receive()
    expect(got).toMatchObject({ status: 'manual_review', matchStatus: 'negative_contrl_after_resend' })
    expect(await request(m)).toEqual([{ status: 'waiting_attention', failure_reason: 'Ediel-kvittens saknas' }])
    const decide = (outcome: 'rejected' | 'first_received' = 'rejected') => decideContrlAfterResend({
      companyId: company(m.n), actorUserId: actor(m.n), ackMessageId: got.inboundEdielMessageId!, outcome, note: 'Besked per telefon',
    })
    return { m, decide, receive, sourceId, ack: got.inboundEdielMessageId! }
  }
  const cancellationCase = (m: Made) => rows('select id,customer_id,status,cancellation_status,billing_blocked,billing_manual_review,metadata from customer_cases where cancellation_ediel_message_id=$1', [m.message])
  const jobs = (m: Made) => rows(`select customer_id,status,payload from customer_operation_jobs where company_id=$1 and payload->>'source_event_id'=$2`, [company(m.n), 'z03c_rejected:' + m.message])
  it.each(['outbound_request', 'ediel_message'] as const)('mejlsvar på Z03C med %s avvisar rätt ärende med endast ett väntande jobb', async cancellation => {
    const { m, decide, ack, receive } = await overdueDecision({ cancellation })
    expect(await decide()).toBe('contrl_rejected')
    const result = await cancellationCase(m)
    expect(result).toMatchObject([{ customer_id: m.scope, status: 'manual_follow_up', cancellation_status: 'rejected', billing_blocked: true, billing_manual_review: true,
      metadata: { cancellationAck: { ackMessageId: ack, outcome: 'negative', manualContrl: true } } }])
    await receive()
    expect(await decide()).toBe('contrl_rejected')
    expect(await cancellationCase(m)).toEqual(result)
    expect(await jobs(m)).toMatchObject([{ customer_id: m.scope, status: 'queued', payload: { payload: { customer_case_id: result[0].id } } }])
    expect(await rows(`select created_by from customer_case_events where customer_case_id=$1 and event_type='cancellation_ack_rejected'`, [result[0].id])).toEqual([{ created_by: actor(m.n) }])
    expect(await rows(`select actor_user_id from audit_logs where company_id=$1 and new_values->>'ackMessageId'=$2`, [company(m.n), ack])).toEqual([{ actor_user_id: actor(m.n) }])
  }, 30_000)
  it.each(['outbound_request', 'ediel_message', 'senare avslut'] as const)('Z03C via mejl efter avbrott vid aviseringsjobbet för %s', async variant => {
    const { m, decide, receive, ack } = await overdueDecision({ cancellation: variant === 'senare avslut' ? 'outbound_request' : variant })
    const unfinished = async () => (await readContrlAfterResend({ companyId: company(m.n), outboxId: m.outbox }))[0].unfinished
    await io.db.exec(`create or replace function pg_temp.stop_job() returns trigger language plpgsql as $$
      begin raise exception 'syntetiskt avbrott'; end $$;
      create trigger stop_job before insert on customer_operation_jobs for each row execute function pg_temp.stop_job()`)
    try { expect(await decide()).toBe('ediel_contrl_decision_failed') } finally { await io.db.exec('drop trigger stop_job on customer_operation_jobs') }
    const decided = await cancellationCase(m)
    expect(decided).toMatchObject([{ cancellation_status: 'rejected' }])
    expect(await unfinished()).toBe(true)
    await receive()
    expect(await jobs(m)).toHaveLength(0)
    if (variant === 'senare avslut') {
      await seed(`update customer_cases set status='closed',closed_at=now() where cancellation_ediel_message_id=$1`, [m.message])
      expect(await unfinished()).toBe(false)
      expect(await decide()).toBe('contrl_rejected')
      expect(await cancellationCase(m)).toMatchObject([{ status: 'closed' }])
      expect(await jobs(m)).toHaveLength(0)
      return
    }
    expect(await decide()).toBe('contrl_rejected')
    expect(await unfinished()).toBe(false)
    expect(await decide()).toBe('contrl_rejected')
    expect(await cancellationCase(m)).toEqual(decided)
    expect(await jobs(m)).toHaveLength(1)
    expect(await rows(`select id from customer_case_events where company_id=$1 and payload->>'ackMessageId'=$2`, [company(m.n), ack])).toHaveLength(1)
  }, 30_000)
  it('Z03C via mejl utan begäran kan slutföras efter avbrott vid kundhändelsen', async () => {
    const { m, decide } = await overdueDecision({ cancellation: 'ediel_message' })
    await seed('update ediel_messages set outbound_request_id=null where id=$1', [m.message])
    const before = await cancellationCase(m)
    await io.db.exec(`create or replace function pg_temp.stop_case_event() returns trigger language plpgsql as $$
      begin raise exception 'syntetiskt avbrott'; end $$;
      create trigger stop_case_event before insert on customer_case_events for each row execute function pg_temp.stop_case_event()`)
    try { await expect(decide()).rejects.toThrow('canonical_inbound_ack_request_update_required') } finally { await io.db.exec('drop trigger stop_case_event on customer_case_events') }
    expect(await state(m)).toMatchObject([open])
    expect(await cancellationCase(m)).toEqual(before)
    expect(await jobs(m)).toHaveLength(0)
    expect(await decide()).toBe('contrl_rejected')
    expect(await cancellationCase(m)).toMatchObject([{ cancellation_status: 'rejected' }])
    expect(await jobs(m)).toHaveLength(1)
  }, 30_000)
  it.each(['annan kund', 'annat bolag', 'annan punkt', 'annat byte', 'bekräftad', 'avslutad', 'byte annullerat'])('Z03C via mejl lämnar ärendet orört vid %s', async change => {
    const { m, decide, sourceId } = await overdueDecision({ cancellation: 'outbound_request' })
    if (change === 'annan kund') await seed('update customer_cases set customer_id=gen_random_uuid() where cancellation_ediel_message_id=$1', [m.message])
    if (change === 'annat bolag') await seed('update customer_cases set company_id=$2 where cancellation_ediel_message_id=$1', [m.message, company(2)])
    if (change === 'annan punkt') await seed('update customer_cases set metering_point_id=gen_random_uuid() where cancellation_ediel_message_id=$1', [m.message])
    if (change === 'annat byte') await seed('update customer_cases set supplier_switch_request_id=gen_random_uuid() where cancellation_ediel_message_id=$1', [m.message])
    if (change === 'bekräftad') await seed(`update customer_cases set cancellation_status='accepted' where cancellation_ediel_message_id=$1`, [m.message])
    if (change === 'avslutad') await seed(`update customer_cases set status='closed',closed_at=now() where cancellation_ediel_message_id=$1`, [m.message])
    if (change === 'byte annullerat') await seed(`update supplier_switch_requests set status='cancelled_before_start' where id=$1`, [sourceId])
    const before = await cancellationCase(m)
    expect(await decide()).toBe('contrl_rejected')
    expect(await cancellationCase(m)).toEqual(before)
    expect(await jobs(m)).toHaveLength(0)
  })
  it('direktträff på Z03C via mejl får inte passera ett senare besked på begäran', async () => {
    const { m, decide } = await overdueDecision({ cancellation: 'ediel_message' })
    const before = await cancellationCase(m)
    await seed(`update outbound_requests set status='syntax_accepted',acknowledged_at=now() where id=$1`, [m.request])
    expect(await decide()).toBe('ediel_contrl_decision_failed')
    expect(await state(m)).toMatchObject([open])
    expect(await cancellationCase(m)).toEqual(before)
    expect(await jobs(m)).toHaveLength(0)
  })
  it.each(sources)('ett avbrott vid ändring av %s lämnar hela avvisningen möjlig att slutföra', async source => {
    const { m, decide, sourceId, ack } = await overdueDecision({ source })
    const table = source + 's'
    const before = await request(m)
    const unfinished = async () => (await readContrlAfterResend({ companyId: company(m.n), outboxId: m.outbox }))[0].unfinished
    await io.db.exec(`create or replace function pg_temp.stop_source() returns trigger language plpgsql as $$
      begin raise exception 'syntetiskt avbrott'; end $$;
      create trigger stop_source before update on ${table} for each row execute function pg_temp.stop_source()`)
    try { await expect(decide()).rejects.toThrow('canonical_inbound_ack_request_update_required') } finally { await io.db.exec(`drop trigger stop_source on ${table}`) }
    expect(await request(m)).toEqual(before)
    expect(await state(m)).toMatchObject([open])
    expect(await unfinished()).toBe(true)
    expect(await decide()).toBe('contrl_rejected')
    expect(await unfinished()).toBe(false)
    const outcome = () => rows(`select s.status,s.failure_reason,s.failed_at=a.message_received_at original_time,s.updated_at from ${table} s join ediel_messages a on a.id=$2 where s.id=$1`, [sourceId, ack])
    const done = await outcome()
    expect(done).toMatchObject([{ status: source === 'supplier_switch_request' ? 'rejected' : 'failed', failure_reason: switchAckRejectionReason('CONTRL'), original_time: true }])
    expect(await decide()).toBe('contrl_rejected')
    expect(await outcome()).toEqual(done)
    // Ett nytt arbete på samma källa ska inte upprepa den tidigare avvisningen.
    await seed(`update ${table} set status=$2,failed_at=null,failure_reason=null where id=$1`, [sourceId, source === 'supplier_switch_request' ? 'submitted' : 'pending'])
    const later = await outcome()
    expect(await decide()).toBe('contrl_rejected')
    expect(await outcome()).toEqual(later)
  })
  describe.each(sources)('%s', source => {
    it.each(['annat bolag', 'annan kund', 'annan mätpunkt', 'annan källa', 'nyare begäran'])('fel koppling till följdärendet stoppar hela avvisningen vid %s', async change => {
      const { m, decide, sourceId } = await overdueDecision({ source })
      const table = source + 's'
      if (change === 'annat bolag') await seed(`update ${table} set company_id=$2 where id=$1`, [sourceId, company(2)])
      if (change === 'annan kund') await seed(`update ${table} set customer_id=gen_random_uuid() where id=$1`, [sourceId])
      if (change === 'annan mätpunkt') await seed(`update ${table} set metering_point_id=gen_random_uuid() where id=$1`, [sourceId])
      if (change === 'annan källa') await seed('update outbound_requests set source_id=gen_random_uuid() where id=$1', [m.request])
      if (change === 'nyare begäran') await seed(`insert into outbound_requests(company_id,customer_id,site_id,metering_point_id,source_type,source_id,request_type,status,sent_at)
        select company_id,customer_id,site_id,metering_point_id,source_type,source_id,request_type,'sent',now() from outbound_requests where id=$1`, [m.request])
      const before = await request(m)
      expect(await decide()).toBe('ediel_contrl_decision_failed')
      expect(await request(m)).toEqual(before)
      expect(await state(m)).toMatchObject([open])
      expect(await rows(`select status from ${table} where id=$1`, [sourceId])).toEqual([{ status: source === 'supplier_switch_request' ? 'submitted' : 'sent' }])
    })
  })
  it.each(['pending','received','failed','cancelled'])('nätägarbegäran i %s avvisas bara medan den väntar', async status => {
    const { sourceId, decide } = await overdueDecision({ source: 'grid_owner_data_request' })
    await seed(`update grid_owner_data_requests set status=$2,failure_reason='Tidigare utfall' where id=$1`, [sourceId, status])
    expect(await decide()).toBe('contrl_rejected')
    expect(await rows('select status,failure_reason from grid_owner_data_requests where id=$1', [sourceId])).toEqual([
      status === 'pending' ? { status: 'failed', failure_reason: switchAckRejectionReason('CONTRL') } : { status, failure_reason: 'Tidigare utfall' },
    ])
  })
  it.each([...SWITCH_AWAITING_CONFIRMATION])('ett byte i %s kan avvisas innan starten bekräftats', async status => {
    const { sourceId, decide } = await overdueDecision({ source: 'supplier_switch_request' })
    await seed('update supplier_switch_requests set status=$2 where id=$1', [sourceId, status])
    expect(await decide()).toBe('contrl_rejected')
    expect(await rows('select status,failure_reason from supplier_switch_requests where id=$1', [sourceId])).toEqual([{ status: 'rejected', failure_reason: switchAckRejectionReason('CONTRL') }])
  })
  it.each(['Z04N', 'bekräftad start'])('en nekande kvittens ändrar inte ett byte efter %s', async decision => {
    const { m, sourceId, decide } = await overdueDecision({ source: 'supplier_switch_request' })
    if (decision === 'Z04N') {
      const z04 = randomUUID()
      await seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status)
        values($1,$2,'production','inbound','edifact','PRODAT','Z04','received')`, [z04, company(m.n)])
      await seed(`update supplier_switch_requests set status='rejected',failure_reason='Z04N',inbound_z04_message_id=$2 where id=$1`, [sourceId, z04])
    } else await seed(`update supplier_switch_requests set confirmed_start_date=current_date where id=$1`, [sourceId])
    const read = () => rows('select status,confirmed_start_date,failure_reason,updated_at from supplier_switch_requests where id=$1', [sourceId])
    const before = await read()
    expect(await decide()).toBe('contrl_rejected')
    expect(await request(m)).toMatchObject([{ status: 'syntax_rejected' }])
    expect(await read()).toEqual(before)
  })
  it.each([
    { reference: '12345678901234A' },
    { reference: '12345678901235A', shared: true, ucm: unh('12345678901235A') },
  ])('UCI med de första 14 tecknen identifierar en enda fil, med UCM vid behov ($reference)', async answer => {
    const { m, decide } = await overdueDecision(answer)
    expect(await decide()).toBe('contrl_rejected')
    expect(await request(m)).toMatchObject([{ status: 'syntax_rejected' }])
    expect(await state(m)).toMatchObject([{ ack_outcome: 'negative' }])
  })
  it.each<Answer>([{ sender: '4999' }, { receiver: '59999' }, { ucm: 'FEL' }, { reference: '12345678901236A', shared: true },
    { reference: '12345678901237A', shared: 'wrapped' }, { reference: '12345678901238A', shared: 'escaped' }])(
    'UCI med fel part, fel UCM eller flera möjliga original avvisar inget (%j)', async answer => {
      const { m, decide } = await overdueDecision(answer)
      expect(await decide()).toBe('ediel_contrl_decision_failed')
      expect(await request(m)).toMatchObject([{ status: 'waiting_attention' }])
      expect(await state(m)).toMatchObject([open])
    })
  it('ett produktionssvar i en testmiljö avvisar inget även när de sparade miljöerna är lika', async () => {
    const { m, ack, decide } = await overdueDecision()
    await seed(`update ediel_messages set environment='test' where id in ($1,$2)`, [m.message, ack])
    expect(await decide()).toBe('ediel_contrl_decision_failed')
    expect(await request(m)).toMatchObject([{ status: 'waiting_attention' }])
    expect(await state(m)).toMatchObject([open])
  })
  it('ett beslut om avvisning efter kvittenslarm och omsändning avvisar både begäran och rätt fil', async () => {
    const { m, decide, ack, receive } = await overdueDecision()
    // Avbrott direkt efter beslutet. En vanlig omläsning får fortfarande inte passera larmet.
    await rows(`select gridex_decide_contrl_after_resend_v1($1,$2,$3,'rejected','Besked per telefon')`, [company(m.n), ack, actor(m.n)])
    expect(await receive()).toMatchObject({ matchStatus: 'negative_contrl_after_resend' })
    expect(await request(m)).toMatchObject([{ status: 'waiting_attention' }])
    expect(await state(m)).toMatchObject([open])
    expect(await decide()).toBe('contrl_rejected')
    expect(await request(m)).toMatchObject([{ status: 'syntax_rejected' }])
    expect(await state(m)).toMatchObject([{ contrl_status: 'rejected', ack_outcome: 'negative' }])
    expect(await rows(`select a.message_received_at is not null and a.message_received_at=r.failed_at and a.message_received_at=m.failed_at ok
      from ediel_messages m join outbound_requests r on m.outbound_request_id=r.id join ediel_messages a on a.id=m.related_message_id
      where m.id=$1 and a.id=$2`, [m.message, ack])).toEqual([{ ok: true }])
    // Ett omtag kan också slutföra avvisningen om bara begäran hann uppdateras.
    await seed('update ediel_messages set contrl_status=null,ack_outcome=null,related_message_id=null where id=$1', [m.message])
    expect(await decide()).toBe('contrl_rejected')
    expect(await state(m)).toMatchObject([{ contrl_status: 'rejected', ack_outcome: 'negative' }])
    expect(await decide()).toBe('contrl_rejected')
  })
  it('första filen mottagen ger ingen avvisning ens vid kvittenslarm eller nytt försök direkt mot databasen', async () => {
    const { m, decide, ack } = await overdueDecision()
    const attempt = () => rows(`select gridex_apply_negative_ack_to_latest_send_v1($1,$2,$3,'syntax_rejected',
      array['queued','prepared','sent','syntax_rejected'],jsonb_build_object('decidedContrlId',$4::text),'prov',now()) result`, [company(m.n), m.request, m.message, ack])
    expect(await attempt()).toEqual([{ result: 'status_mismatch' }])
    expect(await decide('first_received')).toBe('contrl_first_received')
    expect(await attempt()).toEqual([{ result: 'status_mismatch' }])
    expect(await decide()).toBe('ediel_contrl_decision_made')
    expect(await request(m)).toMatchObject([{ status: 'waiting_attention' }])
    expect(await state(m)).toMatchObject([open])
  })
  it.each([
    ['waiting_attention', 'Z04 saknas'], ['waiting_attention', null], ['waiting_attention', 'Manuell utredning'],
    ['confirmed', 'Ediel-kvittens saknas'], ['business_response_received', null], ['syntax_accepted', null],
  ])('ett senare besked eller annat vänteskäl (%s, %s) lämnas kvar och beslutet visas inte som tillämpat', async (status, reason) => {
    const { m, decide } = await overdueDecision()
    await seed('update outbound_requests set status=$2,failure_reason=$3 where id=$1', [m.request, status, reason])
    const before = await request(m)
    expect(await decide()).toBe('ediel_contrl_decision_failed')
    expect(await request(m)).toEqual(before)
    expect(await state(m)).toMatchObject([open])
    expect((await readContrlAfterResend({ companyId: company(m.n), outboxId: m.outbox }))[0].unfinished).toBe(true)
  })
  it.each(['ny fil', 'nytt försök', 'positiv kvittens'])('beslutet blir inaktuellt efter %s', async change => {
    const { m, decide } = await overdueDecision()
    if (change === 'ny fil') {
      const next = await failed('Z09')
      await seed(`update ediel_messages set outbound_request_id=$2,requeue_of_message_id=$3,status='sent',message_sent_at=now() where id=$1`, [next.message, m.request, m.message])
    } else if (change === 'nytt försök') {
      await seed('update ediel_outbox set current_send_attempt_id=gen_random_uuid() where id=$1', [m.outbox])
    } else {
      await seed(`update ediel_messages set ack_outcome='positive',contrl_status='accepted' where id=$1`, [m.message])
    }
    const before = await state(m)
    expect(await decide()).toBe('ediel_contrl_decision_failed')
    expect(await request(m)).toMatchObject([{ status: 'waiting_attention' }])
    expect(await state(m)).toEqual(before)
  })
  it.each(['accepted', 'received'])('en direkt träff med ett senare positivt svar (%s) får inte ge sken av avvisning', async status => {
    const { m, receive } = await rejectedTwice(), got = await receive()
    await seed(`update ediel_messages set ack_outcome=$2,contrl_status=$3 where id=$1`, [m.message, status === 'received' ? null : 'positive', status])
    const before = await state(m)
    expect(await decideContrlAfterResend({ companyId: company(1), actorUserId: actor(1), ackMessageId: got.inboundEdielMessageId!, outcome: 'rejected', note: 'Besked per telefon' })).toBe('ediel_contrl_decision_failed')
    expect(await state(m)).toEqual(before)
    await receive()
    expect(await state(m)).toEqual(before)
    await receive(randomUUID())
    expect(await state(m)).toEqual(before)
  })
  it('ett nytt försök gör även ett direktträffat mejlbesked inaktuellt', async () => {
    const { m, receive } = await rejectedTwice(), got = await receive()
    await seed('update ediel_outbox set current_send_attempt_id=gen_random_uuid() where id=$1', [m.outbox])
    expect(await decideContrlAfterResend({ companyId: company(1), actorUserId: actor(1), ackMessageId: got.inboundEdielMessageId!, outcome: 'rejected', note: 'Besked per telefon' })).toBe('ediel_contrl_decision_failed')
    await receive()
    expect(await state(m)).toMatchObject([open])
  })
  it('en avslutad omkö får inte göra ett tidigare beslut verkningslöst vid omläsning', async () => {
    const { m, receive } = await rejectedTwice(), got = await receive()
    expect(await decideContrlAfterResend({ companyId: company(1), actorUserId: actor(1), ackMessageId: got.inboundEdielMessageId!, outcome: 'first_received', note: 'Besked per telefon' })).toBe('contrl_first_received')
    await seed('update gridex_ediel_transport.same_file_requeues_v1 set stopped_at=now() where message_id=$1', [m.message])
    await receive()
    expect(await state(m)).toMatchObject([open])
    await receive(randomUUID())
    expect(await state(m)).toMatchObject([open])
  })
  it.each(['samma mejl', 'nytt mejl'])('ett sparat beslut får inte skrivas över vid omläsning med %s', async mode => {
    const { m, receive } = await rejectedTwice(), got = await receive()
    const otherAck = randomUUID()
    await seed(`update ediel_messages set ack_outcome='negative',contrl_status='rejected',related_message_id=$2 where id=$1`, [m.message, otherAck])
    expect(await decideContrlAfterResend({ companyId: company(1), actorUserId: actor(1), ackMessageId: got.inboundEdielMessageId!, outcome: 'rejected', note: 'Besked per telefon' })).toBe('ediel_contrl_decision_failed')
    await receive(mode === 'nytt mejl' ? randomUUID() : undefined)
    expect(await rows('select related_message_id from ediel_messages where id=$1', [m.message])).toEqual([{ related_message_id: otherAck }])
  })
  it('ett mejlbesked kan inte slutföra två avvisningar för samma fil', async () => {
    const { m, receive } = await rejectedTwice(), got = await receive(), second = randomUUID()
    const c = company(m.n), ack = got.inboundEdielMessageId!
    await seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,message_received_at)
      select $2,company_id,environment,direction,message_standard,message_family,message_code,status,replace(raw_payload,$3,$4),now()
      from ediel_messages where id=$1`, [ack, second, 'C' + m.reference, 'D' + m.reference])
    await rows(`select gridex_hold_contrl_after_resend_v1($1,$2,$3,null,payload->'context') from ediel_manual_review_items
      where company_id=$1 and ediel_message_id=$4 and issue_type='ediel_contrl_after_resend'`, [c, second, m.message, ack])
    const decide = (ackMessageId: string) => decideContrlAfterResend({ companyId: c, actorUserId: actor(m.n), ackMessageId, outcome: 'rejected', note: 'Besked per telefon' })
    expect(await decide(ack)).toBe('contrl_rejected')
    expect(await decide(second)).toBe('ediel_contrl_decision_failed')
    const items = await readContrlAfterResend({ companyId: c, outboxId: m.outbox })
    expect(items.find(item => item.ackMessageId === ack)?.unfinished).toBe(false)
    expect(items.find(item => item.ackMessageId === second)?.unfinished).toBe(true)
  })
  it('på den lagrade kvittensvägen krävs failed och just den inkommande kvittensens länk till filen', async () => {
    const { m, receive } = await rejectedTwice(), got = await receive()
    const c = company(m.n), ack = got.inboundEdielMessageId!
    await seed('update ediel_messages set outbound_request_id=null where id=$1', [m.message])
    await seed(`update ediel_manual_review_items set payload=jsonb_set(payload,'{context}','{}') where ediel_message_id=$1`, [ack])
    await rows(`select gridex_decide_contrl_after_resend_v1($1,$2,$3,'rejected','Besked per telefon')`, [c, ack, actor(m.n)])
    const hold = (decidedContrlMessageId?: string) => holdContrlAfterResend({
      companyId: c, ackMessageId: ack, messageId: m.message, outboundRequestId: null, context: {}, decidedContrlMessageId,
    })
    expect(await hold()).toBe(true)
    expect(await hold(randomUUID())).toBe(true)
    expect(await hold(m.message)).toBe(false)
    const unfinished = async () => (await readContrlAfterResend({ companyId: c, outboxId: m.outbox }))[0].unfinished
    // Den lagrade kvittensvägen slutför även själva kvittensen och händelsen.
    expect(await unfinished()).toBe(true)
    await seed(`update ediel_messages set status='failed',contrl_status='failed' where id=$1`, [m.message])
    expect(await unfinished()).toBe(true)
    await seed(`update ediel_messages set status='failed',validation_report=jsonb_build_object('ackOutcome','negative',
      'wholeSourceRejected',true,'matchedOutboundEdielMessageId',$2::text) where id=$1`, [ack, m.message])
    expect(await unfinished()).toBe(true)
    await seed(`insert into ediel_message_events(company_id,ediel_message_id,event_type,event_status,message,payload)
      values($1,$2,'contrl_received','error','Prov',jsonb_build_object('sourceEdielMessageId',$3::text))`, [c, ack, m.message])
    expect(await unfinished()).toBe(false)
    await seed('update ediel_messages set related_message_id=null where id=$1', [ack])
    expect(await unfinished()).toBe(true)
  })
  it('avvisar inget förrän en person har avgjort att innehållet avvisas', async () => {
    const { m, receive } = await rejectedTwice(), before = await state(m)
    expect(before).toMatchObject([open])
    const got = await receive()
    expect(got).toMatchObject({ status: 'manual_review', matchStatus: 'negative_contrl_after_resend' })
    expect(await state(m)).toEqual(before)
    // Uppgiften syns i bolaget även utan kund, och bara en gång.
    await receive()
    const tasks = () => rows(`select company_id,customer_id,status,priority,metadata->>'outboxId' outbox from customer_operation_tasks where task_type='ediel_contrl_after_resend' and metadata->>'edielMessageId'=$1`, [m.message])
    expect(await tasks()).toEqual([{ company_id: company(1), customer_id: null, status: 'open', priority: 'urgent', outbox: m.outbox }])
    const [item] = await readContrlAfterResend({ companyId: company(1), outboxId: m.outbox })
    expect(item).toMatchObject({ ackMessageId: got.inboundEdielMessageId, originalMessageId: m.message, decision: null })
    expect(await readContrlAfterResend({ companyId: company(2), outboxId: m.outbox })).toEqual([])
    const decide = (outcome: 'first_received' | 'rejected', c = 1, a = 1) => decideContrlAfterResend({ companyId: company(c), actorUserId: actor(a), ackMessageId: item.ackMessageId, outcome, note: 'Motparten svarade i telefon' })
    expect(await decide('rejected', 2, 2)).toBe('ediel_contrl_decision_not_found')
    expect(await decide('rejected', 1, 2)).toBe('ediel_contrl_decision_forbidden')
    expect(await state(m)).toEqual(before)
    expect(await decide('rejected')).toBe('contrl_rejected')
    expect(await state(m)).toMatchObject([{ contrl_status: 'rejected', ack_outcome: 'negative' }])
    expect(await decide('rejected')).toBe('contrl_rejected')
    expect(await tasks()).toMatchObject([{ status: 'done' }])
    // Kraschade avvisningen efter beslutet går den att slutföra.
    const [finished] = await readContrlAfterResend({ companyId: company(1), outboxId: m.outbox })
    expect(finished).toMatchObject({ decision: { outcome: 'rejected' }, unfinished: false })
    await seed(`update ediel_messages set contrl_status=null where id=$1`, [m.message])
    expect((await readContrlAfterResend({ companyId: company(1), outboxId: m.outbox }))[0].unfinished).toBe(true)
    expect(await decide('rejected')).toBe('contrl_rejected')
    expect((await readContrlAfterResend({ companyId: company(1), outboxId: m.outbox }))[0].unfinished).toBe(false)
    expect(await decide('first_received')).toBe('ediel_contrl_decision_made')
  })
  it('togs den första filen emot är meddelandet inte avvisat, inte heller när svaret läses igen', async () => {
    const { m, receive } = await rejectedTwice(2), before = await state(m), got = await receive()
    expect(await decideContrlAfterResend({ companyId: company(2), actorUserId: actor(2), ackMessageId: got.inboundEdielMessageId!, outcome: 'first_received', note: 'Den första finns' })).toBe('contrl_first_received')
    expect(await receive()).toMatchObject({ matchStatus: 'negative_contrl_after_resend' })
    expect(await state(m)).toEqual(before)
  })
  it('utan ny sändning avvisar en nekande CONTRL som förut', async () => {
    const { m, receive } = await rejectedTwice(1, false)
    expect(await receive()).toMatchObject({ matchStatus: 'negative_contrl' })
    expect(await state(m)).toMatchObject([{ contrl_status: 'rejected', ack_outcome: 'negative' }])
  })
  it('den andra vägen för kvittenser stannar också utan beslut', async () => {
    const { m, receive } = await rejectedTwice(), got = await receive()
    await expect(rows(`select gridex_ediel_transport.require_decided_contrl_v1($1,$2,$3)`, [company(1), got.inboundEdielMessageId, m.message])).rejects.toThrow('ediel_contrl_after_resend_undecided')
  })
})

const swedishDay = (days: number) => new Date(Date.now() + days * 86400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' })
const weekend = (day: string) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())
it.each([
  ['minuter', { unit: 'minutes', offset: 60 }, null],
  // R-Z13V-X-001: tre veckor från den nya sändningen, flyttat till nästa vardag när dagen är en helgdag.
  ['tre veckor med helgflytt', { unit: 'calendar_days', offset: 21, holidayShift: 'sfs1930_173', nonWorkingDates: [21, 22, 23].map(swedishDay) }, [24, 25, 26].map(swedishDay).find(day => !weekend(day))],
])('bevakningen av affärssvaret räknas om från den nya sändningen: %s', async (_name, timer, day) => {
  const m = await failed('Z13'), first = await attempt(m, 'accepted'), expectation = randomUUID()
  await link('gridex_service_permission.origins', 'message_id', m); await contact(m); await requeue(m)
  const plan = { version: '1', sourceCode: 'Z13', expectedFamily: 'PRODAT', anchor: 'actual_accepted_smtp_observed_at', timerKind: 'internal_sender_watch', ...timer, policy: {} }
  await seed(`insert into ediel_business_expectations(id,company_id,environment,source_message_id,source_operation_id,expected_family,expected_code,due_at,status,metadata) values($1,$2,'production',$3,'prov','PRODAT','Z14',now(),'manual_review',jsonb_build_object('anchorAt',now()-interval '1 hour','transportAttemptId',$4::text,'expiredAt',now()))`, [expectation, company(1), m.message, first])
  const call = () => rows(`select gridex_business_expectations.reanchor_after_resend_v1(x,$2) from ediel_messages x where id=$1`, [m.message, expectation])
  const next = randomUUID(), hash = `encode(sha256(convert_to($4::text,'UTF8')),'hex')`
  await seed(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,provider_result,classification)
    values($1,$2,$3,'production',$5,'{"kind":"worker"}',jsonb_build_object('originalHash',${hash},'to','motpart@example.invalid','businessExpectationPlan',$6::jsonb),clock_timestamp(),clock_timestamp(),'{"accepted":["motpart@example.invalid"],"rejected":[]}','accepted')`, [next, m.message, company(1), m.raw, actor(1), JSON.stringify(plan)])
  await call()
  expect(await rows(`select e.status,e.metadata->>'transportAttemptId' attempt,case when $3::text is null then e.due_at=a.observed_at+interval '1 hour' else e.due_at at time zone 'Europe/Stockholm'=$3::date+(a.observed_at at time zone 'Europe/Stockholm')::time end due,(e.metadata->>'anchorAt')::timestamptz=a.observed_at anchor from ediel_business_expectations e join gridex_ediel_transport.attempts a on a.id=$2 where e.id=$1`, [expectation, next, day])).toEqual([{ status: 'pending', attempt: next, due: true, anchor: true }])
})

// TF-15: den senare av sändningsdag + 40 och giltighetsdatum.
describe.each([[1, 2], [2, 1]])('bevakningen av ny mätmetod i bolag %i', (n, other) => {
  const act = (action: string, c = n, message?: string) => rows<{ r: Array<{ id: string }> }>(`select gridex_method_expectations.mutate_before_requested_method_original_v1(jsonb_build_object('companyId',$1::text,'environment','production','actorUserId',$2::text,'action',$3::text,'messageId',$4::text)) r`,
    [company(c), actor(c), action, message ?? null])
  const day = (offset: string) => `((clock_timestamp() at time zone 'Europe/Stockholm')::date${offset})`
  /** Första sändningen är 41 dagar gammal, så dess förfallodag är i går. */
  async function watched(validity: string) {
    const m = await z09b(n), first = await attempt(m, 'accepted'), expectation = randomUUID(), sent = `(clock_timestamp()-interval '41 days')`
    await seed(`update gridex_ediel_transport.attempts set entered_at=${sent},observed_at=${sent} where id=$1`, [first])
    await seed(`insert into gridex_method_expectations.editions(source_version,input_manifest,projection) values('e45cd05f20d28bb1f2affa1a1be84c0d5584ca06e010ea60ae184be7b9bc8b78','{}','{"offset":40}') on conflict do nothing`)
    await seed(`insert into ediel_business_expectations(id,company_id,environment,source_message_id,source_operation_id,expected_family,expected_code,due_at,status,metadata) select $1,$2,'production',$3,'prov','PRODAT','Z06',now(),'pending',
      jsonb_build_object('dueDay',${day('-1')},'actualAcceptedAt',observed_at,'validityDay',${validity}) from gridex_ediel_transport.attempts where id=$4`, [expectation, company(n), m.message, first])
    await seed(`insert into gridex_method_expectations.bindings(expectation_id,company_id,environment,source_message_id,event_id,source_payload_hash,source_version,original_basis,plan,accepted_basis,accepted_at,validity_day,due_day)
      select $1,$2,'production',$3,$5,encode(sha256(convert_to($6::text,'UTF8')),'hex'),'e45cd05f20d28bb1f2affa1a1be84c0d5584ca06e010ea60ae184be7b9bc8b78','{}','{}','{}',observed_at,${validity},${day('-1')} from gridex_ediel_transport.attempts where id=$4`,
    [expectation, company(n), m.message, first, m.event, m.raw])
    const resend = async () => {
      await contact(m); await requeue(m)
      await seed(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,provider_result,classification)
        values(gen_random_uuid(),$1,$2,'production',$3,'{"kind":"worker"}',jsonb_build_object('originalHash',encode(sha256(convert_to($4::text,'UTF8')),'hex'),'to','motpart@example.invalid'),clock_timestamp(),clock_timestamp(),'{"accepted":["motpart@example.invalid"],"rejected":[]}','accepted')`, [m.message, company(n), actor(n), m.raw])
    }
    const watch = async () => (await rows(`select status,metadata->>'dueDay'=${day('+40')}::text forty,metadata->>'dueDay'=${day('-1')}::text yesterday,(metadata->>'dueDay')::date=(metadata->>'validityDay')::date validity,
      due_at=((metadata->>'dueDay')::date+1)::timestamp at time zone 'Europe/Stockholm' due,metadata ? 'expiredAt' expired from ediel_business_expectations where id=$1`, [expectation]))[0]
    return { m, expectation, resend, watch }
  }
  it('räknar 40 dagar från den nya sändningen, även när den gamla dagen redan har larmat', async () => {
    const w = await watched(day('-10'))
    await act('register', n, w.m.message)
    expect(await w.watch()).toMatchObject({ status: 'pending', yesterday: true })
    await act('expire')
    expect(await w.watch()).toMatchObject({ status: 'manual_review', expired: true })
    const old = await rows('select * from gridex_method_expectations.bindings where expectation_id=$1', [w.expectation])
    await w.resend(); await act('register', n, w.m.message)
    const next = { status: 'pending', forty: true, yesterday: false, validity: false, due: true, expired: false }
    expect(await w.watch()).toEqual(next)
    // Varken en ny läsning eller förfallokörningen ändrar dagen, och kopplingen till den första sändningen står kvar.
    await act('register', n, w.m.message); await act('expire')
    expect(await w.watch()).toEqual(next)
    expect(await rows('select * from gridex_method_expectations.bindings where expectation_id=$1', [w.expectation])).toEqual(old)
  })
  it('behåller giltighetsdatumet när det är senare än 40 dagar', async () => {
    const w = await watched(day('+90'))
    await w.resend(); await act('register', n, w.m.message)
    expect(await w.watch()).toMatchObject({ status: 'pending', validity: true, forty: false, due: true })
  })
  it('det andra bolaget når inte bevakningen', async () => {
    const w = await watched(day('-10')), before = await w.watch()
    await w.resend()
    await expect(act('register', other, w.m.message)).rejects.toThrow()
    await act('expire', other)
    expect(await w.watch()).toEqual(before)
  })
})

it('ett svar från motparten stoppar alltid', async () => {
  const m = await z09b()
  await seed(`update ediel_messages set contrl_status='accepted' where id=$1`, [m.message])
  await expect(requeue(m)).rejects.toThrow('ediel_requeue_acknowledged')
})

/** Alla kopplingar mellan ett affärsmeddelande och dess underlag. */
const LINKS: Array<[string, string, string, string]> = [
  ['Z03', 'Z03', 'gridex_received_sources.switch_originals', 'message_id'], ['Z03 (bytesärendet)', 'Z03', 'public.supplier_switch_requests', 'outbound_z03_message_id'],
  ['Z03 (balansansvar)', 'Z03', 'gridex_received_sources.switch_brp_source_bindings', 'message_id'], ['Z03 (avtal)', 'Z03', 'gridex_received_sources.switch_contract_request_bindings', 'message_id'],
  ['Z03C', 'Z03', 'gridex_switch_cancellations.origins', 'message_id'],
  ['Z08', 'Z08', 'gridex_supply_rescission.outbound_operations', 'message_id'], ['Z08H', 'Z08', 'gridex_bilateral_prodat.outbound_operations', 'message_id'], ['Z08 (sändjournal)', 'Z08', 'gridex_outbound_dispatch.originals', 'message_id'],
  ['Z09D', 'Z09', 'gridex_received_sources.production_contract_origins', 'message_id'], ['Z09E', 'Z09', 'gridex_customer_life_events.originals', 'message_id'], ['Z09 (kunduppgifter)', 'Z09', 'gridex_customer_masterdata.originals', 'message_id'],
  ['Z09F och Z09G', 'Z09', 'gridex_requested_changes.origins', 'message_id'], ['Z09 (mätmetod)', 'Z09', 'gridex_metering_method_changes.origins', 'message_id'], ['Z09 (rättad mätmetod)', 'Z09', 'gridex_metering_method_changes.recovery_receipts', 'message_id'],
  ['Z13V och Z13VH', 'Z13', 'gridex_service_permission.origins', 'message_id'], ['Z18V', 'Z18', 'gridex_service_permission.origins', 'message_id'], ['Z13 (medgivande)', 'Z13', 'public.metering_permissions', 'outbound_z13_message_id'], ['Z18 (medgivande)', 'Z18', 'public.metering_permissions', 'outbound_z18_message_id'],
  ['Z13S', 'Z13', 'public.ediel_energy_sharing_s_requests', 'outbox_message_id'], ['Z18S', 'Z18', 'public.ediel_energy_sharing_s_relations', 'end_outbox_message_id'],
  ['rättat meddelande', 'Z03', 'gridex_received_sources.prodat_recovery_messages', 'message_id'], ['AI-lista', 'Z09', 'gridex_ai_processing.outbound_origin_bindings', 'message_id'],
]
/** En rad med bara kopplingen ifylld. Tabellernas egna regler har egna prov. */
async function link(table: string, column: string, m: Made) {
  const [schema, name] = table.split('.')
  const checks = await rows<{ c: string }>(`select conname c from pg_constraint where conrelid=$1::regclass and contype='c'`, [table])
  for (const { c } of checks) await io.db.exec(`alter table ${table} drop constraint "${c}"`)
  const columns = await rows<{ c: string; t: string }>(`select column_name c,udt_name t from information_schema.columns where table_schema=$1 and table_name=$2 and is_nullable='NO' and column_default is null and column_name not in ($3,'company_id') and is_generated='NEVER'`, [schema, name, column])
  const scoped = (await rows(`select 1 from information_schema.columns where table_schema=$1 and table_name=$2 and column_name='company_id'`, [schema, name])).length > 0
  const value = (type: string) => ({ uuid: 'gen_random_uuid()', jsonb: `'{}'`, timestamptz: 'now()', date: 'current_date', bool: 'false', int4: '1', int8: '1', numeric: '1' })[type] ?? (type.startsWith('_') ? `'{}'` : `'prov'`)
  await seed(`insert into ${table}(${[`"${column}"`, ...(scoped ? ['company_id'] : []), ...columns.map(item => `"${item.c}"`)].join(',')}) values(${[`'${m.message}'`, ...(scoped ? [`'${company(m.n)}'`] : []), ...columns.map(item => value(item.t))].join(',')})`)
}
it.each(LINKS)('%s köas om som samma meddelande, aldrig som en kopia', async (_name, code, table, column) => {
  const m = await failed(code); await link(table, column, m)
  await expect(rows(`select ediel_requeue_outbound_new_interchange_v1($1,$2,$3,$4,'NYREF1','Försök',null)`, [company(1), m.outbox, actor(1), m.raw])).rejects.toThrow('ediel_requeue_keeps_message')
  expect(await requeue(m)).toMatchObject({ messageId: m.message, outboxId: m.outbox, sameMessage: true })
  expect(await outbox(m)).toEqual([{ id: m.outbox, status: 'queued' }])
  expect(await rows(`select 1 one from ${table} where "${column}"=$1`, [m.message])).toEqual([{ one: 1 }])
})
it('E73 köas om som samma meddelande, så att begäran har ett enda', async () => {
  const data = randomUUID(), m = await failed('E73', 1, { data })
  await expect(rows(`select ediel_requeue_outbound_new_interchange_v1($1,$2,$3,$4,'NYREF1','Försök',null)`, [company(1), m.outbox, actor(1), m.raw])).rejects.toThrow('ediel_requeue_keeps_message')
  const linked = () => rows(`select gridex_ediel_transport.bound_to_origin_v1($1,$2) v`, [company(1), m.message])
  expect(await linked()).toEqual([{ v: true }])
  // Tagen av servern: som elhandlare finns vägen med ny referens kvar, som ombud är meddelandet låst.
  await attempt(m, 'accepted'); expect(await linked()).toEqual([{ v: false }])
  await seed(`update ediel_messages set application_reference='23-DGI-E66-T' where id=$1`, [m.message]); expect(await linked()).toEqual([{ v: true }])
})
it('ett obundet meddelande går den gamla vägen', async () => {
  const m = await failed('Z09')
  expect(await rows('select ediel_requeue_bound_outbound_v1($1,$2,$3,$4) r', [company(1), m.outbox, actor(1), 'Försök'])).toEqual([{ r: { state: 'not_applicable' } }])
  expect(await outbox(m)).toEqual([{ id: m.outbox, status: 'failed' }])
})
it('är stängd för alla utom servern, och texterna är klara', async () => {
  expect(await rows(`select r.rolname from pg_proc p cross join pg_roles r where p.proname in ('ediel_requeue_bound_outbound_v1','bound_to_origin_v1','accepted_by_server_v1','confirmed_missing_at_v1','uncertain_since_confirmed_v1','resend_pending_v1','current_receipts_v1','require_requeue_unanswered_v1','require_decided_contrl_v1','reanchor_after_resend_v1','gridex_settle_ediel_requeue_v1','gridex_hold_contrl_after_resend_v1','gridex_decide_contrl_after_resend_v1') and r.rolname in ('anon','authenticated') and has_function_privilege(r.oid,p.oid,'execute')`)).toEqual([])
  expect([isRequeued('requeued'), isRequeued('requeued_same'), isRequeued('ediel_requeue_agreement_required')]).toEqual([true, true, false])
  expect(requeueText('requeued_same')).toMatch(/samma fil/)
})
