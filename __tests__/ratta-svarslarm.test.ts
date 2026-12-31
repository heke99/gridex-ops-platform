// Ägarbeslut 2026-12-31: mejl när ett mottaget meddelande måste besvaras av en person inom 30 minuter.
// Den riktiga larmcronen och utkorgen körs mot hela schemat. Bara leverantören är utbytt: inget mejl lämnar provet.
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

type Mail = { to: string; subject: string; html: string; text?: string }
const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'larm@plattform.test'
  process.env.NEXT_PUBLIC_APP_URL = 'https://ops.test'
  process.env.CRON_SECRET = 'secret'
  return { db: null as unknown as PGlite, send: vi.fn() }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/email/providers', () => ({ EmailProviderBeforeRequestError: class extends Error {}, getEmailProvider: () => ({ sendEmail: io.send }) }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: async () => ({ deferred: 0 }) }))
vi.mock('@/app/admin/platform/go-live/answer-alarm-actions', () => ({ saveAnswerAlarmRecipientAction: async () => {} }))

import { renderAnswerAlarm, type AnswerAlarm } from '@/lib/ediel/operations/answerAlarmText'
import { GET as alarmCron } from '@/app/api/cron/ediel/alarm-mail/route'
import AnswerAlarmNote from '@/app/admin/operations/tasks/AnswerAlarmNote'
import { AnswerAlarmRecipient } from '@/components/admin/go-live/AnswerAlarmRecipient'
import { readAnswerAlarmStatus, type AnswerAlarmRecipientView } from '@/lib/ediel/operations/answerAlarm'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), PLATFORM = id(3)
const OWNER_A = id(11), OWNER_A2 = id(12), HANDLER_A = id(13), OWNER_B = id(14), HANDLER_B = id(15), CONTACT_A = id(16), ADMIN = id(17), OUTSIDER = id(18)
const people: [string, string, string, string, string?][] = [[OWNER_A, 'agare-a@a.test', 'Ägare A', A, 'owner'], [OWNER_A2, 'agare-a2@a.test', 'Ägare A två', A, 'owner'],
  [HANDLER_A, 'svarar-a@a.test', 'Svarar A', A, 'operations'], [CONTACT_A, 'drift-a@a.test', 'Drift A', A, 'operations'], [OWNER_B, 'agare-b@b.test', 'Ägare B', B, 'owner'], [HANDLER_B, 'svarar-b@b.test', 'Svarar B', B, 'operations']]
const SECRET = ['Anna Hemlig', '19800101-1234', '735999000000000001', 'REF-HEMLIG', 'PRODAT', 'Z04', 'APERAK', 'CONTRL', 'UTILTS']
const rows = async <T,>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const tick = async () => (await alarmCron(new NextRequest('https://ops.test/api/cron/ediel/alarm-mail', { headers: { authorization: 'Bearer secret' } }))).json() as Promise<{ ok: boolean; result: Record<string, number> }>
const mails = () => io.send.mock.calls.map(([mail]) => mail as Mail)
const to = () => mails().map(mail => mail.to).sort()
const choose = (company: string, person: string) => seed(`insert into gridex_answer_alarms.recipients(company_id,user_id) values('${company}','${person}')`)
/** Flyttar allt bakåt i tiden, som om minuterna hade gått. */
const pass = (minutes: number) => seed(`update ediel_messages set message_received_at=message_received_at-interval '${minutes} minutes';
  update customer_operation_tasks set created_at=created_at-interval '${minutes} minutes',due_at=due_at-interval '${minutes} minutes';
  update ops_alarm_mails set created_at=created_at-interval '${minutes} minutes'; update tenant_email_outbox set sent_at=sent_at-interval '${minutes} minutes',created_at=created_at-interval '${minutes} minutes',next_attempt_at=next_attempt_at-interval '${minutes} minutes'`)

