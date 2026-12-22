// r4456: J01, T24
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

import { recordSwitchT24StepAction } from '@/app/admin/operations/switches/[id]/t24-actions'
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
type Case = { company?: string; sentAt?: string | null; subtype?: 'L' | 'LK'; type?: string; status?: string; li?: string; environment?: string }
const SENT = '2027-01-12T09:14:30.000000+01:00', RECEIVED = '2027-01-12T09:15:00.250000+01:00' // tisdag
const LIMIT = '2027-01-13T08:15:00.250Z'
const switchId = (n: number) => id(n * 100 + 1), requestId = (n: number) => id(n * 100 + 2), originalId = (n: number) => id(n * 100 + 3)
const start = async (n: number, { company = A, sentAt = SENT, subtype = 'L', type = 'switch', status = 'submitted', li = `LI${n}`, environment = 'production' }: Case = {}) => seed(`
  insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values ('${id(n * 100 + 4)}','${company}','${CUSTOMER[company]}','${id(n * 100 + 5)}','7359990000000${n * 100}');
  insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,request_type,status,outbound_z03_message_id)
    values ('${switchId(n)}','${company}','${CUSTOMER[company]}','${id(n * 100 + 5)}','${id(n * 100 + 4)}','Bolaget','${type}','${status}','${originalId(n)}');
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
  const processId = await ensureSwitchT24Process(company, switchId(n), HANDLER)
  for (const [step, occurredAt] of Object.entries(steps)) {
    await recordSwitchT24Step({ companyId: company, processId: processId!, step: Number(step), occurredAt, reference: `natbolag-${step}`, source: 'Nätföretagets driftbesked', actorUserId: HANDLER })
  }
}
const NETWORK = { 14: '2027-01-12T10:00:00+01:00', 17: '2027-01-12T14:00:00+01:00', 18: '2027-01-12T15:00:00+01:00', 19: '2027-01-12T16:00:00+01:00' }

const watch = (checkedAt: string, limit?: number) => watchSwitchT24({ checkedAt, limit })
const later = () => seed(`update ediel_rule_reviews set last_reviewed_at = last_reviewed_at - interval '2 days'`)
type Review = { company_id: string; status: string; subject_key: string; due_at: string | null; due_on: string | null; environment: string
  outcome: { result: string; final: boolean; limitAt: string | null; missingSteps: number[]; alarm: { step: number; phase: string } | null
    steps: { step: number; at: string | null; basis: string | null; reference: string | null; deviation: { at: string; reference: string } | null }[] } }
const reviews = async () => (await rows<{ row: Review }>(`select to_jsonb(r) as row from ediel_rule_reviews r where rule_id = 'T24' order by subject_key`)).map(item => item.row)
const review = async (n: number) => (await reviews()).find(row => row.subject_key === requestId(n))!
const times = (row: Review) => Object.fromEntries(row.outcome.steps.map(step => [step.step, step.at === null ? null : new Date(step.at).toISOString()]))
const alarms = () => rows<{ event_key: string; company_id: string; due_at: string; link_path: string; recipient_email: string; urgent: boolean }>(
  `select event_key, company_id, due_at, link_path, recipient_email, urgent from gridex_ops_alarm_mail_queue_v1() where kind = 'switch_24h' order by event_key`)
const tick = async () => (await alarmCron(new NextRequest('https://ops.test/api/cron/ediel/alarm-mail', { headers: { authorization: 'Bearer secret' } }))).json()
const sent = () => io.send.mock.calls.map(([item]) => item as { to: string; text: string })
const page = async (n: number, checkedAt: string, company = A) => renderToStaticMarkup(SwitchT24Panel({ companyId: company, switchRequestId: switchId(n), hasOwnZ03: true, canRecord: true,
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
    delete from communication_logs; delete from ediel_messages; delete from ediel_message_intents; delete from outbound_requests; delete from supplier_switch_requests; delete from metering_points`)
})

