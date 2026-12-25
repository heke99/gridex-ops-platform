// r4456: 16.4, NY.68, R5.18, R-ALLM-X-063
// Inga sändningar. Den ordinarie bevakningen och larmkön körs i den lokala databasen.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { begin, CLIENT_A as A, CLIENT_B as B, createNewBusinessDatabase, GRIDEX, message, PLATFORM_ADMIN, rollback, seed, uid } from './helpers/newBusinessGateDatabase'

const companies = [GRIDEX, A, B]
const local = (c: string) => uid(300 + companies.indexOf(c))
const email = (user: string) => `drift${user.slice(-3)}@personal.test`
const replacement = uid(310)
const fallback = 'larm@plattform.test'
let db: PGlite

function staff(company: string, who = local(company)) {
  return `insert into auth.users(id,email,email_confirmed_at) values ('${who}','${email(who)}',now());
    insert into user_profiles(id,email,user_status) values ('${who}','${email(who)}','active');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      values ('${company}','${who}','admin','active',true,now());
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${who}','${company}',id,key,'allow','active',true from permissions where key='communication.write'`
}

beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec('set check_function_bodies=on')
  await applyForwardMigration(db, '20270102100000_ediel_actor_test_watch')
  await applyForwardMigration(db, '20270120545000_actor_test_alarm_recipients')
  await seed(db, `insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks') on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
    insert into permissions(key,name,is_active) values ('communication.write','x',true) on conflict do nothing;
    ${companies.map((c, i) => `${staff(c)};
      update companies set operations_contact='{"email":"${email(local(c))}"}' where id='${c}';
      insert into customers(id,company_id,full_name,status) values ('${uid(400+i)}','${c}','Syntetisk kund','active')`).join(';')};
    ${staff(A,replacement)}`)
  await db.exec(addProductionConstraints(false))
}, 300_000)
beforeEach(() => begin(db))
afterEach(async () => {
  expect((await db.query('select id from tenant_email_outbox')).rows).toEqual([])
  await rollback(db)
})
afterAll(async () => { await db?.close() })

const configure = () => seed(db, `insert into ops_alarm_mail_settings(recipient_email,sending_company_id,updated_by)
  values ('${fallback}','${GRIDEX}','${PLATFORM_ADMIN}')`)
