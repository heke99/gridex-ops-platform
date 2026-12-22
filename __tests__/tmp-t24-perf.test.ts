// r4456: J01, T24
// Tiderna för de tekniska stegen 1.13–1.19 hämtas från bytets egna meddelanden, och en person
// larmas när 24 timmar är hotade eller har passerat. Bevakningen, registreringen och larmmejlen
// körs mot verklig SQL (hela schemat i PGlite). Bara inloggningen och e-postleverantören är utbytta.
import { appendFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'larm@plattform.test'
  process.env.NEXT_PUBLIC_APP_URL = 'https://ops.test'
  process.env.CRON_SECRET = 'secret'
  return { db: null as unknown as PGlite, send: vi.fn(), guard: { userId: '', companyId: '' }, breakRpc: null as null | ((name: string, args: Record<string, unknown>) => boolean),
    beforeRpc: null as null | ((name: string) => Promise<unknown>) }
})
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  return { supabaseService: { from: (table: string) => client.from(table), rpc: async (name: string, args: Record<string, unknown>) => {
    await io.beforeRpc?.(name)
    return io.breakRpc?.(name, args) ? { data: null, error: { code: 'XX000', message: 'synthetic failure' } } : client.rpc(name, args)
  } } }
})
vi.mock('@/lib/email/providers', () => ({ EmailProviderBeforeRequestError: class extends Error {}, getEmailProvider: () => ({ sendEmail: io.send }) }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: async () => ({ deferred: 0 }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => io.guard }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: async (companyId: string, guard: { companyId: string }) => {
  if (companyId !== guard.companyId) throw new Error('Du saknar behörighet för valt bolag.')
  return companyId
} }))

import { correctSwitchT24StepAction, recordSwitchT24StepAction } from '@/app/admin/operations/switches/[id]/t24-actions'
import { GET as alarmCron } from '@/app/api/cron/ediel/alarm-mail/route'
import SwitchT24Panel, { readSwitchT24Observation } from '@/components/admin/operations/SwitchT24Panel'
import { notifyCustomerForLifecycleEvent } from '@/lib/customer-notifications/notificationOrchestrator'
import { ensureSwitchT24Process, recordSwitchT24Step } from '@/lib/ediel/operations/switchT24Evidence'
import { readSwitchT24Timeline, reviewSwitchT24, watchSwitchT24 } from '@/lib/ediel/operations/switchT24Watch'
import { SWITCH_T24_REVIEW_RESULTS } from '@/lib/ediel/operations/switchT24Text'
import { watchZ03lDeadlines } from '@/lib/ediel/operations/z03lDeadlineWatch'
import { markCommunicationSent } from '@/lib/email/communicationLogs'

vi.setConfig({ testTimeout: 60_000 })
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), CONTACT = id(11), HANDLER = id(12), CUSTOMER = { [A]: id(21), [B]: id(22) } as Record<string, string>
const rows = async <T = Record<string, unknown>>(sql: string) => (await io.db.query<T>(sql)).rows
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const value = (input: string | null) => input === null ? 'null' : `'${input.replaceAll("'", "''")}'`

// Ett byte: nummer n ger ärende, begäran, originalmeddelande och mätpunkt i samma bolag.
type Case = { company?: string; sentAt?: string | null; subtype?: 'L' | 'LK'; type?: string; status?: string; li?: string; environment?: string; day?: string | null }
const SENT = '2027-01-12T09:14:30.000000+01:00', RECEIVED = '2027-01-12T09:15:00.250000+01:00' // tisdag
const LIMIT = '2027-01-13T08:15:00.250Z'
const switchId = (n: number) => id(n * 100 + 1), requestId = (n: number) => id(n * 100 + 2), originalId = (n: number) => id(n * 100 + 3)
const start = async (n: number, { company = A, sentAt = SENT, subtype = 'L', type = 'switch', status = 'submitted', li = `LI${n}`, environment = 'production', day = '2027-02-01' }: Case = {}) => seed(`
  insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values ('${id(n * 100 + 4)}','${company}','${CUSTOMER[company]}','${id(n * 100 + 5)}','7359990000000${n * 100}');
  insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,request_type,status,outbound_z03_message_id,requested_start_date)
    values ('${switchId(n)}','${company}','${CUSTOMER[company]}','${id(n * 100 + 5)}','${id(n * 100 + 4)}','Bolaget','${type}','${status}','${originalId(n)}',${value(day)});
  ${original(n, { company, sentAt, subtype, li, environment })}`)
