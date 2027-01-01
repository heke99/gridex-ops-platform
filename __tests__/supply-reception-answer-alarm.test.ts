import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { supplyReceptionTask } from '@/lib/ediel/lastResort/supplyReception'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const migration = readFileSync('supabase/migrations/20270120680601_supply_reception_answer_alarm.sql', 'utf8')
const coverage = readFileSync('supabase/migrations/20270120680602_supply_reception_alarm_coverage.sql', 'utf8')
const id = (n: number) => `20270106-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), other = id(2), source = id(3), task = id(4), reply = id(5)
const received = '2026-12-31T23:45:00+01:00'
const notice = { subtype: 'D', documentDay: '2026-12-31', startDays: ['2027-01-15'], withoutReadingFlag: 0 } as const
const positive = "UNH+1+APERAK'ERC+100::260'UNT+3+1'"
const partial = "UNH+1+APERAK'ERC+100::260'ERC+110::260'UNT+4+1'"
const open = async () => (await db.query('select task_id from gridex_answer_alarms.open_v1() where company_id=$1', [company])).rows
const attrs = async () => (await db.query(`select to_jsonb(p)-'prosrc' attributes from pg_proc p
  where oid in ('gridex_answer_alarms.open_v1()'::regprocedure,'gridex_answer_alarms.covered_v1()'::regprocedure)
  order by oid`)).rows

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120680530_answer_alarm_mail')
  await db.exec(`insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks') on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  const before = await attrs()
  await db.exec(migration)
  await db.exec(migration)
  await db.exec(coverage)
  await db.exec(coverage)
  expect(await attrs()).toEqual(before)
}, 300_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec(`begin; set local session_replication_role=replica;
    insert into companies(id,name,status) values ('${company}','Bolag A','active'),('${other}','Bolag B','active');
    insert into ediel_messages(id,company_id,direction,message_family,message_code,rule_profile_key,environment,message_received_at)
      values ('${source}','${company}','inbound','PRODAT','Z04','PRODAT:Z04:D:26.A:r3','production','${received}');`)
  const { dueAt } = supplyReceptionTask(notice, 'ground_missing', 'positive', received)
  expect(dueAt).toBe('2026-12-31T22:59:59.999Z')
  // Äldre uppgift utan nycklar för svarsstatus. En handläggare kan ändra prioritet och text.
  await db.query(`insert into customer_operation_tasks(id,company_id,task_type,status,priority,title,due_at,created_at,metadata)
    values ($1,$2,'ediel_supply_reception','open','critical','Redigerad',$3,now()-interval '1 minute',
      '{"createdBy":"ediel_supply_reception","lastResortTaskKey":"notice:${source}","lastResortMessageId":"${source}"}')`,
  [task, company, dueAt])
})
afterEach(async () => { await db.exec('rollback') })

async function answer(wire = positive, outcome = 'positive', status = 'queued', message = reply) {
  await db.query(`insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,related_message_id,raw_payload,ack_outcome,transaction_reference)
    values ($1,$2,'outbound','APERAK','APERAK','production',$3,$4,$5,$6)`, [message, company, source, wire, outcome, message])
  await db.query(`insert into ediel_outbox(company_id,ediel_message_id,status,lock_key,environment)
    values ($1,$2,$3,$4,'production')`, [company, message, status, message])
}

it.each([
  ['positive', positive, 'prepared'], ['positive', positive, 'queued'],
  ['negative', partial, 'sending'], ['negative', partial, 'sent'],
])('behåller bara mottagningslarmet efter ett helt eller delvis godtagande (%s, %s, %s)', async (outcome, wire, status) => {
  await answer(wire, outcome, status)
  expect(await open()).toEqual([])
  expect((await db.query(`select kind,link_path from gridex_ops_alarm_mail_queue_v1() where company_id=$1`, [company])).rows)
    .toEqual([{ kind: 'ediel_supply_reception', link_path: '/admin/messages/' + source }])
})

