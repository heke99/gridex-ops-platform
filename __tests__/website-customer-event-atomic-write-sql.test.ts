// API-42, API-43: customer event, domain event and webhook queue row are written in one
// transaction with a customer-scoped durable key, and legacy keys are reused per customer.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const forward = readFileSync('supabase/migrations/20261201120100_website_customer_event_atomic_write.sql', 'utf8')
const id = (value: number) => `30000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const key = (value: number) => value.toString(16).padStart(64, '0')
const company = id(1), otherCompany = id(2), customer = id(3), otherCustomer = id(4), client = id(5)
let db: PGlite

function command(overrides: Record<string, unknown> = {}) {
  return {
    company_id: company, api_client_id: client, customer_id: customer, portal_identity_id: null,
    external_customer_id: 'synthetic-external', event_type: 'customer.updated', source: 'website',
    idempotency_key: key(1), legacy_idempotency_key: key(2), payload: { synthetic: true },
    metadata: { event_reference: 'synthetic-ref' }, occurred_at: '2026-11-01T08:00:00Z',
    aggregate_id: 'synthetic-ref', domain_source: 'website_customer_events', domain_payload: { event_reference: 'synthetic-ref' },
    ...overrides,
  }
}

async function record(overrides: Record<string, unknown> = {}) {
  const { rows } = await db.query<{ result: { customer_event_id: string; domain_event_id: string; replayed: boolean } }>(
    'select public.gridex_record_website_customer_event_v1($1::jsonb) as result', [JSON.stringify(command(overrides))])
  return rows[0].result
}

async function counts() {
  const { rows } = await db.query<{ customer_events: number; domain_events: number; event_outbox: number }>(`select
    (select count(*)::int from public.customer_events) as customer_events,
    (select count(*)::int from public.domain_events) as domain_events,
    (select count(*)::int from public.event_outbox) as event_outbox`)
  return rows[0]
}

beforeAll(async () => {
  db = new PGlite()
  // Finite ports of the production columns and unique indexes these writes depend on.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.customer_events (
      id uuid primary key default gen_random_uuid(), company_id uuid not null, api_client_id uuid, customer_id uuid,
      portal_identity_id uuid, external_customer_id text, event_type text not null, source text not null default 'website',
      idempotency_key text, payload jsonb not null default '{}', metadata jsonb not null default '{}',
      occurred_at timestamptz not null default now(), created_at timestamptz not null default now());
    create unique index customer_events_company_idempotency_uidx on public.customer_events (company_id, idempotency_key) where idempotency_key is not null;
    create table public.domain_events (
      id uuid primary key default gen_random_uuid(), company_id uuid, event_type text not null, aggregate_type text not null,
      aggregate_id text not null, subject_customer_id uuid, actor_user_id uuid, source text not null default 'application',
      event_version integer not null default 1, idempotency_key text, payload jsonb not null default '{}',
      occurred_at timestamptz not null default now(), created_at timestamptz not null default now());
    create unique index domain_events_idempotency_key_idx on public.domain_events (idempotency_key) where idempotency_key is not null;
    create table public.event_outbox (
      id uuid primary key default gen_random_uuid(), company_id uuid, domain_event_id uuid not null references public.domain_events(id),
      destination_type text not null, destination_key text, status text not null default 'queued', attempts integer not null default 0,
      max_attempts integer not null default 8, available_at timestamptz not null default now(), payload jsonb not null default '{}',
      created_at timestamptz not null default now(), updated_at timestamptz not null default now());
    create unique index event_outbox_unique_named_destination_idx on public.event_outbox (domain_event_id, destination_type, destination_key) where destination_key is not null;
    create function public.synthetic_outbox_failure() returns trigger language plpgsql as $$
    begin raise exception 'synthetic outbox failure' using errcode = '08006'; end $$;
  `)
  await db.exec(forward)
})

afterAll(async () => db?.close())

beforeEach(async () => {
  await db.exec('drop trigger if exists synthetic_outbox_failure on public.event_outbox; truncate public.event_outbox, public.domain_events, public.customer_events')
})

