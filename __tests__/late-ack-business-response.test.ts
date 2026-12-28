// P-11, ACK-06. Exercise the canonical handler and its real database guards,
// including recovery after an interrupted customer or company task insert.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { functionDdl, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { applyCanonicalInboundAckStatusUpdate as applyAck } from '@/lib/inbound-mail/canonicalInboundAckStatusUpdater'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { matchOutboundRequestForInbound } from '@/lib/inbound-mail/inboundMatcher'
import { verifyInboundAckTransportCorrelation } from '@/lib/inbound-mail/inboundAckTransportGuard'

const port = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: port }))

const db = new PGlite()
const service = pgliteServiceClient(() => db)
const id = (n: number) => '60000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, customer, request, sent, mail, other, source, earlier, z04, z04Mail] =
  [1, 2, 3, 4, 5, 7, 8, 9, 10, 11].map(id)
const tables = [
  'public.ediel_messages', 'public.ediel_message_events', 'public.outbound_requests', 'public.customer_operation_tasks',
  'public.supplier_switch_requests', 'public.supplier_switch_events', 'public.grid_owner_data_requests', 'public.ediel_manual_review_items',
  'public.inbound_email_messages', 'public.inbound_ediel_parse_results',
  'gridex_ediel_transport.same_file_requeues_v1',
]

beforeAll(async () => {
  await db.exec([
    'create role service_role bypassrls; create role anon; create role authenticated;',
    'create schema gridex_ediel_transport;',
    ...tables.map(tableDdl),
    ...tableIndexes('public.ediel_manual_review_items'),
    functionDdl('public.gridex_apply_negative_ack_to_latest_send_v1'),
    functionDdl('public.gridex_apply_positive_ack_to_latest_send_v1'),
    functionDdl('gridex_ediel_transport.confirmed_missing_at_v1'),
    functionDdl('gridex_ediel_transport.uncertain_since_confirmed_v1'),
    functionDdl('public.gridex_hold_contrl_after_resend_v1'),
    'grant select,insert,update on all tables in schema public to service_role;',
  ].join('\n'))
}, 30_000)
afterAll(() => db.close())

const confirm = () => db.query(`update outbound_requests set status='confirmed',response_payload=$1,
  acknowledged_at='2026-03-01 10:30Z' where id=$2`,
[{ inboundCode: 'Z04', inboundFamily: 'PRODAT', inboundEmailMessageId: z04Mail,
  outboundMatch: { status: 'matched', entityId: request, entityType: 'outbound_request' } }, request])

beforeEach(async () => {
  port.from.mockReset().mockImplementation(service.from)
  port.rpc.mockReset().mockImplementation(service.rpc)
  await db.exec(`
    truncate ${tables.join(',')};
    insert into inbound_email_messages (id,company_id) values ('${mail}','${company}'), ('${other}','${company}'), ('${z04Mail}','${company}');
    insert into outbound_requests (id,company_id,customer_id,request_type,message_family,message_code,status,sent_at,external_reference,source_type,source_id)
      values ('${request}','${company}','${customer}','supplier_switch','PRODAT','Z03','sent','2026-03-01 09:00Z','ORD-1','supplier_switch_request','${source}');
    insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status,confirmed_start_date)
      values ('${source}','${company}','${customer}','${id(20)}','${id(21)}','Test','accepted','2026-06-01');
    insert into ediel_messages (id,company_id,customer_id,outbound_request_id,direction,message_family,message_code,status,
        sender_ediel_id,receiver_ediel_id,interchange_reference,external_reference,message_sent_at,environment)
      select outgoing.id,'${company}','${customer}','${request}','outbound','PRODAT','Z03','sent','10001','10002',ref,'ORD-1',at,'test'
        from (values ('${sent}'::uuid,'UNB-1','2026-03-01 09:00Z'::timestamptz),('${earlier}'::uuid,'OLD','2026-02-28 09:00Z'::timestamptz)) outgoing(id,ref,at);
    insert into ediel_messages(id,company_id,customer_id,outbound_request_id,inbound_email_message_id,direction,message_family,message_code,status,
        sender_ediel_id,receiver_ediel_id,message_received_at,environment,business_match_status,parsed_payload)
      values ('${z04}','${company}','${customer}','${request}','${z04Mail}','inbound','PRODAT','Z04','received','10002','10001','2026-03-01 10:30Z',
        'test','matched','{"references":{"ACW":["ORD-1"]}}');
  `)
})

const raw = (family: string) => "UNA:+.? 'UNB+UNOC:3+10002:14+10001:14+260301:1200+I++23-DDQ-PRODAT'" +
  (family === 'APERAK'
    ? "UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+++27'RFF+ACW:ORD-1'ERC+42::260'FTX+AAO++314::260+Felaktigt Sekvensnummer 4'UNT+6+1'"
    : "UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+UNB-1+10001:14+10002:14+4'UNT+3+1'") + "UNZ+1+I'"