const original = (n: number, { company = A, sentAt = SENT, subtype = 'L', li = `LI${n}`, environment = 'production' }: Case, request = requestId(n), message = originalId(n), intent = id(n * 100 + 6)) => `
  insert into outbound_requests(id,company_id,customer_id,metering_point_id,request_type,message_code,source_type,source_id,status,sent_at)
    values ('${request}','${company}','${CUSTOMER[company]}','${id(n * 100 + 4)}','supplier_switch','Z03','${request === requestId(n) ? 'supplier_switch_request' : 'manual'}','${request === requestId(n) ? switchId(n) : intent}','acknowledged',${value(sentAt)});
  insert into ediel_message_intents(id,company_id,message_family,message_code,business_process,sender_ediel_id,receiver_ediel_id,application_reference,interchange_reference,message_reference,idempotency_key,supplier_switch_request_id,ediel_message_id,transaction_reference,payload)
    values ('${intent}','${company}','PRODAT','Z03','supplier_switch','11111','22222','23-DDQ-PRODAT','I${intent}','M${intent}','K${intent}','${switchId(n)}','${message}','${li}','{"transactionSubtype":"${subtype}"}');
  insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,switch_request_id,outbound_request_id,sender_ediel_id,receiver_ediel_id,intent_id,transaction_reference,message_sent_at)
    values ('${message}','${company}','${environment}','outbound','PRODAT','Z03','sent','${switchId(n)}','${request}','11111','22222','${intent}','${li}',${value(sentAt)});`
