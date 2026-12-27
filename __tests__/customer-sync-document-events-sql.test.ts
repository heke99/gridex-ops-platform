// API-88. Exercise the stored document, event and webhook transaction behind POST /customer/sync.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { functionDdl, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'

const company = '10000000-0000-4000-8000-000000000001'
const customer = '20000000-0000-4000-8000-000000000001'
const client = '30000000-0000-4000-8000-000000000001'
const contract = '40000000-0000-4000-8000-000000000001'
const first = '50000000-0000-4000-8000-000000000001'
const second = '50000000-0000-4000-8000-000000000002'

let db: PGlite
beforeAll(async () => {
  db = new PGlite()
  // Only the customer lookup surfaces and pgcrypto entry points are local stand-ins.
  await db.exec(`
    create schema extensions;
    create function extensions.digest(value bytea, algorithm text) returns bytea language sql immutable as
      $$ select sha256(value) where algorithm = 'sha256' $$;
    create function extensions.gen_random_bytes(n integer) returns bytea language sql volatile as
      $$ select uuid_send(gen_random_uuid()) where n = 16 $$;
    create table customers(id uuid primary key, company_id uuid, merged_into_customer_id uuid);
    create table customer_contracts(id uuid primary key, company_id uuid, customer_id uuid);
    create table customer_sites(id uuid primary key, company_id uuid, customer_id uuid);
    create table metering_points(id uuid primary key, company_id uuid, customer_id uuid, customer_site_id uuid, site_id uuid);
    insert into customers(id,company_id) values ('${customer}','${company}');
    insert into customer_contracts values ('${contract}','${company}','${customer}');
  `)
  await db.exec(functionDdl('public.portal_document_reference_value_v1'))
  for (const table of ['public.integration_api_clients', 'public.customer_documents', 'public.domain_events', 'public.event_outbox']) {
    await db.exec(tableDdl(table))
    for (const ddl of tableIndexes(table)) await db.exec(ddl)
  }
  await db.exec(functionDdl('public.integration_api_scope_present_v1'))
  await db.exec(functionDdl('public.gridex_create_customer_sync_document_v1'))
  await db.query(`insert into integration_api_clients(id,company_id,name,key_prefix,secret_hash,scopes)
    values ($1,$2,'Synthetic client','synthetic','test-only',array['customer_sync.write'])`, [client, company])
}, 30_000)

beforeEach(async () => { await db.exec('truncate event_outbox, domain_events, customer_documents') })
afterAll(async () => { await db.close() })

type Receipt = { kind: string; documentId: string; eventId?: string; outboxId?: string; replayed?: boolean }
async function write(id: string, reference: string, type: string) {
  const document = {
    contract_id: contract, title: 'Synthetic ' + type, document_type: type, status: 'active',
    metadata: { document_reference: reference }, raw_payload: {},
  }
  const result = await db.query<{ receipt: Receipt }>(`
    select public.gridex_create_customer_sync_document_v1($1,$2,$3,$4,$5::jsonb,'synthetic-number','local-subject') as receipt
  `, [company, customer, client, id, JSON.stringify(document)])
  return result.rows[0].receipt
}

async function counts() {
  const result = await db.query(`select
    (select count(*)::int from customer_documents) as documents,
    (select count(*)::int from domain_events) as events,
    (select count(*)::int from event_outbox) as jobs`)
  return result.rows[0]
}

it('API-88 preserves a separate document.created and queued webhook per document on one contract after replay', async () => {
  const one = await write(first, 'document-a', 'agreement')
  const two = await write(second, 'document-b', 'confirmation')
  expect(one).toMatchObject({ kind: 'created', documentId: first, replayed: false })
  expect(two).toMatchObject({ kind: 'created', documentId: second, replayed: false })
  expect(one.eventId).not.toBe(two.eventId)
  expect(one.outboxId).not.toBe(two.outboxId)
  expect(await write(second, 'document-b', 'confirmation')).toEqual({ ...two, replayed: true })
  expect(await write(first, 'document-a', 'agreement')).toEqual({ ...one, replayed: true })
  const retry = await write('50000000-0000-4000-8000-000000000003', 'document-a', 'agreement')
  expect(retry).toMatchObject({ kind: 'existing', documentId: first })
  expect(await counts()).toEqual({ documents: 2, events: 2, jobs: 2 })
  const linked = await db.query(`select d.id as document, e.id as event, e.idempotency_key as key, o.id as job
    from customer_documents d
    join domain_events e on e.company_id=d.company_id and e.subject_customer_id=d.customer_id
      and e.payload->>'document_id'=d.id::text and e.payload->>'document_type'=d.document_type
      and e.payload->>'contract_id'=d.contract_id::text and e.event_type='document.created'
    join event_outbox o on o.company_id=e.company_id and o.domain_event_id=e.id
      and o.destination_type='webhook' and o.destination_key='webhook_fanout_v1' and o.status='queued'
    where d.contract_id=$1 and d.customer_id=$2 and d.company_id=$3 order by d.id`, [contract, customer, company])
  expect(linked.rows).toEqual([one, two].map(({ documentId, eventId, outboxId }) => ({
    document: documentId, event: eventId, job: outboxId,
    key: `tenant-sync:document-created:v1:${company}:${customer}:${documentId}`,
  })))
})

it('API-88 rejects a changed payload on the same document id and keeps the original receipt', async () => {
  const original = await write(first, 'document-a', 'agreement')
  await expect(write(first, 'document-a', 'confirmation')).rejects.toThrow('customer_sync_document_creation_receipt_conflict')
  expect(await write(first, 'document-a', 'agreement')).toEqual({ ...original, replayed: true })
  expect(await counts()).toEqual({ documents: 1, events: 1, jobs: 1 })
})

it('API-88 commits neither document nor event when its webhook insert fails', async () => {
  await db.exec('alter table event_outbox add constraint simulated_outbox_error check (false)')
  try {
    await expect(write(first, 'document-a', 'agreement')).rejects.toThrow('simulated_outbox_error')
  } finally {
    await db.exec('alter table event_outbox drop constraint simulated_outbox_error')
  }
  expect(await counts()).toEqual({ documents: 0, events: 0, jobs: 0 })
})