const run = (family: string, opts: { send?: string | null; email?: string; grid?: boolean; customerless?: boolean } = {}) => applyAck({
  companyId: company, environment: 'test', parsed: parseEdifactPayload(raw(family)), receivedAt: '2026-03-01T12:00:00Z',
  inboundEmailMessageId: opts.email ?? mail,
  outboundMatch: { status: 'matched', entityType: 'outbound_request', entityId: request, confidence: 1, reasons: [],
    correlatedOutboundMessageId: opts.send === undefined ? sent : opts.send,
    candidates: [{ id: request, company_id: company, customer_id: opts.customerless ? null : customer,
      source_type: opts.grid ? 'grid_owner_data_request' : 'supplier_switch_request', source_id: source }] },
  meteringPointMatch: { status: 'missing', entityType: null, entityId: null, confidence: 0, reasons: [], candidates: [] },
})
const rows = async (q: string) => (await db.query(q)).rows
const business = () => rows(`select r.*,s.status as switch_status,s.confirmed_start_date::text as start_date,
  s.failed_at as switch_failed_at from outbound_requests r join supplier_switch_requests s on r.source_id=s.id`)
const tasks = () => rows("select * from customer_operation_tasks where task_type like 'ediel_negative_%'")
const sends = () => rows("select id,ack_outcome,related_message_id,failed_at is not null as failed from ediel_messages where direction='outbound' order by id")

it.each(['APERAK', 'CONTRL'])('preserves Z04 and one urgent task after a first late negative %s and both kinds of retry', async family => {
  await confirm()
  const before = await business()
  const result = await run(family)
  const ack = result.inboundEdielMessageId
  expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'negative_' + family.toLowerCase(), inboundEdielMessageId: expect.any(String) })
  expect(await business()).toEqual(before)
  expect(await sends()).toEqual([
    { id: sent, ack_outcome: 'negative', related_message_id: ack, failed: true },
    { id: earlier, ack_outcome: null, related_message_id: null, failed: false },
  ])
  expect(await rows("select * from ediel_messages where ack_outcome='negative' and direction='inbound'")).toMatchObject([{
    id: ack, company_id: company, raw_payload: raw(family), status: 'failed', processing_status: 'manual_review',
    inbound_email_message_id: mail, outbound_request_id: request, failure_reason: expect.any(String),
  }])
  expect(await tasks()).toMatchObject([{
    company_id: company, customer_id: customer, priority: 'urgent', task_type: 'ediel_negative_' + family.toLowerCase(),
    status: 'open', description: expect.stringMatching(/ändras inte/), metadata: { sourceId: 'ediel-ack:' + ack },
  }])
  for (const status of ['in_progress', 'done']) {
    await db.query("update customer_operation_tasks set status=$1 where task_type like 'ediel_negative_%'", [status])
    const prior = await tasks()
    for (const email of [mail, other]) {
      expect(await run(family, { email })).toMatchObject({ status: 'manual_review', matchStatus: 'ack_exact_replay', inboundEdielMessageId: ack })
      expect(await tasks()).toEqual(prior)
      expect(await business()).toEqual(before)
    }
  }
  expect(await rows('select event_type,event_status from ediel_message_events order by event_type')).toEqual([
    { event_type: 'inbound_mail_processed', event_status: 'warning' },
    { event_type: 'manual_note', event_status: 'warning' },
  ])
})

it.each(['APERAK', 'CONTRL'])('protects business_response_received without a physical send for %s', async family => {
  await db.exec(`insert into grid_owner_data_requests(id,company_id,customer_id,status,response_payload,received_at)
    values ('${source}','${company}','${customer}','received','{"answer":42}','2026-03-01 11:00Z');
    update outbound_requests set source_type='grid_owner_data_request', status='business_response_received',
      response_payload='{"answer":42}', acknowledged_at='2026-03-01 11:00Z'`)
  const state = () => rows('select r.*, to_jsonb(d) as grid_answer from outbound_requests r join grid_owner_data_requests d on r.source_id=d.id')
  const before = await state(), originals = await sends()
  await run(family, { grid: true, send: null })
  await run(family, { grid: true, send: null })
  expect(await state()).toEqual(before)
  expect(await sends()).toEqual(originals)
  expect(await tasks()).toMatchObject([{ priority: 'urgent', status: 'open' }])
})

it('protects a Z04 committed between inbound persistence and the locking SQL function', async () => {
  port.rpc.mockImplementationOnce(async (name: string, args: Record<string, unknown>) => {
    expect(name).toBe('gridex_apply_negative_ack_to_latest_send_v1')
    expect(await rows("select status from ediel_messages where message_family='APERAK'")).toEqual([{ status: 'failed' }])
    await confirm()
    return service.rpc(name, args)
  })
  await run('APERAK')
  expect(await business()).toMatchObject([{ status: 'confirmed', response_payload: { inboundCode: 'Z04' }, switch_status: 'accepted', start_date: '2026-06-01' }])
  expect(await tasks()).toHaveLength(1)
})