it('behåller registreringslarm för sistahandsleverans men kräver inget nytt svar', async () => {
  await db.exec(`update ediel_messages set rule_profile_key='PRODAT:Z04:A:26.A:r3' where id='${source}';
    update customer_operation_tasks set task_type='last_resort_notice',
      metadata=metadata || '{"createdBy":"last_resort_supply"}'::jsonb where id='${task}'`)
  expect(await open()).toEqual([{ task_id: task }])
  await answer()
  expect(await open()).toEqual([])
  expect((await db.query('select kind from gridex_ops_alarm_mail_queue_v1() where company_id=$1', [company])).rows)
    .toEqual([{ kind: 'last_resort_notice' }])
})

it('bevarar ett självständigt risklarm och en uppgift om köläget blir osäkert', async () => {
  await answer()
  await db.exec(`insert into customer_operation_tasks(id,company_id,task_type,status,priority,title,due_at,metadata)
    values ('${id(6)}','${company}','ediel_response_risk','open','critical','Svara','2027-01-01T00:15:00+01:00',
      '{"source":"ediel_ack_deadline","edielMessageId":"${source}","eventKey":"${source}:APERAK","answer":"APERAK","environment":"production"}')`)
  expect(await open()).toEqual([{ task_id: id(6) }])
  await db.exec(`update ediel_outbox set status='delivery_uncertain' where ediel_message_id='${reply}'`)
  expect(await open()).toEqual(expect.arrayContaining([{ task_id: id(6) }, { task_id: task }]))
})

it('kräver att alla delsvar är på väg eller sända', async () => {
  await answer()
  await answer("ERC+110::260'", 'negative', 'failed', id(7))
  expect(await open()).toEqual([{ task_id: task }])
})

it('beaktar ny köpost för samma svar men bevarar larmet vid osäker leverans', async () => {
  await answer()
  await db.exec(`insert into ediel_outbox(company_id,ediel_message_id,status,lock_key,environment)
    values ('${company}','${reply}','superseded','tidigare','production')`)
  expect(await open()).toEqual([])
  await db.exec("update ediel_outbox set status='delivery_uncertain' where lock_key='tidigare'")
  expect(await open()).toEqual([{ task_id: task }])
})

it('bevarar en obesvarad mottagningsuppgift och byter till det vanliga larmet först när svaret är på väg', async () => {
  // Behåll avståndet till fristen men lägg händelsen i den aktuella larmkön.
  await db.exec(`update ediel_messages set message_received_at=now()-interval '1 minute' where id='${source}';
    update customer_operation_tasks set due_at=now()+interval '14 minutes' where id='${task}'`)
  const queue = async () => (await db.query('select kind from gridex_ops_alarm_mail_queue_v1() where company_id=$1', [company])).rows
  expect(await queue()).toEqual([{ kind: 'answer_first' }])
  await answer()
  expect(await queue()).toEqual([{ kind: 'ediel_supply_reception' }])
})

it('låter inte ett helt avslag, fritext eller ett saknat svar dölja svarslarmet', async () => {
  await db.exec(`update customer_operation_tasks set priority='high',title='Redan besvarat' where id='${task}'`)
  expect(await open()).toEqual([{ task_id: task }])
  await answer("FTX+AAI+++ERC?+100'ERC+110::260'", 'negative')
  expect(await open()).toEqual([{ task_id: task }])
})

it.each([
  "delete from ediel_outbox",
  "update ediel_outbox set status='blocked'",
  "update ediel_outbox set environment='test'",
  "update ediel_messages set environment='test' where direction='outbound'",
  `update ediel_outbox set company_id='${other}'`,
  `update ediel_messages set company_id='${other}' where direction='outbound'`,
  `update ediel_messages set related_message_id='${id(9)}' where direction='outbound'`,
  "update ediel_messages set raw_payload=null where direction='outbound'",
])('kräver ett läsbart svar med rätt bolag, miljö och meddelande (%s)', async sql => {
  await answer()
  await db.exec(sql)
  expect(await open()).toEqual([{ task_id: task }])
})

const recipient = 'drift@example.invalid'
const recipientId = id(20), companion = id(21), mail = id(22)
const combined = async () => (await db.query<{ kind: string; event_key: string; recipient_email: string; link_path: string; seconds: number }>(
  `select kind,event_key,recipient_email,link_path,extract(epoch from due_at-now())::int seconds
   from gridex_ops_alarm_mail_queue_v1() where company_id=$1`, [company])).rows