type Message = { company?: string; environment?: string; code?: string; profile?: string; family?: string }
/** Ett mottaget meddelande för en minut sedan, med kunduppgifter i originalet. */
const message = (n: number, own: Message = {}) => seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,external_reference,rule_profile_key,message_received_at,created_at)
  values('${id(n)}','${own.company ?? A}','${own.environment ?? 'production'}','inbound','edifact','${own.family ?? 'PRODAT'}','${own.code ?? 'Z04'}','received','${SECRET.slice(0, 4).join(' ')}','REF-HEMLIG','${own.profile ?? 'PRODAT:Z04:L:26.A:r3'}',now()-interval '1 minute',now()-interval '1 minute')`)
const task = (n: number, own: { type?: string; company?: string; minutes?: number; metadata?: Record<string, unknown>; task?: number; assigned?: string } = {}) => {
  const type = own.type ?? 'ediel_answer_review', notice = type === 'ediel_supply_reception' || type === 'last_resort_notice'
  const metadata = { createdBy: type === 'last_resort_notice' ? 'last_resort_supply' : type, ...(notice ? { lastResortMessageId: id(n), lastResortTaskKey: `notice:${id(n)}` } : { edielMessageId: id(n) }),
    ...(type === 'ediel_response_risk' ? { source: 'ediel_ack_deadline', answer: 'APERAK', environment: 'production', eventKey: `${id(n)}:APERAK` } : {}), ...own.metadata }
  return seed(`insert into customer_operation_tasks(id,company_id,task_type,status,priority,title,description,due_at,created_at,metadata,assigned_to)
    values('${id(own.task ?? n + 1000)}','${own.company ?? A}','${type}','open','critical','Svara på PRODAT Z04','${SECRET.join(' ')}',(select message_received_at from ediel_messages where id='${id(n)}')+interval '${own.minutes ?? 30} minutes',now()-interval '1 minute','${JSON.stringify(metadata)}',${own.assigned ? `'${own.assigned}'` : 'null'})`)
}
const reviewCase = (n: number, company = A, switchId: string | null = null) => seed(`insert into ediel_inbound_cases(company_id,ediel_message_id,status,message_family,message_code,created_at,switch_request_id)
  values('${company}','${id(n)}','pending_review','PRODAT','Z04',now()-interval '1 minute',${switchId ? `'${switchId}'` : 'null'})`)
const close = (n: number) => seed(`update customer_operation_tasks set status='done' where id='${id(n + 1000)}'`)
const status = async (n: number, company = A) => (await readAnswerAlarmStatus([{ id: id(n + 1000), company_id: company, task_type: 'ediel_answer_review', status: 'open' }]))!.get(id(n + 1000))
const note = async (n: number, company = A) => renderToStaticMarkup(React.createElement(AnswerAlarmNote, { status: await status(n, company) }))
const as = async <T,>(user: string, work: () => Promise<T>): Promise<T> => {
  await io.db.exec('begin')
  try {
    await io.db.query(`select set_config('request.jwt.claims',$1,true)`, [JSON.stringify({ sub: user, role: 'authenticated', session_id: id(9000), aal: 'aal2' })])
    await io.db.exec('set local role authenticated')
    const result = await work()
    await io.db.exec('commit')
    return result
  } catch (error) { await io.db.exec('rollback'); throw error }
}
const view = (user: string, company: string) => as(user, async () => (await rows<{ v: AnswerAlarmRecipientView }>('select gridex_answer_alarm_recipient_view_v1($1) v', [company]))[0].v)
const save = (user: string, company: string, person: string | null) => as(user, async () => (await rows<{ v: string }>('select gridex_save_answer_alarm_recipient_v1($1,$2) v', [company, person]))[0].v)

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await applyForwardMigration(io.db, '20270120680530_answer_alarm_mail')
  await io.db.exec(`insert into gridex_correction_process.epochs(table_name) values('customer_operation_tasks'),('supplier_switch_requests') on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  await seed(`${[...people, [ADMIN, 'admin@plattform.test', 'Admin'], [OUTSIDER, 'utan@plattform.test', 'Utan bolag']].map(([user, email, name]) => `insert into auth.users(id,email,email_confirmed_at) values('${user}','${email}',now()); insert into user_profiles(id,email,full_name,user_status) values('${user}','${email}','${name}','active')`).join(';')};
    insert into companies(id,name,status,operations_contact) values('${A}','Bolag A','active','{"email":"drift-a@a.test"}'),('${B}','Bolag B','active','{}'),('${PLATFORM}','Plattformsbolaget','active','{}');
    insert into company_capabilities(company_id,capability_code,enabled,readiness_status) select c,'email_outbound',true,'ready' from unnest(array['${A}','${B}','${PLATFORM}']::uuid[]) c;
    insert into permissions(key,name,is_active) values('communication.write','communication.write',true) on conflict do nothing;
    insert into admin_users(user_id,role,is_active) values('${ADMIN}','super_admin',true);
    insert into auth.sessions(id,user_id) values('${id(9000)}','${ADMIN}')`)
  for (const [user, , , company, role] of people) {
    await seed(`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key) values('${company}','${user}','${role}','active',true,now(),'${role === 'owner' ? 'company_admin' : role}')`)
  }
  for (const [user, company] of [[HANDLER_A, A], [HANDLER_B, B]]) await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select '${user}','${company}',id,key,'allow','active',true from permissions where key='communication.write'`)
}, 300_000)
afterAll(() => io.db?.close())
beforeEach(async () => {
  io.send.mockReset().mockResolvedValue({ status: 'sent', providerMessageId: 'fake' })
  await seed(`delete from ops_alarm_mails; delete from tenant_email_outbox; delete from customer_operation_tasks; delete from ediel_inbound_cases; delete from ediel_messages; delete from supplier_switch_requests;
    delete from gridex_answer_alarms.recipients; delete from ops_alarm_mail_settings; delete from audit_logs;
    insert into ops_alarm_mail_settings(recipient_email,sending_company_id,updated_by) values('larm@plattform.test','${PLATFORM}','${ADMIN}');
    update companies set operations_contact='{"email":"drift-a@a.test"}' where id='${A}';
    update company_memberships set status='active',is_active=true`)
}, 60_000)

describe('bekräftelse på byte eller inflyttning utan matchande byte', () => {
  it('går till alla ägare i rätt bolag, aldrig till det andra bolagets, även när en annan person är vald', async () => {
    await choose(A, HANDLER_A); await choose(B, HANDLER_B)
    await message(100); await task(100); await reviewCase(100)
    await message(101, { company: B }); await task(101, { company: B }); await reviewCase(101, B)
    await tick()
    expect(to()).toEqual(['agare-a2@a.test', 'agare-a@a.test', 'agare-b@b.test'])
    const toB = mails().filter(mail => mail.to === 'agare-b@b.test')
    expect(toB).toHaveLength(1)
    expect(toB[0].text).toContain('Bolag B'); expect(toB[0].text).not.toContain('Bolag A')
    expect(toB[0].text).toContain(`https://ops.test/admin/operations/tasks?taskId=${id(1101)}`)
    for (const mail of mails().filter(own => own.to.endsWith('@a.test'))) { expect(mail.text).toContain(id(1100)); expect(mail.text).not.toContain(id(1101)) }
    expect(await rows('select distinct x.company_id a,o.company_id b from ops_alarm_mails x join tenant_email_outbox o on o.id=x.outbox_id where x.company_id<>o.company_id')).toEqual([])
  }, 60_000)

  it('varje bekräftelse ger ett eget mejl', async () => {
    await seed(`update company_memberships set status='disabled',is_active=false where user_id='${OWNER_A2}'`)
    for (const n of [100, 101, 102]) { await message(n); await task(n) }
    await tick()
    expect(to()).toEqual(Array(3).fill('agare-a@a.test'))
    expect(new Set(mails().map(mail => mail.text)).size).toBe(3)
  }, 60_000)

  it('går till ägaren även när inget svar väntar, med länk till meddelandet', async () => {
    await message(100); await reviewCase(100)
    await tick(); await tick()
    expect(to()).toEqual(['agare-a2@a.test', 'agare-a@a.test'])
    expect(mails()[0].text).toContain(`https://ops.test/admin/messages/${id(100)}`)
    expect(mails()[0].text).toContain('Inget svar väntar just nu')
    await pass(21); await tick()
    expect(mails()).toHaveLength(2)
  }, 60_000)

  it('utan aktiv ägare går bekräftelsen till driften även när någon är vald', async () => {
    await seed(`update company_memberships set status='disabled',is_active=false where membership_role='owner' and company_id='${A}'`)
    await choose(A, HANDLER_A); await message(100); await task(100)
    await tick()
    expect(to()).toEqual(['drift-a@a.test'])
    expect(await status(100)).toEqual({ taskId: id(1100), mail: 'sent', ownerMissing: true, mayAnswer: ['Svarar A'] })
    expect(await note(100)).toContain('Bolaget har ingen aktiv ägare med inloggning')
    const panel = renderToStaticMarkup(React.createElement(AnswerAlarmRecipient, { companyId: A, view: await view(ADMIN, A) }))
    expect(panel).toContain('Bolaget har ingen aktiv ägare med inloggning'); expect(panel).toContain('går bekräftelserna till bolagets driftkontakt')
  }, 60_000)

  it('utan både ägare och vald person används driftkontakten som för andra larm', async () => {
    await seed(`update company_memberships set status='disabled',is_active=false where membership_role='owner'`)
    await message(100); await task(100); await message(101, { company: B }); await task(101, { company: B })
    await tick()
    expect(to()).toEqual(['drift-a@a.test', 'larm@plattform.test'])
  }, 60_000)

  it('ett matchat byte räknas som övrigt meddelande', async () => {
    await choose(A, HANDLER_A); await message(100); await task(100); await reviewCase(100, A, id(300)); await message(101); await task(101); await reviewCase(101)
    await seed(`insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,request_type,status,inbound_z04_message_id) values('${id(301)}','${A}','${id(400)}','${id(401)}','${id(402)}','Bolag A','switch','accepted','${id(101)}')`)
    await tick()
    expect(to()).toEqual(['svarar-a@a.test', 'svarar-a@a.test'])
  }, 60_000)
})