it('does not apply an earlier send and preserves its superseded warning', async () => {
  await confirm()
  const originals = await sends()
  expect(await run('APERAK', { send: earlier })).toMatchObject({ matchStatus: 'ack_superseded_send' })
  expect(await sends()).toEqual(originals)
  expect(await tasks()).toHaveLength(0)
  expect(await rows("select payload from ediel_message_events where event_type='manual_note'")).toMatchObject([{ payload: { supersededOutboundSend: true } }])
})

it.each([false, true])('repairs only a missing review on retry (customerless %s)', async customerless => {
  await confirm()
  // A replay arriving in another mail must prove both the tenant and the original EDIFACT.
  await db.query("update inbound_email_messages set environment='test', raw_edifact_payload=$1 where id in ($2,$3)", [raw('APERAK'), mail, other])
  const target = customerless ? 'ediel_manual_review_items' : 'customer_operation_tasks'
  let fail = true
  port.from.mockImplementation(pgliteServiceClient(() => db, { fault: ({ kind, target: table }) => {
    if (fail && table === target && kind === 'insert') { fail = false; throw new Error('injected') }
  } }).from)
  await expect(run('APERAK', { customerless })).rejects.toThrow(customerless ? 'company_level_review_item_failed' : 'canonical_inbound_ack_task_required')
  expect(await tasks()).toHaveLength(0)
  const originals = await sends(), before = await business()
  for (const email of [other, mail]) await run('APERAK', { customerless, email })
  expect(await sends()).toEqual(originals)
  expect(await business()).toEqual(before)
  if (customerless) {
    expect(await tasks()).toHaveLength(0)
    expect(await rows('select * from ediel_manual_review_items')).toMatchObject([{ status: 'open', company_id: company, issue_type: 'ediel_negative_aperak' }])
  } else {
    expect(await tasks()).toMatchObject([{ status: 'open', company_id: company, task_type: 'ediel_negative_aperak' }])
  }
})

it('preserves a grid answer committed between request rejection and the separate source update', async () => {
  await db.exec(`insert into grid_owner_data_requests(id,company_id,customer_id,status) values ('${source}','${company}','${customer}','sent');
    update outbound_requests set source_type='grid_owner_data_request'`)
  port.rpc.mockImplementationOnce(async (name: string, args: Record<string, unknown>) => {
    const result = await service.rpc(name, args)
    expect(result.data).toBe('applied')
    await db.exec(`update outbound_requests set status='business_response_received',response_payload='{"answer":42}',acknowledged_at=now();
      update grid_owner_data_requests set status='received',received_at=now(), response_payload='{"answer":42}'`)
    return result
  })
  const ack = await run('APERAK', { grid: true })
  expect(await sends()).toEqual([
    { id: sent, ack_outcome: 'negative', related_message_id: ack.inboundEdielMessageId, failed: true },
    { id: earlier, ack_outcome: null, related_message_id: null, failed: false },
  ])
  expect(await rows('select * from grid_owner_data_requests')).toMatchObject([{ status: 'received', failed_at: null, response_payload: { answer: 42 } }])
  expect(await tasks()).toHaveLength(1)
})

it.each([
  { customerless: false, stop: 'receipt' }, { customerless: true, stop: 'receipt' },
  { customerless: false, stop: 'warning' }, { customerless: true, stop: 'warning' },
])('repairs only the review when interrupted at $stop (customerless $customerless)', async ({ customerless, stop }) => {
  await confirm()
  await db.query("update inbound_email_messages set environment='test', raw_edifact_payload=$1 where id in ($2,$3)", [raw('APERAK'), mail, other])
  const targetTable = customerless ? 'ediel_manual_review_items' : 'customer_operation_tasks'
  let notes = 0
  port.from.mockImplementation(pgliteServiceClient(() => db, { fault: ({ kind, target }) => {
    if (kind !== 'insert') return
    if (target === 'ediel_message_events' && ++notes === (stop === 'receipt' ? 1 : 2)) throw new Error('interrupted')
    if (target === targetTable) throw new Error('interrupted')
  } }).from)
  await expect(run('APERAK', { customerless })).rejects.toThrow(/canonical_inbound_ack_(event|task)_required|company_level_review_item_failed|inbound_task_insert_failed/)
  const reviews = () => customerless ? rows('select * from ediel_manual_review_items') : tasks()
  expect(await reviews()).toHaveLength(0)
  expect(await rows("select * from ediel_message_events where event_type='manual_note'")).toHaveLength(0)
  const originals = await sends(), before = await business()
  port.from.mockImplementation(service.from)
  for (const email of [mail, other]) {
    expect(await run('APERAK', { customerless, email })).toMatchObject({ matchStatus: 'ack_exact_replay', status: 'manual_review' })
    expect(await reviews()).toMatchObject([{ company_id: company, status: 'open',
      ...(customerless ? { issue_type: 'ediel_negative_aperak' } : { task_type: 'ediel_negative_aperak', customer_id: customer }) }])
    expect(await sends()).toEqual(originals)
    expect(await business()).toEqual(before)
  }
})