let next = 0
const inbound = async (n: number, family: string, at: string, { company = A, outcome = 'positive', raw = null, li = `LI${n}`, request = requestId(n), code = family, environment = 'production' }:
  { company?: string; outcome?: string | null; raw?: string | null; li?: string; request?: string; code?: string; environment?: string } = {}) => {
  const message = id(900_000 + ++next)
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,status,outbound_request_id,ack_outcome,message_received_at,raw_payload,transaction_reference,interchange_reference)
    values ('${message}','${company}','${environment}','inbound','${family}','${code}','received','${request}',${family === 'PRODAT' ? 'null' : value(outcome)},'${at}',${value(raw)},'${li}','${message}')`)
  return message
}
const receipt = (n: number, at = RECEIVED, more = {}) => inbound(n, 'CONTRL', at, more)
const z04 = (n: number, at: string, more = {}) => inbound(n, 'PRODAT', at, { code: 'Z04', ...more })
const mail = async (n: number, confirmation: string, at: string | null, { company = A, status = 'sent', role = 'customer' } = {}) => seed(`
  insert into communication_logs(id,company_id,customer_id,event_key,recipient_email,status,sent_at,metadata) values ('${id(800_000 + ++next)}','${company}','${CUSTOMER[company]}','switch.confirmed','kund@kund.test','${status}',${value(at)},
    '{"source_event_id":"ediel:${confirmation}:supplier_switch_accepted","recipient_role":"${role}"}')`)
const register = async (n: number, steps: Record<number, string>, company = A) => {
  const [{ message }] = await rows<{ message: string }>(`select outbound_z03_message_id::text as message from supplier_switch_requests where id = '${switchId(n)}'`)
  const processId = await ensureSwitchT24Process(company, switchId(n), message, HANDLER)
  for (const [step, occurredAt] of Object.entries(steps)) {
    await recordSwitchT24Step({ companyId: company, processId: processId!, step: Number(step), occurredAt, reference: `natbolag-${step}`, source: 'Nätföretagets driftbesked', actorUserId: HANDLER })
  }
}
/** Rättar den gällande registreringen av ett steg. */
const correct = async (n: number, step: number, occurredAt: string | null, reason = 'Fel byte i underlaget') => {
  const [head] = await rows<{ id: string, process_id: string, company_id: string }>(`select s.* from ediel_switch_t24_steps s join ediel_switch_t24_processes p on p.id = s.process_id
    where p.switch_request_id = '${switchId(n)}' and s.step = ${step} and not exists (select from ediel_switch_t24_steps c where c.corrects_step_id = s.id)`)
  return recordSwitchT24Step({ companyId: head.company_id, processId: head.process_id, step, occurredAt, reference: `rättat-${step}`, source: 'Nätföretagets besked', actorUserId: HANDLER, corrects: { stepId: head.id, reason } })
}
const CHECKED = { 14: '2027-01-12T10:00:00+01:00' }

const watch = (checkedAt: string, limit?: number) => watchSwitchT24({ checkedAt, limit })
const later = () => seed(`update ediel_rule_reviews set last_reviewed_at = last_reviewed_at - interval '2 days'`)
type Review = { company_id: string; status: string; subject_key: string; due_at: string | null; due_on: string | null; environment: string
  outcome: { result: string; final: boolean; limitAt: string | null; missingSteps: number[]; alarms: { step: number; phase: string }[]; actions: string[]; concerns: string[]
    steps: { step: number; at: string | null; basis: string | null; reference: string | null; deviation: { at: string; reference: string } | null }[] } }
const reviews = async () => (await rows<{ row: Review }>(`select to_jsonb(r) as row from ediel_rule_reviews r where rule_id = 'T24' order by subject_key`)).map(item => item.row)
const review = async (n: number) => (await reviews()).find(row => row.subject_key === requestId(n))!
const times = (row: Review) => Object.fromEntries(row.outcome.steps.map(step => [step.step, step.at === null ? null : new Date(step.at).toISOString()]))
const alarms = () => rows<{ event_key: string; kind: string; company_id: string; due_at: string; link_path: string; recipient_email: string; urgent: boolean }>(
  `select event_key, kind, company_id, due_at, link_path, recipient_email, urgent from gridex_ops_alarm_mail_queue_v1() where kind like 'switch%' order by event_key`)
const tick = async () => (await alarmCron(new NextRequest('https://ops.test/api/cron/ediel/alarm-mail', { headers: { authorization: 'Bearer secret' } }))).json()
const sent = () => io.send.mock.calls.map(([item]) => item as { to: string; text: string })
const page = async (n: number, checkedAt: string, company = A) => renderToStaticMarkup(SwitchT24Panel({ companyId: company, switchRequestId: switchId(n), originalMessageId: originalId(n), canRecord: true,
  observed: await readSwitchT24Observation(company, switchId(n), true), timeline: await readSwitchT24Timeline(company, switchId(n), checkedAt) }))

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await applyForwardMigration(io.db, '20261226800000_switch_t24_from_messages')
  // Referensrader som migreringar lägger in och som schemafångsten saknar.
  await io.db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where t.tgname = 'e035_process_after_write' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture') on conflict do nothing`)
  await seed(`insert into auth.users(id,email) values ('${CONTACT}','drift@bolag.test'),('${HANDLER}','handlaggare@bolag.test');
    insert into user_profiles(id,email,user_status) values ('${CONTACT}','drift@bolag.test','active'),('${HANDLER}','handlaggare@bolag.test','active');
    insert into companies(id,name,status,operations_contact) values ('${A}','Bolag A','active','{"email":"drift@bolag.test"}'),('${B}','Bolag B','active','{}');
    insert into customers(id,company_id,full_name,email,status) values ('${CUSTOMER[A]}','${A}','Kund A','kund@kund.test','active'),('${CUSTOMER[B]}','${B}','Kund B','kundb@kund.test','active');
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values ('${A}','${CONTACT}','active',true,now(),'operations'),('${A}','${HANDLER}','active',true,now(),'operations');
    insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values ('${A}','email_outbound',true,'ready'),('${B}','email_outbound',true,'ready');
    insert into ops_alarm_mail_settings(recipient_email,sending_company_id,updated_by) values ('larm@plattform.test','${A}','${CONTACT}')`)
}, 300_000)

