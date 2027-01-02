// r443: R-ALLM-X-063, PROV.A27, C07
// Ägarbeslut 2026-12-22: larm går också med e-post. Den riktiga cronen och den riktiga utkorgen
// körs mot verklig SQL (hela GEN-schemat i PGlite). Bara leverantören är utbytt: inget mejl lämnar testet.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

type Mail = { to: string; from: string; subject: string; html: string; text?: string; idempotencyKey?: string }
const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'larm@plattform.test'
  process.env.NEXT_PUBLIC_APP_URL = 'https://ops.test'
  process.env.CRON_SECRET = 'secret'
  return { db: null as unknown as PGlite, send: vi.fn(), gate: vi.fn(), actor: '' }
})
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/email/providers', () => ({ EmailProviderBeforeRequestError: class extends Error {}, getEmailProvider: () => ({ sendEmail: io.send }) }))
// Spärren för kundpost har egna prov. Här svarar den nej om inte provet säger annat; larm får aldrig fråga den.
vi.mock('@/lib/email/firstMailGate', () => ({ mailTransportBlocker: io.gate }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: async () => ({ deferred: 0 }) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: io.actor }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) } }))

import { saveAlarmMailSettingsAction } from '@/app/admin/ediel/settings/alarm-mail-actions'
import AlarmMailSettings from '@/app/admin/ediel/settings/AlarmMailSettings'
import { GET as alarmCron } from '@/app/api/cron/ediel/alarm-mail/route'
import { GET as outboxCron } from '@/app/api/internal/email/outbox/process/route'
import { updateInboundEmailProcessingStatus } from '@/lib/inbound-mail/inboundStatusUpdater'
import { processTenantEmailOutbox, sendTenantEmailNow, sendTenantEmailOutboxRow } from '@/lib/email/emailOutbox'
import * as policy from '@/lib/tenant/operationPolicy'
import vercel from '@/vercel.json'
import { nextScheduledTime } from '@/lib/ops/scheduledJobStatus'
import { readAlarmMailStatus } from '@/lib/ediel/operations/alarmMail'
import { applyForwardMigration } from './helpers/forwardMigration'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), OTHER = id(2), PLATFORM = id(3), CONTACT = id(11), HANDLER = id(12), ADMIN = id(13)
const CUSTOMER = 'Anna Hemlig', PERSONAL = '19800101-1234', ADDRESS = 'Skyddsgatan 1', POINT = '735999000000000001'
const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const request = (path: string) => new NextRequest(`https://ops.test${path}`, { headers: { authorization: 'Bearer secret' } })
const tick = async () => (await alarmCron(request('/api/cron/ediel/alarm-mail'))).json() as Promise<{ ok: boolean; result: Record<string, number> }>
const mails = () => io.send.mock.calls.map(([mail]) => mail as Mail)
const outbox = () => rows<{ company_id: string; to_email: string; status: string; attempts: number; blocked_reason: string | null }>(
  `select company_id, to_email, status, attempts, blocked_reason from tenant_email_outbox order by created_at, to_email`)
const age = () => seed(`update tenant_email_outbox set created_at = created_at - interval '6 minutes'`)

// Uppgiften gäller en kund i bolaget (customer_id krävs utanför routebeslutets uppgifter).
const task = (n: number, type = 'ediel_response_risk', company = COMPANY, extra = '') => seed(`insert into customer_operation_tasks(id,company_id,customer_id,task_type,status,priority,title,description,due_at,metadata)
  values ('${id(n)}','${company}','${company === COMPANY ? id(21) : id(22)}','${type}','open','critical','${CUSTOMER} ${PERSONAL}','${ADDRESS} ${POINT}','2026-11-18T10:34:00Z',
  '{"eventKey":"${n}","lastResortTaskKey":"${n}","answer":"APERAK","environment":"production","edielMessageId":"${id(500 + n)}","lastResortCaseId":"${id(600 + n)}","draft":"${CUSTOMER}"}'${extra})`)
const unresolved = (n: number, cause = 'party_unclear') => seed(`insert into ediel_unresolved_items(id,company_id,issue_type,severity,status,environment,reason,raw_payload,extracted_identifiers)
  values ('${id(n)}',null,'ediel_response_risk','critical','open','production','${CUSTOMER}','${POINT}','{"responseRisk":{"eventKey":"${id(n)}","cause":"${cause}","dueAt":"2026-11-18T10:34:00Z"}}')`)

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  for (const file of ['20261223310000_ediel_response_risk_notice', '20261223330000_ediel_certificate_renewal_cases', '20261223600000_ops_alarm_mail']) {
    await applyForwardMigration(io.db, file)
  }
  await applyForwardMigration(io.db, '20270120541400_supply_reception_alarm')
  await applyForwardMigration(io.db, '20270120545000_actor_test_alarm_recipients')
  await applyForwardMigration(io.db, '20270120545100_alarm_delivery_recipient')
  await applyForwardMigration(io.db, '20270120680658_shared_outbound_pause.sql')
  await applyForwardMigration(io.db, '20270120680693_scheduled_job_watch')
  await applyForwardMigration(io.db, '20270120680704_scheduled_alarm_mail')
  await applyForwardMigration(io.db, '20270120680705_scheduled_alarm_recovery')
  // Reference data that migrations insert and the schema export leaves out.
  await io.db.exec(`insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks');
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture')`)
  await io.db.exec(readFileSync('supabase/migrations/20261221200001_ediel_rule_edition_t26_anchor.sql', 'utf8'))
  io.actor = ADMIN
  const users = [[CONTACT, 'drift@bolag.test'], [HANDLER, 'cert@bolag.test'], [ADMIN, 'admin@plattform.test']]
  await seed(`${users.map(([user, email]) => `insert into auth.users(id,email) values ('${user}','${email}'); insert into user_profiles(id,email,user_status) values ('${user}','${email}','active')`).join(';')};
    insert into companies(id,name,status,operations_contact) values ('${COMPANY}','Bolag A','active','{"email":"Drift@bolag.test"}'),('${OTHER}','Bolag B','active','{}'),('${PLATFORM}','Plattformsbolaget','active','{}');
    insert into customers(id,company_id,full_name,status) values ('${id(21)}','${COMPANY}','${CUSTOMER}','active'),('${id(22)}','${OTHER}','Kund B','active');
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values ('${COMPANY}','${CONTACT}','active',true,now(),'operations'),('${COMPANY}','${HANDLER}','active',true,now(),'operations');
    insert into company_capabilities(company_id,capability_code,enabled,readiness_status) select c, 'email_outbound', true, 'ready' from unnest(array['${COMPANY}','${OTHER}','${PLATFORM}']::uuid[]) c;
    insert into admin_users(user_id,role,is_active) values ('${ADMIN}','super_admin',true)`)
}, 300_000)

