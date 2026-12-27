import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { functionDdl, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { createInboundMailTask } from '@/lib/inbound-mail/inboundTaskFactory'

const port = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: port }))

const db = new PGlite()
const id = (n: number) => '60000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, customer, request, sent, mail, reply, other] = [1, 2, 3, 4, 5, 6, 7].map(id)
const migration = '20270120679133_inbound_review_and_overdue_evidence.sql'
const states = async () => (await db.query<{ status: string; metadata: Record<string, unknown> }>(
  'select status, metadata from customer_operation_tasks order by task_type, id')).rows

beforeAll(async () => {
  await db.exec([
    'create role service_role bypassrls; create role anon; create role authenticated;',
    'create schema gridex_ack_authority; create schema gridex_received_sources;',
    ...['public.ediel_messages', 'public.outbound_requests', 'public.customer_operation_tasks',
      'public.ediel_manual_review_items', 'public.inbound_email_messages', 'public.inbound_ediel_parse_results',
      'gridex_ack_authority.applied_receipts', 'gridex_ack_authority.source_correlations',
      'gridex_received_sources.normal_switch_confirmations'].map(tableDdl),
    ...tableIndexes('public.ediel_manual_review_items'),
    functionDdl('public.gridex_record_inbound_overdue_task_v1'),
    'grant select,insert,update on all tables in schema public to service_role;',
    readMigration(migration),
  ].join('\n'))
  port.from.mockImplementation(pgliteServiceClient(() => db).from)
}, 30_000)

beforeEach(async () => {
  await db.exec(`
    truncate public.ediel_messages, public.outbound_requests, public.customer_operation_tasks,
      public.ediel_manual_review_items, public.inbound_email_messages, public.inbound_ediel_parse_results, gridex_ack_authority.applied_receipts,
      gridex_ack_authority.source_correlations, gridex_received_sources.normal_switch_confirmations;
    insert into inbound_email_messages (id,company_id) values ('${mail}','${company}');
    insert into outbound_requests (id,company_id,customer_id,request_type,message_family,message_code,status,sent_at,external_reference)
      values ('${request}','${company}','${customer}','supplier_switch','PRODAT','Z03','sent','2026-03-01 09:00Z','ORD-1');
    insert into ediel_messages (id,company_id,customer_id,outbound_request_id,direction,message_family,message_code,status,
        sender_ediel_id,receiver_ediel_id,interchange_reference,external_reference,message_sent_at)
      values ('${sent}','${company}','${customer}','${request}','outbound','PRODAT','Z03','sent','10001','10002','UNB-1','ORD-1','2026-03-01 09:00Z');
  `)
})
afterAll(() => db.close())

it('keeps company reviews visible once while in review, without copying private mail fields', async () => {
  const input = { companyId: company, title: 'Kontrollera', description: 'private body',
    metadata: { inboundEmailMessageId: mail, parseResultId: id(8), parsed: { body: 'private body' } } }
  await createInboundMailTask({ ...input, companyId: null })
  expect((await db.query('select * from ediel_manual_review_items')).rows).toEqual([])
  await createInboundMailTask(input)
  await db.exec("update ediel_manual_review_items set status='in_review'")
  await createInboundMailTask(input)
  const { rows } = await db.query('select * from ediel_manual_review_items')
  expect(rows).toEqual([expect.objectContaining({ company_id: company, issue_type: 'inbound_ediel_mail_review',
    status: 'in_review', payload: expect.objectContaining({ inboundEmailMessageId: mail }) })])
  expect(JSON.stringify(rows)).not.toContain('private body')
})

it.each(['open','in_progress','blocked','action_required'])('counts %s in the same company, customer and source', async status => {
  const input = { companyId: company, customerId: customer, title: 'Kontrollera', metadata: { inboundEmailMessageId: mail } }
  await createInboundMailTask(input)
  await db.query('update customer_operation_tasks set status=$1', [status])
  await createInboundMailTask(input)
  await createInboundMailTask({ ...input, customerId: other })
  expect(await states()).toHaveLength(2)
})

const monitor = async () => db.query("select gridex_record_inbound_overdue_task_v1($1,$2,'ack_overdue','2026-03-01 10:00Z',30)", [company, request])
async function incoming(family = 'CONTRL') {
  await db.query(`insert into ediel_messages (id,company_id,customer_id,outbound_request_id,inbound_email_message_id,direction,
    message_family,message_code,status,sender_ediel_id,receiver_ediel_id,message_received_at,
    business_match_status,ack_outcome,parsed_payload,validation_report)
    values ($1,$2,$3,$4,$5,'inbound',$6,$7,'received','10002','10001','2026-03-01 10:30Z',
      'matched',$8,$9::jsonb,$10::jsonb)`,
  [reply, company, customer, request, mail, family, family === 'PRODAT' ? 'Z04' : family,
    family === 'PRODAT' ? null : 'positive', { references: family === 'CONTRL' ? { UCI: ['UNB-1'] } : { ACW: ['ORD-1'] } },
    { canonicalAck: { family, outcome: 'positive' } }])
}