type Alarm = { event_key:string; company_id:string; kind:string; recipient_email:string|null }
async function queue() {
  const { rows } = await db.query<Alarm>(`select event_key,kind,company_id,recipient_email
    from public.gridex_ops_alarm_mail_queue_v1() order by company_id,kind,event_key`)
  expect(new Set(rows.map(r => r.event_key)).size).toBe(rows.length)
  return rows
}
async function sweep() {
  const { rows } = await db.query('select public.ediel_actor_test_watch_sweep_v1() as result')
  expect(rows[0]).toMatchObject({ result:{ failed:0 } })
}
const open = async () => (await db.query<{id:string;company_id:string;assigned_to:string|null;description:string;status:string}>(
  "select id,company_id,assigned_to,description,status from customer_operation_tasks where task_type='ediel_actor_test_watch' and status='open' order by company_id,id"
)).rows
async function rejection(c: string) {
  const n = 500 + companies.indexOf(c)
  await message(db,n,c,{ code:'Z03',variant:'L' })
  await message(db,n+10,c,{ family:'APERAK',code:'294',direction:'inbound' })
  await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'UNT+',$w$ERC+40::260'FTX+AAO+++text'FTX+ABO++110::260'UNT+$w$),
    related_message_id='${uid(n)}' where id='${uid(n+10)}' and company_id='${c}'`)
}
const deny = (c: string) => seed(db,`update user_permissions set effect='deny' where user_id='${local(c)}' and company_id='${c}' and permission_key='communication.write'`)
const replaceContact = () => seed(db,`update companies set operations_contact='{"email":"${email(replacement)}"}' where id='${A}'`)

it('omprövar kommunikationsbehörighet även efter tilldelning i varje bolag, utan nya larmnycklar', async () => {
  await configure()
  for (const c of companies) await rejection(c)
  await sweep()
  const original = await queue()
  expect(original).toMatchObject(companies.map(c => ({company_id:c,kind:'actor_test_sender_rejected',recipient_email:email(local(c))})))
  await replaceContact()
  await sweep()
  expect(await queue()).toEqual(original) // Den som redan är behörig behåller ärendet.
  await deny(A)
  expect(await queue()).toEqual(original.map(r => r.company_id===A ? {...r,recipient_email:email(replacement)} : r))
  const event = original.find(r => r.company_id===A)!
  // Ändringen kan inträffa mellan läsning och köbildning. Den gamla adressen får ingen utkorgspost.
  const stale = await db.query("select public.gridex_queue_ops_alarm_mail_v1($1,$2,$3,'prov@plattform.test','Prov','<p>Prov</p>','Prov') as result",
    [A,event.recipient_email,[event.event_key]])
  expect(stale.rows).toEqual([{result:'changed'}])
  await sweep()
  await sweep()
  expect(await open()).toMatchObject(companies.map(c => ({company_id:c,assigned_to:c===A ? replacement : local(c)})))
  await seed(db,`insert into ops_alarm_mails(event_key,kind,company_id,outbox_id)
    values ('${event.event_key}','${event.kind}','${A}','${uid(901)}')`)
  await sweep()
  expect(await queue()).toEqual(original.filter(r => r.company_id!==A))
  expect(await open()).toHaveLength(3)
})

it('lämnar larmet synligt tills driftadressen finns när kontakten saknar behörighet redan vid öppning', async () => {
  await deny(B)
  await rejection(B)
  await sweep()
  expect(await open()).toMatchObject([{company_id:B,assigned_to:null,description:expect.stringContaining('driftens adress')}])
  const first = await queue()
  expect(first).toMatchObject([{company_id:B,recipient_email:null}])
  expect((await db.query("select gridex_ops_alarm_mail_status_v1()->>'withoutRecipient' as count")).rows).toEqual([{count:'1'}])
  await configure()
  expect(await queue()).toEqual([{...first[0],recipient_email:fallback}])
})

it('tar bort avslutad tilldelning men behåller öppet ärende och larm tills behörig ersättare finns', async () => {
  await configure()
  await rejection(A)
  await sweep()
  const [first] = await queue()
  await seed(db,`update company_memberships set is_active=false where user_id='${local(A)}' and company_id='${A}'`)
  await sweep()
  expect(await queue()).toEqual([{...first,recipient_email:fallback}])
  expect(await open()).toMatchObject([{assigned_to:null,description:expect.stringContaining('driftens adress')}])
  await replaceContact()
  await sweep()
  expect(await queue()).toEqual([{...first,recipient_email:email(replacement)}])
  expect(await open()).toMatchObject([{assigned_to:replacement,description:expect.stringContaining('Bevakas av bolagets driftkontakt')}])
})

it('delar inte aktörstestärenden med medlemmar i annat bolag eller plattformsadmin utan medlemskap',async()=>{
  await configure()
  await rejection(B)
  await sweep()
  for (const outsider of [local(A),PLATFORM_ADMIN]) {
    await seed(db,`update customer_operation_tasks set assigned_to='${outsider}' where company_id='${B}' and task_type='ediel_actor_test_watch'`)
    expect(await queue()).toMatchObject([{company_id:B,recipient_email:email(local(B))}])
    await sweep()
    expect(await open()).toMatchObject([{company_id:B,assigned_to:local(B)}])
  }
})

it('behåller vanliga driftlarm hos aktiv medlem även utan kommunikationsbehörighet, därefter hos driftens adress', async () => {
  await configure()
  await deny(A)
  await seed(db,`insert into customer_operation_tasks(id,company_id,customer_id,task_type,priority,title,assigned_to,metadata) values
    ('${uid(800)}','${A}','${uid(401)}','ediel_response_risk','critical','Svar','${local(B)}','{"environment":"production","answer":"APERAK","eventKey":"test","edielMessageId":"${uid(801)}"}'),
    ('${uid(802)}','${A}','${uid(401)}','last_resort_urgent_review','critical','Prövning',null,'{"lastResortCaseId":"${uid(803)}"}');
    insert into ediel_drift_alarms(id,company_id,environment,alarm_kind,alarm_key,severity,summary)
      values ('${uid(804)}','${A}','production','ack_deadline_overdue','technical-ack','critical','Kvittens');
    insert into ediel_outbox(id,company_id,ediel_message_id,status,lock_key,environment,current_send_attempt_id)
      values ('${uid(805)}','${A}','${uid(806)}','delivery_uncertain','prov','production','${uid(807)}')`)
  const pending = await queue()
  expect(pending.map(r => r.kind)).toEqual(['ack_overdue','delivery_uncertain','last_resort_urgent_review','response_aperak'])
  expect(pending.every(r => r.company_id===A && r.recipient_email===email(local(A)))).toBe(true)
  await seed(db,`update auth.users set deleted_at=now() where id='${local(A)}'`)
  expect(await queue()).toEqual(pending.map(r => ({...r,recipient_email:fallback})))
})

it('behåller skyddad kund inom behörig krets även när driftkontakten har kommunikationsbehörighet',async()=>{
  await configure()
  await rejection(A)
  await seed(db,`update ediel_messages set customer_id='${uid(401)}' where company_id='${A}' and id='${uid(501)}';
    insert into customer_protected_identities(company_id,customer_id) values ('${A}','${uid(401)}')`)
  await sweep()
  expect(await open()).toMatchObject([{company_id:A,assigned_to:null}])
  expect(await queue()).toMatchObject([{company_id:A,recipient_email:fallback}])
})

it('bevarar frister vid byte av kontakt för ett hållet meddelande och ett nytt aktörstest',async()=>{
  await configure()
  await message(db,701,A,{code:'Z03',variant:'C',point:uid(81)})
  await seed(db,`insert into customer_operation_tasks(id,company_id,task_type,priority,title,description,assigned_to,due_at,metadata)
    select id,'${A}','ediel_actor_test_watch','critical','Syntetiskt ärende',
      gridex_ediel_readiness.actor_test_text_v1('Kontrollera status','${local(A)}'),'${local(A)}',now()+interval '2 days',
      jsonb_build_object('source','ediel_actor_test_watch','kind',kind,'eventKey',kind||':'||id,
        'environment','production','responsible','operations_contact','edielMessageId','${uid(701)}','handler',true)
    from (values ('${uid(711)}'::uuid,'held_message'),('${uid(712)}'::uuid,'retest_deadline')) t(id,kind)`)
  const deadlines = async () => (await db.query('select id,due_at from customer_operation_tasks where company_id=$1 order by id',[A])).rows
  const before = await deadlines()
  await replaceContact()
  await deny(A)
  expect(await queue()).toMatchObject([
    {company_id:A,kind:'actor_test_held_handler',recipient_email:email(replacement)},
    {company_id:A,kind:'actor_test_retest_week',recipient_email:email(replacement)},
  ])
  await sweep()
  expect(await open()).toMatchObject([{id:uid(711),assigned_to:replacement},{id:uid(712),assigned_to:replacement}])
  expect(await deadlines()).toEqual(before)
})
