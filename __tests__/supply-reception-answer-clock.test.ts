// R. Kör mottagning, larmkö, utkorg och kvitto med svensk tid. Leverantören är en lokal provfunktion.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { clientA, id, noticeWire } from './helpers/supplyReceptionStack'
import { readSupplyAnswer } from '@/lib/ediel/lastResort/supplyAnswer'
import { recordSupplyReception } from '@/lib/ediel/lastResort/noticeTask'
import { runAlarmMail } from '@/lib/ediel/operations/alarmMail'

const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'larm@example.invalid'
  process.env.NEXT_PUBLIC_APP_URL = 'https://ops.test'
  return { db: null as unknown as PGlite, send: vi.fn() }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/email/providers', () => ({ EmailProviderBeforeRequestError: class extends Error {}, getEmailProvider: () => ({ sendEmail: io.send }) }))
vi.mock('@/lib/email/firstMailGate', () => ({ mailTransportBlocker: async () => 'first_mail_owner_consent_required' }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: async () => ({ deferred: 0 }) }))

const company = clientA.id, owner = clientA.actor, source = id(401), reply = id(402)
const migration = readFileSync('supabase/migrations/20270120680620_keep_answer_task_covered.sql', 'utf8')
const address = 'agare@example.invalid'
const row = async <T>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
async function seed(sql: string, args: unknown[] = []) {
  await io.db.exec('set session_replication_role=replica')
  try { await io.db.query(sql, args) } finally { await io.db.exec('set session_replication_role=origin') }
}

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await io.db.exec(readFileSync('supabase/migrations/20261223700300_ediel_rule_edition_z13s_repeat.sql', 'utf8'))
  await io.db.exec(`insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks') on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
    set session_replication_role=replica;
    insert into auth.users(id,email,email_confirmed_at) values ('${owner}','${address}',now());
    insert into user_profiles(id,email,user_status) values ('${owner}','${address}','active');
    insert into companies(id,name,status,is_active,operations_contact) values ('${company}','Bolag A','active',true,'{"email":"${address}"}');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key)
      values ('${company}','${owner}','owner','active',true,now(),'company_admin');
    insert into company_capabilities(company_id,capability_code,enabled,readiness_status) values ('${company}','email_outbound',true,'ready');
    set session_replication_role=origin;`)
  expect(await row('select extract(epoch from answer_within)::int seconds, extract(epoch from remind_before)::int warning from gridex_answer_alarms.settings_v1()'))
    .toEqual([{ seconds: 1800, warning: 600 }])
}, 300_000)
afterAll(async () => { await io.db?.close() })