const linkAck = () => db.query(`update ediel_messages set related_message_id=$1, ack_outcome='positive',
  acknowledged_at='2026-03-01 10:30Z', contrl_status='accepted' where id=$2`, [reply, sent])

it('resolves an overdue ACK on the exact matched send, preserves evidence and reopens on regression', async () => {
  await monitor()
  await db.exec("update customer_operation_tasks set status='in_progress'; update outbound_requests set status='sent'")
  await monitor()
  expect(await states()).toHaveLength(1)
  await incoming()
  await linkAck()
  expect(await states()).toMatchObject([{ status: 'done', metadata: { autoResolution: { replyId: reply, outboundId: sent } } }])
  await linkAck()
  await db.query("update ediel_messages set ack_outcome=null, related_message_id=null, acknowledged_at=null where id=$1", [sent])
  expect(await states()).toMatchObject([{ status: 'open', metadata: { previousResolution: { replyId: reply } } }])
})

it.each([
  "company_id='" + other + "'", "customer_id='" + other + "'", "environment='production'",
  "outbound_request_id='" + other + "'", "business_match_status='business_unresolved'",
  "sender_ediel_id='99999'", "sender_sub_address='wrong'", "message_received_at='2026-03-01 08:59Z'",
  "parsed_payload='{\"references\":{\"UCI\":[\"WRONG\"]}}'", "ack_outcome='negative'",
])('refuses unrelated or incomplete ACK evidence (%s)', async change => {
  await monitor()
  await incoming()
  await db.exec("update ediel_messages set " + change + " where direction='inbound'")
  await linkAck()
  expect(await states()).toMatchObject([{ status: 'open' }])
})

it('closes only Z04 and missing-anchor tasks on the matched request, never overdue ACK or another customer', async () => {
  await monitor()
  await incoming('PRODAT')
  await db.query(`insert into customer_operation_tasks(company_id,customer_id,task_type,title,metadata)
    select $1::uuid, c, k, 'Z04L', jsonb_build_object('createdBy','ediel_z04l_registry_monitor','monitor','z04_overdue',
      'sourceId',$3::text,'outboundRequest', jsonb_build_object('id',$3::text,'company_id',$1::text))
    from unnest(array[$2::uuid,$4::uuid]) c cross join unnest(array['ediel_z04_overdue','ediel_z04l_anchor_missing']) k`,
  [company, customer, request, other])
  const confirm = (entityId: string) => db.query("update outbound_requests set status='confirmed',response_payload=$1 where id=$2",
    [{ inboundCode: 'Z04', inboundFamily: 'PRODAT', inboundEmailMessageId: mail,
      outboundMatch: { status: 'matched', entityId, entityType: 'outbound_request' } }, request])
  await confirm(other)
  expect((await states()).every(row => row.status === 'open')).toBe(true)
  await confirm(request)
  const { rows } = await db.query("select customer_id,task_type from customer_operation_tasks where status='done' order by task_type")
  expect(rows).toEqual(['ediel_z04_overdue','ediel_z04l_anchor_missing'].map(task_type => ({ customer_id: customer, task_type })))
  await db.query("update outbound_requests set status='acknowledged', response_payload='{}' where id=$1", [request])
  expect((await states()).every(row => row.status === 'open')).toBe(true)
  expect((await states()).filter(row => row.metadata.previousResolution)).toHaveLength(2)
})

it('rejects a mail belonging to another company and never falls back to copying the body', async () => {
  await expect(createInboundMailTask({ companyId: other, title: 'Review', metadata: { inboundEmailMessageId: mail } }))
    .rejects.toThrow('company_level_review_item_failed')
  expect((await db.query('select * from ediel_manual_review_items')).rows).toEqual([])
})

it('does not insert on a failed duplicate lookup', async () => {
  await db.exec('revoke select on public.customer_operation_tasks from service_role')
  try {
    await expect(createInboundMailTask({ companyId: company, customerId: customer, title: 'Review', metadata: { sourceId: mail } }))
      .rejects.toThrow('inbound_task_insert_failed')
  } finally {
    await db.exec('grant select on public.customer_operation_tasks to service_role')
  }
  expect(await states()).toHaveLength(0)
})

it('does not settle a superseded send or a pending application acknowledgement', async () => {
  await monitor()
  await incoming()
  await db.query("update ediel_messages set requires_aperak=true where id=$1", [sent])
  await linkAck()
  expect(await states()).toMatchObject([{ status: 'open' }])
  await db.query("update ediel_messages set requires_aperak=false where id=$1", [sent])
  await db.query(`insert into ediel_messages(company_id,customer_id,outbound_request_id,direction,message_family,message_code,status,message_sent_at)
    values ($1,$2,$3,'outbound','PRODAT','Z03','sent','2026-03-01 10:15Z')`, [company, customer, request])
  await linkAck()
  expect(await states()).toMatchObject([{ status: 'open' }])
})