beforeEach(async () => {
  io.gate.mockReset().mockResolvedValue('first_mail_owner_consent_required')
  io.send.mockReset().mockResolvedValue({ status: 'sent', providerMessageId: 'fake' })
  await seed(`delete from gridex_scheduled_watch.recoveries;
    update gridex_scheduled_watch.jobs set started_at=null,failed_since=null,last_success_at=null,enabled_at=now();
    delete from ops_alarm_mails; delete from tenant_email_outbox; delete from customer_operation_tasks; delete from ediel_unresolved_items; delete from inbound_email_messages; delete from ediel_outbox;
    delete from ediel_drift_alarms; delete from ediel_certificate_renewal_cases; delete from ediel_certificates; delete from ops_alarm_mail_settings; update companies set status='active'`)
}, 30_000)
const configure = () => seed(`insert into ops_alarm_mail_settings(recipient_email,sending_company_id,updated_by) values ('larm@plattform.test','${PLATFORM}','${ADMIN}')`)

describe('larm via e-post', () => {
  it('skickar exakt ett mejl till driftkontakten, även vid samtidiga körningar, omkörning och den vanliga utkorgscronen', async () => {
    await task(100)
    await Promise.all([tick(), tick(), outboxCron(request('/api/internal/email/outbox/process'))])
    await tick()
    await outboxCron(request('/api/internal/email/outbox/process'))
    await age()
    await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0]).toMatchObject({ to: 'drift@bolag.test', from: 'Plattformen <larm@plattform.test>', subject: 'Larm i Gridex OPS: åtgärd behövs' })
    expect(mails()[0].text).toContain('Beskedet om meddelandets innehåll har inte skickats. Svarstiden går snart ut eller har redan gått ut.')
    expect(mails()[0].text).not.toMatch(/APERAK|CONTRL/)
    expect(mails()[0].text).toContain('Bolag: Bolag A.')
    expect(mails()[0].text).toContain('Frist: 2026-11-18 11:34 svensk tid.')
    expect(mails()[0].text).toContain(`https://ops.test/admin/ediel/process-watches?environment=production&sourceId=${id(600)}`)
    expect(await outbox()).toEqual([{ company_id: COMPANY, to_email: 'drift@bolag.test', status: 'sent', attempts: 0, blocked_reason: null }])
  }, 60_000)

  it('skiljer ett uteblivet mottagningskvitto från ett besked om innehållet utan tekniska koder', async () => {
    await task(1400)
    await seed(`update customer_operation_tasks set metadata=jsonb_set(metadata,'{answer}','"CONTRL"') where id='${id(1400)}'`)
    await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0].text).toContain('Mottagningskvittot har inte skickats. Svarstiden går snart ut eller har redan gått ut.')
    expect(mails()[0].text).not.toMatch(/APERAK|CONTRL|om meddelandets innehåll/)
  }, 60_000)

  it('täcker de andra brådskande larmen, samlar dem i ett mejl och skickar inget för vanliga uppgifter', async () => {
    await task(101, 'last_resort_urgent_review'); await task(102, 'last_resort_request'); await task(103, 'metering_point_missing')
    await seed(`insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,environment,current_send_attempt_id,last_error) values ('${id(110)}','${COMPANY}','${id(111)}','delivery_uncertain','k','production','${id(112)}','${POINT}');
      insert into ediel_drift_alarms(id,company_id,environment,alarm_kind,alarm_key,severity,summary) values ('${id(113)}','${COMPANY}','production','ack_deadline_overdue','technical-ack','critical','3 utan kvittens'),
        ('${id(114)}','${COMPANY}','production','negative_ack_ratio','w','warning','andel')`)
    expect((await tick()).result).toMatchObject({ queued: 1, withoutRecipient: 0 })
    expect(mails()).toHaveLength(1)
    expect(mails()[0].subject).toBe('3 larm i Gridex OPS: åtgärd behövs')
    for (const expected of ['skyndsam prövning', `/admin/ediel/last-resort/${id(701)}`, 'osäker leverans', `/admin/ediel/outbox/${id(110)}/attempt/${id(112)}`, 'Ingen frist är registrerad.', 'saknar kvittens efter fristen']) {
      expect(mails()[0].text).toContain(expected)
    }
  }, 60_000)

  it('skriver aldrig namn, personnummer, adress eller mätpunkt i mejlet, utkorgen eller kvittot', async () => {
    await configure()
    await task(120); await task(121, 'last_resort_urgent_review'); await unresolved(122)
    await tick()
    expect(mails()).toHaveLength(2)
    const stored = JSON.stringify([mails(), await rows('select * from tenant_email_outbox'), await rows('select * from ops_alarm_mails')])
    for (const secret of [CUSTOMER, PERSONAL, ADDRESS, POINT, 'Hemlig']) expect(stored).not.toContain(secret)
  }, 60_000)

  const uncertain = (n: number) => seed(`insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,environment,current_send_attempt_id)
    values ('${id(n)}','${COMPANY}','${id(n + 1000)}','delivery_uncertain','k${n}','production','${id(n + 2000)}')`)
  const drift = (n: number, severity: string) => seed(`insert into ediel_drift_alarms(id,company_id,environment,alarm_kind,alarm_key,severity,summary)
    values ('${id(n)}','${COMPANY}','production','ack_deadline_overdue','k${n}','${severity}','x')`)
  const everyAlarmOnce = async (count: number) => expect(await rows(`select count(*)::int alarms, count(distinct event_key)::int events, bool_and(outbox_id is not null) bound from ops_alarm_mails`))
    .toEqual([{ alarms: count, events: count, bound: true }])

  it('samlar larm på varningsnivå inom fem minuter efter ett mejl i nästa mejl', async () => {
    await uncertain(130)
    await tick()
    await uncertain(131); await drift(132, 'warning')
    expect((await tick()).result).toMatchObject({ queued: 0, gathering: 1 })
    expect(mails()).toHaveLength(1)
    await age()
    expect((await tick()).result).toMatchObject({ queued: 1 })
    expect(mails().map(mail => mail.subject)).toEqual(['Larm i Gridex OPS: åtgärd behövs', '2 larm i Gridex OPS: åtgärd behövs'])
    await everyAlarmOnce(3)
  }, 60_000)

  it('skickar ett kritiskt larm direkt inom samlingstiden, med de väntande larmen och ett mejl per larm vid samtidighet', async () => {
    await uncertain(133)
    await tick()
    await drift(134, 'warning')
    expect((await tick()).result).toMatchObject({ queued: 0, gathering: 1 })
    await task(135)
    const runs = await Promise.all([tick(), tick(), tick(), outboxCron(request('/api/internal/email/outbox/process'))])
    expect(runs.slice(0, 3).reduce((sum, run) => sum + (run as Awaited<ReturnType<typeof tick>>).result.queued, 0)).toBe(1)
    await tick()
    expect(mails()).toHaveLength(2)
    expect(mails()[1]).toMatchObject({ to: 'drift@bolag.test', subject: '2 larm i Gridex OPS: åtgärd behövs' })
    expect(mails()[1].text).toMatch(/Beskedet om meddelandets innehåll har inte skickats[\s\S]*saknar kvittens/)
    await everyAlarmOnce(3)
    // Nästa varning samlas igen, nästa kritiska larm går direkt.
    await uncertain(136)
    expect((await tick()).result).toMatchObject({ queued: 0, gathering: 1 })
    await drift(137, 'critical')
    expect((await tick()).result).toMatchObject({ queued: 1, gathering: 0 })
    await everyAlarmOnce(5)
  }, 60_000)

  it('skickar direkt när fristen är närmare än samlingstiden plus marginalen, även utan kritisk nivå', async () => {
    await uncertain(138)
    await tick()
    await task(139)
    await seed(`update customer_operation_tasks set priority='high', due_at=now()+interval '14 minutes'`)
    expect((await tick()).result).toMatchObject({ queued: 0, gathering: 1 })
    await seed(`update customer_operation_tasks set due_at=now()+interval '9 minutes'`)
    expect((await tick()).result).toMatchObject({ queued: 1, gathering: 0 })
    expect(mails()).toHaveLength(2)
    await everyAlarmOnce(2)
  }, 60_000)

  it('säger att mottagare saknas, sparar administratörens adress och skickar sedan de väntande larmen', async () => {
    vi.stubGlobal('React', React)
    // Aviseringen skrivs av den riktiga anroparen när originalet hålls.
    await seed(`insert into inbound_email_messages(id,environment,received_at,raw_edifact_payload,message_family,message_code,processing_status) values ('${id(140)}','production','2026-11-18T10:04:00Z','${POINT}','PRODAT','Z04','received')`)
    await updateInboundEmailProcessingStatus({ inboundEmailMessageId: id(140), companyId: null, status: 'manual_review', matchStatus: 'unassigned', matchPayload: { tenant: { shared: { identityHold: 'mandate_missing' } } } })
    await task(141, 'ediel_response_risk', OTHER)
    expect((await tick()).result).toMatchObject({ queued: 0, withoutRecipient: 2 })
    expect(mails()).toEqual([])
    expect(await outbox()).toEqual([])
    const page = async () => renderToStaticMarkup(React.createElement(AlarmMailSettings, { status: await readAlarmMailStatus(), companies: [{ id: PLATFORM, name: 'Plattformsbolaget' }], feedback: null }))
    expect(await page()).toMatch(/ingen e-postmottagare.*Öppna larm utan mottagare just nu: 2\./)

    const save = async (recipientEmail: string) => {
      const form = new FormData(); form.set('recipientEmail', recipientEmail); form.set('sendingCompanyId', PLATFORM)
      return saveAlarmMailSettingsAction(form).then(() => '', (error: Error) => error.message)
    }
    expect(await save('inte en adress')).toContain('alarmMail=invalid')
    io.actor = CONTACT
    expect(await save('Larm@plattform.test')).toContain('alarmMail=not_saved')
    io.actor = ADMIN
    expect(await save('Larm@plattform.test')).toContain('alarmMail=saved')
    expect(await page()).not.toMatch(/ingen e-postmottagare|utan mottagare just nu/)

    expect((await tick()).result).toMatchObject({ queued: 2, withoutRecipient: 0 })
    expect((await outbox()).map(row => [row.company_id, row.to_email]).sort()).toEqual([[OTHER, 'larm@plattform.test'], [PLATFORM, 'larm@plattform.test']])
    expect(mails().map(mail => mail.text).join()).toMatch(/ombudets mandat saknas[^\n]*\nBolag: okänt\.\nFrist: 2026-11-18 11:34 svensk tid\./)
  }, 60_000)

  it('mejlar certifikatets ansvariga en gång per nivå och inget när förnyelsen är beställd', async () => {
    await seed(`insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,usage,environment,status,valid_to,display_name) values
        ('${id(150)}','${COMPANY}','f','s','inbound_private','production','active',now()+interval '40 days','${CUSTOMER}'),
        ('${id(151)}','${COMPANY}','g','s','sender_signing','production','active',now()+interval '90 days','x'),
        ('${id(152)}','${COMPANY}','h','s','recipient_encryption','production','active',now()+interval '3 days','motpart');
      insert into ediel_certificate_renewal_cases(id,company_id,certificate_id,environment,fingerprint_sha256,issued_at,expires_at,handler_user_id,handler_email,edition,address,next_address,status,opened_at,opened_by,updated_by,review_status)
        values ('${id(153)}','${COMPANY}','${id(150)}','production','${'a'.repeat(64)}',now()-interval '700 days',now()+interval '40 days','${HANDLER}','cert@bolag.test','T','a@b.test','a@b.test','open',now(),'${ADMIN}','${ADMIN}','order')`)
    await tick(); await age(); await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0].to).toBe('cert@bolag.test')
    expect(mails()[0].text).toMatch(/certifikat går snart ut.*\nBolag: Bolag A\.\nSista beställningsdag: \d{4}-\d\d-\d\d\. Certifikatet går ut .* svensk tid\./)
    await seed(`update ediel_certificates set valid_to=now()+interval '10 days' where id='${id(150)}'`)
    await tick(); await tick()
    expect(mails()).toHaveLength(2)
    // Före den kritiska gränsen. Ett beställt certifikat som inte är laddat därefter har ett eget larm (r4456 NY.55).
    await seed(`delete from ops_alarm_mails; update ediel_certificates set valid_to=now()+interval '40 days' where id='${id(150)}'; update ediel_certificate_renewal_cases set status='ordered', ordered_at=now(), order_reference='o'`)
    await age(); await tick()
    expect(mails()).toHaveLength(2)
  }, 60_000)

  it('försöker igen genom utkorgens egen mekanism med samma nyckel när leverantören fallerar', async () => {
    io.send.mockRejectedValueOnce(new Error('leverantören svarar inte'))
    await task(160)
    await tick()
    expect(await outbox()).toEqual([expect.objectContaining({ status: 'queued', attempts: 1 })])
    await tick()
    expect(mails()).toHaveLength(1)
    await seed(`update tenant_email_outbox set next_attempt_at = now() - interval '1 second'`)
    await outboxCron(request('/api/internal/email/outbox/process'))
    expect(await outbox()).toEqual([expect.objectContaining({ status: 'sent', attempts: 1 })])
    expect(mails()).toHaveLength(2)
    expect(mails()[1].idempotencyKey).toBe(mails()[0].idempotencyKey)
  }, 60_000)

  it('stoppas i utkorgen för ett pausat bolag, som andra mejl', async () => {
    await seed(`update companies set status='paused' where id='${COMPANY}'`)
    await task(170)
    await tick()
    expect(mails()).toEqual([])
    expect(await outbox()).toEqual([expect.objectContaining({ status: 'blocked_tenant_state', blocked_reason: 'tenant_paused' })])
    expect((await readAlarmMailStatus()).notDelivered).toBe(1)
  }, 60_000)

  it('kräver cronhemligheten och ger ingen klientroll tillgång', async () => {
    expect((await alarmCron(new NextRequest('https://ops.test/api/cron/ediel/alarm-mail'))).status).toBe(401)
    expect(await rows(`select bool_or(has_function_privilege(r, f, 'execute')) ok from unnest(array['anon','authenticated']) r, unnest(array['gridex_ops_alarm_mail_queue_v1()',
      'gridex_claim_ops_alarm_mail_v1(uuid,uuid,text,uuid)','gridex_queue_ops_alarm_mail_v1(uuid,text,text[],text,text,text,text)','gridex_ops_alarm_mail_status_v1()','gridex_save_ops_alarm_mail_settings_v1(text,uuid,uuid)','gridex_ops_alarm_staff_email_v1(uuid,uuid)']) f`)).toEqual([{ ok: false }])
    expect(await rows(`select has_table_privilege('authenticated','ops_alarm_mail_settings','select') a, has_table_privilege('service_role','ops_alarm_mails','insert') b`)).toEqual([{ a: false, b: false }])
  })
})

