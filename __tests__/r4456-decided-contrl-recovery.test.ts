// r4456: NY.03
// Avbrott efter att mottagningen har sparat ett exakt kvitto, före uppdateringen av begäran.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, failNextJob: false }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db, {
  fault({ kind, target }) {
    if (io.failNextJob && kind === 'insert' && target === 'customer_operation_jobs') {
      io.failNextJob = false
      throw Object.assign(new Error('job conflict'), { code: '23505' })
    }
  },
}) }))

import { decideContrlAfterResend, readContrlAfterResend } from '@/lib/ediel/outbox/contrlAfterResend'
import { getEdielMessageById } from '@/lib/ediel/db'
import { processInboundAckMessage } from '@/lib/ediel/flows/inboundAckProcessing'

const company = randomUUID(), customer = randomUUID(), actor = randomUUID()
const seed = (sql: string) => io.db.exec('begin; set local session_replication_role=replica;' + sql + '; commit')
beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await io.db.exec(`set request.jwt.claims='{"role":"service_role"}'`)
  await insertMigrationReferenceRows(io.db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  const guide = readFileSync('supabase/migrations/20261201100200_install_prodat_unused_ack_guide_edition.sql', 'utf8')
  await io.db.exec(guide.match(/^DO \$install\$[\s\S]*?^\$install\$;/m)![0])
  await applyForwardMigration(io.db, '20270120665201_decided_contrl_receipt_recovery')
  await seed(`
    insert into auth.users(id) values ('${actor}');
    insert into public.user_profiles(id,user_status) values ('${actor}','active');
    insert into public.admin_users(user_id,role,is_active) values ('${actor}','super_admin',true);
    insert into public.permissions(key,name) values ('communication.send','Skicka'),('communication.write','Skriv');
    insert into public.companies(id,name,status,is_active) values ('${company}','Prov','active',true);
    insert into public.company_memberships(company_id,user_id,status,is_active,accepted_at) values ('${company}','${actor}','active',true,now());
    insert into public.customers(id,company_id) values ('${customer}','${company}')
  `)
}, 180_000)
afterAll(async () => { await io.db?.close() })