describe('byte inom 24 timmar', () => {
  it('visar tiderna ur meddelandena, ger inget larm och är slutprövat', async () => {
    await start(1); const contrl = await receipt(1); const z04l = await z04(1, '2027-01-12T12:00:00.5+01:00')
    await mail(1, z04l, '2027-01-12T12:05:00+01:00'); await register(1, NETWORK)
    expect(await watch('2027-01-12T17:00:00+01:00')).toEqual({ reviewed: 1, changed: 1, alarms: 0, failed: 0 })
    const row = await review(1)
    expect(row).toMatchObject({ company_id: A, status: 'observed', outcome: { result: 'switch_24h_within', final: true, limitAt: LIMIT, missingSteps: [], alarm: null } })
    expect(times(row)).toEqual({ 13: '2027-01-12T08:15:00.250Z', 14: '2027-01-12T09:00:00.000Z', 15: '2027-01-12T11:00:00.500Z', 16: '2027-01-12T11:05:00.000Z',
      17: '2027-01-12T13:00:00.000Z', 18: '2027-01-12T14:00:00.000Z', 19: '2027-01-12T15:00:00.000Z' })
    expect(row.outcome.steps.map(step => step.basis)).toEqual(['receipt_arrival', 'registered', 'confirmation_arrival', 'customer_mail', 'registered', 'registered', 'registered'])
    expect(row.outcome.steps.map(step => step.reference)).toEqual([contrl, 'natbolag-14', z04l, expect.any(String), 'natbolag-17', 'natbolag-18', 'natbolag-19'])
    // Omkörning långt efter fristen: inget nytt.
    await later()
    expect(await watch('2027-02-01T09:00:00+01:00')).toEqual({ reviewed: 0, changed: 0, alarms: 0, failed: 0 })
    expect(await alarms()).toEqual([])
    await tick()
    expect(sent()).toEqual([])
  })

  it('exakt 24 timmar räknas som i tid, en mikrosekund mer gör det inte', async () => {
    for (const [n, last] of [[2, '2027-01-13T09:15:00.250000+01:00'], [3, '2027-01-13T09:15:00.250001+01:00']] as const) {
      await start(n); await receipt(n); await mail(n, await z04(n, '2027-01-12T12:00:00+01:00'), '2027-01-12T12:05:00+01:00')
      await register(n, { ...NETWORK, 19: last })
    }
    await watch('2027-01-13T10:00:00+01:00')
    expect(await review(2)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_within', alarm: null } })
    expect(await review(3)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late', final: true, alarm: { step: 19, phase: 'passed' } } })
  })

  it('läser nätföretagets mottagning ur kvittensens egen tid, aldrig ur vår sändtid', async () => {
    await start(4, { sentAt: '2027-01-12T09:10:00+01:00' })
    await receipt(4, '2027-01-12T11:00:00+01:00', { raw: "UNB+UNOC:3+22222:ZZ+11111:ZZ+270112:0912+R1'" })
    await watch('2027-01-12T11:30:00+01:00')
    expect(await review(4)).toMatchObject({ status: 'watch', due_at: '2027-01-13T08:12:00+00:00', outcome: { result: 'switch_24h_pending', steps: [{ step: 13, basis: 'receipt_declared' }, {}, {}, {}, {}, {}, {}] } })
  })
})

describe('24 timmar är hotade eller har passerat', () => {
  it('ett mejl för hela förloppet, även när varningen följs av att fristen passerar och allt körs om', async () => {
    await start(10); await receipt(10)
    await watch('2027-01-13T08:15:00.249999+01:00')
    expect(await review(10)).toMatchObject({ status: 'watch', outcome: { result: 'switch_24h_pending', alarm: null } })
    await tick()
    expect(sent()).toEqual([])
    await watch('2027-01-13T08:15:00.250000+01:00')
    expect(await review(10)).toMatchObject({ status: 'action_required', due_at: '2027-01-13T08:15:00.25+00:00', outcome: { result: 'switch_24h_threatened', alarm: { step: 15, phase: 'threatened' } } })
    await Promise.all([tick(), tick()])
    expect(sent()).toHaveLength(1)
    expect(sent()[0]).toMatchObject({ to: 'drift@bolag.test' })
    for (const text of ['De 24 timmarna för de tekniska stegen i ett leverantörsbyte är hotade eller har passerat.', 'Bolag: Bolag A.', 'Frist: 2027-01-13 09:15 svensk tid.', `https://ops.test/admin/operations/switches/${switchId(10)}`]) {
      expect(sent()[0].text).toContain(text)
    }
    // Exakt på gränsen har fristen inte passerat.
    await watch('2027-01-13T09:15:00.250000+01:00')
    expect(await review(10)).toMatchObject({ outcome: { result: 'switch_24h_threatened' } })
    await watch('2027-01-13T09:15:00.250001+01:00')
    expect(await review(10)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_passed', final: false, alarm: { step: 15, phase: 'passed' } } })
    for (const at of ['2027-01-13T10:00:00+01:00', '2027-01-13T10:05:00+01:00', '2027-01-14T10:00:00+01:00']) { await later(); await watch(at); await tick() }
    // Z04L kommer för sent: utfallet blir klart, men samma steg larmar inte igen.
    await mail(10, await z04(10, '2027-01-14T11:00:00+01:00'), '2027-01-14T11:01:00+01:00')
    await later(); await watch('2027-01-14T11:05:00+01:00'); await tick()
    expect(await review(10)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late', final: true, alarm: { step: 15 }, missingSteps: [14, 17, 18, 19] } })
    expect(sent()).toHaveLength(1)
    expect(await rows(`select event_key from ops_alarm_mails`)).toHaveLength(1)
    expect(await rows(`select id from customer_operation_tasks`)).toEqual([])
  })

  it('larmar för vårt eget besked till kunden som ett eget steg, och bara ett skickat mejl räknas', async () => {
    await start(11); await receipt(11)
    await watch('2027-01-13T08:30:00+01:00'); await tick()
    const z04l = await z04(11, '2027-01-13T08:40:00+01:00')
    await mail(11, z04l, null, { status: 'queued' }); await mail(11, z04l, '2027-01-13T08:41:00+01:00', { status: 'bounced' }); await mail(11, z04l, '2027-01-13T08:41:00+01:00', { role: 'admin' })
    await watch('2027-01-13T08:45:00+01:00')
    expect(await review(11)).toMatchObject({ outcome: { result: 'switch_24h_threatened', alarm: { step: 16 } } })
    await seed(`update tenant_email_outbox set created_at = created_at - interval '6 minutes'`)
    await tick()
    expect((await rows<{ event_key: string }>(`select event_key from ops_alarm_mails order by event_key`)).map(row => row.event_key.split(':').at(-1))).toEqual(['15', '16'])
    await mail(11, z04l, '2027-01-13T08:50:00+01:00')
    await watch('2027-01-13T08:55:00+01:00')
    expect(await review(11)).toMatchObject({ status: 'watch', outcome: { result: 'switch_24h_pending', alarm: null } })
    expect(sent()).toHaveLength(2)
  })

  it('går till den som har tagit ansvar för prövningen', async () => {
    await start(12); await receipt(12)
    await watch('2027-01-12T10:00:00+01:00')
    await seed(`update ediel_rule_reviews set responsible_user_id = '${HANDLER}'`)
    await watch('2027-01-13T10:00:00+01:00')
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
    expect(await review(13)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_passed', alarm: { step: 15, phase: 'passed' } } })
    expect(await alarms()).toHaveLength(1)
  })
})

describe('uppgift saknas', () => {
  it('ett steg som inte har setts blir ett ärende efter 24 timmar och räknas aldrig som uppfyllt', async () => {
    await start(20); await receipt(20); await mail(20, await z04(20, '2027-01-12T12:00:00+01:00'), '2027-01-12T12:05:00+01:00')
    await watch('2027-01-13T09:15:00.25+01:00')
    expect(await review(20)).toMatchObject({ status: 'watch', outcome: { result: 'switch_24h_pending' } })
    await watch('2027-01-13T09:20:00+01:00')
    expect(await review(20)).toMatchObject({ status: 'action_required', due_at: null, due_on: '2027-01-13', outcome: { result: 'switch_24h_steps_missing', final: false, missingSteps: [14, 17, 18, 19], alarm: null } })
    expect(await alarms()).toEqual([])
    const html = await page(20, '2027-01-13T09:20:00+01:00')
    expect(html.match(/Uppgift saknas/g)).toHaveLength(4)
    expect(html).toContain('uppgift saknas om minst ett steg')
    expect(html).not.toContain('slutfördes inom 24 timmar')
  })

  it('registreringen av de saknade stegen prövar bytet på nytt direkt', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-14T09:00:00+01:00') })
    try {
      await start(21); await receipt(21); await mail(21, await z04(21, '2027-01-12T12:00:00+01:00'), '2027-01-12T12:05:00+01:00')
      await watch('2027-01-13T09:20:00+01:00')
      const post = (step: number, at: string, company = A) => recordSwitchT24StepAction(Object.entries({ company_id: company, switch_request_id: switchId(21), step: String(step), occurred_at: at,
        reference: `svar-${step}`, source: 'Nätföretagets besked' }).reduce((form, [key, item]) => { form.set(key, item); return form }, new FormData()))
      for (const [step, at] of Object.entries(NETWORK).slice(0, 3)) await post(Number(step), at)
      expect(await review(21)).toMatchObject({ status: 'action_required', outcome: { missingSteps: [19] } })
      await expect(post(19, NETWORK[19], B)).rejects.toThrow('Du saknar behörighet')
      await post(19, NETWORK[19])
      expect(await review(21)).toMatchObject({ status: 'observed', outcome: { result: 'switch_24h_within', final: true, missingSteps: [] } })
      expect(await rows(`select actor_user_id from ediel_rule_review_events where event_type = 'reviewed' and actor_user_id is not null`)).toHaveLength(4)
    } finally { vi.useRealTimers() }
  })

  it('utan kvittens finns ingen starttid: vår sändtid används inte och en person får ärendet', async () => {
    await start(22)
    await watch('2027-01-13T09:14:30+01:00')
    expect(await review(22)).toMatchObject({ status: 'watch', due_at: null, outcome: { result: 'switch_24h_reception_not_proven', limitAt: null } })
    await watch('2027-01-13T09:14:31+01:00')
    expect(await review(22)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_reception_not_proven', alarm: null, missingSteps: [13, 14, 15, 16, 17, 18, 19] } })
    // En registrerad mottagningstid kompletterar.
    await register(22, { 13: '2027-01-12T09:20:00+01:00' })
    await later(); await watch('2027-01-13T09:16:00+01:00')
    expect(await review(22)).toMatchObject({ outcome: { result: 'switch_24h_threatened', limitAt: '2027-01-13T08:20:00.000Z', steps: [{ basis: 'registered' }, {}, {}, {}, {}, {}, {}] } })
  })
})

describe('registrerat underlag', () => {
  it('skriver inte över det systemet har sett: avvikelsen visas och bytet räknas inte som klart i tid', async () => {
    await start(30); await receipt(30); await mail(30, await z04(30, '2027-01-12T12:00:00+01:00'), '2027-01-12T12:05:00+01:00')
    await register(30, { ...NETWORK, 15: '2027-01-12T11:00:00+01:00' })
    await watch('2027-01-12T17:00:00+01:00')
    const row = await review(30)
    expect(row).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_registration_differs', final: false, alarm: null } })
    expect(row.outcome.steps[2]).toMatchObject({ step: 15, at: '2027-01-12T11:00:00+00:00', basis: 'confirmation_arrival', deviation: { at: '2027-01-12T11:00:00+01:00', reference: 'natbolag-15' } })
    const html = await page(30, '2027-01-12T17:00:00+01:00')
    expect(html).toContain('2027-01-12 12:00:00 CET')
    expect(html).toContain('Avvikande registrering: <time dateTime="2027-01-12T11:00:00+01:00">2027-01-12 11:00:00 CET</time>, referens natbolag-15')
  })

  it('kan inte göra ett sent byte till ett byte i tid', async () => {
    await start(31); await receipt(31); await mail(31, await z04(31, '2027-01-13T11:00:00+01:00'), '2027-01-13T11:05:00+01:00')
    await register(31, { ...NETWORK, 15: '2027-01-12T11:00:00+01:00', 16: '2027-01-12T11:30:00+01:00' })
    await watch('2027-01-13T12:00:00+01:00')
    expect(await review(31)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late', alarm: { step: 15, phase: 'passed' } } })
  })

  it('en tid i framtiden eller före sändningen fyller inte steget', async () => {
    await start(32); await receipt(32); await mail(32, await z04(32, '2027-01-12T12:00:00+01:00'), '2027-01-12T12:05:00+01:00')
    await register(32, { 14: '2027-01-12T09:00:00+01:00', 17: '2027-01-12T14:00:00+01:00', 18: '2027-01-12T15:00:00+01:00', 19: '2027-01-13T09:00:00+01:00' })
    await watch('2027-01-12T17:00:00+01:00')
    const row = await review(32)
    expect(row).toMatchObject({ status: 'watch', outcome: { missingSteps: [14, 19] } })
    expect(row.outcome.steps.filter(step => step.deviation).map(step => step.step)).toEqual([14, 19])
  })

  it('fel ordning mellan stegen bedöms av en person', async () => {
    await start(33); await receipt(33); await mail(33, await z04(33, '2027-01-12T12:00:00+01:00'), '2027-01-12T12:05:00+01:00')
    await register(33, { ...NETWORK, 18: '2027-01-12T13:00:00+01:00' })
    await watch('2027-01-12T17:00:00+01:00')
    expect(await review(33)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_not_assessable', missingSteps: [] } })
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
    expect(corrected).toMatchObject({ status: 'watch', outcome: { result: 'switch_24h_pending', limitAt: '2027-01-15T08:01:00.000Z' } })
    expect(times(corrected)[14]).toBe('2027-01-14T08:10:00.000Z')
    expect((await readSwitchT24Observation(A, switchId(34), true))?.steps).toEqual([{ step: 14, occurred_at: '2027-01-14T09:10:00+01:00', reference: 'natbolag-14' }])
  })
})

describe('vad som inte prövas', () => {
  it('ett byte före 2026-12-31 larmar inte, första sekunden samma dag gör det', async () => {
    await start(40, { sentAt: '2026-12-30T23:59:59.999999+01:00' }); await receipt(40, '2026-12-31T00:00:30+01:00')
    await start(41, { sentAt: '2026-12-31T00:00:00+01:00' }); await receipt(41, '2026-12-31T00:00:30+01:00')
    await watch('2027-01-02T12:00:00+01:00')
    expect((await reviews()).map(row => row.subject_key)).toEqual([requestId(41)])
    expect(await alarms()).toMatchObject([{ link_path: `/admin/operations/switches/${switchId(41)}` }])
    expect(await page(40, '2027-01-02T12:00:00+01:00')).toContain('Bytet omfattas inte av kravet på 24 timmar.')
  })

  it.each([
    ['avvisat', { status: 'submitted' }, 'rejected', 'observed'], ['återkallat', { status: 'cancelled_before_start' }, 'withdrawn', 'observed'],
    ['återkallelse begärd', { status: 'cancellation_requested' }, 'withdrawn', 'watch'],
    ['inflyttning', { subtype: 'LK', type: 'move_in' }, 'not_applicable', 'observed'],
  ] as [string, Case, string, string][])('%s byte larmar inte', async (name, input, result, status) => {
    await start(42, input); await inbound(42, 'APERAK', RECEIVED, { outcome: name === 'avvisat' ? 'negative' : 'positive' })
    await watch('2027-01-14T09:00:00+01:00')
    expect(await review(42)).toMatchObject({ status, outcome: { result: `switch_24h_${result}`, alarm: null } })
    expect(await alarms()).toEqual([])
  })

  it('en begäran som inte kan knytas till bytet går till en person', async () => {
    await start(43); await receipt(43)
    await seed(`update ediel_message_intents set payload = '{}'`)
    await watch('2027-01-12T10:00:00+01:00')
    expect(await review(43)).toMatchObject({ status: 'action_required', outcome: { result: 'switch_24h_process_unclear', alarm: null } })
  })
})

describe('bolagsgränsen', () => {
  it('ett annat bolags kvittens, Z04L, mejl och registrering påverkar inte bytet', async () => {
    await start(50); await receipt(50)
    await start(51, { company: B, li: 'LI50' }); await receipt(51, RECEIVED, { company: B })
    const foreign = await z04(51, '2027-01-12T12:00:00+01:00', { company: B, li: 'LI50' })
    // Felaktigt pekande rader i bolag B: samma begäran och samma ärendereferens som bolag A.
    await z04(50, '2027-01-12T12:00:00+01:00', { company: B })
    await mail(51, foreign, '2027-01-12T12:05:00+01:00', { company: B }); await register(51, NETWORK, B)
    await watch('2027-01-13T10:00:00+01:00')
    expect(await review(50)).toMatchObject({ company_id: A, status: 'late', outcome: { result: 'switch_24h_passed', missingSteps: [14, 15, 16, 17, 18, 19], alarm: { step: 15 } } })
    expect(await review(51)).toMatchObject({ company_id: B, status: 'observed', outcome: { result: 'switch_24h_within', alarm: null } })
    expect(await alarms()).toMatchObject([{ company_id: A, recipient_email: 'drift@bolag.test' }])
    expect(await readSwitchT24Timeline(B, switchId(50), '2027-01-13T10:00:00+01:00')).toBeNull()
    expect(await readSwitchT24Timeline(A, switchId(51), '2027-01-13T10:00:00+01:00')).toBeNull()
  })

  it('larmet går aldrig till ett ärende eller en person i ett annat bolag', async () => {
    await start(52, { company: B }); await receipt(52, RECEIVED, { company: B })
    await watch('2027-01-13T10:00:00+01:00')
    // Ansvarig utan medlemskap i bolag B: larmadressen får larmet.
    await seed(`update ediel_rule_reviews set responsible_user_id = '${HANDLER}'`)
    expect(await alarms()).toMatchObject([{ company_id: B, recipient_email: 'larm@plattform.test' }])
    await seed(`update ediel_rule_reviews set input_refs = jsonb_set(input_refs, '{switchRequestId}', '"${switchId(50)}"')`)
    await start(50)
    expect(await alarms()).toEqual([])
  })

  it('funktionerna är stängda för klienter', async () => {
    expect(await rows(`select p.proname from pg_proc p where p.proname in ('gridex_switch_t24_candidates_v1','gridex_switch_t24_record_v1','gridex_ops_alarm_mail_queue_v1') and (p.proconfig is null
      or has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE') or not has_function_privilege('service_role', p.oid, 'EXECUTE'))`)).toEqual([])
  })
})

describe('körningen', () => {
  it('byten vars tid löper går före, och de andra öppna prövas glesare', async () => {
    await start(60); await receipt(60) // passerar
    await start(61); await receipt(61); await mail(61, await z04(61, '2027-01-12T12:00:00+01:00'), '2027-01-12T12:05:00+01:00') // väntar på registrering
    await watch('2027-01-13T10:00:00+01:00')
    await start(62, { sentAt: '2027-01-13T09:50:00+01:00' }); await receipt(62, '2027-01-13T09:51:00+01:00')
    expect(await watch('2027-01-13T10:05:00+01:00')).toMatchObject({ reviewed: 1 })
    expect(await reviews()).toHaveLength(3)
    await seed(`update ediel_rule_reviews set last_reviewed_at = now() - interval '61 minutes'`)
    expect(await watch('2027-01-13T10:10:00+01:00', 1)).toMatchObject({ reviewed: 1, alarms: 0 })
    expect(await watch('2027-01-13T10:10:00+01:00')).toMatchObject({ reviewed: 2, alarms: 1 })
    await later()
    expect(await watch('2027-01-13T10:15:00+01:00')).toMatchObject({ reviewed: 3 })
  })

  describe('ett beslutat ärende', () => {
    const decide = () => seed(`update ediel_rule_reviews set status = 'resolved', resolved_at = now(), resolved_by = '${HANDLER}', resolution = 'Klart.', last_reviewed_at = now() - interval '3 days'`)
    const saved = () => rows(`select to_jsonb(r) as row, (select count(*)::int from ediel_rule_review_events e where e.review_id = r.id) as events from ediel_rule_reviews r where rule_id = 'T24'`)

    it.each([
      ['hotat', '2027-01-13T09:00:00+01:00'], ['passerat', '2027-01-13T10:00:00+01:00'], ['utan start', '2027-01-13T09:00:00+01:00'],
    ])('%s: ligger kvar oförändrat efter nya körningar, även när utfallet skulle bli ett annat', async (name, decidedAt) => {
      await start(63); if (name !== 'utan start') await receipt(63)
      await watch(decidedAt); await decide()
      const before = await saved()
      expect(before).toMatchObject([{ row: { status: 'resolved' } }])
      for (const at of ['2027-01-14T10:00:00+01:00', '2027-02-14T10:00:00+01:00']) expect(await watch(at)).toMatchObject({ reviewed: 0, changed: 0 })
      await mail(63, await z04(63, '2027-01-14T11:00:00+01:00'), '2027-01-14T11:01:00+01:00')
      await watchZ03lDeadlines({ checkedAt: '2027-02-15T10:00:00+01:00' })
      expect(await saved()).toEqual(before)
      expect(await alarms()).toEqual([])
    })

    it('ligger kvar också när beslutet fattas medan bevakningen kör', async () => {
      await start(67); await receipt(67); await watch('2027-01-13T08:30:00+01:00')
      let before: unknown
      io.beforeRpc = async name => { if (name === 'gridex_switch_t24_record_v1') { io.beforeRpc = null; await decide(); before = await saved() } }
      expect(await watch('2027-01-13T10:00:00+01:00')).toMatchObject({ reviewed: 1, changed: 0 })
      expect(before).toMatchObject([{ row: { status: 'resolved', outcome: { result: 'switch_24h_threatened' } } }])
      expect(await saved()).toEqual(before)
    })

    it('öppnas bara av en registrering som ger ett nytt utfall som kräver åtgärd', async () => {
      await start(68); await receipt(68); await mail(68, await z04(68, '2027-01-12T12:00:00+01:00'), '2027-01-12T12:05:00+01:00')
      await watch('2027-01-13T09:20:00+01:00'); await decide()
      const before = await saved()
      await register(68, { 14: NETWORK[14] })
      await reviewSwitchT24(A, switchId(68), HANDLER, '2027-01-15T09:00:00+01:00')
      expect(await saved()).toEqual(before)
      await register(68, { 19: '2027-01-13T12:00:00+01:00' })
      await reviewSwitchT24(A, switchId(68), HANDLER, '2027-01-15T09:00:00+01:00')
      expect(await review(68)).toMatchObject({ status: 'late', outcome: { result: 'switch_24h_late', alarm: { step: 19 } } })
      expect((await rows<{ event_type: string }>('select event_type from ediel_rule_review_events order by created_at')).map(row => row.event_type)).toEqual(['created', 'reopened'])
      await decide()
      const again = await saved()
      await register(68, { 17: NETWORK[17] })
      await reviewSwitchT24(A, switchId(68), HANDLER, '2027-01-15T10:00:00+01:00')
      expect(await saved()).toEqual(again)
    })
  })

  it('ett fel på ett byte stoppar inte de andra, och T24 och T25 stoppar inte varandra', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await start(64); await receipt(64); await start(65); await receipt(65)
    io.breakRpc = (name, args) => name === 'gridex_z03l_reception_v1' && args.p_request_id === requestId(64)
    expect(await watch('2027-01-13T10:00:00+01:00')).toEqual({ reviewed: 1, changed: 1, alarms: 1, failed: 1 })
    const rules = async () => (await rows<{ rule_id: string }>(`select distinct rule_id from ediel_rule_reviews order by rule_id`)).map(row => row.rule_id)
    await seed('delete from ediel_rule_review_events; delete from ediel_rule_reviews')
    io.breakRpc = name => name === 'gridex_switch_t24_candidates_v1'
    await watchZ03lDeadlines({ checkedAt: '2027-01-13T10:00:00+01:00' })
    expect(await rules()).toEqual(['KQ7', 'T05', 'T25'])
    await seed('delete from ediel_rule_review_events; delete from ediel_rule_reviews')
    io.breakRpc = name => name === 'gridex_z03l_deadline_candidates_v1'
    await expect(watchZ03lDeadlines({ checkedAt: '2027-01-13T10:00:00+01:00' })).rejects.toBeTruthy()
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
    expect(Object.keys(SWITCH_T24_REVIEW_RESULTS)).toHaveLength(13)
    for (const text of Object.values(SWITCH_T24_REVIEW_RESULTS)) expect(text).toMatch(/^[A-ZÅÄÖ0-9].*\.$/)
  })
})