// r4456: NY.19, NY.35, NY.60, SV.08
// Vid högst 30 minuter ersätter svarslarmet det vanliga larmet efter 45 sekunder.
it.each([
  { minutes: 31, firstMessage: 900, link: '/admin/messages/' + id(900), text: 'anvisning eller mottagning av el' },
  { minutes: 30, firstMessage: 910, link: '/admin/operations/tasks?taskId=' + id(800), text: 'En person måste svara senast' },
])('larmar om öppna mottagningsuppgifter i rätt bolag utan kunduppgifter ($minutes minuter)', async ({ minutes, firstMessage, link, text }) => {
  for (const [n,co] of [COMPANY,OTHER,PLATFORM].entries()) {
    const message = id(firstMessage+n)
    await seed(`insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,message_received_at)
      values ('${message}','${co}','inbound','PRODAT','Z04','production',now()-interval '1 minute');
      insert into customer_operation_tasks(id,company_id,task_type,status,priority,title,created_at,due_at,metadata)
      values ('${id(800+n)}','${co}','ediel_supply_reception','open','critical','${CUSTOMER}',now()-interval '1 minute',
       (select message_received_at from ediel_messages where id='${message}')+interval '${minutes} minutes',
       '{"createdBy":"ediel_supply_reception","lastResortTaskKey":"notice:${message}","lastResortMessageId":"${message}"}')`)
  }
  const queue = () => rows<{company_id:string;link_path:string}>(`select company_id,link_path from gridex_ops_alarm_mail_queue_sources_v1()
    where kind='ediel_supply_reception' order by company_id`)
  expect(await queue()).toEqual([COMPANY,OTHER,PLATFORM].map((company_id,n)=>({company_id,link_path:'/admin/messages/'+id(firstMessage+n)}))
    .sort((a,b)=>a.company_id.localeCompare(b.company_id)))
  await seed(`update customer_operation_tasks set status='done' where company_id='${OTHER}';
    update customer_operation_tasks set status='cancelled' where company_id='${PLATFORM}'`)
  expect(await rows('select company_id,link_path from gridex_ops_alarm_mail_queue_v1()')).toEqual([{ company_id: COMPANY, link_path: link }])
  await tick()
  await tick()
  expect(mails()).toHaveLength(1)
  expect(mails()[0].to).toBe('drift@bolag.test')
  expect(mails()[0].text).toContain(link)
  expect(mails()[0].text).toContain(text)
  expect(JSON.stringify(mails())).not.toContain(CUSTOMER)
},60000)
// r4456: 16.4b, R-ALLM-X-063. Prova köbildning och utkorg var för sig.
describe('16.4 när driftkontakten har bytt bolag efter köbildning', () => {
  beforeEach(async () => {
    await task(164)
    const eventKey = 'task:' + id(164)
    expect(await rows('select event_key,recipient_email from gridex_ops_alarm_mail_queue_v1()'))
      .toEqual([{ event_key: eventKey, recipient_email: 'drift@bolag.test' }])
    const queued = await io.db.query(
      "select public.gridex_queue_ops_alarm_mail_v1($1,$2,$3,'prov@plattform.test','Prov','<p>Prov</p>','Prov') as result",
      [COMPANY, 'drift@bolag.test', [eventKey]],
    )
    expect(queued.rows).toEqual([{ result: 'queued' }])
    expect(mails()).toEqual([])
    await seed(`update company_memberships set is_active=false where user_id='${CONTACT}' and company_id='${COMPANY}';
      insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key)
        values ('${OTHER}','${CONTACT}','active',true,now(),'operations');
      update companies set operations_contact='{"email":"cert@bolag.test"}' where id='${COMPANY}'`)
    expect(await rows(`select gridex_ops_alarm_staff_email_v1('${CONTACT}','${COMPANY}') old,
      gridex_company_operations_contact_user_v1('${COMPANY}','production') current`)).toEqual([{ old: null, current: HANDLER }])
    expect(await rows('select event_key from gridex_ops_alarm_mail_queue_v1()')).toEqual([])
    await outboxCron(request('/api/internal/email/outbox/process'))
  }, 60_000)

  afterEach(async () => {
    await seed(`delete from company_memberships where user_id='${CONTACT}' and company_id='${OTHER}';
      update company_memberships set is_active=true where user_id='${CONTACT}' and company_id='${COMPANY}';
      update companies set operations_contact='{"email":"Drift@bolag.test"}' where id='${COMPANY}'`)
  })

  it('lämnar inte det tidigare bolagets larm till den som har slutat där', async () => {
    expect(mails().map(mail => mail.to)).not.toContain('drift@bolag.test')
    expect(await outbox()).toMatchObject([{status:'cancelled',attempts:0}])
    expect(await rows('select event_key from ops_alarm_mails')).toEqual([])
    await tick()
    await tick()
    expect(mails().map(mail => mail.to)).toEqual(['cert@bolag.test'])
    expect(await rows('select event_key from ops_alarm_mails')).toEqual([{event_key:'task:'+id(164)}])
  })
})