it.each(['later', 'missing', 'changed customer'])('does not infer an interrupted task from %s evidence', async reason => {
  await confirm()
  port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'interrupted' } })
  await expect(run('APERAK')).rejects.toThrow('canonical_inbound_ack_request_update_required')
  if (reason !== 'changed customer') await db.query("update outbound_requests set acknowledged_at=$1", [reason === 'later' ? '2026-03-01 13:00Z' : null])
  const originals = await sends(), before = await business()
  const receiptBeforeRetry = await originalReceipts()
  await run('APERAK', { customerless: reason === 'changed customer' })
  if (reason === 'changed customer') expect(await originalReceipts()).toEqual(receiptBeforeRetry)
  expect(await tasks()).toHaveLength(0)
  expect(await rows('select * from ediel_manual_review_items')).toHaveLength(0)
  expect(await sends()).toEqual(originals)
  expect(await business()).toEqual(before)
})

const originalReceipts = () => rows("select * from ediel_messages where direction='inbound' and message_family in ('APERAK','CONTRL') order by id")
const requestState = () => rows('select * from outbound_requests order by id')
const sourceState = () => rows('select * from supplier_switch_requests order by id')
const [secondRequest, secondCustomer, secondSend, secondSource] = [30, 31, 32, 33].map(id)

function receipt(overrides: {
  positive?: boolean; email?: string; target?: string; owner?: string; send?: string | null; evidence?: string
} = {}): Parameters<typeof applyAck>[0] {
  const { target = request, owner = customer, email = mail, send = sent } = overrides
  const body = overrides.positive
    ? raw('CONTRL').replace("+4'UNT", "+1'UNT").replace('+I++', '+P++').replace("+1+I'", "+1+P'")
    : raw('APERAK')
  return {
    companyId: company, environment: 'test', parsed: parseEdifactPayload(body),
    receivedAt: '2026-03-01T12:00:00Z', inboundEmailMessageId: email, outboundMessageId: overrides.evidence,
    outboundMatch: { status: 'matched', entityType: 'outbound_request', entityId: target, confidence: 1, reasons: [],
      correlatedOutboundMessageId: send, candidates: [{ id: target, company_id: company, customer_id: owner,
        source_type: 'supplier_switch_request', source_id: target === request ? source : secondSource }] },
    meteringPointMatch: { status: 'missing', entityType: null, entityId: null, confidence: 0, reasons: [], candidates: [] },
  }
}

it.each([false, true])('a rejection after the positive request RPC wins on the original (Z04 %s)', async confirmed => {
  if (confirmed) await confirm()
  let rejection: string | null = null
  port.rpc.mockImplementationOnce(async (name: string, args: Record<string, unknown>) => {
    expect(name).toBe('gridex_apply_positive_ack_to_latest_send_v1')
    const result = await service.rpc(name, args)
    expect(result.data).toBe(confirmed ? 'business_response' : 'applied')
    const negative = await run('APERAK', { email: other })
    expect(negative.matchStatus).toBe('negative_aperak')
    rejection = negative.inboundEdielMessageId
    return result
  })
  const result = await applyAck(receipt({ positive: true }))
  expect(rejection).toEqual(expect.any(String))
  expect(await sends()).toEqual([
    { id: sent, ack_outcome: 'negative', related_message_id: rejection, failed: true },
    { id: earlier, ack_outcome: null, related_message_id: null, failed: false },
  ])
  expect(await requestState()).toMatchObject([{ status: confirmed ? 'confirmed' : 'application_rejected' }])
  expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_outcome_conflict' })
  expect(await tasks()).toHaveLength(1)
  expect(await rows("select * from customer_operation_tasks where task_type='ediel_inbound_ack_conflict'"))
    .toMatchObject([{ priority: 'urgent', metadata: { inboundEdielMessageId: result.inboundEdielMessageId } }])
})

it('only the correlated original accepts a positive ACK when a newer send appears after the RPC', async () => {
  port.rpc.mockImplementationOnce(async (name: string, args: Record<string, unknown>) => {
    const result = await service.rpc(name, args)
    expect(result.data).toBe('applied')
    await db.query(`insert into ediel_messages(id,company_id,customer_id,outbound_request_id,direction,message_family,message_code,status,
        message_sent_at,environment) values ($1,$2,$3,$4,'outbound','PRODAT','Z03','sent','2026-03-02 09:00Z','test')`,
    [secondSend, company, customer, request])
    return result
  })
  const result = await applyAck(receipt({ positive: true }))
  expect(result.status).toBe('processed')
  expect(await sends()).toEqual([
    { id: sent, ack_outcome: 'positive', related_message_id: result.inboundEdielMessageId, failed: false },
    { id: earlier, ack_outcome: null, related_message_id: null, failed: false },
    { id: secondSend, ack_outcome: null, related_message_id: null, failed: false },
  ])
})

it('several sends without a correlated id require review even when the transport guard knows the latest party', async () => {
  const before = await requestState(), messages = await sends()
  const result = await applyAck(receipt({ positive: true, send: null, evidence: sent }))
  expect(await sends()).toEqual(messages)
  expect(await requestState()).toEqual(before)
  expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_ambiguous_send' })
  expect(await rows("select * from customer_operation_tasks where task_type='ediel_inbound_ack_conflict'"))
    .toMatchObject([{ priority: 'urgent', metadata: { inboundEdielMessageId: result.inboundEdielMessageId } }])
})

