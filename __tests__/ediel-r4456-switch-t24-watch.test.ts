// r4456: 6.5, 10.3, J01, T24, BD-03, VD01-116, VD01-119
// Tiderna för de tekniska stegen 1.13–1.19 hämtas från bytets egna meddelanden, och en person
// larmas när 24 timmar är hotade eller har passerat. Bevakningen, registreringen och larmmejlen
// körs mot verklig SQL (hela schemat i PGlite). Bara inloggningen och e-postleverantören är utbytta.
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
import { renderAlarmMail } from '@/lib/ediel/operations/alarmMail'
import { ensureSwitchT24Process, recordSwitchT24Step } from '@/lib/ediel/operations/switchT24Evidence'
import { readSwitchT24Timeline, reviewSwitchT24, watchSwitchT24 } from '@/lib/ediel/operations/switchT24Watch'
import { ruleEditionReference } from '@/lib/ediel/reviews/ruleReviewStore'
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
const LIMIT = '2027-01-13T08:14:30.000Z'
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
/** Alla steg som nätföretaget gör, inom 24 timmar. Giltigheten kan ligga långt fram. */
const DONE = { ...CHECKED, 17: '2027-01-12T12:01:00+01:00', 18: '2027-01-12T12:02:00+01:00', 19: '2027-01-12T12:03:00+01:00' }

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
  await applyForwardMigration(io.db, '20270120540300_ediel_rule_review_by_edition.sql')
  await applyForwardMigration(io.db, '20270120545100_alarm_delivery_recipient')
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

const NOON = '2027-01-12T12:00:00+01:00', MAILED = '2027-01-12T12:05:00+01:00', PASSED = '2027-01-13T10:00:00+01:00'
/** Ett byte där nätföretagets besked och kundens mejl har gått som de ska. */
const normal = async (n: number, input: Case = {}) => { await start(n, input); await receipt(n); await mail(n, await z04(n, NOON), MAILED) }