describe('övriga meddelanden', () => {
  it('går till den valda personen, annars till ägarna', async () => {
    await choose(A, HANDLER_A)
    await message(100, { code: 'Z05', profile: 'PRODAT:Z05:L:26.A:r3' }); await task(100)
    await message(101, { company: B, code: 'Z05', profile: 'PRODAT:Z05:L:26.A:r3' }); await task(101, { company: B })
    await tick()
    expect(to()).toEqual(['agare-b@b.test', 'svarar-a@a.test'])
  }, 60_000)

  it('en vald person som inte längre får svara ersätts av ägarna', async () => {
    await choose(A, CONTACT_A); await message(100, { code: 'Z05' }); await task(100)
    await tick()
    expect(to()).toEqual(['agare-a2@a.test', 'agare-a@a.test'])
    expect((await view(ADMIN, A)).chosenUnavailable).toBe(true)
  }, 60_000)

  it.each([['ediel_supply_reception', 'PRODAT:Z04:A:26.A:r3'], ['last_resort_notice', 'PRODAT:Z04:D:26.A:r3']])('%s med kort svarstid ger samma larm och inget dubbelt', async (type, profile) => {
    await choose(A, HANDLER_A); await message(100, { profile }); await task(100, { type, assigned: CONTACT_A })
    await tick(); await tick()
    expect(to()).toEqual(['svarar-a@a.test'])
    expect(mails()[0].subject).toBe('Ett meddelande måste besvaras')
  }, 60_000)

  it('hotad svarstid för ett meddelande som redan har larmat ger inget extra mejl', async () => {
    await choose(A, HANDLER_A); await message(100, { code: 'Z05' }); await task(100)
    await tick()
    await task(100, { type: 'ediel_response_risk', task: 1500 }); await tick()
    expect(to()).toEqual(['svarar-a@a.test'])
    await message(101, { family: 'UTILTS', code: 'E66' }); await task(101, { type: 'ediel_response_risk' }); await tick(); await tick()
    expect(to()).toEqual(['svarar-a@a.test', 'svarar-a@a.test'])
  }, 60_000)

  it('lång svarstid följer gamla vägen, kort svarstid utan vald person eller ägare går till driften', async () => {
    await choose(A, HANDLER_A)
    await message(100, { profile: 'PRODAT:Z04:A:26.A:r3' }); await task(100, { type: 'last_resort_notice', minutes: 600 })
    await tick()
    expect(to()).toEqual(['drift-a@a.test']); expect(mails()[0].subject).toBe('Larm i Gridex OPS: åtgärd behövs')
    io.send.mockClear()
    await seed(`update company_memberships set status='disabled',is_active=false where company_id='${B}'`)
    await message(101, { company: B, family: 'UTILTS', code: 'E66' }); await task(101, { company: B, type: 'ediel_response_risk' })
    await tick(); await tick()
    expect(to()).toEqual(['larm@plattform.test']); expect(mails()[0].text).toContain('En person måste svara senast')
    expect(mails()[0].text).not.toContain('APERAK')
  }, 60_000)
})