async function fixture(committed = true, followup?: 'supplier_switch_request' | 'grid_owner_data_request' | 'cancellation') {
  const followupId = randomUUID(), site = randomUUID(), point = randomUUID()
  const code = followup === 'supplier_switch_request' || followup === 'cancellation' ? 'Z03' : 'Z09'
  const request = randomUUID(), original = randomUUID(), ack = randomUUID(), outbox = randomUUID(), attempt = randomUUID()
  const ref = original.slice(0, 12)
  await seed(`
    insert into public.outbound_requests(id,company_id,customer_id,request_type,message_family,message_code,status,sent_at,failure_reason,response_payload)
      values ('${request}','${company}','${customer}','customer_masterdata','PRODAT','${code}','waiting_attention',now()-interval '1 hour','Ediel-kvittens saknas','{"retained":true}');
    insert into public.ediel_messages(id,company_id,customer_id,environment,direction,message_family,message_code,status,contrl_status,
      outbound_request_id,related_message_id,immutable_rendered_at,message_sent_at,message_received_at,raw_payload,immutable_payload_hash)
      select id::uuid,'${company}','${customer}','test',direction,family,code,status,contrl,req::uuid,related::uuid,rendered,sent,received,raw,encode(sha256(convert_to(raw,'UTF8')),'hex')
      from (values
        ('${original}','outbound','PRODAT','${code}','failed','failed','${request}',null,now()-interval '2 hours',now()-interval '1 hour',null,
          $o$UNB+UNOC:3+4000:ZZ+54321:ZZ+270120:0800+${ref}++23-DDQ-PRODAT++++1'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+${code}+D1+9'UNT+3+1'UNZ+1+${ref}'$o$),
        ('${ack}','inbound','CONTRL','CONTRL','parsed',null,null,'${original}',null,null,now(),
          $a$UNB+UNOC:3+54321:ZZ+4000:ZZ+270120:0900+A${ref}++23-DDQ-PRODAT++++1'UNH+2+CONTRL:2:2:UN:EDIEL2'UCI+${ref}+4000:ZZ+54321:ZZ+4'UNT+3+2'UNZ+1+A${ref}'$a$)
      ) m(id,direction,family,code,status,contrl,req,related,rendered,sent,received,raw);
    update public.ediel_messages set canonical_rule_pack_id=gen_random_uuid(),rule_profile_version_id=gen_random_uuid(),
      rule_profile_key='PROV',rule_profile_version='1',rule_pack_checksum=repeat('a',64),rule_pack_snapshot='{}',
      communication_route_id=gen_random_uuid(),route_profile_id=gen_random_uuid(),source_operation_id=gen_random_uuid()::text,
      application_reference='23-DDQ-PRODAT',sender_ediel_id='4000',receiver_ediel_id='54321',interchange_reference='${ref}',
      transaction_reference='T1',created_by='${actor}' where id='${original}';
    update public.ediel_messages set validation_report='{"retained":true}' where id='${ack}';
    insert into public.ediel_outbox(id,company_id,ediel_message_id,status,environment,current_send_attempt_id,lock_key)
      values ('${outbox}','${company}','${original}','sent','test','${attempt}','${outbox}');
    insert into gridex_ediel_transport.same_file_requeues_v1(company_id,message_id,outbox_id,may_have_left,actor_user_id,created_at)
      values ('${company}','${original}','${outbox}',true,'${actor}',now()-interval '90 minutes');
    insert into gridex_ediel_inbound_context.receipts(source_message_id,company_id,environment,direction,payload_sha256,source_received_at,observed_at,status,context)
      select id,company_id,environment,direction,immutable_payload_hash,message_received_at,now(),'ready','{"transportEdielId":"4000"}'
      from ediel_messages where id='${original}';
    insert into gridex_ediel_source_rules.receipts(source_message_id,company_id,environment,direction,payload_sha256,evidence)
      select id,company_id,environment,direction,immutable_payload_hash,'{}' from ediel_messages where id='${original}';
    insert into public.ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,payload,status)
      values ('${company}','${ack}','ediel_contrl_after_resend','Prov',
        '{"outboxId":"${outbox}","originalMessageId":"${original}","sendAttemptId":"${attempt}","context":{},"decision":{"outcome":"rejected","decidedBy":"${actor}"}}','resolved');
    insert into gridex_received_sources.sources(source_message_id,company_id,environment,origin,message_code,source_received_at,raw_payload,payload_hash,received_context)
      select id,company_id,environment,'database_insert',message_code,message_received_at,raw_payload,immutable_payload_hash,'{}' from ediel_messages where id='${ack}';
    insert into gridex_received_sources.validation_assessments(id,source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash)
      select id,id,company_id,environment,immutable_payload_hash,facts,encode(sha256(convert_to(facts,'UTF8')),'hex')
      from ediel_messages, (values ('{"syntaxDecision":"accepted","functionalDecision":"accepted","applicationDecision":"accepted"}')) t(facts) where id='${ack}';
  `)
  if (followup) await seed(`
    update public.outbound_requests set source_type='${followup === 'cancellation' ? 'manual' : followup}',source_id='${followupId}',site_id='${site}',metering_point_id='${point}' where id='${request}';
    update public.ediel_messages set site_id='${site}',metering_point_id='${point}' where id='${original}'
  `)
  if (followup === 'supplier_switch_request') await seed(`
    insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status,outbound_z03_message_id)
      values ('${followupId}','${company}','${customer}','${site}','${point}','Prov','submitted','${original}');
    update public.ediel_messages set switch_request_id='${followupId}' where id='${original}'
  `)
  if (followup === 'grid_owner_data_request') await seed(`
    insert into public.grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,status,response_payload)
      values ('${followupId}','${company}','${customer}','${site}','${point}','sent','{"retained":true}')
  `)
  if (followup === 'cancellation') {
    const z03 = randomUUID()
    await seed(`
      insert into public.supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status,outbound_z03_message_id)
        values ('${followupId}','${company}','${customer}','${site}','${point}','Prov','cancellation_requested','${z03}');
      update public.ediel_messages set switch_request_id='${followupId}',original_message_id='${z03}' where id='${original}';
      update public.outbound_requests set request_type='supplier_switch',source_type='manual',source_id=gen_random_uuid() where id='${request}';
      insert into public.customer_cases(company_id,customer_id,supplier_switch_request_id,cancellation_ediel_message_id,cancellation_required,cancellation_status,status,title)
        values ('${company}','${customer}','${followupId}','${original}',true,'draft_created','awaiting_external_response','Prov')
    `)
  }
  if (!committed) await seed(`
    update ediel_messages set status='sent',contrl_status='pending',requires_contrl=true,requires_aperak=false where id='${original}';
    update ediel_messages set related_message_id=null where id='${ack}'
  `)
  else await seed(`
    insert into gridex_ack_authority.source_correlations(ack_message_id,source_message_id,company_id,environment,ack_payload_hash,source_payload_hash,canonical_assessment_id,
      ack_family,ack_outcome,ack_scope,acknowledged_references,scope_outcomes,actor_user_id)
      select a.id,o.id,a.company_id,a.environment,a.immutable_payload_hash,o.immutable_payload_hash,a.id,'CONTRL','negative','interchange',
        '["${ref}"]','[{"reference":"${ref}","outcome":"negative"}]','${actor}'
      from ediel_messages a,ediel_messages o where a.id='${ack}' and o.id='${original}';
    insert into gridex_ack_authority.applied_receipts(ack_message_id,result)
      select '${ack}',jsonb_build_object('version',1,'sourceMessage',to_jsonb(o),'outcome','negative','scope','interchange',
        'scopeOutcomes',c.scope_outcomes,'finalAckReached',false,'sourceAccepted',false,'wholeSourceRejected',true,
        'failureReason','CONTRL negative whole-source acknowledgement','idempotent',false)
      from ediel_messages o join gridex_ack_authority.source_correlations c on c.source_message_id=o.id where o.id='${original}'
  `)
  const decide = () => decideContrlAfterResend({ companyId: company, actorUserId: actor, ackMessageId: ack, outcome: 'rejected', note: 'Besked per telefon' })
  const unfinished = async () => (await readContrlAfterResend({ companyId: company, outboxId: outbox }))[0].unfinished
  const state = async () => (await io.db.query('select status,response_payload from public.outbound_requests where id=$1', [request])).rows[0]
  const events = async () => (await io.db.query("select id from public.outbound_dispatch_events where outbound_request_id=$1 and event_status='failed'", [request])).rows
  const apply = (args: Record<string, unknown> = {}) => pgliteServiceClient(() => io.db).rpc('gridex_apply_decided_contrl_v1', {
    p_company_id: company, p_environment: 'test', p_source_message_id: original, p_ack_message_id: ack, p_actor_user_id: actor, ...args,
  })
  const readSwitch = async () => (await io.db.query('select status,failure_reason,confirmed_start_date from supplier_switch_requests where id=$1', [followupId])).rows[0]
  const readOwner = async () => (await io.db.query('select status,failed_at,response_payload from grid_owner_data_requests where id=$1', [followupId])).rows[0]
  return { request, original, ack, outbox, decide, unfinished, state, events, apply, followupId, readSwitch, readOwner }
}

