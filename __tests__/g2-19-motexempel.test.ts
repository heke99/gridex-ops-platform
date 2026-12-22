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

const post = async (n: number, step: number, at: string) => recordSwitchT24StepAction(Object.entries({ company_id: A, switch_request_id: switchId(n), step: String(step), occurred_at: at,
  reference: `svar-${step}`, source: 'Nätföretagets besked' }).reduce((form, [key, item]) => { form.set(key, item); return form }, new FormData()))

describe('motexempel granskare 2', () => {
  it('G1 kvittens utan läsbar tid kommer 3 h senare: mer än 24 h från begäran blir ändå inom', async () => {
    await start(1); await receipt(1, '2027-01-12T12:14:30+01:00'); await mail(1, await z04(1, '2027-01-12T13:00:00+01:00'), '2027-01-12T13:05:00+01:00')
    await register(1, { 14: '2027-01-12T12:30:00+01:00', 17: '2027-01-12T14:00:00+01:00', 18: '2027-01-12T15:00:00+01:00', 19: '2027-01-13T11:30:00+01:00' })
    await watch('2027-01-13T12:00:00+01:00')
    expect((await review(1)).outcome.result).not.toBe('switch_24h_within')
  })
  it('G2 ingen kvittens alls och 24 h passerar: någon larmas', async () => {
    await start(2); await watch('2027-01-13T10:00:00+01:00')
    expect(await alarms()).toHaveLength(1)
  })
  it('G3 registrerad verklig mottagningstid före kvittensens ankomst är ingen avvikelse', async () => {
    await start(3); await receipt(3, '2027-01-12T09:20:00.123456+01:00'); await mail(3, await z04(3, '2027-01-12T12:00:00.5+01:00'), '2027-01-12T12:05:00+01:00')
    await register(3, { ...NETWORK, 13: '2027-01-12T09:15:00+01:00' })
    await watch('2027-01-12T17:00:00+01:00')
    expect((await review(3)).outcome.result).toBe('switch_24h_within')
  })
  it('G4 samma sekund utan decimaler är ingen avvikelse', async () => {
    await start(4); await receipt(4); await mail(4, await z04(4, '2027-01-12T12:00:00.5+01:00'), '2027-01-12T12:05:00+01:00')
    await register(4, { ...NETWORK, 15: '2027-01-12T12:00:00+01:00' })
    await watch('2027-01-12T17:00:00+01:00')
    expect((await review(4)).outcome.result).toBe('switch_24h_within')
  })
  it.each([['avvisat', { }, 'negative'], ['återkallat', { status: 'cancelled_before_start' }, 'positive'], ['inflyttning', { subtype: 'LK', type: 'move_in' }, 'positive']] as [string, Case, string][])
  ('G5 sidan ber inte om registrering för %s', async (_n, input, outcome) => {
    await start(5, input); await inbound(5, 'APERAK', RECEIVED, { outcome })
    expect(await page(5, '2027-01-14T10:00:00+01:00')).not.toContain('Registrera dem med källa')
  })
  it('G5b sidan ber inte om registrering när allt är klart', async () => {
    await start(5); await receipt(5); await mail(5, await z04(5, '2027-01-12T12:00:00+01:00'), '2027-01-12T12:05:00+01:00'); await register(5, NETWORK)
    const html = await page(5, '2027-01-14T10:00:00+01:00')
    expect(html).toContain('slutfördes inom 24 timmar'); expect(html).not.toContain('Registrera dem med källa')
  })
  it('G6 saknat kundbesked (steg 1.16, vårt eget) hänvisar inte till nätföretaget', async () => {
    await start(6); await receipt(6); await z04(6, '2027-01-12T12:00:00+01:00')
    const html = await page(6, '2027-01-14T10:00:00+01:00')
    expect(html).toContain('Det gäller steg 1.16'); expect(html).not.toContain('Kontrollera bytet med nätföretaget')
  })
  it('G7 en ogiltig tid stoppar inte bevakningen', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-12T20:00:00+01:00') })
    try {
      await start(7)
      await expect(post(7, 13, '2027-01-12T18:00:00+15:00')).rejects.toThrow()
    } finally { vi.useRealTimers() }
    expect(await watch('2027-01-14T10:00:00+01:00')).toMatchObject({ failed: 0 })
  })
  it('G7b sidan går att öppna med en registrerad tid med orimlig zon', async () => {
    await start(7); await register(7, { 13: '2027-01-13T00:20:00+15:00' })
    expect(await page(7, '2027-01-14T10:00:00+01:00')).toContain('Tekniska steg')
  })
  it('G8 ett sent registrerat steg och ett steg som saknas: texten pekar på rätt steg', async () => {
    await start(8); await receipt(8); await register(8, { 14: '2027-01-13T09:30:00+01:00' })
    const html = await page(8, '2027-01-14T10:00:00+01:00')
    expect(html).toMatch(/ett steg har inte setts.*Det gäller steg 1\.15/)
  })
  it('G9 bevakningen står still över hela fönstret: ett larm', async () => {
    await start(9); await receipt(9); await watch('2027-01-12T10:00:00+01:00'); await watch('2027-01-13T12:00:00+01:00'); await tick(); await later(); await watch('2027-01-13T13:00:00+01:00'); await tick()
    expect(sent()).toHaveLength(1)
  })
  it('G10 Z03C: nekad återkallelse, bytet fortsätter, bevakas och larmar en gång', async () => {
    await start(10, { status: 'cancellation_sent' }); await receipt(10)
    await seed(original(10, { sentAt: '2027-01-12T10:00:00+01:00' }, id(777_011), id(777_012), id(777_013)).replace('"transactionSubtype":"L"', '"transactionSubtype":"C"'))
    await receipt(10, '2027-01-12T10:01:00+01:00', { request: id(777_011) })
    await watch('2027-01-12T11:00:00+01:00')
    expect((await reviews()).map(r => r.outcome.result)).toEqual(['switch_24h_withdrawn', 'switch_24h_withdrawn'])
    await seed(`update supplier_switch_requests set status = 'accepted'`)
    await watch('2027-01-13T10:30:00+01:00')
    expect((await review(10)).outcome.result).toBe('switch_24h_passed')
    expect((await reviews()).find(r => r.subject_key === id(777_011))!.outcome.result).toBe('switch_24h_not_applicable')
  })
  it('G11 Z04L kommer samtidigt med ett tidigare negativt svar i samma begäran', async () => {
    await start(11); await inbound(11, 'CONTRL', '2027-01-12T09:14:00+01:00', { outcome: 'negative' }); await receipt(11)
    await watch('2027-01-13T10:00:00+01:00')
    expect((await review(11)).outcome.result).toBe('switch_24h_passed')
  })
  it('G12 250 byten: alla larmas inom rimligt antal körningar', async () => {
    for (let n = 100; n < 350; n++) { await start(n); await receipt(n) }
    for (let i = 0; i < 3; i++) await watch('2027-01-13T08:30:00+01:00')
    expect(await alarms()).toHaveLength(250)
  }, 600_000)
})