describe('16.4b omprövar hela larmmejlet vid hämtningen', () => {
  const deliver = () => outboxCron(request('/api/internal/email/outbox/process'))
  async function queueAlarm(...events: number[]) {
    for (const n of events) await task(n)
    await seed(`update customer_operation_tasks set priority='normal',due_at=null where company_id='${COMPANY}'`)
    const queued = await io.db.query(
      "select gridex_queue_ops_alarm_mail_v1($1,'drift@bolag.test',$2,'larm@plattform.test','Prov','<p>Prov</p>','Prov') as result",
      [COMPANY,events.map(n => 'task:'+id(n))],
    )
    expect(queued.rows).toEqual([{result:'queued'}])
    return (await rows<{id:string}>(`select id from tenant_email_outbox where company_id='${COMPANY}' and email_type='ops.alarm'`))[0].id
  }
  const assign = (n: number) => seed(`update customer_operation_tasks set assigned_to='${HANDLER}' where company_id='${COMPANY}' and id='${id(n)}'`)
  async function claim(outboxId: string, status: string, token = id(930), company = COMPANY) {
    const result = await pgliteServiceClient(() => io.db).rpc('gridex_claim_ops_alarm_mail_v1', {
      p_company_id:company, p_outbox_id:outboxId, p_expected_status:status, p_lock_token:token,
    })
    if (result.error) throw Error(result.error.message)
    return result.data
  }

  it('omprövar byte mellan hämtning och leverans endast med rätt lås och bolag', async () => {
    const old = await queueAlarm(187)
    expect(await claim(old,'queued',id(930),OTHER)).toBeNull()
    expect(await claim(old,'queued')).toMatchObject({status:'processing',lock_token:id(930)})
    await assign(187)
    expect(await claim(old,'queued')).toBeNull()
    expect(await claim(old,'processing',id(931))).toBeNull()
    expect(await rows('select event_key from ops_alarm_mails')).toEqual([{event_key:'task:'+id(187)}])
    expect(await claim(old,'processing')).toBeNull()
    expect(await outbox()).toMatchObject([{status:'cancelled',attempts:0}])
    expect(await rows('select event_key from ops_alarm_mails')).toEqual([])
    expect(mails()).toEqual([])
  })

  it('samma lås kan inte påbörja ett andra leverantörsanrop eller lösa upp pågående leverans', async () => {
    const old = await queueAlarm(188)
    expect(await claim(old,'queued')).toMatchObject({status:'processing'})
    expect(await claim(old,'processing')).toMatchObject({status:'processing'})
    const before = await rows('select * from tenant_email_outbox')
    const linked = await rows('select * from ops_alarm_mails')
    expect(linked).toMatchObject([{event_key:'task:'+id(188),provider_attempt_started_at:expect.any(Date)}])
    expect(await claim(old,'processing')).toBeNull()
    await assign(188)
    expect(await claim(old,'processing')).toBeNull()
    expect(await rows('select * from tenant_email_outbox')).toEqual(before)
    expect(await rows('select * from ops_alarm_mails')).toEqual(linked)
  })

  it('ett äldre arbete får inte blockera ett påbörjat försök om bolaget pausas', async () => {
    const old = await queueAlarm(191)
    const first = await claim(old,'queued') as Parameters<typeof sendTenantEmailOutboxRow>[0]
    expect(await claim(old,'processing')).toMatchObject({status:'processing'})
    const before = await rows('select * from tenant_email_outbox')
    await seed(`update companies set status='paused' where id='${COMPANY}'`)
    await expect(sendTenantEmailOutboxRow(first)).rejects.toThrow('blocked_tenant_state:tenant_paused')
    expect(mails()).toEqual([])
    expect(await rows('select * from tenant_email_outbox')).toEqual(before)
  })

  const sharedPause = (stopped: boolean) => io.db.query('update gridex_outbound_pause.state set stopped=$1', [stopped])

  it('gemensamt stopp låter ett påbörjat larm behålla sitt lås när en äldre kopia har samma nyckel', async () => {
    const old = await queueAlarm(195)
    const first = await claim(old,'queued') as Parameters<typeof sendTenantEmailOutboxRow>[0]
    expect(first).toMatchObject({locked_by:'ops-alarm-claim', lock_token:id(930)})
    expect(await claim(old,'processing')).toMatchObject({locked_by:'tenant-email-outbox', lock_token:id(930)})
    const before = await rows('select * from tenant_email_outbox')
    const linked = await rows('select * from ops_alarm_mails')
    expect(linked).toMatchObject([{outbox_id:old,provider_attempt_started_at:expect.any(Date)}])
    await sharedPause(true)
    try {
      await expect(sendTenantEmailOutboxRow(first)).rejects.toThrow('Det gick inte att bekräfta att mejlet ligger kvar i kön.')
      expect(await rows('select * from tenant_email_outbox')).toEqual(before)
      expect(await rows('select * from ops_alarm_mails')).toEqual(linked)
    } finally { await sharedPause(false) }
    await deliver()
    expect(mails()).toEqual([])
    expect(await rows('select * from tenant_email_outbox')).toEqual(before)
  },60_000)

  it('gemensamt stopp mellan kontrollerna låter larmet vänta och sedan gå exakt en gång', async () => {
    const old = await queueAlarm(196)
    const first = await claim(old,'queued') as Parameters<typeof sendTenantEmailOutboxRow>[0]
    // Ändra bara tidpunkten för stoppet. Båda besluten fattas av databasen.
    const decide = policy.getTenantOperationDecision
    const check = vi.spyOn(policy,'getTenantOperationDecision').mockImplementationOnce(async (...args) => {
      const initial = await decide(...args)
      expect(initial.allowed).toBe(true)
      await sharedPause(true)
      return initial
    })
    try {
      await expect(sendTenantEmailOutboxRow(first)).rejects.toThrow('Mejlet väntar tills det gemensamma stoppet hävs.')
      await deliver()
      expect(mails()).toEqual([])
      expect(await rows('select id,status,locked_by,locked_at,lock_token,attempts from tenant_email_outbox'))
        .toEqual([{id:old,status:'queued',locked_by:null,locked_at:null,lock_token:null,attempts:0}])
      expect(await rows('select outbox_id,provider_attempt_started_at from ops_alarm_mails'))
        .toEqual([{outbox_id:old,provider_attempt_started_at:null}])
    } finally {
      check.mockRestore()
      await sharedPause(false)
    }
    await deliver()
    await deliver()
    expect(mails().map(mail => mail.to)).toEqual(['drift@bolag.test'])
    expect(await rows('select id,status from tenant_email_outbox')).toEqual([{id:old,status:'sent'}])
  },60_000)

  const customerMail = () => seed(`insert into tenant_email_outbox(company_id,customer_id,email_type,to_email,from_email,subject,html_body,status)
      values ('${OTHER}','${id(22)}','customer.contact','kund@annan.test','info@annan.test','Kundpost','<p>Prov</p>','queued')`)
  const askedOnlyForCustomerMail = () => expect(io.gate.mock.calls).toEqual([[OTHER, expect.objectContaining({
    channel: 'customer_email', to: 'kund@annan.test', from: 'info@annan.test', lock: expect.any(String) })]])

  it('håller kundpost utan ägarens ja men skickar larmet i samma körning', async () => {
    await queueAlarm(194)
    await customerMail()
    await deliver()
    expect(mails().map(m=>m.to)).toEqual(['drift@bolag.test'])
    askedOnlyForCustomerMail()
    expect(await rows('select status,blocked_reason from tenant_email_outbox where customer_id is not null'))
      .toEqual([{status:'blocked_tenant_state',blocked_reason:'first_mail_owner_consent_required'}])
  },60_000)

  it('låter kundpost passera även när äldre omförsök med bytt mottagare fyller hela partiet', async () => {
    io.gate.mockResolvedValue(null)
    const old = await queueAlarm(192)
    await assign(192)
    await seed(`update tenant_email_outbox set attempts=1,created_at=now()-interval '10 minutes' where id='${old}';
      insert into tenant_email_outbox(company_id,customer_id,email_type,to_email,from_email,subject,html_body,status)
      values ('${OTHER}','${id(22)}','customer.contact','kund@annan.test','info@annan.test','Kundpost','<p>Prov</p>','queued')`)
    const before = await rows(`select * from tenant_email_outbox where id='${old}'`)
    await outboxCron(request('/api/internal/email/outbox/process?limit=1&company_id='+COMPANY))
    expect(mails()).toEqual([])
    await task(193)
    await assign(193)
    await io.db.query("select gridex_queue_ops_alarm_mail_v1($1,'cert@bolag.test',$2,'larm@plattform.test','Prov','<p>Prov</p>','Prov')",
      [COMPANY,['task:'+id(193)]])
    await outboxCron(request('/api/internal/email/outbox/process?limit=1'))
    expect(mails().map(m=>m.to)).toEqual(['kund@annan.test'])
    askedOnlyForCustomerMail()
    await processTenantEmailOutbox({emailType:'ops.alarm',limit:1})
    expect(mails().map(m=>m.to)).toEqual(['kund@annan.test','cert@bolag.test'])
    expect(await rows(`select * from tenant_email_outbox where id='${old}'`)).toEqual(before)
  },60_000)

  it('ett fel vid makulering återställer både hela mejlet och kopplingen till händelserna', async () => {
    const old = await queueAlarm(189,190)
    await assign(189)
    await io.db.exec(`create function pg_temp.refuse_cancel() returns trigger language plpgsql as $$
        begin raise exception 'failure_before_cancel'; end $$;
      create trigger refuse_cancel before update on tenant_email_outbox
        for each row when (new.status='cancelled') execute function pg_temp.refuse_cancel()`)
    try {
      await expect(claim(old,'queued')).rejects.toThrow('failure_before_cancel')
      expect(await outbox()).toMatchObject([{status:'queued',attempts:0}])
      expect(await rows('select outbox_id from ops_alarm_mails')).toEqual([{outbox_id:old},{outbox_id:old}])
    } finally {
      await io.db.exec('drop trigger refuse_cancel on tenant_email_outbox')
    }
  })

  it('delar upp samlingen nästa svep utan att vänta på ett osänt mejl, även vid samtidighet', async () => {
    const old = await queueAlarm(180,181)
    await assign(181)
    await Promise.all([deliver(),deliver()])
    expect(mails()).toEqual([])
    expect(await rows(`select id,status,attempts from tenant_email_outbox`)).toEqual([{id:old,status:'cancelled',attempts:0}])
    expect(await rows('select event_key,recipient_email from gridex_ops_alarm_mail_queue_v1() order by event_key')).toEqual([
      {event_key:'task:'+id(180),recipient_email:'drift@bolag.test'},
      {event_key:'task:'+id(181),recipient_email:'cert@bolag.test'},
    ])
    await Promise.all([tick(),tick()])
    await tick()
    expect(mails()).toHaveLength(2)
    for (const [n,address] of [[180,'drift@bolag.test'],[181,'cert@bolag.test']] as const) {
      const mail = mails().find(m => m.to===address)
      expect(mail?.text).toContain(id(n+500))
      expect(mail?.text).not.toContain(id((n===180 ? 181 : 180)+500))
    }
    expect(await rows('select count(*)::int events,count(distinct outbox_id)::int deliveries from ops_alarm_mails'))
      .toEqual([{events:2,deliveries:2}])
  },60_000)

  it('omprövar också manuell hämtning och låter annan kundpost fortsätta i samma körning', async () => {
    io.gate.mockResolvedValue(null)
    const old = await queueAlarm(182)
    await assign(182)
    await seed(`insert into tenant_email_outbox(company_id,customer_id,email_type,to_email,from_email,subject,html_body,status)
      values ('${OTHER}','${id(22)}','customer.contact','kund@annan.test','info@annan.test','Kundpost','<p>Prov</p>','queued')`)
    expect(await sendTenantEmailNow(old)).toMatchObject({ok:false})
    expect(mails()).toEqual([])
    await deliver()
    expect(mails().map(m=>m.to)).toEqual(['kund@annan.test'])
    expect(await rows('select status from tenant_email_outbox where customer_id is not null')).toEqual([{status:'sent'}])
    await tick()
    expect(mails().map(m=>m.to)).toEqual(['kund@annan.test','cert@bolag.test'])
  },60_000)

  it('ett avslutat larm makulerar hela samlingen och den andra händelsen är fortfarande synlig', async () => {
    await queueAlarm(183,184)
    await seed(`update customer_operation_tasks set status='done' where company_id='${COMPANY}' and id='${id(184)}'`)
    await deliver()
    expect(mails()).toEqual([])
    expect(await rows('select event_key from gridex_ops_alarm_mail_queue_v1()')).toEqual([{event_key:'task:'+id(183)}])
    await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0].text).toContain(id(683))
    expect(mails()[0].text).not.toContain(id(684))
  },60_000)

  it('behåller ett redan påbörjat försök och släpper aldrig händelser för en ny mottagare', async () => {
    io.send.mockRejectedValueOnce(new Error('Provet saknar leveranskvitto'))
    await queueAlarm(185)
    await deliver()
    await assign(185)
    await seed("update tenant_email_outbox set next_attempt_at=now()-interval '1 second'")
    const before = await rows('select * from tenant_email_outbox')
    expect(before).toMatchObject([{status:'queued',attempts:1}])
    await tick()
    await deliver()
    expect(mails().map(m=>m.to)).toEqual(['drift@bolag.test'])
    expect(await rows('select * from tenant_email_outbox')).toEqual(before)
    expect(await rows('select event_key from ops_alarm_mails')).toEqual([{event_key:'task:'+id(185)}])
  },60_000)

  it.each(['processing','delivery_uncertain','sent'])('rör aldrig ett försök med status %s', async status => {
    await queueAlarm(186)
    await seed(`update tenant_email_outbox set status='${status}',locked_at=now(),lock_token=gen_random_uuid()`)
    await assign(186)
    const before = await rows('select * from tenant_email_outbox')
    await tick()
    expect(mails()).toEqual([])
    expect(await rows('select * from tenant_email_outbox')).toEqual(before)
    expect(await rows('select event_key from ops_alarm_mails')).toEqual([{event_key:'task:'+id(186)}])
  },60_000)
})