it('protects the single original even when only the request reference was matched', async () => {
  await db.query('delete from ediel_messages where id=$1', [earlier])
  // Make the conflicting outcome visible after the request write, before the next statement.
  await db.exec(`create function public.mark_negative() returns trigger language plpgsql as $$
    begin update ediel_messages set ack_outcome='negative', related_message_id='${other}', failed_at=now() where id='${sent}'; return new; end $$;
    create trigger mark_negative after update of status on outbound_requests for each row execute function public.mark_negative();`)
  try {
    const result = await applyAck(receipt({ positive: true, send: null }))
    expect(await sends()).toEqual([{ id: sent, ack_outcome: 'negative', related_message_id: other, failed: true }])
    expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_outcome_conflict' })
  } finally {
    await db.exec('drop trigger mark_negative on outbound_requests; drop function public.mark_negative();')
  }
})

it.each([
  { email: mail, positive: false }, { email: other, positive: false },
  { email: mail, positive: true }, { email: other, positive: true },
])('keeps the first original and both requests intact on rematch (positive $positive, email $email)', async ({ email, positive }) => {
  await confirm()
  await applyAck(receipt({ positive }))
  await db.exec(`insert into outbound_requests (id,company_id,customer_id,request_type,message_family,message_code,status,sent_at,source_type,source_id)
      values ('${secondRequest}','${company}','${secondCustomer}','supplier_switch','PRODAT','Z03','sent','2026-03-01 09:00Z','supplier_switch_request','${secondSource}');
    insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,incoming_supplier_name,status)
      values ('${secondSource}','${company}','${secondCustomer}','${id(41)}','${id(42)}','Test','submitted');
    insert into ediel_messages (id,company_id,customer_id,outbound_request_id,direction,message_family,message_code,status,
        sender_ediel_id,receiver_ediel_id,external_reference,message_sent_at,environment)
      values ('${secondSend}','${company}','${secondCustomer}','${secondRequest}','outbound','PRODAT','Z03','sent','10001','10002','ORD-1','2026-03-01 09:00Z','test');`)
  const originals = await originalReceipts(), requests = await requestState(), switches = await sourceState()
  const messages = await sends(), reviews = await tasks()
  expect(requests).toMatchObject([{ status: 'confirmed' }, { status: 'sent' }])
  port.rpc.mockClear()
  for (const change of [
    { target: secondRequest, owner: secondCustomer, send: secondSend },
    { target: secondRequest, owner: customer, send: secondSend },
    { owner: secondCustomer }, { send: earlier }, { send: null },
  ]) {
    const result = await applyAck(receipt({ positive, email, ...change }))
    expect(await originalReceipts()).toEqual(originals)
    expect(await requestState()).toEqual(requests)
    expect(await sourceState()).toEqual(switches)
    expect(await sends()).toEqual(messages)
    expect(await tasks()).toEqual(reviews)
    expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_target_conflict', inboundEdielMessageId: null })
  }
  expect(port.rpc).not.toHaveBeenCalled()
})

it.each([false, true])('compares the frozen target of the winner of a concurrent insert (23505, positive %s)', async positive => {
  await confirm()
  await applyAck(receipt({ positive }))
  const originals = await originalReceipts(), messages = await sends()
  const [index] = tableIndexes('public.ediel_messages').filter(ddl => ddl.includes('ux_ediel_inbound_interchange_message'))
  await db.exec(index)
  try {
    // The competing original is invisible to the first two reads but visible at INSERT.
    port.from.mockImplementationOnce(() => service.from('ediel_messages').eq('id', id(99)))
      .mockImplementationOnce(() => service.from('ediel_messages').eq('id', id(99)))
    port.rpc.mockClear()
    const result = await applyAck(receipt({ positive, owner: secondCustomer, email: other }))
    expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_target_conflict', inboundEdielMessageId: null })
    expect(port.rpc).not.toHaveBeenCalled()
    expect(await originalReceipts()).toEqual(originals)
    expect(await sends()).toEqual(messages)
  } finally {
    await db.exec('drop index public.ux_ediel_inbound_interchange_message')
  }
})

it.each([
  { correlated: true, previous: null },
  { correlated: false, previous: null },
  { correlated: false, previous: 'positive' },
])('guards the final message write after the last read (correlated $correlated, prior $previous)', async ({ correlated, previous }) => {
  if (!correlated) await db.query('delete from ediel_messages where id=$1', [earlier])
  if (previous) await db.query("update ediel_messages set ack_outcome='positive', contrl_status='accepted' where id=$1", [sent])
  let rejection: string | null = null
  port.from.mockImplementation((table: string) => {
    const query = service.from(table)
    if (table !== 'ediel_messages') return query
    const update = query.update.bind(query)
    query.update = values => {
      const statement = update(values)
      if (!('ack_outcome' in values) || values.ack_outcome !== 'positive') return statement
      // Let the real rejecting handler commit before the pending UPDATE runs.
      const submit = statement.then.bind(statement)
      statement.then = (resolve, reject) => {
        statement.then = submit
        if (rejection) return submit(resolve, reject)
        return run('APERAK', { email: other }).then(negative => {
          rejection = negative.inboundEdielMessageId
          return submit(resolve, reject)
        }, reject)
      }
      return statement
    }
    return query
  })
  const result = await applyAck(receipt({ positive: true, send: correlated ? sent : null }))
  expect(rejection).toEqual(expect.any(String))
  expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_outcome_conflict' })
  expect(await requestState()).toMatchObject([{ status: 'application_rejected' }])
  expect((await sends())[0]).toEqual({ id: sent, ack_outcome: 'negative', related_message_id: rejection, failed: true })
})