beforeEach(async () => {
  io.send.mockReset().mockResolvedValue({ status: 'sent', providerMessageId: 'lokalt-prov' })
  await io.db.exec(`set session_replication_role=replica;
    delete from ops_alarm_mails; delete from tenant_email_outbox; delete from customer_operation_tasks;
    delete from ediel_outbox; delete from ediel_messages;
    set session_replication_role=origin;`)
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => { vi.useRealTimers() })

const times = [
  // Inkommet svenskt klockslag, lokalt svarsklockslag efter 30 verkliga minuter, UTC-offset vid dagens slut.
  ['2026-12-31T23:25:00+01:00', '2026-12-31 23:55', '+01:00'],
  ['2026-12-31T23:45:00+01:00', '2027-01-01 00:15', '+01:00'],
  ['2027-01-01T00:05:00+01:00', '2027-01-01 00:35', '+01:00'],
  ['2027-07-14T23:25:00+02:00', '2027-07-14 23:55', '+02:00'],
  ['2027-07-14T23:45:00+02:00', '2027-07-15 00:15', '+02:00'],
  ['2027-07-15T00:05:00+02:00', '2027-07-15 00:35', '+02:00'],
  ['2027-03-28T00:05:00+01:00', '2027-03-28 00:35', '+02:00'],
  ['2027-03-28T01:45:00+01:00', '2027-03-28 03:15', '+02:00'],
  ['2027-10-31T00:05:00+02:00', '2027-10-31 00:35', '+01:00'],
  ['2027-10-31T02:45:00+02:00', '2027-10-31 02:15', '+01:00'],
  ['2027-10-31T02:45:00+01:00', '2027-10-31 03:15', '+01:00'],
] as const

async function clock(received: string, seconds: number) {
  const instant = new Date(Date.parse(received) + seconds * 1000)
  vi.setSystemTime(instant)
  expect(await row('select now() as instant')).toEqual([{ instant }])
}

async function register(receivedAt: string, expected: 'positive' | 'partial' | 'missing') {
  await clock(receivedAt, 0)
  const document = receivedAt.slice(0, 16).replace(/[-T:]/g, '')
  const rawPayload = noticeWire(clientA, { subtype: 'D', document, start: '202712010000', count: 2 })
  await seed(`insert into ediel_messages(id,company_id,direction,message_family,message_code,rule_profile_key,environment,message_received_at,raw_payload)
    values ($1,$2,'inbound','PRODAT','Z04','PRODAT:Z04:D:26.A:r3','production',$3,$4)`, [source, company, receivedAt, rawPayload])
  if (expected !== 'missing') {
    const accepted = expected === 'positive'
    const wire = accepted ? "UNH+1+APERAK'ERC+100::260'UNT+3+1'" : "UNH+1+APERAK'ERC+100::260'ERC+110::260'UNT+4+1'"
    await seed(`insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,related_message_id,raw_payload,ack_outcome,transaction_reference)
      values ($1,$2,'outbound','APERAK','APERAK','production',$3,$4,$5,$6)`, [reply, company, source, wire, accepted ? 'positive' : 'negative', reply])
    await seed(`insert into ediel_outbox(company_id,ediel_message_id,status,lock_key,environment)
      values ($1,$2,'queued',$3,'production')`, [company, reply, reply])
  }
  const answer = await readSupplyAnswer(company, source)
  expect(answer).toBe(expected)
  if (answer === 'rejected') throw new Error('unexpected rejection')
  const result = await recordSupplyReception({ companyId: company, messageId: source, rawPayload, receivedAt, state: 'ground_missing', answer, refresh: true })
  expect(result?.taskStatus).toBe('created')
  expect(result?.taskId).toBeTruthy()
  return result!.taskId!
}

type Entry = { kind: string; recipient_email: string; company_id: string; due_at: Date; link_path: string }
const queue = () => row<Entry>('select kind, recipient_email, company_id, due_at, link_path from public.gridex_ops_alarm_mail_queue_v1()')
async function deliver(count: number, when: string) {
  expect(await runAlarmMail()).toMatchObject({ queued: 1, changed: 0, withoutRecipient: 0, failed: 0 })
  expect(io.send).toHaveBeenCalledTimes(count)
  const mail = io.send.mock.calls.at(-1)![0]
  expect(mail.to).toBe(address)
  expect(mail.text).toContain(when + ' svensk tid')
  expect(JSON.stringify(mail)).not.toMatch(/Synthetic Customer|199001011234|735123456789|METER-|Z04|APERAK/)
  expect(await queue()).toEqual([])
}

// Prova uppgradering med öppna ärenden och omkörning med samma identitet och rättigheter.
const historical = '2026-12-31T23:45:00+01:00'
const attrs = () => row(`select to_jsonb(p)-'prosrc' attributes from pg_proc p
  where oid='gridex_answer_alarms.covered_v1()'::regprocedure`)
async function upgrade() {
  const before = await attrs()
  await io.db.exec(migration)
  await io.db.exec(migration)
  expect(await attrs()).toEqual(before)
}

it.each([false, true])('gammalt obesvarat meddelande med tidigare svarslarm %s', async sent => {
  const task = await register(historical, 'missing')
  if (sent) {
    await clock(historical, 45)
    await deliver(1, '2027-01-01 00:15')
  }
  await clock(historical, 2 * 86400)
  await upgrade()
  // Uppgiften är kvar i grundkön. Den ska inte bli ett nytt registreringslarm i slutkön.
  expect(await row('select event_key from public.gridex_ops_alarm_mail_queue_base_v1()')).toEqual([{ event_key: 'task:' + task }])
  expect(await queue()).toEqual([])
  expect((await runAlarmMail()).queued).toBe(0)
  expect(io.send).toHaveBeenCalledTimes(sent ? 1 : 0)
  expect(await row('select kind from ops_alarm_mails')).toEqual(sent ? [{ kind: 'answer_first' }] : [])
}, 60_000)

it('byter inte larmtyp vid exakt 24 timmar', async () => {
  await register(historical, 'missing')
  await upgrade()
  await clock(historical, 86400 - 1)
  expect(await queue()).toMatchObject([{ kind: 'answer_first' }])
  await clock(historical, 86400)
  expect(await queue()).toEqual([])
}, 60_000)

it('en separat registrering med godtaget svar syns även efter ett köstopp', async () => {
  await register(historical, 'positive')
  await clock(historical, 2 * 86400)
  await upgrade()
  expect(await queue()).toMatchObject([{ kind: 'ediel_supply_reception' }])
  await deliver(1, '2026-12-31 23:59')
}, 60_000)

it.each([false, true])('omatchat byte kräver ägarlarm även efter två dygn, äldre uppgiftskvitto %s', async sent => {
  await clock(historical, 0)
  await seed(`insert into ediel_messages(id,company_id,direction,message_family,message_code,rule_profile_key,environment,message_received_at)
    values ($1,$2,'inbound','PRODAT','Z04','PRODAT:Z04:L:26.A:r3','production',now())`, [source, company])
  const task = id(403)
  await seed(`insert into customer_operation_tasks(id,company_id,task_type,status,priority,title,due_at,created_at,metadata)
    values ($1,$2,'ediel_response_risk','open','critical','Svara',now()+interval '30 minutes',now(),$3)`,
  [task, company, JSON.stringify({ createdBy: 'ediel_response_risk', source: 'ediel_ack_deadline', answer: 'APERAK',
    environment: 'production', eventKey: source + ':APERAK', edielMessageId: source })])
  if (sent) {
    await clock(historical, 45)
    await seed(`insert into tenant_email_outbox(id,company_id,email_type,to_email,from_email,subject,html_body,status,sent_at)
      values ($1,$2,'ops.alarm',$3,'prov@example.invalid','Prov','<p>Prov</p>','sent',now())`, [id(404), company, address])
    await seed(`insert into ops_alarm_mails(event_key,kind,company_id,outbox_id)
      values ($1,'response_aperak',$2,$3)`, ['task:' + task, company, id(404)])
  }
  await clock(historical, 2 * 86400)
  await upgrade()
  expect(await row('select owner_always from gridex_answer_alarms.open_v1()')).toEqual([{ owner_always: true }])
  if (!sent) {
    expect(await queue()).toMatchObject([{ kind: 'answer_switch_first', recipient_email: address }])
    await deliver(1, '2027-01-01 00:15')
  }
  expect(await queue()).toEqual([])
  expect((await runAlarmMail()).queued).toBe(0)
  expect(io.send).toHaveBeenCalledTimes(sent ? 0 : 1)
}, 60_000)

for (const [received, localDeadline, offset] of times) {
  it.each(['positive', 'partial'] as const)('%s vid ' + received + ' ger endast en registreringsuppgift', async answer => {
    await register(received, answer)
    await io.db.exec(migration)
    await clock(received, 45)
    const day = received.slice(0, 10)
    expect(await queue()).toEqual([{ kind: 'ediel_supply_reception', recipient_email: address, company_id: company,
      due_at: new Date(day + 'T23:59:59.999' + offset), link_path: '/admin/messages/' + source }])
    await deliver(1, day + ' 23:59')
  }, 60_000)

  it('inget svar vid ' + received + ' ger första larmet och en påminnelse före ' + localDeadline, async () => {
    const task = await register(received, 'missing')
    await io.db.exec(migration)
    const entry = { recipient_email: address, company_id: company, due_at: new Date(Date.parse(received) + 1800_000),
      link_path: '/admin/operations/tasks?taskId=' + task }
    await clock(received, 44)
    expect(await queue()).toEqual([])
    await clock(received, 45)
    expect(await queue()).toEqual([{ ...entry, kind: 'answer_first' }])
    await deliver(1, localDeadline)
    await clock(received, 1199)
    expect(await queue()).toEqual([])
    await clock(received, 1200)
    expect(await queue()).toEqual([{ ...entry, kind: 'answer_reminder' }])
    await deliver(2, localDeadline)
    await clock(received, 1800)
    expect(await queue()).toEqual([])
    expect(await row('select kind from ops_alarm_mails order by kind')).toEqual([{ kind: 'answer_first' }, { kind: 'answer_reminder' }])
  }, 60_000)
}