async function readAck(f: Awaited<ReturnType<typeof fixture>>) {
  const result = await io.db.query(`select status,processing_status,related_message_id,outbound_request_id,customer_id,
      switch_request_id,validated_at,updated_at,updated_by,validation_report,failure_reason
    from public.ediel_messages where id=$1 and company_id=$2`, [f.ack, company])
  const events = await io.db.query(`select id,event_type,event_status,created_by,payload,event_payload
    from public.ediel_message_events where company_id=$1 and ediel_message_id=$2
      and event_type in ('linked','failed','contrl_received') order by event_type`, [company, f.ack])
  return { message: result.rows[0], events: events.rows }
}

async function expectCompletedAck(f: Awaited<ReturnType<typeof fixture>>) {
  const completed = await readAck(f)
  const outcome = { ackOutcome: 'negative', finalAckReached: false, wholeSourceRejected: true, sourceAccepted: false }
  const receipt = { sourceEdielMessageId: f.original, outboundRequestId: f.request, ...outcome }
  expect(completed.message).toMatchObject({
    status: 'failed', processing_status: 'failed', related_message_id: f.original, outbound_request_id: f.request,
    customer_id: customer, validated_at: expect.anything(), updated_by: actor, failure_reason: expect.any(String),
    validation_report: { retained: true, matchedOutboundEdielMessageId: f.original, ...outcome },
  })
  expect(completed.events).toMatchObject([
    { event_type: 'contrl_received', event_status: 'error', created_by: actor, payload: receipt, event_payload: receipt },
    { event_type: 'failed', event_status: 'error', payload: { failureReason: expect.any(String) } },
    { event_type: 'linked', event_status: 'success', payload: { relatedMessageId: f.original, outboundRequestId: f.request } },
  ])
  return completed
}