beforeEach(async () => {
  io.send.mockReset().mockResolvedValue({ status: 'sent', providerMessageId: 'fake' })
  io.breakRpc = null
  io.beforeRpc = null
  io.guard = { userId: HANDLER, companyId: A }
  await seed(`delete from ops_alarm_mails; delete from tenant_email_outbox; delete from ediel_rule_review_events; delete from ediel_rule_reviews; delete from ediel_switch_t24_steps; delete from ediel_switch_t24_processes;
    delete from communication_logs; delete from ediel_messages; delete from ediel_message_intents; delete from outbound_requests; delete from supplier_switch_requests; delete from metering_points;
    update customers set email = 'kund@kund.test'`)
})


const time = async (label: string, sql: string) => { const ms: number[] = []; let n = 0; for (let i = 0; i < 4; i++) { const t0 = performance.now(); n = (await io.db.query(sql)).rows.length; ms.push(Math.round(performance.now() - t0)) } appendFileSync('/tmp/claude-0/s/682731197206/scratchpad/r4456/plan/P19_perf.txt', `PERF ${label} ${n} rader ${ms.join('/')} ms\n`) }
const Q = 'select * from gridex_ops_alarm_mail_queue_v1()', C = "select * from gridex_switch_t24_candidates_v1('2027-01-14T10:00:00+01:00', 100)"
it('mäter', async () => {
  const N = 20000
  await seed(`insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name) select ('10000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'${A}','${CUSTOMER[A]}',gen_random_uuid(),gen_random_uuid(),'B' from generate_series(1,${N}) i;
    insert into outbound_requests(id,company_id,customer_id,request_type,message_code,source_type,status,sent_at) select ('20000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'${A}','${CUSTOMER[A]}','supplier_switch','Z03','manual','acknowledged','2027-01-12T09:00:00Z' from generate_series(1,${N}) i;
    insert into ediel_rule_reviews(company_id,environment,rule_id,subject_type,subject_key,status,input_refs,outcome,rule_edition,review_hash) select '${A}','production','T24','outbound_request','20000000-0000-4000-8000-'||lpad(i::text,12,'0'),'action_required',
      jsonb_build_object('switchRequestId','10000000-0000-4000-8000-'||lpad(i::text,12,'0'),'originalMessageId',gen_random_uuid()),
      '{"result":"switch_24h_passed","final":false,"limitAt":"2027-01-13T09:00:00Z","alarms":[{"step":15,"phase":"passed","event":"answer","dueAt":"2027-01-13T09:00:00Z"}]}', 'R44.3:x', repeat('a',64) from generate_series(1,${N}) i;
    insert into ediel_rule_reviews(company_id,environment,rule_id,subject_type,subject_key,status,input_refs,outcome,rule_edition,review_hash) select '${A}','production','T05','outbound_request','x'||i,'action_required','{}','{"alarms":[]}','R44.3:x', repeat('a',64) from generate_series(1,${N}) i; analyze`)
  await time('kö, 20 000 larm utan mejl', Q); await time('kandidater', C)
  await seed(`insert into ops_alarm_mails(event_key,kind) select event_key, kind from gridex_ops_alarm_mail_queue_v1(); analyze`)
  await time('kö, 20 000 larm, alla mejlade', Q)
  await seed(`update ediel_rule_reviews set outcome = outcome || '{"alarms":[],"final":true}'; delete from ops_alarm_mails; analyze`)
  await time('kö, 20 000 öppna utan larm', Q); await time('kandidater, alla slutprövade', C)

}, 600000)