async function pair(type: 'ediel_response_risk' | 'ediel_answer_review') {
  const metadata = type === 'ediel_response_risk'
    ? { source: 'ediel_ack_deadline', edielMessageId: source, eventKey: source + ':APERAK', answer: 'APERAK', environment: 'production' }
    : { createdBy: type, edielMessageId: source }
  await db.exec(`insert into auth.users(id,email,email_confirmed_at) values ('${recipientId}','${recipient}',now());
    insert into user_profiles(id,email,user_status) values ('${recipientId}','${recipient}','active');
    update companies set operations_contact='{"email":"${recipient}"}' where id='${company}';
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key)
      values ('${company}','${recipientId}','owner','active',true,now(),'company_admin');
    update ediel_messages set message_received_at=now()-interval '1 minute' where id='${source}';
    update customer_operation_tasks set due_at=now()+interval '14 minutes' where id='${task}'`)
  await db.query(`insert into customer_operation_tasks(id,company_id,task_type,status,priority,title,due_at,created_at,metadata)
    values ($1,$2,$3,'open','critical','Svara',now()+interval '29 minutes',now()-interval '1 minute',$4)`,
  [companion, company, type, JSON.stringify(metadata)])
  await answer()
}

it.each(['ediel_response_risk', 'ediel_answer_review'] as const)(
  'bara ett larm för samma meddelande och mottagare, med frist och länk från %s', async type => {
    await pair(type)
    const queue = await combined()
    expect(queue).toEqual([{
      event_key: expect.stringMatching(new RegExp(`^answer:${source}:first:`)), kind: 'answer_first',
      recipient_email: recipient, link_path: '/admin/operations/tasks?taskId=' + companion, seconds: 29 * 60,
    }])
    await db.exec(`insert into tenant_email_outbox(id,company_id,email_type,to_email,from_email,subject,html_body,status,sent_at)
      values ('${mail}','${company}','ops.alarm','${recipient}','prov@example.invalid','Prov','<p>Prov</p>','sent',now())`)
    await db.query(`insert into ops_alarm_mails(event_key,kind,company_id,outbox_id)
      values ($1,'answer_first',$2,$3)`, [queue[0].event_key, company, mail])
    expect(await combined()).toEqual([])
    await db.exec(`update customer_operation_tasks set status='done' where id='${companion}'`)
    expect(await combined()).toEqual([])
    await db.exec(`update tenant_email_outbox set status='failed',sent_at=null where id='${mail}'`)
    expect(await combined()).toMatchObject([{ event_key: 'task:' + task, recipient_email: recipient }])
    await db.exec(`update tenant_email_outbox set status='sent',sent_at=now(),to_email='annan@example.invalid' where id='${mail}'`)
    expect(await combined()).toMatchObject([{ event_key: 'task:' + task, recipient_email: recipient }])
  })

it('täcker inte ett annat meddelande eller en längre registreringsfrist', async () => {
  await pair('ediel_response_risk')
  await db.exec(`update customer_operation_tasks set due_at=now()+interval '31 minutes' where id='${task}'`)
  expect((await combined()).map(row => row.kind).sort()).toEqual(['answer_first', 'ediel_supply_reception'])
  await db.exec(`insert into ediel_messages(id,company_id,direction,message_family,message_code,rule_profile_key,environment,message_received_at)
    values ('${id(23)}','${company}','inbound','PRODAT','Z04','PRODAT:Z04:D:26.A:r3','production',now()-interval '1 minute');
    update customer_operation_tasks set due_at=now()+interval '14 minutes' where id='${task}';
    update customer_operation_tasks set metadata=metadata || '{"edielMessageId":"${id(23)}"}'::jsonb where id='${companion}'`)
  expect((await combined()).map(row => row.kind).sort()).toEqual(['answer_first', 'ediel_supply_reception'])
})

it('täcker inte en mottagning när svarsuppgiften finns i ett annat bolag', async () => {
  await pair('ediel_answer_review')
  await db.exec(`update customer_operation_tasks set company_id='${other}' where id='${companion}'`)
  expect(await combined()).toMatchObject([{ event_key: 'task:' + task, recipient_email: recipient }])
})