it('visar beslutet som ofärdigt medan bara kvittensen är sparad', async () => {
  const f = await fixture()
  expect(await f.unfinished()).toBe(true)
})

it('slutför begäran med det lagrade kvittot endast vid manuellt omtag och endast en gång', async () => {
  const f = await fixture()
  const message = (await getEdielMessageById(f.ack, { companyId: company }))!
  expect(await processInboundAckMessage({ message, actorUserId: actor })).toMatchObject({ wholeSourceRejected: true, sourceMessage: { id: f.original } })
  expect(await f.state()).toMatchObject({ status: 'waiting_attention' })
  expect(await f.events()).toHaveLength(0)
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await f.state()).toMatchObject({ status: 'failed', response_payload: {
    retained: true, inboundAckMessageId: f.ack, inboundAckFamily: 'CONTRL', inboundAckOutcome: 'negative',
  } })
  expect(await f.unfinished()).toBe(false)
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await f.events()).toHaveLength(1)
})

it('skriver en enda händelse om kvittot fanns vid avbrottet', async () => {
  const f = await fixture()
  expect(await f.apply()).toMatchObject({ error: null, data: { idempotent: true, requestRecovered: true, outboundRequest: { status: 'failed' } } })
  const completed = await expectCompletedAck(f)
  expect(await f.apply()).toMatchObject({ error: null, data: { idempotent: true, requestRecovered: false } })
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await readAck(f)).toEqual(completed)
  expect(await f.events()).toHaveLength(1)
})

it('sparar avvisning och begäran i samma anrop även första gången', async () => {
  const f = await fixture(false)
  expect(await f.apply()).toMatchObject({ error: null, data: { idempotent: false, outboundRequest: { status: 'failed' } } })
  const completed = await expectCompletedAck(f)
  expect(await f.state()).toMatchObject({ status: 'failed', response_payload: { inboundAckMessageId: f.ack } })
  expect(await f.unfinished()).toBe(false)
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await f.events()).toHaveLength(1)
  expect(await readAck(f)).toEqual(completed)
})

it.each(['parsed', 'failed'])('visar äldre avbrott med färdig begäran och kvittens i %s utan sluthändelse', async status => {
  const f = await fixture()
  await seed(`update public.outbound_requests set status='failed',
    response_payload='{"inboundAckMessageId":"${f.ack}","inboundAckFamily":"CONTRL","inboundAckOutcome":"negative"}' where id='${f.request}'`)
  if (status === 'failed') await seed(`update public.ediel_messages set status='failed',processing_status='failed',
    outbound_request_id='${f.request}',validated_at=now(),failure_reason='CONTRL negative whole-source acknowledgement',
    validation_report='{"retained":true,"matchedOutboundEdielMessageId":"${f.original}","ackOutcome":"negative",
      "wholeSourceRejected":true,"sourceAccepted":false,"finalAckReached":false}' where id='${f.ack}'`)
  expect(await f.unfinished()).toBe(true)
  expect(await f.decide()).toBe('contrl_rejected')
  const completed = await expectCompletedAck(f)
  expect(await f.unfinished()).toBe(false)
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await readAck(f)).toEqual(completed)
  expect(await f.events()).toHaveLength(0)
})

it('bevarar inkommande kvittens med annan bekräftad koppling', async () => {
  const f = await fixture()
  await seed(`update public.ediel_messages set validation_report='{"matchedOutboundEdielMessageId":"${randomUUID()}"}' where id='${f.ack}'`)
  const before = await readAck(f)
  expect(await f.apply()).toMatchObject({ error: { code: '23514' } })
  expect(await readAck(f)).toEqual(before)
  expect(await f.state()).toMatchObject({ status: 'waiting_attention' })
})

it('bevarar tidigare länk vid avbrott och slutför återstående logg en gång', async () => {
  const f = await fixture()
  await seed(`
    update public.ediel_messages set outbound_request_id='${f.request}' where id='${f.ack}';
    insert into public.ediel_message_events(company_id,ediel_message_id,message_id,event_type,event_status,payload)
      values ('${company}','${f.ack}','${f.ack}','linked','success','{"relatedMessageId":"${f.original}","outboundRequestId":"${f.request}"}')
  `)
  const earlier = await readAck(f)
  expect(await f.decide()).toBe('contrl_rejected')
  const completed = await expectCompletedAck(f)
  expect(completed.events[2]).toEqual(earlier.events[0])
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await readAck(f)).toEqual(completed)
})