it.each([false, true])('an APERAK matching several sends never rejects the request or any send (Z04 %s)', async confirmed => {
  if (confirmed) await confirm()
  else await db.exec("update supplier_switch_requests set status='submitted', confirmed_start_date=null")
  const requests = await requestState(), messages = await sends(), sources = await sourceState()
  const first = await applyAck(receipt({ send: null, evidence: sent }))
  expect(await sends()).toEqual(messages)
  expect(await requestState()).toEqual(requests)
  expect(await sourceState()).toEqual(sources)
  expect(first).toMatchObject({ status: 'manual_review', matchStatus: confirmed ? 'negative_aperak' : 'ack_ambiguous_send' })
  for (const email of [mail, other]) {
    const replay = await applyAck(receipt({ send: null, evidence: sent, email }))
    expect(replay).toMatchObject({ status: 'manual_review', inboundEdielMessageId: first.inboundEdielMessageId })
    expect(await sends()).toEqual(messages)
    expect(await requestState()).toEqual(requests)
    expect(await sourceState()).toEqual(sources)
  }
  expect(await rows("select * from customer_operation_tasks where task_type in ('ediel_negative_aperak', 'ediel_inbound_ack_conflict')")).toMatchObject([{
    title: expect.stringMatching(/^Negativ APERAK/), priority: 'urgent', status: 'open',
    task_type: confirmed ? 'ediel_negative_aperak' : 'ediel_inbound_ack_conflict',
    metadata: { sourceId: 'ediel-ack:' + first.inboundEdielMessageId },
  }])
  expect(await originalReceipts()).toMatchObject([{ id: first.inboundEdielMessageId, ack_outcome: 'negative', raw_payload: raw('APERAK') }])
})

it('only the single verified send can receive a negative ACK when another send appears after the request write', async () => {
  await db.query('delete from ediel_messages where id=$1', [earlier])
  await db.exec(`create function public.add_sibling() returns trigger language plpgsql as $$
    begin insert into public.ediel_messages(id,company_id,customer_id,outbound_request_id,direction,message_family,message_code,status,
        message_sent_at,environment) values ('${secondSend}','${company}','${customer}','${request}','outbound','PRODAT','Z03','sent','2026-03-02 09:00Z','test');
    return new; end $$;
    create trigger add_sibling after update of status on outbound_requests for each row execute function public.add_sibling();`)
  try {
    const result = await applyAck(receipt({ send: null, evidence: sent }))
    expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'negative_aperak' })
    expect(await sends()).toEqual([
      { id: sent, ack_outcome: 'negative', related_message_id: result.inboundEdielMessageId, failed: true },
      { id: secondSend, ack_outcome: null, related_message_id: null, failed: false },
    ])
  } finally {
    await db.exec('drop trigger add_sibling on outbound_requests; drop function public.add_sibling();')
  }
})

it.each([true, false])('a missing negative message write stops the source update and can be retried (direct %s)', async direct => {
  await db.exec(`update supplier_switch_requests set status='submitted', confirmed_start_date=null;
    create function public.skip_rejection() returns trigger language plpgsql as $$ begin return null; end $$;
    create trigger skip_rejection before update on ediel_messages for each row
      when (new.direction='outbound' and new.ack_outcome='negative') execute function public.skip_rejection();`)
  const input = receipt()
  if (direct) input.outboundMatch = { status: 'matched', entityId: sent, entityType: 'ediel_message', confidence: 1, reasons: [],
    candidates: [{ id: sent, outbound_request_id: request, customer_id: customer }] }
  const sources = await sourceState(), messages = await sends()
  try {
    await expect(applyAck(input)).rejects.toThrow('canonical_inbound_ack_outbound_state_required')
    await expect(applyAck(input)).rejects.toThrow('canonical_inbound_ack_outbound_state_required')
    expect(await sends()).toEqual(messages)
    expect(await sourceState()).toEqual(sources)
    expect(await tasks()).toHaveLength(0)
    expect(await originalReceipts()).toMatchObject([{ ack_outcome: 'negative', raw_payload: raw('APERAK') }])
  } finally {
    await db.exec('drop trigger skip_rejection on ediel_messages; drop function public.skip_rejection();')
  }
  const result = await applyAck(input)
  expect(await sends()).toEqual([
    { id: sent, ack_outcome: 'negative', related_message_id: result.inboundEdielMessageId, failed: true },
    { id: earlier, ack_outcome: null, related_message_id: null, failed: false },
  ])
  expect(await sourceState()).toMatchObject([{ status: direct ? 'submitted' : 'rejected' }])
  expect(await tasks()).toHaveLength(1)
})