describe('gridex_record_website_customer_event_v1', () => {
  it('writes the customer event, linked domain event and webhook job together', async () => {
    const result = await record()

    expect(result.replayed).toBe(false)
    expect(await counts()).toEqual({ customer_events: 1, domain_events: 1, event_outbox: 1 })
    const { rows } = await db.query<Record<string, unknown>>(`select d.company_id, d.subject_customer_id, d.idempotency_key,
      d.payload->>'customer_event_id' as link, o.destination_type, o.destination_key, o.status, o.company_id as outbox_company
      from public.domain_events d join public.event_outbox o on o.domain_event_id = d.id`)
    expect(rows).toEqual([{
      company_id: company, subject_customer_id: customer, idempotency_key: `website-event:${key(1)}`,
      link: result.customer_event_id, destination_type: 'webhook', destination_key: 'webhook_fanout_v1', status: 'queued', outbox_company: company,
    }])
  })

  it('rolls back both events when the queue write fails and recovers with the same key', async () => {
    await db.exec('create trigger synthetic_outbox_failure before insert on public.event_outbox for each row execute function public.synthetic_outbox_failure()')
    await expect(record()).rejects.toMatchObject({ code: '08006' })
    expect(await counts()).toEqual({ customer_events: 0, domain_events: 0, event_outbox: 0 })

    await db.exec('drop trigger synthetic_outbox_failure on public.event_outbox')
    const recovered = await record()
    const replay = await record()

    expect(recovered.replayed).toBe(false)
    expect(replay).toEqual({ ...recovered, replayed: true })
    expect(await counts()).toEqual({ customer_events: 1, domain_events: 1, event_outbox: 1 })
  })

  it('repairs a legacy partial write for the same customer instead of duplicating it', async () => {
    await db.query(`insert into public.customer_events(id, company_id, customer_id, event_type, idempotency_key)
      values ($1, $2, $3, 'customer.updated', $4)`, [id(10), company, customer, key(2)])

    const result = await record()

    expect(result).toMatchObject({ customer_event_id: id(10), replayed: true })
    expect(await counts()).toEqual({ customer_events: 1, domain_events: 1, event_outbox: 1 })
    const { rows } = await db.query<{ idempotency_key: string }>('select idempotency_key from public.domain_events')
    expect(rows).toEqual([{ idempotency_key: `website-event:${key(2)}` }])
  })

  it('accepts the same client key for two customers of one company', async () => {
    await db.query(`insert into public.customer_events(id, company_id, customer_id, event_type, idempotency_key)
      values ($1, $2, $3, 'customer.updated', $4)`, [id(20), company, otherCustomer, key(2)])

    const first = await record()
    const second = await record({ customer_id: otherCustomer, idempotency_key: key(3) })

    expect(first.customer_event_id).not.toBe(id(20))
    expect(second).toMatchObject({ customer_event_id: id(20), replayed: true })
    expect(await counts()).toEqual({ customer_events: 2, domain_events: 2, event_outbox: 2 })
  })

  it('never reuses an event of another tenant', async () => {
    await db.query(`insert into public.customer_events(id, company_id, customer_id, event_type, idempotency_key)
      values ($1, $2, $3, 'customer.updated', $4)`, [id(30), otherCompany, customer, key(2)])

    expect((await record()).customer_event_id).not.toBe(id(30))
  })

  it('rejects a domain event key that belongs to another scope', async () => {
    await db.query(`insert into public.domain_events(company_id, subject_customer_id, event_type, aggregate_type, aggregate_id, idempotency_key)
      values ($1, $2, 'customer.updated', 'customer', 'x', $3)`, [otherCompany, customer, `website-event:${key(1)}`])

    await expect(record()).rejects.toThrow(/website_customer_event_scope_mismatch/)
    expect(await counts()).toMatchObject({ customer_events: 0, event_outbox: 0 })
  })

  it.each(['company_id', 'customer_id', 'api_client_id', 'idempotency_key', 'event_type'])('requires %s', async field => {
    await expect(record({ [field]: null })).rejects.toThrow(/website_customer_event_invalid_command/)
  })

  it('keeps execute limited to service_role', async () => {
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`
      select r as role, has_function_privilege(r, 'public.gridex_record_website_customer_event_v1(jsonb)', 'execute') as allowed
        from unnest(array['anon','authenticated','service_role']) r`)
    expect(rows).toEqual([
      { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true },
    ])
  })
})