it('sparar referenser vid beslutet även efter ett avbrott', async () => {
  const f = await fixture()
  await seed(`update public.ediel_messages set interchange_reference='A1',correlation_reference='C1', parsed_payload='{"references":[{"qualifier":"TN","value":"T1"}]}' where id='${f.ack}'`)
  expect(await f.apply()).toMatchObject({ error: null })
  expect(await f.decide()).toBe('contrl_rejected')
  const refs = await io.db.query(`select reference_type,reference_value from public.ediel_business_references where company_id=$1
    and source_message_id=$2 and business_object_type='outbound_request' and business_object_id=$3 order by reference_type`, [company, f.ack, f.request])
  expect(refs.rows).toEqual([
    { reference_type: 'RFF_ACW', reference_value: 'C1' },
    { reference_type: 'RFF_TN', reference_value: 'T1' },
    { reference_type: 'UNB_REF', reference_value: 'A1' },
  ])
})

it.each(['confirmed', 'business_response_received', 'syntax_accepted', 'failed', 'waiting_attention'])(
  'bevarar ett senare besked eller annat vänteskäl (%s)', async status => {
    const f = await fixture()
    await seed(`update outbound_requests set status='${status}',failure_reason='Z04 saknas' where id='${f.request}'`)
    const before = await f.state()
    expect(await f.decide()).toBe('ediel_contrl_decision_failed')
    expect(await f.state()).toEqual(before)
    expect(await f.unfinished()).toBe(true)
    expect(await f.events()).toHaveLength(0)
  })

it.each(['nytt försök', 'ny fil', 'annan kvittens', 'första filen mottagen'])(
  'skriver ingenting vid %s efter beslutet', async change => {
    const f = await fixture()
    if (change === 'nytt försök') await seed(`update ediel_outbox set current_send_attempt_id=gen_random_uuid() where id='${f.outbox}'`)
    if (change === 'ny fil') await seed(`insert into public.ediel_messages(company_id,customer_id,direction,environment,message_family,message_code,status,outbound_request_id,requeue_of_message_id,message_sent_at)
      values ('${company}','${customer}','outbound','test','PRODAT','Z09','sent','${f.request}','${f.original}',now())`)
    if (change === 'annan kvittens') await seed(`update ediel_messages set contrl_status='received' where id='${f.original}'`)
    if (change === 'första filen mottagen') await seed(`update ediel_manual_review_items set payload=jsonb_set(payload,'{decision,outcome}','"first_received"') where ediel_message_id='${f.ack}'`)
    expect(await f.apply()).toMatchObject({ error: { code: change === 'första filen mottagen' ? 'P0002' : '23514' } })
    expect(await f.state()).toMatchObject({ status: 'waiting_attention' })
    expect(await f.events()).toHaveLength(0)
  })

it('kräver rätt bolag, miljö, original och handläggare', async () => {
  const f = await fixture()
  for (const arg of ['p_actor_user_id', 'p_company_id']) {
    expect(await f.apply({ [arg]: randomUUID() })).toMatchObject({ error: { code: '42501' } })
  }
  for (const arg of [{ p_source_message_id: randomUUID() }, { p_ack_message_id: randomUUID() }, { p_environment: 'production' }]) {
    expect(await f.apply(arg)).toMatchObject({ error: { code: 'P0002' } })
  }
  expect(await f.events()).toHaveLength(0)
})

it.each([true, false])('avbrott direkt efter SQL lämnar inget halvfärdigt byte (tidigare kvitto %s)', async committed => {
  const f = await fixture(committed, 'supplier_switch_request')
  expect(await f.apply()).toMatchObject({ error: null, data: { idempotent: committed } })
  expect(await f.readSwitch()).toMatchObject({ status: 'failed' })
  expect((await expectCompletedAck(f)).message).toMatchObject({ switch_request_id: f.followupId })
  expect(await f.unfinished()).toBe(false)
  expect(await f.decide()).toBe('contrl_rejected')
  expect((await io.db.query(`select id from supplier_switch_events where switch_request_id=$1 and event_type='ediel_ack_received'`, [f.followupId])).rows).toHaveLength(1)
})