it('holds repeated ACW across two originals even when the real transport guard identifies one party', async () => {
  await db.exec(tableDdl('public.inbound_ediel_match_attempts') +
    ' grant select,insert on public.inbound_ediel_match_attempts to service_role;')
  const input = receipt()
  const lookup = { companyId: company, environment: 'test' as const, parsed: input.parsed, inboundEmailMessageId: mail }
  const outboundMatch = await matchOutboundRequestForInbound(lookup)
  expect(outboundMatch).toMatchObject({ status: 'matched', entityId: request, entityType: 'outbound_request' })
  expect(outboundMatch.correlatedOutboundMessageId).toBeUndefined()
  const guard = await verifyInboundAckTransportCorrelation({ ...lookup, outboundMatch })
  expect(guard).toMatchObject({ ok: true, outboundMessageId: sent })
  const requests = await requestState(), messages = await sends()
  const result = await applyAck({ ...input, outboundMatch, outboundMessageId: guard.outboundMessageId })
  expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_ambiguous_send' })
  expect(await sends()).toEqual(messages)
  expect(await requestState()).toEqual(requests)
  expect(port.rpc).not.toHaveBeenCalled()
})

it.each([false, true])('a previously ambiguous original cannot adopt the last remaining send (positive %s)', async positive => {
  const requestOnly = receipt({ positive, send: null, evidence: sent })
  expect(await applyAck(requestOnly)).toMatchObject({ matchStatus: 'ack_ambiguous_send' })
  await db.query('delete from ediel_messages where id=$1', [earlier])
  const originals = await originalReceipts(), requests = await requestState(), messages = await sends()
  for (const email of [mail, other]) {
    const replay = await applyAck({ ...requestOnly, inboundEmailMessageId: email })
    expect(replay).toMatchObject({ status: 'manual_review', matchStatus: 'ack_target_conflict', inboundEdielMessageId: null })
    expect(await originalReceipts()).toEqual(originals)
    expect(await sends()).toEqual(messages)
    expect(await requestState()).toEqual(requests)
  }
  expect(port.rpc).not.toHaveBeenCalled()
})

it('a negative ACK with no original cannot reject the request or the waiting switch', async () => {
  await db.exec("delete from ediel_messages where direction='outbound'; update supplier_switch_requests set status='submitted', confirmed_start_date=null")
  const requests = await requestState(), sources = await sourceState()
  const result = await applyAck(receipt({ send: null }))
  expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_ambiguous_send' })
  expect(await requestState()).toEqual(requests)
  expect(await sourceState()).toEqual(sources)
  expect(await originalReceipts()).toMatchObject([{ id: result.inboundEdielMessageId, raw_payload: raw('APERAK') }])
})

it.each([false, true])('a newer send committed before the lock supersedes the only earlier send (positive %s)', async positive => {
  await db.query('delete from ediel_messages where id=$1', [earlier])
  const before = await requestState(), sources = await sourceState()
  port.rpc.mockImplementationOnce(async (name: string, args: Record<string, unknown>) => {
    await db.query(`insert into ediel_messages(id,company_id,customer_id,outbound_request_id,direction,message_family,message_code,status,
        message_sent_at,environment) values ($1,$2,$3,$4,'outbound','PRODAT','Z03','sent','2026-03-02 09:00Z','test')`,
    [secondSend, company, customer, request])
    return service.rpc(name, args)
  })
  const result = await applyAck(receipt({ positive, send: null, evidence: sent }))
  expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'ack_superseded_send' })
  expect(await requestState()).toEqual(before)
  expect(await sourceState()).toEqual(sources)
  expect(await sends()).toEqual([sent, secondSend].map(id => ({ id, ack_outcome: null, related_message_id: null, failed: false })))
})