const scheduledReceipt = (job: string) => async (ago: number, ok: boolean) => io.db.transaction(async tx => {
  await tx.exec(`set local role service_role; set local request.jwt.claims='{"role":"service_role"}'`)
  await tx.query("select gridex_record_scheduled_outcome_v1($1,now()-make_interval(secs=>$2),$3)", [job, ago, ok])
})

it('larmar driften en gång tills ett schemalagt jobb åter lyckas', async () => {
  const job = '/api/cron/ediel/ack-deadlines'
  const receipt = scheduledReceipt(job)
  await io.db.query("update gridex_scheduled_watch.jobs set enabled_at=now()-interval '10 minutes' where job=$1", [job])
  await tick()
  expect(mails()).toHaveLength(0)
  await configure()
  await Promise.all([tick(),tick()])
  expect(mails()).toHaveLength(1)
  expect(mails()[0]).toMatchObject({ to: 'larm@plattform.test' })
  expect(mails()[0].text).toContain('Svarsfrister för Ediel')
  expect(mails()[0].text).toContain('Kvitto saknas')
  expect(mails()[0].text).toContain('https://ops.test/admin/system-health')
  expect(mails()[0].text).not.toContain(job)
  await receipt(100, false)
  await receipt(90, false)
  await tick()
  expect(mails()).toHaveLength(1)
  await receipt(60, true)
  await receipt(70, false)
  await tick()
  expect(mails()).toHaveLength(1)
  await receipt(30, false)
  await tick()
  await tick()
  expect(mails()).toHaveLength(2)
  expect(mails()[1].text).toContain('Körningen rapporterade fel')
  expect(await rows("select company_id from ops_alarm_mails where kind like 'scheduled_%'")).toEqual([{ company_id: null }, { company_id: null }])
  await receipt(10, true)
}, 60_000)