describe('tid, stopp och omförsök', () => {
  it('skickar ett mejl och en påminnelse, även vid samtidiga körningar', async () => {
    await choose(A, HANDLER_A); await message(100, { code: 'Z05' }); await task(100)
    await Promise.all([tick(), tick()]); await tick()
    expect(mails()).toHaveLength(1)
    await pass(18); await tick()
    expect(mails()).toHaveLength(1)
    await pass(2); await Promise.all([tick(), tick()]); await tick()
    expect(mails().map(mail => mail.subject)).toEqual(['Ett meddelande måste besvaras', 'Påminnelse: ett meddelande måste besvaras'])
    await pass(5); await tick(); await pass(10); await tick()
    expect(mails()).toHaveLength(2)
  }, 60_000)

  it('skickar inget när uppgiften är stängd, varken först, mellan kö och utskick eller som påminnelse', async () => {
    await choose(A, HANDLER_A); await message(100, { code: 'Z05' }); await task(100); await close(100)
    await tick()
    expect(mails()).toEqual([])
    await message(101, { code: 'Z05' }); await task(101); await tick()
    expect(mails()).toHaveLength(1)
    await close(101); await pass(21); await tick()
    expect(mails()).toHaveLength(1)
  }, 60_000)

  it('väntar de första sekunderna, då ett svar som går av sig självt stänger uppgiften', async () => {
    await choose(A, HANDLER_A); await message(100, { code: 'Z05' }); await task(100)
    await seed(`update customer_operation_tasks set created_at=now()-interval '10 seconds'`)
    await tick()
    expect(mails()).toEqual([])
    expect(await status(100)).toMatchObject({ mail: 'waiting' })
  }, 60_000)

  it('mejlar aldrig för test', async () => {
    await choose(A, HANDLER_A)
    await message(100, { environment: 'test' }); await task(100); await reviewCase(100)
    await message(101, { environment: 'test', code: 'Z05' }); await task(101)
    await tick(); await pass(21); await tick()
    expect(mails()).toEqual([])
  }, 60_000)

  it('försöker igen efter fel, visar felet på uppgiften och skickar bara en gång', async () => {
    await choose(A, HANDLER_A); await message(100, { code: 'Z05' }); await task(100)
    io.send.mockRejectedValue(new Error('tillfälligt fel'))
    await tick()
    expect(await status(100)).toMatchObject({ mail: 'failed' })
    expect(await note(100)).toContain('gick inte iväg som det ska')
    expect((await view(ADMIN, A)).notSent).toBe(1); expect((await view(ADMIN, B)).notSent).toBe(0)
    io.send.mockClear().mockResolvedValue({ status: 'sent', providerMessageId: 'fake' })
    await pass(6); await tick(); await tick()
    expect(to()).toEqual(['svarar-a@a.test'])
    expect(await status(100)).toMatchObject({ mail: 'sent' })
  }, 60_000)

  it('den som svarar sent får rätt text och ingen påminnelse', async () => {
    await choose(A, HANDLER_A); await message(100, { code: 'Z05' }); await task(100); await pass(35)
    await tick(); await tick()
    expect(mails()).toHaveLength(1); expect(mails()[0].text).toContain('Svaret skulle ha skickats senast')
  }, 60_000)
})

