// r4456: 13.7, NY.12. Here only the source reader is a fixture. The full chain tests its real refusal.
import { beforeAll, afterAll, beforeEach, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { createCancellationDraftForCase } from '@/lib/customer-cases/engine'
import type { CustomerCaseRow } from '@/lib/customer-cases/types'

const io = vi.hoisted(() => ({ client: {} as ReturnType<typeof pgliteServiceClient>, source: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.client } }))
vi.mock('@/lib/ediel/production/switchCancellationSource', () => ({ readSwitchCancellationSource: io.source }))

const db = new PGlite()
const row = {
  id: 'case', company_id: 'a', customer_id: 'customer', site_id: 'site', metering_point_id: 'point',
  supplier_switch_request_id: 'switch', customer_contract_id: 'contract', outbound_request_id: 'request',
  cancellation_required: true, cancellation_status: 'draft_required'
} as CustomerCaseRow
const basis = {
  status: 'authorized', companyId: 'a', switchRequestId: 'switch', customerId: 'customer', siteId: 'site',
  meteringPointId: 'point', intentId: 'intent', operationId: 'operation', outboundRequestId: 'cancel',
  messageId: 'draft', originalMessageId: 'original', environment: 'test', li: 'LI-A'
}

beforeAll(async () => {
  io.client = pgliteServiceClient(() => db)
  await db.exec(`
    create role service_role;
    create table supplier_switch_requests(company_id text,id text,customer_contract_id text,contract_id text,outbound_z03_message_id text);
    insert into supplier_switch_requests values ('a','switch','contract',null,'original');
    create table ediel_messages(company_id text,id text,switch_request_id text,outbound_request_id text,environment text,intent_id text,
      source_operation_id text,direction text,message_family text,message_code text,customer_id text,transaction_reference text,status text,original_message_id text,site_id text,metering_point_id text);
    insert into ediel_messages values
      ('a','original','switch','request','test',null,null,'outbound','PRODAT','Z03','customer','LI-A','sent',null,'site','point'),
      ('a','draft','switch','cancel','test','intent','operation','outbound','PRODAT','Z03','customer','LI-A','draft','original','site','point'),
      ('b','foreign','switch','cancel','test','intent','operation','outbound','PRODAT','Z03','customer','LI-A','draft','original','site','point');
    create table customer_cases(id text,company_id text,customer_id text,cancellation_required boolean,cancellation_ediel_message_id text,
      cancellation_status text,next_action text,updated_by text,updated_at timestamptz,supplier_switch_request_id text default 'switch');
    grant select,update on all tables in schema public to service_role;
  `)
}, 30000)
beforeEach(async () => {
  await db.exec("truncate customer_cases; insert into customer_cases values ('case','a','customer',true,null,'draft_required')")
  io.source.mockReset().mockResolvedValue(basis)
})
afterAll(() => db.close())

it('kopplar bara det bundna utkastet, en enda gång', async () => {
  expect(await createCancellationDraftForCase(row, 'actor')).toMatchObject({ id: 'draft', company_id: 'a' })
  expect(io.source).toHaveBeenCalledWith({ companyId: 'a', switchRequestId: 'switch', actorUserId: 'actor' })
  expect(await createCancellationDraftForCase(row, 'actor')).toBeNull()
  expect((await db.query('select cancellation_status,cancellation_ediel_message_id from customer_cases')).rows)
    .toEqual([{ cancellation_status: 'draft_created', cancellation_ediel_message_id: 'draft' }])
})

it.each([{ companyId: 'b' }, { switchRequestId: 'wrong' }, { messageId: 'foreign' }, { li: 'other' }, { operationId: 'other' }, { customerId: 'other' }, { environment: 'production' }])(
  'håller fel koppling %o för granskning utan att skapa ett nytt meddelande', async change => {
    io.source.mockResolvedValue({ ...basis, ...change })
    expect(await createCancellationDraftForCase(row, 'actor')).toBeNull()
    expect((await db.query('select cancellation_status,cancellation_ediel_message_id from customer_cases')).rows)
      .toEqual([{ cancellation_status: 'manual_review', cancellation_ediel_message_id: null }])
    expect((await db.query('select id from ediel_messages')).rows).toHaveLength(3)
  })

it('länkar aldrig ett utkast med ett annat original', async () => {
  await db.exec("update ediel_messages set original_message_id='other' where company_id='a' and id='draft'")
  try {
    expect(await createCancellationDraftForCase(row, 'actor')).toBeNull()
  } finally {
    await db.exec("update ediel_messages set original_message_id='original' where company_id='a' and id='draft'")
  }
})
it('skriver inte över ärendet när bytet har ändrats under läsningen', async () => {
  await db.exec("update customer_cases set supplier_switch_request_id='other' where company_id='a' and id='case'")
  expect(await createCancellationDraftForCase(row, 'actor')).toBeNull()
  expect((await db.query('select cancellation_status from customer_cases')).rows).toEqual([{ cancellation_status: 'draft_required' }])
})