it.each(['accepted', 'completed', 'rejected', 'manual_followup_required'])('skriver inte över slutligt eller bekräftat byte (%s)', async status => {
  const f = await fixture(true, 'supplier_switch_request')
  await seed(`update supplier_switch_requests set status='${status}',failure_reason='Z04',
    confirmed_start_date=${status === 'manual_followup_required' ? "'2030-01-01'" : 'null'} where id='${f.followupId}'`)
  const before = await f.readSwitch()
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await f.readSwitch()).toEqual(before)
  expect(await f.unfinished()).toBe(false)
})

it('avbrott direkt efter SQL lämnar ingen halvfärdig nätägarbegäran kopplad via utskicket', async () => {
  const f = await fixture(true, 'grid_owner_data_request')
  expect(await f.apply()).toMatchObject({ error: null })
  const failed = await f.readOwner()
  expect(failed).toMatchObject({ status: 'failed', response_payload: { inboundAckMessageId: f.ack, retained: true } })
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await f.readOwner()).toEqual(failed)
})

it.each(['received', 'cancelled'])('skriver inte över avslutad nätägarbegäran (%s)', async status => {
  const f = await fixture(true, 'grid_owner_data_request')
  await seed(`update grid_owner_data_requests set status='${status}' where id='${f.followupId}'`)
  const before = await f.readOwner()
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await f.readOwner()).toEqual(before)
})

it('slutför Z03C efter avbrott mellan SQL och kundärendets aviseringsjobb utan att dubblera', async () => {
  const f = await fixture(true, 'cancellation')
  expect(await f.apply()).toMatchObject({ error: null })
  expect((await io.db.query('select cancellation_status,status,billing_blocked from customer_cases where cancellation_ediel_message_id=$1', [f.original])).rows)
    .toEqual([{ cancellation_status: 'rejected', status: 'manual_follow_up', billing_blocked: true }])
  expect(await f.unfinished()).toBe(true)
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await f.unfinished()).toBe(false)
  expect(await f.decide()).toBe('contrl_rejected')
  expect((await io.db.query("select id from customer_operation_jobs where company_id=$1 and payload->>'source_event_id'=$2",
    [company, 'z03c_rejected:' + f.original])).rows).toHaveLength(1)
  expect((await io.db.query("select id from customer_case_events where company_id=$1 and payload->>'ackMessageId'=$2", [company, f.ack])).rows).toHaveLength(1)
  expect((await io.db.query("select id from audit_logs where company_id=$1 and new_values->>'ackMessageId'=$2", [company, f.ack])).rows).toHaveLength(1)
})

it('bevarar avslutat Z03C-ärende och skapar inget nytt aviseringsjobb', async () => {
  const f = await fixture(true, 'cancellation')
  await seed(`update customer_cases set cancellation_status='accepted',status='resolved',resolved_at=now() where cancellation_ediel_message_id='${f.original}'`)
  expect(await f.decide()).toBe('contrl_rejected')
  expect((await io.db.query('select status,cancellation_status from customer_cases where cancellation_ediel_message_id=$1', [f.original])).rows)
    .toEqual([{ status: 'resolved', cancellation_status: 'accepted' }])
  expect((await io.db.query("select id from customer_operation_jobs where company_id=$1 and payload->>'source_event_id'=$2",
    [company, 'z03c_rejected:' + f.original])).rows).toHaveLength(0)
})

it('första manuella beslutet går hela vägen med en enda ändring av bytet', async () => {
  const f = await fixture(false, 'supplier_switch_request')
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await f.readSwitch()).toMatchObject({ status: 'failed' })
  expect((await expectCompletedAck(f)).message).toMatchObject({ switch_request_id: f.followupId })
  expect(await f.unfinished()).toBe(false)
  expect((await io.db.query(`select id from supplier_switch_events where switch_request_id=$1 and event_type='ediel_ack_received'`, [f.followupId])).rows).toHaveLength(1)
})