it('beräknar samma tidsgräns för samtliga 37 jobb som panelen gör', async () => {
  for (const instant of ['2026-03-29T00:58:37Z','2026-10-25T01:03:00Z','2026-12-01T04:50:00Z','2026-12-07T04:05:00Z',
    '2026-12-31T23:59:59Z','2026-12-01T07:00:00Z','2026-12-01T08:00:00Z']) {
    const actual = await io.db.query<{job: string; due: Date}>('select job,gridex_scheduled_watch.next_due_v1(job,$1) due from gridex_scheduled_watch.jobs', [instant])
    const due = new Map(actual.rows.map(item => [item.job, item.due]))
    expect(due.size).toBe(vercel.crons.length)
    for (const { path, schedule } of vercel.crons) {
      expect(due.get(path)?.getTime(), path).toBe(nextScheduledTime(schedule,Date.parse(instant)))
    }
  }
})

it('behåller ett övergående fel och en missad körning även om nästa kvitto hinner före mejlet', async () => {
  const job = '/api/cron/ediel/crl-refresh'
  const receipt = scheduledReceipt(job)
  await configure()
  await receipt(100, false)
  await receipt(95, false)
  await receipt(90, true)
  await receipt(91, false)
  await receipt(75, true)
  await receipt(70, false)
  await receipt(60, true)
  await Promise.all([tick(),tick()])
  expect(mails()).toHaveLength(2)
  expect(mails().every(mail => mail.text?.includes('Körningen rapporterade fel') && mail.text.includes('lyckades'))).toBe(true)
  await receipt(10, true)
  await tick()
  expect(mails()).toHaveLength(2)
  const late = '/api/cron/ediel/alarm-mail'
  await io.db.query("update gridex_scheduled_watch.jobs set enabled_at=now()-interval '10 minutes' where job=$1", [late])
  await scheduledReceipt(late)(5, true)
  await tick()
  await tick()
  expect(mails()).toHaveLength(3)
  expect(mails()[2].text).toContain('Kvitto saknades')
  expect(mails()[2].text).toContain('lyckades')
  expect(await rows("select job from gridex_scheduled_watch.jobs where failed_since is not null")).toEqual([])
}, 60_000)

it('prövar ny driftadress vid återhämtning mellan kö och leverans och rensar först efter kvitto', async () => {
  const receipt = scheduledReceipt('/api/cron/forecast/run')
  await configure()
  await receipt(60, false)
  const [event] = await rows<{event_key:string}>("select event_key from gridex_ops_alarm_mail_queue_v1() where kind='scheduled_failure'")
  await io.db.query("select gridex_queue_ops_alarm_mail_v1($1,'larm@plattform.test',$2,'larm@plattform.test','Prov','<p>Prov</p>','Prov')",
    [PLATFORM, [event.event_key]])
  await receipt(45, true)
  expect(await rows('select event_key from gridex_scheduled_watch.recoveries')).toEqual([event])
  await io.db.exec("update ops_alarm_mail_settings set recipient_email='ny@plattform.test'")
  await tick()
  await tick()
  await receipt(10, true)
  await tick()
  expect(mails().map(mail => mail.to)).toEqual(['ny@plattform.test'])
  expect(mails()[0].text).toContain('lyckades')
  expect(await rows('select event_key from gridex_scheduled_watch.recoveries')).toEqual([])
  expect(await rows('select event_key from ops_alarm_mails')).toEqual([event])
}, 60_000)