it.each([
  { afterLock: false, newMail: false }, { afterLock: true, newMail: false },
  { afterLock: false, newMail: true }, { afterLock: true, newMail: true },
])('repairs interrupted negative APERAK following positive CONTRL (after lock $afterLock, new mail $newMail)', async ({ afterLock, newMail }) => {
  await db.exec("update supplier_switch_requests set status='submitted', confirmed_start_date=null")
  await db.query("insert into inbound_email_messages(id,company_id,environment,raw_edifact_payload) values ($1,$2,'test',$3)", [id(81), company, raw('APERAK')])
  const technical = await applyAck({ ...receipt({ positive: true, email: other }), receivedAt: '2026-03-01T11:00:00Z' })
  expect(technical.status).toBe('processed')
  port.rpc.mockImplementationOnce(async (name: string, args: Record<string, unknown>) => {
    if (afterLock) expect((await service.rpc(name, args)).data).toBe('applied')
    return { data: null, error: { message: 'interrupted' } }
  })
  await expect(applyAck(receipt())).rejects.toThrow('canonical_inbound_ack_request_update_required')
  expect(await requestState()).toMatchObject([{ status: afterLock ? 'application_rejected' : 'syntax_accepted' }])
  expect((await sends())[0]).toMatchObject({ ack_outcome: 'positive', related_message_id: technical.inboundEdielMessageId })
  expect(await tasks()).toHaveLength(0)
  const retry = await applyAck(receipt({ email: newMail ? id(81) : mail }))
  expect(await sends()).toEqual([
    { id: sent, ack_outcome: 'negative', related_message_id: retry.inboundEdielMessageId, failed: true },
    { id: earlier, ack_outcome: null, related_message_id: null, failed: false },
  ])
  expect(await requestState()).toMatchObject([{ status: 'application_rejected' }])
  expect(await sourceState()).toMatchObject([{ status: 'rejected' }])
  expect(await tasks()).toMatchObject([{ priority: 'urgent', task_type: 'ediel_negative_aperak' }])
  await db.exec("update customer_operation_tasks set status='done' where task_type='ediel_negative_aperak'")
  const handled = await tasks()
  for (const email of [id(81), mail]) {
    await applyAck(receipt({ email }))
    expect(await tasks()).toEqual(handled)
  }
})

it.each([false, true])('repairs a superseded-send warning on a new mail exactly once (positive %s)', async positive => {
  const requests = await requestState(), messages = await sends()
  let notes = 0
  port.from.mockImplementation(pgliteServiceClient(() => db, { fault: ({ kind, target }) => {
    if (kind === 'insert' && target === 'ediel_message_events' && ++notes === 2) throw new Error('interrupted')
  } }).from)
  await expect(applyAck(receipt({ positive, send: earlier }))).rejects.toThrow('canonical_inbound_ack_event_required')
  const warnings = () => rows("select * from ediel_message_events where event_type='manual_note'")
  expect(await warnings()).toEqual([])
  port.from.mockImplementation(service.from)
  for (const email of [other, other, mail]) {
    const result = await applyAck(receipt({ positive, send: earlier, email }))
    expect(await warnings()).toMatchObject([{ event_status: 'warning', ediel_message_id: result.inboundEdielMessageId,
      payload: { supersededOutboundSend: true, correlatedOutboundMessageId: earlier } }])
    expect(await requestState()).toEqual(requests)
    expect(await sends()).toEqual(messages)
    expect(await tasks()).toHaveLength(0)
  }
})

it.each(['later', 'same instant', 'different target', 'application acceptance'])('a negative replay cannot replace a positive with %s evidence', async reason => {
  port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'interrupted' } })
  await expect(applyAck(receipt())).rejects.toThrow('canonical_inbound_ack_request_update_required')
  const positive = receipt({ positive: true, email: other })
  const at = reason === 'later' ? '13' : reason === 'same instant' ? '12' : '11'
  const technical = await applyAck({ ...positive, receivedAt: `2026-03-01T${at}:00:00Z` })
  if (reason === 'different target') await db.query(`update ediel_messages set validation_report =
    jsonb_set(validation_report, '{positiveAckTarget,outboundMessageId}', to_jsonb($1::text)) where id=$2`,
  [earlier, technical.inboundEdielMessageId])
  if (reason === 'application acceptance') await db.query("update ediel_messages set aperak_status='accepted' where id=$1", [sent])
  const requests = await requestState(), messages = await sends(), sources = await sourceState()
  port.rpc.mockClear()
  const retry = await applyAck({ ...receipt(), receivedAt: '2026-03-02T18:00:00Z' })
  expect(retry).toMatchObject({ status: 'manual_review', matchStatus: 'ack_exact_replay' })
  expect(port.rpc).not.toHaveBeenCalled()
  expect(await sends()).toEqual(messages)
  expect(await sourceState()).toEqual(sources)
  expect(await requestState()).toEqual(requests)
  expect(await tasks()).toHaveLength(0)
})

it('checks the exact earlier CONTRL again when writing the send after the request lock', async () => {
  await applyAck({ ...receipt({ positive: true, email: other }), receivedAt: '2026-03-01T11:00:00Z' })
  port.rpc.mockResolvedValueOnce({ data: null, error: { message: 'interrupted' } })
  await expect(applyAck(receipt())).rejects.toThrow('canonical_inbound_ack_request_update_required')
  const sources = await sourceState()
  port.rpc.mockImplementationOnce(async (name: string, args: Record<string, unknown>) => {
    const response = await service.rpc(name, args)
    expect(response.data).toBe('applied')
    await db.query("update ediel_messages set related_message_id=$1, acknowledged_at='2026-03-01 14:00Z' where id=$2", [id(82), sent])
    return response
  })
  await expect(applyAck(receipt())).rejects.toThrow('canonical_inbound_ack_outbound_state_required')
  expect((await sends())[0]).toMatchObject({ ack_outcome: 'positive', related_message_id: id(82) })
  expect(await sourceState()).toEqual(sources)
  expect(await tasks()).toHaveLength(0)
})