it.each(['supplier_switch_request', 'grid_owner_data_request'] as const)('ett nyare utskick skyddar samma ärende (%s)', async kind => {
  const f = await fixture(true, kind)
  await seed(`insert into public.outbound_requests(company_id,customer_id,request_type,source_type,source_id,status,sent_at)
    select company_id,customer_id,request_type,source_type,source_id,'sent',now() from outbound_requests where id='${f.request}'`)
  expect(await f.apply()).toMatchObject({ error: { code: '23514' } })
  expect(await f.state()).toMatchObject({ status: 'waiting_attention' })
  expect(await f.events()).toHaveLength(0)
})

it('bevarar ett byte med inkommen Z04 även när bekräftat datum saknas', async () => {
  const f = await fixture(true, 'supplier_switch_request')
  await seed(`update supplier_switch_requests set inbound_z04_message_id=gen_random_uuid(),status='manual_followup_required' where id='${f.followupId}'`)
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await f.readSwitch()).toMatchObject({ status: 'manual_followup_required' })
})

it('en bytt kundkoppling underkänner hela avvisningen', async () => {
  const f = await fixture(true, 'supplier_switch_request')
  await seed(`update supplier_switch_requests set customer_id=gen_random_uuid() where id='${f.followupId}'`)
  expect(await f.apply()).toMatchObject({ error: { code: '23514' } })
  expect(await f.state()).toMatchObject({ status: 'waiting_attention' })
  expect(await f.events()).toHaveLength(0)
})

it('ett senare avslut efter Z03C-avbrottet får inget aviseringsjobb', async () => {
  const f = await fixture(true, 'cancellation')
  expect(await f.apply()).toMatchObject({ error: null })
  expect(await f.unfinished()).toBe(true)
  await seed(`update customer_cases set status='closed',closed_at=now() where cancellation_ediel_message_id='${f.original}'`)
  expect(await f.unfinished()).toBe(false)
  expect(await f.decide()).toBe('contrl_rejected')
  expect((await io.db.query("select id from customer_operation_jobs where company_id=$1 and payload->>'source_event_id'=$2",
    [company, 'z03c_rejected:' + f.original])).rows).toHaveLength(0)
})

it.each(['cancelled_before_start', 'completed', 'rejected', 'failed'])('ny Z03C-avvisning ändrar inte avgjort byte (%s)', async status => {
  const f = await fixture(true, 'cancellation')
  await seed(`update supplier_switch_requests set status='${status}' where id='${f.followupId}'`)
  expect(await f.decide()).toBe('contrl_rejected')
  expect((await io.db.query('select cancellation_status,status from customer_cases where cancellation_ediel_message_id=$1', [f.original])).rows)
    .toEqual([{ cancellation_status: 'draft_created', status: 'awaiting_external_response' }])
  expect((await io.db.query("select id from customer_operation_jobs where company_id=$1 and payload->>'source_event_id'=$2",
    [company, 'z03c_rejected:' + f.original])).rows).toHaveLength(0)
})

it('avbryter hela Z03C-avvisningen om två aktiva kundärenden har samma koppling', async () => {
  const f = await fixture(true, 'cancellation')
  await seed(`insert into public.customer_cases(company_id,customer_id,supplier_switch_request_id,cancellation_ediel_message_id,cancellation_required,cancellation_status,status,title)
    values ('${company}','${customer}','${f.followupId}','${f.original}',true,'sent','awaiting_external_response','Ytterligare prov')`)
  expect(await f.apply()).toMatchObject({ error: { code: '23514' } })
  expect(await f.state()).toMatchObject({ status: 'waiting_attention' })
  expect(await f.events()).toHaveLength(0)
  expect((await io.db.query("select id from customer_cases where cancellation_ediel_message_id=$1 and cancellation_status='rejected'", [f.original])).rows).toHaveLength(0)
})

it('behåller väntande avisering för redan avvisat kundärende även när bytet senare avslutats', async () => {
  const f = await fixture(true, 'cancellation')
  expect(await f.apply()).toMatchObject({ error: null })
  await seed(`update supplier_switch_requests set status='completed' where id='${f.followupId}'`)
  io.failNextJob = true
  expect(await f.decide()).toBe('ediel_contrl_decision_failed')
  expect(await f.unfinished()).toBe(true)
  expect(await f.decide()).toBe('contrl_rejected')
  expect(await f.unfinished()).toBe(false)
  expect((await io.db.query("select id from customer_operation_jobs where company_id=$1 and payload->>'source_event_id'=$2",
    [company, 'z03c_rejected:' + f.original])).rows).toHaveLength(1)
})