it('mejlet säger vad som hänt och klockslaget i svensk tid, utan kunduppgifter, referenser eller koder', async () => {
  await message(100); await task(100); await choose(B, HANDLER_B); await message(101, { company: B, code: 'Z05' }); await task(101, { company: B })
  await seed(`update customer_operation_tasks set due_at=date_trunc('minute',due_at)`)
  await tick()
  const [{ due }] = await rows<{ due: string }>(`select to_char(due_at at time zone 'Europe/Stockholm','YYYY-MM-DD HH24:MI') due from customer_operation_tasks where id='${id(1100)}'`)
  expect(mails()).toHaveLength(3)
  expect(mails().find(mail => mail.to === 'agare-a@a.test')!.text).toContain(`En person måste svara senast ${due} svensk tid.`)
  const saved = JSON.stringify([mails(), await rows('select * from tenant_email_outbox'), await rows('select * from ops_alarm_mails')])
  for (const secret of SECRET) expect(saved).not.toContain(secret)
}, 60_000)

describe('valet på go-live-sidan', () => {
  it('visar bara personer med rätt att svara i bolaget och varnar när ingen är vald', async () => {
    const own = await view(ADMIN, A)
    expect(own.candidates.map(person => person.userId).sort()).toEqual([OWNER_A, OWNER_A2, HANDLER_A].sort()); expect(own.currentUserId).toBeNull(); expect(own.owners).toEqual(['Ägare A', 'Ägare A två'])
    expect(renderToStaticMarkup(React.createElement(AnswerAlarmRecipient, { companyId: A, view: own }))).toContain('Ingen är vald. Alla mejl går till bolagets ägare.')
    expect((await view(ADMIN, B)).candidates.map(person => person.userId).sort()).toEqual([OWNER_B, HANDLER_B].sort())
  }, 60_000)

  it('sparar, ändrar tillbaka och loggar bara person-id', async () => {
    expect(await save(ADMIN, A, HANDLER_A)).toBe('saved'); expect(await save(ADMIN, A, HANDLER_A)).toBe('unchanged')
    expect((await view(ADMIN, A)).currentUserId).toBe(HANDLER_A); expect((await view(ADMIN, B)).currentUserId).toBeNull()
    expect(await save(ADMIN, A, null)).toBe('saved')
    const log = await rows(`select company_id,new_values from audit_logs where action='answer_alarm_recipient_saved' order by created_at`)
    expect(log).toEqual([{ company_id: A, new_values: { userId: HANDLER_A } }, { company_id: A, new_values: { userId: null } }])
  }, 60_000)

  it('nekar person från annat bolag, person utan rätt att svara, och den som inte är superadmin', async () => {
    for (const person of [HANDLER_B, CONTACT_A, OUTSIDER, id(77)]) await expect(save(ADMIN, A, person)).rejects.toThrow('answer_alarm_person_not_available')
    for (const user of [OWNER_A, OWNER_B]) {
      await expect(save(user, A, HANDLER_A)).rejects.toThrow('superadmin_required'); await expect(view(user, A)).rejects.toThrow('superadmin_required')
    }
    await expect(as(OWNER_A, () => rows('select gridex_answer_alarm_task_status_v1($1,$2)', [A, [id(1100)]]))).rejects.toThrow('permission denied')
    expect(await rows('select * from gridex_answer_alarms.recipients')).toEqual([])
  }, 60_000)

  it('uppgiftens läge läses bara med rätt bolag', async () => {
    await message(100); await task(100)
    expect(await status(100, B)).toBeUndefined(); expect(await status(100, A)).toMatchObject({ mayAnswer: expect.arrayContaining(['Svarar A', 'Ägare A', 'Ägare A två']), ownerMissing: false }); expect((await status(100, A))!.mayAnswer).toHaveLength(3)
  }, 60_000)
})