describe('byte inom 24 timmar', () => {
  it('visar tiderna ur meddelandena, ger inget larm och är slutprövat', async () => {
    await start(1); await receipt(1); const z04l = await z04(1, '2027-01-12T12:00:00.5+01:00')
    await mail(1, z04l, MAILED); await register(1, DONE)
    expect(await watch('2027-01-12T17:00:00+01:00')).toEqual({ reviewed: 1, changed: 1, alarms: 0, failed: 0 })
    const row = await review(1)
    expect(row).toMatchObject({ company_id: A, status: 'observed', outcome: { result: 'switch_24h_within', final: true, limitAt: LIMIT, missingSteps: [], alarms: [], actions: [], startEstimated: true, receivedBy: '2027-01-12T08:15:00.25+00:00' } })
    expect(times(row)).toEqual({ 13: '2027-01-12T08:14:30.000Z', 14: '2027-01-12T09:00:00.000Z', 15: '2027-01-12T11:00:00.500Z', 16: '2027-01-12T11:05:00.000Z', 17: '2027-01-12T11:01:00.000Z', 18: '2027-01-12T11:02:00.000Z', 19: '2027-01-12T11:03:00.000Z' })
    expect(row.outcome.steps.map(step => step.basis)).toEqual(['sent', 'registered', 'confirmation_arrival', 'customer_mail', 'registered', 'registered', 'registered'])
    expect(row.outcome.steps.slice(0, 4).map(step => step.reference)).toEqual([originalId(1), 'natbolag-14', z04l, expect.any(String)])
    const html = await page(1, '2027-01-12T17:00:00+01:00')
    for (const text of ['Stegen 1.13–1.19 slutfördes inom 24 timmar.', 'När vi skickade Z03. Uppskattad starttid.', 'Uppskattat: tiden räknas från när vi skickade begäran', 'tagit emot den senast 2027-01-12 09:15:00 CET']) expect(html).toContain(text)
    expect(await watch('2027-02-01T09:00:00+01:00')).toEqual({ reviewed: 0, changed: 0, alarms: 0, failed: 0 })
    await tick()
    expect(sent()).toEqual([])
  })

  it('ett normalt byte utan registreringar ger inget ärende och räknas aldrig som uppfyllt', async () => {
    await normal(5)
    await watch('2027-01-14T09:20:00+01:00')
    expect(await review(5)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_steps_missing', final: true, missingSteps: [14, 17, 18, 19], alarms: [], actions: [] } })
    const html = await page(5, '2027-01-14T09:20:00+01:00')
    expect(html.match(/Uppgift saknas(?! om)/g)).toHaveLength(4)
    expect(html).toContain('räknas inte som uppfyllda')
    expect(html).not.toContain('slutfördes inom 24 timmar')
  })

  it('exakt 24 timmar från sändningen räknas som i tid, en mikrosekund mer gör det inte', async () => {
    for (const [n, last] of [[2, '2027-01-13T09:14:30.000000+01:00'], [3, '2027-01-13T09:14:30.000001+01:00']] as const) {
      await start(n); await mail(n, await z04(n, last), last); await register(n, DONE)
    }
    await watch(PASSED)
    expect(await review(2)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_within', alarms: [] } })
    expect(await review(3)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late', final: true, alarms: [{ step: 15, phase: 'passed' }] } })
  })

  it('mer än 24 timmar från sändningen men inte från mottagningen avgörs av en person, aldrig som uppfyllt', async () => {
    // Kvittensen kom 11:00. 24 timmar från den går ut 11:00 dagen efter.
    for (const [n, answered] of [[6, '2027-01-13T11:00:00+01:00'], [7, '2027-01-13T11:00:00.000001+01:00']] as const) {
      await start(n); await receipt(n, '2027-01-12T11:00:00+01:00'); await mail(n, await z04(n, answered), '2027-01-13T11:01:00+01:00'); await register(n, { 14: '2027-01-12T12:00:00+01:00' })
    }
    await watch('2027-01-13T12:00:00+01:00')
    expect(await review(6)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_undetermined', alarms: [{ step: 15, phase: 'passed' }] } })
    expect(await review(7)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late' } })
    const html = await page(6, '2027-01-13T12:00:00+01:00')
    expect(html).toContain('Fråga nätföretaget när begäran togs emot')
    expect(html).not.toContain('slutfördes inom 24 timmar')
    // En kvittens som kom efter beskedet säger inget om mottagningen.
    await start(8); await mail(8, await z04(8, '2027-01-13T09:20:00+01:00'), '2027-01-13T09:21:00+01:00'); await receipt(8, '2027-01-13T09:30:00+01:00')
    await watch('2027-01-13T12:05:00+01:00')
    expect(await review(8)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late', receivedBy: null } })
  })

  it('kvittensen flyttar aldrig fristen, och dess egen tid visas som senast', async () => {
    await start(4, { sentAt: '2027-01-12T09:10:00+01:00' })
    await receipt(4, '2027-01-12T11:00:00+01:00', { raw: "UNB+UNOC:3+22222:ZZ+11111:ZZ+270112:0912+R1'" })
    await watch('2027-01-12T11:30:00+01:00')
    const row = await review(4)
    expect(row).toMatchObject({ status: 'watch', due_at: '2027-01-13T08:10:00+00:00', outcome: { result: 'switch_24h_pending', steps: [{ step: 13, basis: 'sent' }, {}, {}, {}, {}, {}, {}] } })
    expect(new Date((row.outcome as unknown as { receivedBy: string }).receivedBy).toISOString()).toBe('2027-01-12T08:12:00.000Z')
  })

  it('ett Z04L före sändningen räknas inte, och ett negativt svar räknas bara mellan sändningen och beskedet', async () => {
    await start(9); await z04(9, '2027-01-12T09:14:29.999999+01:00')
    await start(27); await inbound(27, 'CONTRL', '2027-01-12T09:14:29.999999+01:00', { outcome: 'negative' })
    await normal(28); await inbound(28, 'APERAK', '2027-01-12T12:10:00+01:00', { outcome: 'negative' })
    await watch(PASSED)
    for (const n of [9, 27]) expect(await review(n)).toMatchObject({ outcome: { result: 'switch_24h_passed', missingSteps: [14, 15, 16, 17, 18, 19] } })
    expect(await review(28)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_steps_missing' } })
  })
})

describe('24 timmar är hotade eller har passerat', () => {
  it('larmar utan kvittens: ett mejl för hela förloppet, även när varningen följs av att fristen passerar och allt körs om', async () => {
    await start(10)
    await watch('2027-01-13T08:14:29.999999+01:00')
    expect(await review(10)).toMatchObject({ status: 'watch', outcome: { result: 'switch_24h_pending', alarms: [] } })
    await tick()
    expect(sent()).toEqual([])
    await watch('2027-01-13T08:14:30.000000+01:00')
    expect(await review(10)).toMatchObject({ status: 'action_required', due_at: '2027-01-13T08:14:30+00:00', outcome: { result: 'switch_24h_threatened', alarms: [{ step: 15, phase: 'threatened' }] } })
    await Promise.all([tick(), tick()])
    expect(sent()).toHaveLength(1)
    expect(sent()[0]).toMatchObject({ to: 'drift@bolag.test' })
    for (const text of ['Leverantörsbyte, steg 1.15: nätföretagets besked har inte kommit och de 24 timmarna går snart ut.', 'Bolag: Bolag A.', 'Frist: 2027-01-13 09:14 svensk tid.', `https://ops.test/admin/operations/switches/${switchId(10)}`]) {
      expect(sent()[0].text).toContain(text)
    }
    for (const secret of ['Kund A', 'kund@kund.test', '735999']) expect(sent()[0].text).not.toContain(secret)
    await watch('2027-01-13T09:14:30.000000+01:00')
    expect(await review(10)).toMatchObject({ outcome: { result: 'switch_24h_threatened' } })
    await watch('2027-01-13T09:14:30.000001+01:00')
    expect(await review(10)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_passed', final: false, alarms: [{ step: 15, phase: 'passed' }] } })
    for (const at of [PASSED, '2027-01-13T10:05:00+01:00', '2027-01-14T10:00:00+01:00']) { await later(); await watch(at); await tick() }
    await mail(10, await z04(10, '2027-01-14T11:00:00+01:00'), '2027-01-14T11:01:00+01:00')
    await later(); await watch('2027-01-14T11:05:00+01:00'); await tick()
    expect(await review(10)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late', final: true, alarms: [{ step: 15 }] } })
    expect(sent()).toHaveLength(1)
    expect(await rows(`select event_key from ops_alarm_mails`)).toHaveLength(1)
    expect(await rows(`select id from customer_operation_tasks`)).toEqual([])
  })

  it('står bevakningen still över hela fönstret säger det enda mejlet att tiden har gått ut', async () => {
    await start(29); await watch('2027-01-12T10:00:00+01:00'); await watch('2027-01-13T12:00:00+01:00'); await tick(); await later(); await watch('2027-01-13T13:00:00+01:00'); await tick()
    expect(sent()).toHaveLength(1)
    expect(sent()[0].text).toContain('steg 1.15: de 24 timmarna för nätföretagets besked har gått ut')
  })

  it('en sen kontroll ändrar inte vilket steg larmet gäller', async () => {
    await start(37); await receipt(37); await watch('2027-01-13T08:30:00+01:00'); await tick()
    await register(37, { 14: '2027-01-13T09:30:00+01:00' })
    await later(); await watch(PASSED); await tick()
    expect((await review(37)).outcome.alarms).toEqual([expect.objectContaining({ step: 15, phase: 'passed' })])
    expect(sent()).toHaveLength(1)
    expect(await page(37, PASSED)).toMatch(/ett steg har inte setts.*Det gäller steg 1\.15/)
  })

  it('går till den som har tagit ansvar för prövningen', async () => {
    await start(12); await receipt(12)
    await watch('2027-01-12T10:00:00+01:00')
    await seed(`update ediel_rule_reviews set responsible_user_id = '${HANDLER}'`)
    await watch(PASSED)
    expect(await alarms()).toMatchObject([{ recipient_email: 'handlaggare@bolag.test', urgent: true, link_path: `/admin/operations/switches/${switchId(12)}` }])
  })

  it.each([
    ['sommartid', '2027-03-27T09:03:00+01:00', '2027-03-28T10:03:00+02:00', '2027-03-28 10:03:00 CEST'],
    ['vintertid', '2027-10-30T09:03:00+02:00', '2027-10-31T08:03:00+01:00', '2027-10-31 08:03:00 CET'],
  ])('räknar 24 verkliga timmar över övergången till %s', async (_name, received, limit, shown) => {
    await start(13, { sentAt: received }); await receipt(13, received)
    await watch(limit)
    expect(await review(13)).toMatchObject({ outcome: { result: 'switch_24h_threatened', limitAt: new Date(limit).toISOString() } })
    expect(await page(13, limit)).toContain(`24 timmar går ut ${shown}`)
    await watch(new Date(Date.parse(limit) + 1).toISOString())
    // En söndag: tiden löper utan uppehåll och larmar, men arbetsdagsvillkoret avgörs av en person.
    expect(await review(13)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_passed', alarms: [{ step: 15, phase: 'passed' }] } })
    expect(await alarms()).toHaveLength(1)
  })
})

describe('beskedet till kunden (1.16)', () => {
  it('är en egen bevakning: larmar tidigast 15 minuter efter Z04L, och ett byte i tid ger högst ett mejl', async () => {
    await start(11); await receipt(11)
    await watch('2027-01-13T08:30:00+01:00'); await tick()
    const z04l = await z04(11, '2027-01-13T08:40:00+01:00')
    await mail(11, z04l, null, { status: 'queued' }); await mail(11, z04l, '2027-01-13T08:41:00+01:00', { status: 'bounced' }); await mail(11, z04l, '2027-01-13T08:41:00+01:00', { role: 'admin' })
    await watch('2027-01-13T08:54:59+01:00')
    expect(await review(11)).toMatchObject({ status: 'watch', outcome: { result: 'switch_24h_pending', alarms: [], concerns: ['customer'] } })
    await watch('2027-01-13T08:55:00+01:00')
    expect(await review(11)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_customer_not_informed', alarms: [{ step: 16 }] } })
    expect(await alarms()).toEqual([])
    await later(); await watch(PASSED)
    expect(await review(11)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_customer_not_informed' } })
    await seed(`update tenant_email_outbox set created_at = created_at - interval '6 minutes'`); await tick()
    expect(sent()).toHaveLength(1)
    expect(await page(11, PASSED)).toContain('Beskedet ska lämnas så snart resultatet finns, om tekniskt möjligt inom 24 timmar.')
    expect(await page(11, PASSED)).toContain('Det gäller steg 1.16')
    expect(await page(11, PASSED)).not.toContain('nätföretaget. ')
    // Ett sent mejl till kunden gör inte bytet försenat (VD01-116), men räknas inte som i tid: en person avgör, utan nytt larm.
    await mail(11, z04l, '2027-01-13T10:30:00+01:00')
    await later(); await watch('2027-01-13T10:35:00+01:00')
    expect(await review(11)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_customer_late', final: true, alarms: [] } })
    expect(await page(11, '2027-01-13T10:35:00+01:00')).not.toContain('Kunden har inte')
  })

  it('utan tidigare larm får kundens besked ett eget mejl, och efter ett sent Z04L kan det bli ett andra', async () => {
    await start(14); await receipt(14); await z04(14, NOON)
    await watch('2027-01-13T08:14:29+01:00')
    expect(await alarms()).toEqual([])
    await watch('2027-01-13T08:14:30+01:00')
    expect(await alarms()).toMatchObject([{ kind: 'switch_customer_notice', urgent: false }])
    const [{ row }] = await rows<{ row: Parameters<typeof renderAlarmMail>[0][number] }>('select to_jsonb(q) as row from gridex_ops_alarm_mail_queue_v1() q')
    const { text } = renderAlarmMail([row])
    expect(text).toContain('Leverantörsbyte, steg 1.16: kunden har inte fått vårt besked.')
    expect(text).toContain('24 timmar från begäran: 2027-01-13 09:14 svensk tid.')
    await start(15); await receipt(15); await watch(PASSED); await z04(15, '2027-01-13T11:00:00+01:00')
    await later(); await watch('2027-01-13T11:14:59+01:00')
    expect((await review(15)).outcome.alarms).toMatchObject([{ step: 15, phase: 'passed' }])
    await later(); await watch('2027-01-13T11:15:00+01:00')
    expect((await review(15)).outcome.alarms).toMatchObject([{ step: 15 }, { step: 16 }])
    expect((await alarms()).filter(row => row.link_path.endsWith(switchId(15))).map(row => row.kind).sort()).toEqual(['switch_24h_passed', 'switch_customer_notice'])
  })

  it('en kund utan e-postadress ger inget larm utan ett ärende att lämna beskedet på annat sätt', async () => {
    await start(16); await receipt(16); await z04(16, NOON)
    await seed(`update customers set email = '  ' where id = '${CUSTOMER[A]}'`)
    await watch('2027-01-12T12:14:59+01:00')
    expect(await review(16)).toMatchObject({ status: 'watch' })
    await watch('2027-01-12T12:15:00+01:00')
    expect(await review(16)).toMatchObject({ status: 'action_required', due_at: null, outcome: { result: 'switch_24h_customer_without_email', alarms: [] } })
    await later(); await watch(PASSED)
    expect(await alarms()).toEqual([])
    expect(await page(16, PASSED)).toContain('Lämna beskedet om bytet på annat sätt')
    await register(16, { 16: '2027-01-13T10:30:00+01:00' })
    await later(); await watch('2027-01-13T11:00:00+01:00')
    expect(await review(16)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_customer_late', alarms: [] } })
    // Lämnat i tid på annat sätt: inget ärende kvar.
    await start(49); await z04(49, NOON); await register(49, { 16: '2027-01-12T15:00:00+01:00' })
    await watch('2027-01-13T12:00:00+01:00')
    expect(await review(49)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_steps_missing' } })
  })

  it('ett beslut om att kundens besked uteblev täcker också att det sedan kom sent', async () => {
    await start(45); const z04l = await z04(45, NOON); await watch(PASSED)
    expect(await review(45)).toMatchObject({ outcome: { result: 'switch_24h_customer_not_informed' } })
    await seed(`update ediel_rule_reviews set status = 'resolved', resolved_at = now(), resolved_by = '${HANDLER}', resolution = 'Klart.'`)
    await mail(45, z04l, '2027-01-13T10:30:00+01:00'); await later(); await watch('2027-01-13T11:00:00+01:00')
    expect(await review(45)).toMatchObject({ status: 'resolved' })
  })
})

describe('stegen efter beskedet (1.17–1.19)', () => {
  it('en bytesdag två veckor fram ger varken larm eller ärende när stegen inte har setts', async () => {
    await normal(46, { day: '2027-01-26' }); await register(46, CHECKED)
    for (const at of [PASSED, '2027-01-25T09:00:00+01:00', '2027-01-28T09:00:00+01:00']) {
      await later(); await watch(at)
      expect(await review(46)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_steps_missing', missingSteps: [17, 18, 19], alarms: [], actions: [] } })
    }
    expect(await alarms()).toEqual([])
  })

  it('uppgifter som lämnas inom 24 timmar med giltighet två veckor fram är i tid; på bytesdagen avgör en person, utan larm', async () => {
    for (const n of [17, 18, 47, 48]) await normal(n, { day: '2027-01-26' })
    await register(47, DONE)
    await register(17, { ...DONE, 18: '2027-01-26T00:05:00+01:00', 19: '2027-01-26T23:59:59+01:00' })
    await register(48, { ...DONE, 18: '2027-01-26T00:05:00+01:00' })
    await register(18, { ...DONE, 19: '2027-01-27T00:00:00+01:00' })
    await watch('2027-01-28T09:00:00+01:00')
    expect(await review(47)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_within', missingSteps: [], alarms: [] } })
    for (const n of [17, 48]) expect(await review(n)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_switch_day_undetermined', alarms: [] } })
    expect(await review(18)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_switch_day_differs', alarms: [] } })
    expect(await alarms()).toEqual([])
    const html = await page(17, '2027-01-28T09:00:00+01:00')
    expect(html).toContain('med giltighet från bytesdagen 2027-01-26')
    expect(html).toContain('Det är inte klarlagt om stegen får vänta till bytesdagen.')
    expect(html).not.toContain('slutfördes inom 24 timmar')
  })

  it.each([17, 18, 19])('steg 1.%i exakt vid 24 timmar är i tid, en mikrosekund mer är det aldrig', async step => {
    for (const [n, at] of [[57, '2027-01-13T09:14:30.000000+01:00'], [58, '2027-01-13T09:14:30.000001+01:00']] as const) {
      await start(n, { day: '2027-01-13' }); await mail(n, await z04(n, NOON), MAILED); await register(n, { ...DONE, [step]: at })
    }
    await watch(PASSED)
    expect(await review(57)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_within' } })
    expect(await review(58)).toMatchObject(step === 17 ? { status: 'late', outcome: { result: 'switch_24h_parties_late', alarms: [] } }
      : { status: 'action_required', outcome: { result: 'switch_24h_switch_day_undetermined', alarms: [] } })
  })

  it('minutens tolerans gör aldrig ett 1.14 efter fristen till i tid', async () => {
    const LIMIT_EXACT = '2027-01-13T09:14:30.000000+01:00'
    await start(90); await mail(90, await z04(90, LIMIT_EXACT), LIMIT_EXACT)
    await register(90, { ...DONE, 14: '2027-01-13T09:15:00+01:00', 17: LIMIT_EXACT, 18: LIMIT_EXACT, 19: LIMIT_EXACT })
    await watch(PASSED)
    expect(await review(90)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_not_assessable', alarms: [] } })
  })

  it('ett sent 1.17 som håller från mottagningen avgörs av en person, och fel ordning räknas aldrig som i tid', async () => {
    await start(59); await receipt(59, '2027-01-12T11:00:00+01:00'); await mail(59, await z04(59, NOON), MAILED)
    await register(59, { ...DONE, 14: '2027-01-12T11:30:00+01:00', 17: '2027-01-13T10:30:00+01:00' })
    await normal(65); await register(65, { ...DONE, 17: '2027-01-12T09:30:00+01:00' })
    await watch('2027-01-13T12:00:00+01:00')
    expect(await review(59)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_undetermined', alarms: [] } })
    expect(await review(65)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_not_assessable' } })
  })

  it('den bekräftade bytesdagen gäller före den begärda, och utan dag kan 1.19 inte vara på fel dag', async () => {
    await normal(19, { day: '2027-01-26' }); await normal(26, { day: null })
    await seed(`update supplier_switch_requests set confirmed_start_date = '2027-01-27' where id = '${switchId(19)}'`)
    for (const n of [19, 26]) await register(n, { ...DONE, 19: '2027-01-27T08:00:00+01:00' })
    await watch('2027-01-28T09:00:00+01:00')
    for (const n of [19, 26]) expect(await review(n)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_switch_day_undetermined' } })
  })
})

describe('uppgift saknas', () => {
  const post = (n: number, step: number, at: string, more: Record<string, string> = {}) => recordSwitchT24StepAction(form({ company_id: A, switch_request_id: switchId(n), original_message_id: originalId(n),
    step: String(step), occurred_at: at, reference: `svar-${step}`, source: 'Nätföretagets besked', ...more }))
  const form = (fields: Record<string, string>) => Object.entries(fields).reduce((data, [key, item]) => { data.set(key, item); return data }, new FormData())
  const at = async (now: string, work: () => Promise<void>) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
    try { await work() } finally { vi.useRealTimers() }
  }

  it('registreringen prövar bytet på nytt direkt', () => at('2027-01-14T09:00:00+01:00', async () => {
    await normal(21); await register(21, { 17: DONE[17], 18: DONE[18], 19: DONE[19] }); await watch('2027-01-13T09:20:00+01:00')
    await expect(post(21, 14, CHECKED[14], { company_id: B })).rejects.toThrow('Du saknar behörighet')
    await post(21, 14, CHECKED[14])
    expect(await review(21)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_within' } })
    await expect(post(21, 14, CHECKED[14])).rejects.toThrow('redan registrerad')
  }))

  it('en sida som visar ett äldre Z03 kan inte registrera på det nya', () => at('2027-01-14T12:00:00+01:00', async () => {
    await start(23); await inbound(23, 'APERAK', RECEIVED, { outcome: 'negative' })
    await seed(`${original(23, { sentAt: '2027-01-14T09:00:00+01:00', li: 'LI23R' }, id(777_011), id(777_012), id(777_013))} update supplier_switch_requests set outbound_z03_message_id = '${id(777_012)}' where id = '${switchId(23)}'`)
    await expect(post(23, 14, '2027-01-12T10:00:00+01:00')).rejects.toThrow('Bytet har fått en ny begäran')
    expect(await rows('select id from ediel_switch_t24_steps')).toEqual([])
    expect(await rows('select id from ediel_switch_t24_processes')).toEqual([])
    await post(23, 14, '2027-01-14T10:00:00+01:00', { original_message_id: id(777_012) })
    expect(await rows('select original_message_id from ediel_switch_t24_processes')).toEqual([{ original_message_id: id(777_012) }])
    await expect(post(23, 17, '2027-01-14T10:00:00+01:00', { original_message_id: '' })).rejects.toThrow('original_message_id saknas')
  }))

  it('en felregistrerad tid rättas med en ny rad och ett skäl; den gamla står kvar och syns', () => at('2027-01-14T09:00:00+01:00', async () => {
    await normal(24); await register(24, { 17: '2027-01-12T14:00:00+01:00', 18: '2027-01-12T14:00:00+01:00', 19: '2027-01-12T14:00:00+01:00' }); await post(24, 14, '2027-01-12T13:00:00+01:00')
    expect(await review(24)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_not_assessable' } })
    const [{ id: wrong }] = await rows<{ id: string }>('select id from ediel_switch_t24_steps where step = 14')
    const fix = (fields: Record<string, string>) => correctSwitchT24StepAction(form({ company_id: A, switch_request_id: switchId(24), original_message_id: originalId(24), corrects: `14:${wrong}`,
      occurred_at: CHECKED[14], reference: 'svar-2', source: 'Nätföretagets besked', reason: 'Fel klockslag avläst', ...fields }))
    await expect(fix({ reason: ' ' })).rejects.toThrow('reason saknas')
    await expect(fix({ corrects: `17:${wrong}` })).rejects.toThrow('hör inte till bytets begäran')
    await expect(fix({ company_id: B })).rejects.toThrow('Du saknar behörighet')
    await fix({})
    expect(await review(24)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_within' } })
    await expect(fix({})).rejects.toThrow('redan registrerad eller rättad')
    const html = await page(24, '2027-01-14T09:00:00+01:00')
    for (const text of ['2027-01-12T13:00:00+01:00', CHECKED[14], 'Skäl till rättelsen: Fel klockslag avläst', 'Rättad']) expect(html).toContain(text)
    expect(await rows(`select new_values ->> 'correctionReason' as reason, actor_user_id from audit_logs where entity_type = 'ediel_switch_t24_step' and new_values ? 'correctsStepId'`))
      .toEqual([{ reason: 'Fel klockslag avläst', actor_user_id: HANDLER }])
    // Hörde uppgiften inte till bytet utgår den, och steget saknar uppgift igen.
    await correct(24, 14, null)
    await later(); await watch('2027-01-14T10:00:00+01:00')
    expect(await review(24)).toMatchObject({ outcome: { result: 'switch_24h_steps_missing' } })
    expect(await rows('select id from ediel_switch_t24_steps where step = 14')).toHaveLength(3)
    await io.db.exec('begin; set local role service_role')
    try { await expect(io.db.query(`update ediel_switch_t24_steps set occurred_at = null`)).rejects.toThrow('permission denied') } finally { await io.db.exec('rollback') }
  }))

  it('formuläret erbjuder inte steg som systemet redan har sett', async () => {
    await start(25)
    const options = async (now: string) => [...(await page(25, now)).matchAll(/<option value="(\d\d)">/g)].map(match => Number(match[1]))
    expect(await options('2027-01-12T10:00:00+01:00')).toEqual([14, 15, 16, 17, 18, 19])
    await mail(25, await z04(25, NOON), MAILED); await register(25, CHECKED)
    expect(await options('2027-01-12T13:00:00+01:00')).toEqual([17, 18, 19])
  })

  it.each([['avvisat', {}, 'negative'], ['återkallat', { status: 'cancelled_before_start' }, 'positive'], ['inflyttning', { subtype: 'LK', type: 'move_in' }, 'positive']] as [string, Case, string][])(
    '%s byte har inget att registrera', async (_name, input, outcome) => {
      await start(22, input); await inbound(22, 'APERAK', RECEIVED, { outcome })
      expect(await page(22, PASSED)).not.toContain('Registrera')
    })

  it.each(['2027-01-12T18:00:00+15:00', '2027-02-30T10:00:00+01:00', '2027-01-12T24:00:00+01:00'])('en tid som inte finns, %s, sparas inte', wrong => at('2027-03-14T09:00:00+01:00', async () => {
    await start(20)
    await expect(post(20, 14, wrong)).rejects.toThrow('Ange tiden som i källan')
    expect(await rows('select id from ediel_switch_t24_steps')).toEqual([])
  }))

  it('en redan sparad tid som inte finns blir en avvikelse och stoppar varken sidan eller bevakningen', async () => {
    await normal(38); await normal(39)
    await register(38, { 13: '2027-01-12T18:00:00+15:00', 14: '2027-01-30T10:00:00+01:00'.replace('01-30', '02-30') }); await register(39, DONE)
    expect(await watch('2027-03-14T10:00:00+01:00')).toMatchObject({ reviewed: 2, failed: 0 })
    expect(await review(38)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_registration_differs', missingSteps: [14, 17, 18, 19] } })
    expect(await page(38, '2027-03-14T10:00:00+01:00')).toContain('2027-02-30T10:00:00+01:00 (ogiltig tid)')
    expect(await review(39)).toMatchObject({ outcome: { result: 'switch_24h_within' } })
  })
})

describe('registrerat underlag', () => {
  it('skriver inte över det systemet har sett: avvikelsen visas och bytet räknas inte som klart i tid', async () => {
    await normal(30); await register(30, { ...CHECKED, 15: '2027-01-12T11:00:00+01:00' })
    await watch('2027-01-12T17:00:00+01:00')
    const row = await review(30)
    expect(row).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_registration_differs', alarms: [] } })
    expect(row.outcome.steps[2]).toMatchObject({ step: 15, at: '2027-01-12T11:00:00+00:00', basis: 'confirmation_arrival', deviation: { at: '2027-01-12T11:00:00+01:00', reference: 'natbolag-15' } })
    const html = await page(30, '2027-01-12T17:00:00+01:00')
    expect(html).toContain('2027-01-12 12:00:00 CET')
    expect(html).toContain('Avvikande registrering: <time dateTime="2027-01-12T11:00:00+01:00">2027-01-12 11:00:00 CET</time>, referens natbolag-15')
  })

  it('högst en minuts skillnad mot systemets tid är samma händelse', async () => {
    await normal(35); await register(35, { ...DONE, 15: '2027-01-12T11:59:00+01:00' })
    await normal(36); await register(36, { ...DONE, 15: '2027-01-12T11:58:59.999999+01:00' })
    await watch('2027-01-12T17:00:00+01:00')
    expect(await review(35)).toMatchObject({ outcome: { result: 'switch_24h_within' } })
    expect(await review(36)).toMatchObject({ outcome: { result: 'switch_24h_registration_differs' } })
  })

  it('nätföretagets egen mottagningstid får ligga före kvittensen men inte efter den', async () => {
    for (const [n, received] of [[53, '2027-01-12T09:15:00+01:00'], [54, '2027-01-12T09:21:00+01:00'], [55, '2027-01-12T09:21:01+01:00'], [56, '2027-01-12T09:13:29+01:00']] as const) {
      await start(n); await receipt(n, '2027-01-12T09:20:00+01:00'); await mail(n, await z04(n, NOON), MAILED); await register(n, { ...DONE, 13: received })
    }
    await watch('2027-01-12T17:00:00+01:00')
    for (const n of [53, 54]) expect(await review(n)).toMatchObject({ outcome: { result: 'switch_24h_within' } })
    for (const n of [55, 56]) expect(await review(n)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_registration_differs' } })
  })

  it('kan inte göra ett sent byte till ett byte i tid', async () => {
    await start(31); await mail(31, await z04(31, '2027-01-13T11:00:00+01:00'), '2027-01-13T11:05:00+01:00')
    await register(31, { ...CHECKED, 15: '2027-01-12T11:00:00+01:00' })
    await watch('2027-01-13T12:00:00+01:00')
    expect(await review(31)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late', alarms: [{ step: 15, phase: 'passed' }] } })
  })

  it('en tid i framtiden eller före sändningen fyller inte steget och går till en person', async () => {
    await normal(32); await register(32, { 14: '2027-01-12T09:00:00+01:00', 17: '2027-01-13T09:00:00+01:00' })
    await watch('2027-01-12T17:00:00+01:00')
    const row = await review(32)
    expect(row).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_registration_differs', missingSteps: [14, 17, 18, 19] } })
    expect(row.outcome.steps.filter(step => step.deviation).map(step => step.step)).toEqual([14, 17])
  })

  it('fel ordning mellan 1.14 och 1.15 bedöms av en person', async () => {
    await normal(33); await register(33, { 14: '2027-01-12T13:00:00+01:00' })
    await watch('2027-01-12T17:00:00+01:00')
    expect(await review(33)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_not_assessable' } })
  })

  it('stegen för ett avvisat Z03 räknas inte för det rättade i samma ärende', async () => {
    await start(34); await inbound(34, 'APERAK', '2027-01-12T09:20:00+01:00', { outcome: 'negative' })
    await register(34, { 14: '2027-01-12T09:18:00+01:00' })
    await seed(`${original(34, { sentAt: '2027-01-14T09:00:00+01:00', li: 'LI34R' }, id(777_001), id(777_002), id(777_003))} update supplier_switch_requests set outbound_z03_message_id = '${id(777_002)}' where id = '${switchId(34)}'`)
    await receipt(34, '2027-01-14T09:01:00+01:00', { request: id(777_001) })
    expect((await readSwitchT24Observation(A, switchId(34), true))).toBeNull()
    await register(34, { 14: '2027-01-14T09:10:00+01:00' })
    await watch('2027-01-14T10:00:00+01:00')
    expect(await review(34)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_rejected', final: true } })
    const corrected = (await reviews()).find(row => row.subject_key === id(777_001))!
    expect(corrected).toMatchObject({ status: 'watch', outcome: { result: 'switch_24h_pending', limitAt: '2027-01-15T08:00:00.000Z' } })
    expect(times(corrected)[14]).toBe('2027-01-14T08:10:00.000Z')
    expect((await readSwitchT24Observation(A, switchId(34), true))?.steps).toEqual([{ step: 14, occurred_at: '2027-01-14T09:10:00+01:00', reference: 'natbolag-14' }])
  })
})

describe('vad som inte prövas', () => {
  it('sändningen avgör årsskiftet, även när mottagningen är styrkt dagen efter', async () => {
    await start(40, { sentAt: '2026-12-30T23:59:59.999999+01:00' }); await receipt(40, '2026-12-31T00:01:00+01:00')
    await start(41, { sentAt: '2026-12-31T00:00:00+01:00' })
    await watch('2027-01-02T12:00:00+01:00')
    expect(await review(40)).toBeUndefined()
    expect(await page(40, '2027-01-02T12:00:00+01:00')).toContain('Bytet omfattas inte av kravet på 24 timmar.')
    expect(await review(41)).toMatchObject({ outcome: { result: 'switch_24h_passed', limitAt: '2026-12-31T23:00:00.000Z' } })
    expect(await alarms()).toMatchObject([{ kind: 'switch_24h_passed', link_path: `/admin/operations/switches/${switchId(41)}` }])
  })

  it('ett återtagande (Z03C) prövas inte som ett byte, och nekas det bevakas bytet vidare', async () => {
    await start(44, { status: 'cancellation_sent' })
    await seed(original(44, { sentAt: '2027-01-12T10:00:00+01:00' }, id(777_021), id(777_022), id(777_023)).replace('"transactionSubtype":"L"', '"transactionSubtype":"C"'))
    await watch('2027-01-12T11:00:00+01:00')
    expect((await reviews()).map(row => [row.subject_key, row.outcome.result])).toEqual([[requestId(44), 'switch_24h_withdrawn']])
    await seed(`update supplier_switch_requests set status = 'accepted'`)
    await watch('2027-01-13T10:30:00+01:00')
    expect((await reviews()).map(row => row.outcome.result)).toEqual(['switch_24h_passed'])
  })

  it.each([
    ['avvisat', { status: 'submitted' }, 'rejected', 'observed'], ['återkallat', { status: 'cancelled_before_start' }, 'withdrawn', 'observed'],
    ['återkallelse begärd', { status: 'cancellation_requested' }, 'withdrawn', 'watch'],
    ['inflyttning', { subtype: 'LK', type: 'move_in' }, 'not_applicable', 'observed'],
    ['Z03L vid inflyttning', { subtype: 'L', type: 'move_in' }, 'not_applicable', 'observed'],
  ] as [string, Case, string, string][])('%s byte larmar inte', async (name, input, result, status) => {
    await start(42, input); await inbound(42, 'APERAK', RECEIVED, { outcome: name === 'avvisat' ? 'negative' : 'positive' })
    await watch('2027-01-14T09:00:00+01:00')
    expect(await review(42)).toMatchObject({ status, outcome: { result: `switch_24h_${result}`, alarms: [] } })
    expect(await alarms()).toEqual([])
  })

  it('en begäran som inte kan knytas till bytet går till en person', async () => {
    await start(43); await receipt(43)
    await seed(`update ediel_message_intents set payload = '{}'`)
    await watch('2027-01-12T10:00:00+01:00')
    expect(await review(43)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_process_unclear', alarms: [] } })
  })
})

describe('bolagsgränsen', () => {
  it('ett annat bolags kvittens, Z04L, mejl och registrering påverkar inte bytet', async () => {
    await start(50); await receipt(50)
    await start(51, { company: B, li: 'LI50' }); await receipt(51, RECEIVED, { company: B })
    const foreign = await z04(51, NOON, { company: B, li: 'LI50' })
    // Felaktigt pekande rader i bolag B: samma begäran och samma ärendereferens som bolag A.
    await z04(50, NOON, { company: B })
    await mail(51, foreign, MAILED, { company: B }); await register(51, DONE, B)
    await watch(PASSED)
    expect(await review(50)).toMatchObject({ company_id: A, status: 'late', outcome: { result: 'switch_24h_passed', missingSteps: [14, 15, 16, 17, 18, 19], alarms: [{ step: 15 }] } })
    expect(await review(51)).toMatchObject({ company_id: B, status: 'observed', outcome: { result: 'switch_24h_within', alarms: [] } })
    expect(await alarms()).toMatchObject([{ company_id: A, recipient_email: 'drift@bolag.test' }])
    expect(await readSwitchT24Timeline(B, switchId(50), PASSED)).toBeNull()
    expect(await readSwitchT24Timeline(A, switchId(51), PASSED)).toBeNull()
    // En rättelse kan inte peka på ett annat bolags uppgift.
    const [foreignStep] = await rows<{ id: string; process_id: string }>('select id, process_id from ediel_switch_t24_steps where step = 14')
    await register(50, { 17: NOON })
    const [own] = await rows<{ process_id: string }>(`select process_id from ediel_switch_t24_steps where company_id = '${A}'`)
    await expect(recordSwitchT24Step({ companyId: A, processId: own.process_id, step: 14, occurredAt: NOON, reference: 'x', source: 'xyz', actorUserId: HANDLER,
      corrects: { stepId: foreignStep.id, reason: 'fel' } })).rejects.toMatchObject({ code: '23503' })
  })

  it('larmet går aldrig till ett ärende eller en person i ett annat bolag', async () => {
    await start(52, { company: B }); await receipt(52, RECEIVED, { company: B })
    await watch(PASSED)
    // Ansvarig utan medlemskap i bolag B: larmadressen får larmet.
    await seed(`update ediel_rule_reviews set responsible_user_id = '${HANDLER}'`)
    expect(await alarms()).toMatchObject([{ company_id: B, recipient_email: 'larm@plattform.test' }])
    await seed(`update ediel_rule_reviews set input_refs = jsonb_set(input_refs, '{switchRequestId}', '"${switchId(50)}"')`)
    await start(50)
    expect(await alarms()).toEqual([])
  })

  it('funktionerna är stängda för klienter', async () => {
    const names = ['gridex_switch_t24_candidates_v1', 'gridex_switch_t24_record_v1', 'gridex_switch_t24_failed_v1', 'gridex_ops_alarm_mail_queue_v1', 'gridex_audit_ediel_switch_t24_v1']
    const list = names.map(name => `'${name}'`).join(',')
    expect(await rows(`select distinct proname from pg_proc where proname in (${list})`)).toHaveLength(names.length)
    expect(await rows(`select p.proname from pg_proc p where p.proname in (${list}) and (p.proconfig is null
      or has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))`)).toEqual([])
  })
})

describe('ett beslutat ärende', () => {
  const decide = () => seed(`update ediel_rule_reviews set status = 'resolved', resolved_at = now(), resolved_by = '${HANDLER}', resolution = 'Klart.', last_reviewed_at = now() - interval '2 hours'`)
  // Allt utom prövningstiden, som bara styr vilket byte som står på tur.
  const saved = () => rows(`select to_jsonb(r) - 'last_reviewed_at' as row, (select count(*)::int from ediel_rule_review_events e where e.review_id = r.id) as events from ediel_rule_reviews r where rule_id = 'T24'`)
  const events = async () => (await rows<{ event_type: string }>('select event_type from ediel_rule_review_events order by created_at')).map(row => row.event_type)
  const run = async (...times: string[]) => { for (const at of times) { await later(); await watch(at) } }

  it.each([['passerat', PASSED], ['hotat', '2027-01-13T08:30:00+01:00']])('%s: att bara klockan går öppnar inte', async (name, decidedAt) => {
    await start(63); await receipt(63)
    await watch(decidedAt); await decide()
    const before = await saved()
    expect(before).toMatchObject([{ row: { status: 'resolved' } }])
    await run(...(name === 'hotat' ? ['2027-01-13T08:45:00+01:00', '2027-01-13T09:14:30+01:00'] : ['2027-01-14T10:00:00+01:00', '2027-02-14T10:00:00+01:00']))
    expect(await saved()).toEqual(before)
    expect(await alarms()).toEqual([])
  })

  it('en kvittens i efterhand ändrar inte beslutet, men en tid som visar försening öppnar ärendet', async () => {
    await start(70); await watch(PASSED); await decide()
    const before = await saved()
    await receipt(70); await run('2027-01-13T11:00:00+01:00')
    expect(await saved()).toEqual(before)
    await mail(70, await z04(70, '2027-01-13T12:00:00+01:00'), '2027-01-13T12:01:00+01:00')
    await run('2027-01-13T12:30:00+01:00')
    expect(await review(70)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late' } })
    expect(await events()).toEqual(['created', 'reopened'])
  })

  it('ett besked som visar att bytet gick i tid ändrar inte beslutet', async () => {
    await start(72); await watch('2027-01-13T08:30:00+01:00'); await decide()
    const before = await saved()
    await mail(72, await z04(72, '2027-01-13T08:40:00+01:00'), '2027-01-13T08:41:00+01:00')
    await run(PASSED)
    expect(await saved()).toEqual(before)
  })

  it('hotat och avgjort i förtid: passerar fristen ändå öppnas ärendet med ett nytt mejl, en gång', async () => {
    await start(73); await receipt(73); await watch('2027-01-13T08:30:00+01:00'); await tick()
    expect(sent()).toHaveLength(1)
    await decide(); await watch('2027-01-13T09:16:00+01:00')
    expect(await review(73)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_passed' } })
    await seed(`update tenant_email_outbox set created_at = created_at - interval '6 minutes'`)
    await tick(); await run(PASSED); await tick()
    expect(sent()).toHaveLength(2)
    expect(await events()).toEqual(['created', 'reopened'])
    await decide(); const before = await saved()
    await run('2027-01-14T10:00:00+01:00'); await tick()
    expect(await saved()).toEqual(before)
    // Beskedet kommer till slut: tiden visar förseningen, men samma frist larmar inte en gång till.
    await mail(73, await z04(73, '2027-01-14T11:00:00+01:00'), '2027-01-14T11:01:00+01:00')
    await run('2027-01-14T12:00:00+01:00')
    expect(await review(73)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late' } })
  })

  it('en ny avvikande registrering öppnar, även när ärendet redan gällde något annat', async () => {
    await start(74); await receipt(74); await mail(74, await z04(74, PASSED), '2027-01-13T10:01:00+01:00')
    await watch('2027-01-13T11:00:00+01:00'); await decide()
    const before = await saved()
    await register(74, CHECKED); await reviewSwitchT24(A, switchId(74), HANDLER, '2027-01-13T11:30:00+01:00')
    expect(await saved()).toEqual(before)
    await register(74, { 15: NOON }); await reviewSwitchT24(A, switchId(74), HANDLER, '2027-01-13T12:00:00+01:00')
    expect(await review(74)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late', actions: [expect.stringContaining('late:15'), expect.stringContaining('differs:15')] } })
  })

  it('okänd utgåva stoppar omprövningen även om nya fakta har tillkommit', async () => {
    await start(77); await receipt(77)
    await watch(PASSED); await decide()
    await seed(`update ediel_rule_reviews set rule_edition = 'R44.0:0000000000000000' where company_id = '${A}' and rule_id = 'T24'`)
    const before = await saved()
    await mail(77, await z04(77, '2027-01-14T11:00:00+01:00'), '2027-01-14T11:01:00+01:00')
    await later()
    expect(await watch('2027-01-14T12:00:00+01:00')).toMatchObject({ failed: 1, reviewed: 0 })
    expect(await saved()).toEqual(before)
    await expect(readSwitchT24Timeline(A, switchId(77), PASSED)).rejects.toThrow('ediel_rule_review_edition_unknown')
  })

  it('byte av regelutgåva: en annan bedömning av samma fakta öppnar inget, nya fakta gör det', async () => {
    // Beslut enligt en annan utgåva, som inte bedömde något av det som prövas nu.
    const otherEdition = () => seed(`update ediel_rule_reviews set rule_edition = '${ruleEditionReference('R44.5.6')}', review_hash = repeat('0', 64),
      outcome = outcome || '{"concerns":["annat"],"actions":["annat"],"alarms":[],"result":"switch_24h_not_assessable"}'`)
    for (const n of [75, 76, 77]) { await start(n); await receipt(n) }
    await z04(76, NOON); await normal(78); await register(78, { ...CHECKED, 19: '2027-01-12T13:00:00+01:00' })
    await watch(PASSED); await decide(); await otherEdition()
    const before = await saved()
    await run('2027-01-14T10:00:00+01:00')
    expect(await saved()).toEqual(before)
    expect(await alarms()).toEqual([])
    await mail(77, await z04(77, '2027-01-14T11:00:00+01:00'), '2027-01-14T11:01:00+01:00')
    await run('2027-01-14T12:00:00+01:00')
    expect(await review(77)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late' } })
    for (const n of [75, 76, 78]) expect(await review(n)).toMatchObject({ status: 'resolved' })
  })

  it('byte av regelutgåva: ett hotat ärende öppnas när samma frist har passerat, men inte för att fristen räknas om', async () => {
    for (const n of [68, 69]) { await start(n); await receipt(n) }
    await watch('2027-01-13T08:30:00+01:00'); await decide()
    await seed(`update ediel_rule_reviews set rule_edition = '${ruleEditionReference('R44.5.6')}', review_hash = repeat('0', 64);
      update ediel_rule_reviews set outcome = outcome || '{"limitAt":"2027-01-20T08:14:30.000Z"}' where subject_key = '${requestId(69)}'`)
    await run(PASSED)
    expect(await review(68)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_passed' } })
    expect(await review(69)).toMatchObject({ status: 'resolved' })
  })

  it('ligger kvar när beslutet fattas medan bevakningen kör', async () => {
    await start(67); await receipt(67); await watch(PASSED)
    let before: unknown
    io.beforeRpc = async name => { if (name === 'gridex_switch_t24_record_v1') { io.beforeRpc = null; await decide(); before = await saved() } }
    await run('2027-01-13T11:00:00+01:00')
    expect(before).toMatchObject([{ row: { status: 'resolved' } }])
    expect(await saved()).toEqual(before)
  })
})

describe('körningen', () => {
  it('byten vars tid löper går före, slutprövade tas bara om efter en registrering', async () => {
    await start(60); await receipt(60); await normal(61)
    await watch(PASSED)
    await start(62, { sentAt: '2027-01-13T09:50:00+01:00' }); await receipt(62, '2027-01-13T09:51:00+01:00')
    expect(await watch('2027-01-13T10:05:00+01:00')).toMatchObject({ reviewed: 1 })
    await seed(`update ediel_rule_reviews set last_reviewed_at = now() - interval '61 minutes'`)
    expect(await watch('2027-01-13T10:10:00+01:00', 1)).toMatchObject({ reviewed: 1, alarms: 0 })
    expect(await watch('2027-01-13T10:10:00+01:00')).toMatchObject({ reviewed: 2, alarms: 1 })
    // Sparades registreringen men inte prövningen tar bevakningen om den.
    await register(61, DONE)
    await watch('2027-01-13T10:15:00+01:00')
    expect(await review(61)).toMatchObject({ outcome: { result: 'switch_24h_within' } })
  })

  it('ett byte som alltid ger fel blir ett ärende och blockerar inte resten', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const n of [80, 81]) { await start(n); await receipt(n) }
    io.breakRpc = (name, args) => name === 'gridex_z03l_reception_v1' && args.p_request_id === requestId(80)
    const total = { failed: 0, reviewed: 0 }
    for (let i = 0; i < 2; i++) { const part = await watch('2027-01-12T10:00:00+01:00', 1); total.failed += part.failed; total.reviewed += part.reviewed }
    // Det felande bytet har fått sin tur och står nu sist, vilket som än kom först.
    if (total.reviewed === 0) total.reviewed += (await watch('2027-01-12T10:00:00+01:00', 1)).reviewed
    await watch('2027-01-12T10:00:00+01:00')
    expect(await review(81)).toMatchObject({ status: 'watch' })
    expect(await review(80)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_review_failed', alarms: [] } })
    for (let i = 0; i < 3; i++) expect(await watch('2027-01-12T10:05:00+01:00', 1)).toMatchObject({ reviewed: 1, failed: 0 })
    // När felet är borta prövas bytet som vanligt.
    io.breakRpc = null
    await seed(`update ediel_rule_reviews set last_reviewed_at = now() - interval '11 minutes'`)
    await watch('2027-01-12T10:20:00+01:00')
    expect(await review(80)).toMatchObject({ status: 'watch', outcome: { result: 'switch_24h_pending' } })
    warn.mockRestore()
  })

  it('ett fel rör inte ett öppet eller beslutat ärende', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await start(82); await receipt(82); await watch(PASSED)
    io.breakRpc = name => name === 'gridex_z03l_reception_v1'
    await later()
    expect(await watch('2027-01-13T11:00:00+01:00')).toMatchObject({ failed: 1 })
    expect(await review(82)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_passed' } })
    warn.mockRestore()
  })

  it('T24 och T25 stoppar inte varandra', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await start(64); await receipt(64)
    const rules = async () => (await rows<{ rule_id: string }>(`select distinct rule_id from ediel_rule_reviews order by rule_id`)).map(row => row.rule_id)
    io.breakRpc = name => name === 'gridex_switch_t24_candidates_v1'
    await watchZ03lDeadlines({ checkedAt: PASSED })
    expect(await rules()).toEqual(['KQ7', 'T05', 'T25'])
    await seed('delete from ediel_rule_review_events; delete from ediel_rule_reviews')
    io.breakRpc = name => name === 'gridex_z03l_deadline_candidates_v1'
    await expect(watchZ03lDeadlines({ checkedAt: PASSED })).rejects.toBeTruthy()
    expect(await rules()).toEqual(['T24'])
    warn.mockRestore()
  })

  it('hittar det verkliga kundmejlet som bytets besked köar', async () => {
    await start(66); await receipt(66); const z04l = await z04(66, '2027-01-12T12:00:00+01:00')
    await seed(`insert into company_email_settings(company_id,sender_name,sender_email,verification_status,verified_at,is_active,sender_mode) values ('${A}','Bolag A','info@bolag.test','verified',now(),true,'verified_domain');
      update companies set support_email = 'kundtjanst@bolag.test', customer_portal_url = 'https://minasidor.bolag.test' where id = '${A}'`)
    expect(await notifyCustomerForLifecycleEvent({ companyId: A, customerId: CUSTOMER[A], eventType: 'supplier_switch.accepted', sourceEventId: `ediel:${z04l}:supplier_switch_accepted`,
      payload: { ediel_message_id: z04l, supplier_switch_request_id: switchId(66), outcome: 'supplier_switch_accepted', start_date: '2027-02-01', facility_id: '735999000000006600', metering_point_id: '735999000000006600' } })).toEqual({ queued: true, eventKey: 'switch.confirmed' })
    const [log] = await rows<{ id: string }>(`select id from communication_logs where metadata ->> 'recipient_role' = 'customer'`)
    const at = async () => (await readSwitchT24Timeline(A, switchId(66), '2099-01-01T00:00:00Z'))?.steps.find(step => step.step === 16)
    expect(await at()).toMatchObject({ at: null })
    await markCommunicationSent(log.id, 'fake')
    expect(await at()).toMatchObject({ at: expect.any(String), basis: 'customer_mail', reference: log.id })
  })

  it('varje sparat utfall har en text', async () => {
    expect(Object.keys(SWITCH_T24_REVIEW_RESULTS)).toHaveLength(20)
    for (const text of Object.values(SWITCH_T24_REVIEW_RESULTS)) expect(text).toMatch(/^[A-ZÅÄÖ0-9].*\.$/)
  })
})