it('uses the original document reference for a late APERAK', async () => {
  await monitor()
  await incoming('APERAK')
  await db.query(`update ediel_messages set requires_aperak=true,related_message_id=$1,ack_outcome='positive',
    acknowledged_at='2026-03-01 10:30Z',aperak_status='accepted' where id=$2`, [reply, sent])
  expect(await states()).toMatchObject([{ status: 'done', metadata: { autoResolution: { family: 'APERAK' } } }])
})

it('requires a final, accepted, correlated native ACK receipt', async () => {
  await monitor()
  await incoming()
  await db.query(`insert into gridex_ack_authority.source_correlations
    (ack_message_id,source_message_id,company_id,environment,ack_payload_hash,source_payload_hash,canonical_assessment_id,
     ack_family,ack_outcome,ack_scope,acknowledged_references,scope_outcomes,actor_user_id)
    values ($1,$2,$3,'test','synthetic','synthetic',$4,'CONTRL','positive','interchange','["UNB-1"]','[]',$5)`,
  [reply, sent, company, id(8), id(9)])
  const receipt = (finalAckReached: boolean) => db.query(
    'insert into gridex_ack_authority.applied_receipts(ack_message_id,result) values ($1,$2)',
    [reply, { sourceAccepted: finalAckReached, finalAckReached, sourceMessage: { id: sent } }])
  await receipt(false)
  expect(await states()).toMatchObject([{ status: 'open' }])
  await db.exec('truncate gridex_ack_authority.applied_receipts')
  await receipt(true)
  expect(await states()).toMatchObject([{ status: 'done', metadata: { autoResolution: { replyId: reply } } }])
})

it('requires a matching native switch, linked original and Z04, not just confirmed status', async () => {
  await incoming('PRODAT')
  await db.query("update outbound_requests set status='confirmed',source_type='supplier_switch_request',source_id=$1", [id(8)])
  await db.query(`insert into customer_operation_tasks(company_id,customer_id,task_type,title,metadata)
    values ($1,$2,'ediel_z04_overdue','Z04L',$3)`, [company, customer, { createdBy: 'ediel_z04l_registry_monitor',
    monitor: 'z04_overdue', sourceId: request, outboundRequest: { id: request, company_id: company } }])
  const receipt = (switchId: string) => db.query(`insert into gridex_received_sources.normal_switch_confirmations
      (source_message_id,period_id,company_id,switch_id,original_message_id,original_payload_hash,contract_id,protected_contract_hash,
       source_object,legal_context,market_start_at,confirmed_period,confirmed_switch)
      values ($1,$2,$3,$4,$5,'synthetic',$6,'synthetic','{}','{}',now(),'{}','{}')`,
  [reply,id(9),company,switchId,sent,id(10)])
  await receipt(other)
  expect(await states()).toMatchObject([{ status: 'open' }])
  await db.exec('truncate gridex_received_sources.normal_switch_confirmations')
  await receipt(id(8))
  expect(await states()).toMatchObject([{ status: 'done', metadata: { autoResolution: { replyId: reply } } }])
})

it('rejects a foreign canonical message before it can reserve the global review key', async () => {
  await incoming()
  const input = { companyId: other, title: 'Review', taskType: 'ediel_inbound_ack_conflict',
    metadata: { inboundEdielMessageId: reply } }
  await expect(createInboundMailTask(input)).rejects.toThrow('company_level_review_item_failed')
  await createInboundMailTask({ ...input, companyId: company })
  const { rows } = await db.query('select company_id from ediel_manual_review_items')
  expect(rows).toEqual([{ company_id: company }])
})

it('accepts a replay in a new envelope in the same company, never a foreign envelope', async () => {
  await incoming()
  await db.query("update ediel_messages set raw_payload='synthetic ACK' where id=$1", [reply])
  await db.query(`insert into inbound_email_messages(id,company_id,raw_edifact_payload) values ($1,$2,'synthetic ACK'), ($3,$4,'synthetic ACK')`,
    [id(50),company,id(51),other])
  const review = (mailId:string) => createInboundMailTask({ companyId: company, title: 'Review', taskType: 'ediel_inbound_ack_conflict',
    metadata: { inboundEdielMessageId: reply, inboundEmailMessageId: mailId } })
  await expect(review(id(51))).rejects.toThrow('company_level_review_item_failed')
  await db.query("insert into inbound_email_messages(id,company_id,raw_edifact_payload) values ($1,$2,'another ACK')", [id(52),company])
  await expect(review(id(52))).rejects.toThrow('company_level_review_item_failed')
  await review(id(50))
  await review(mail)
  const { rows } = await db.query('select company_id,ediel_message_id from ediel_manual_review_items')
  expect(rows).toEqual([{ company_id: company, ediel_message_id: reply }])
})