describe('samma mottagare och aktuellt svarskrav ända fram till leverans', () => {
  const removeOwners = () => seed(`update company_memberships set status='disabled',is_active=false where membership_role='owner' and company_id='${A}'`)
  const queueOnly = async () => {
    const alarms = await rows<AnswerAlarm & { event_key: string; recipient_email: string }>('select * from gridex_ops_alarm_mail_queue_v1()')
    expect(alarms).toHaveLength(1)
    const alarm = alarms[0]
    const mail = renderAnswerAlarm(alarm)
    expect(await rows('select gridex_queue_ops_alarm_mail_v1($1,$2,$3,$4,$5,$6,$7) as outcome',
      [A, alarm.recipient_email, [alarm.event_key], 'prov@plattform.test', mail.subject, mail.html, mail.text])).toEqual([{ outcome: 'queued' }])
    expect(mails()).toHaveLength(0)
  }

  it('skickar ett obligatoriskt driftlarm när en svarsrisk och en öppen granskning gäller samma meddelande', async () => {
    await removeOwners(); await message(100); await task(100, { type: 'ediel_response_risk' }); await reviewCase(100)
    await tick(); await tick()
    expect(to()).toEqual(['drift-a@a.test'])
    expect(mails()[0].text).toContain('bekräftelse på ett byte')
    expect(mails()[0].text).toContain(id(1100))
  }, 60_000)

  it.each([
    ['failed','agare-b@b.test',1], ['sent','svarar-b@b.test',1], ['sent','agare-b@b.test',0],
  ] as const)('ett äldre uppgiftslarm med utfall %s till %s spärrar bara samma levererade mejl', async (outcome, address, count) => {
    await message(101, { company: B }); await task(101, { company: B, type: 'ediel_response_risk' })
    await seed(`insert into tenant_email_outbox(id,company_id,email_type,to_email,from_email,subject,html_body,status,sent_at)
       values('${id(500)}','${B}','ops.alarm','${address}','prov@plattform.test','Prov','<p>Prov</p>','${outcome}',${outcome === 'sent' ? 'now()' : 'null'});
       insert into ops_alarm_mails(event_key,kind,company_id,outbox_id) values('task:${id(1101)}','response_aperak','${B}','${id(500)}')`)
    await tick(); await tick()
    expect(to()).toEqual(Array(count).fill('agare-b@b.test'))
  }, 60_000)

  it('skickar inte en påminnelse för ett första mejl som låg i kön när påminnelsefönstret började', async () => {
    await message(100, { code: 'Z05' }); await task(100); await choose(A, HANDLER_A)
    await queueOnly(); await pass(21); await tick(); await tick()
    expect(to()).toEqual(['svarar-a@a.test'])
    expect(mails()[0].subject).toBe('Ett meddelande måste besvaras')
  }, 60_000)

  it('en ny driftadress får sitt första mejl i stället för en påminnelse till fel person', async () => {
    await removeOwners(); await message(100); await task(100); await tick()
    expect(to()).toEqual(['drift-a@a.test'])
    await seed(`update companies set operations_contact='{}' where id='${A}'`)
    await pass(21); await tick(); await tick()
    expect(to()).toEqual(['drift-a@a.test','larm@plattform.test'])
    expect(mails()[1].subject).toBe('Ett meddelande måste besvaras')
  }, 60_000)

  it('avbryter ett redan köat svarslarm om uppgiften är klar', async () => {
    await message(100, { code: 'Z05' }); await task(100); await choose(A, HANDLER_A)
    await queueOnly(); await close(100); await tick(); await tick()
    expect(mails()).toEqual([])
    expect(await rows('select status from tenant_email_outbox')).toEqual([{ status: 'cancelled' }])
  }, 60_000)

  it('byter till aktuell länk och tar bort svarskravet när bara granskningen återstår', async () => {
    await removeOwners(); await message(100); await task(100); await reviewCase(100)
    await queueOnly(); await close(100); await tick(); await tick()
    expect(to()).toEqual(['drift-a@a.test'])
    expect(mails()[0].text).toContain('Inget svar väntar just nu')
    for (const body of [mails()[0].text, mails()[0].html]) {
      expect(body).toContain('/admin/messages/' + id(100))
      expect(body).not.toContain(id(1100))
    }
  }, 60_000)

  it.each([true, false])('obligatoriskt larm efter två dygns stopp, köat före stoppet %s', async queued => {
    await removeOwners(); await message(100); await task(100)
    if (queued) await queueOnly()
    await pass(48 * 60); await tick(); await tick()
    expect(to()).toEqual(['drift-a@a.test'])
    expect(mails()[0].text).toContain('Svaret skulle ha skickats senast')
    expect(mails()[0].text).not.toContain('påminnelse')
  }, 60_000)

  it('förnyar texten även när ett kortare köstopp passerat svarstiden', async () => {
    await removeOwners(); await message(100); await task(100)
    await queueOnly(); await pass(40); await tick()
    expect(to()).toEqual(['drift-a@a.test'])
    expect(mails()[0].text).toContain('Svaret skulle ha skickats senast')
  }, 60_000)
})
