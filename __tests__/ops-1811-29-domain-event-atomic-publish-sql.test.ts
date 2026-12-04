// finding: OPS-1811-29
// OPS-1811-29: the general domain event publisher writes the event and its webhook
// fan-out job in one transaction, tenant-scoped and idempotent per key.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const forward = readFileSync('supabase/migrations/20261203000200_domain_event_atomic_publish.sql', 'utf8')
const id = (value: number) => `40000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), customer = id(3), actor = id(4)
let db: PGlite

type Published = { event: Record<string, unknown>; replayed: boolean }

function command(overrides: Record<string, unknown> = {}) {
  return {
    company_id: company, event_type: 'customer.updated', aggregate_type: 'customer', aggregate_id: customer,
    subject_customer_id: customer, actor_user_id: actor, source: 'application', payload: { synthetic: true },
    idempotency_key: 'synthetic-key-1', ...overrides,
  }
}

async function publish(overrides: Record<string, unknown> = {}) {
  const { rows } = await db.query<{ result: Published }>(
    'select public.gridex_publish_domain_event_v1($1::jsonb) as result', [JSON.stringify(command(overrides))])
  return rows[0].result
}

async function counts() {
  const { rows } = await db.query<{ domain_events: number; event_outbox: number }>(`select
    (select count(*)::int from public.domain_events) as domain_events,
    (select count(*)::int from public.event_outbox) as event_outbox`)
  return rows[0]
}

beforeAll(async () => {
  db = new PGlite()
  // Finite ports of the production columns, unique indexes and outbox insert trigger these writes depend on.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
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
  await db.exec('drop trigger if exists synthetic_outbox_failure on public.event_outbox; truncate public.event_outbox, public.domain_events')
})

describe('gridex_publish_domain_event_v1 (OPS-1811-29)', () => {
  it('writes the event and a queued webhook fan-out job of the same company', async () => {
    const result = await publish()

    expect(result.replayed).toBe(false)
    expect(result.event).toMatchObject({ company_id: company, event_type: 'customer.updated', aggregate_id: customer,
      subject_customer_id: customer, actor_user_id: actor, idempotency_key: 'synthetic-key-1', payload: { synthetic: true } })
    const { rows } = await db.query<Record<string, unknown>>(`select o.company_id, o.domain_event_id, o.destination_type,
      o.destination_key, o.status, o.attempts, o.max_attempts, o.payload from public.event_outbox o`)
    expect(rows).toEqual([{ company_id: company, domain_event_id: result.event.id, destination_type: 'webhook',
      destination_key: 'webhook_fanout_v1', status: 'queued', attempts: 0, max_attempts: 12,
      payload: { event_type: 'customer.updated', aggregate_type: 'customer', aggregate_id: customer } }])
  })

  it('rolls the event back when the fan-out job cannot be written, then recovers with the same key', async () => {
    await db.exec('create trigger synthetic_outbox_failure before insert on public.event_outbox for each row execute function public.synthetic_outbox_failure()')
    await expect(publish()).rejects.toMatchObject({ code: '08006' })
    expect(await counts()).toEqual({ domain_events: 0, event_outbox: 0 })

    await db.exec('drop trigger synthetic_outbox_failure on public.event_outbox')
    const recovered = await publish()
    const replay = await publish()

    expect(recovered.replayed).toBe(false)
    expect(replay).toEqual({ event: recovered.event, replayed: true })
    expect(await counts()).toEqual({ domain_events: 1, event_outbox: 1 })
  })

  it('adds the missing fan-out job to a legacy event written without one', async () => {
    await db.query(`insert into public.domain_events(id, company_id, event_type, aggregate_type, aggregate_id, idempotency_key)
      values ($1, $2, 'customer.updated', 'customer', 'x', 'synthetic-key-1')`, [id(10), company])

    const result = await publish()

    expect(result).toMatchObject({ replayed: true, event: { id: id(10) } })
    expect(await counts()).toEqual({ domain_events: 1, event_outbox: 1 })
  })

  it('refuses a key held by another tenant and writes nothing', async () => {
    await db.query(`insert into public.domain_events(id, company_id, event_type, aggregate_type, aggregate_id, idempotency_key)
      values ($1, $2, 'customer.updated', 'customer', 'x', 'synthetic-key-1')`, [id(20), otherCompany])

    await expect(publish()).rejects.toMatchObject({ code: '23514', message: 'domain_event_scope_mismatch' })
    expect(await counts()).toEqual({ domain_events: 1, event_outbox: 0 })
  })

  it('writes separate events and jobs when no key is given', async () => {
    await publish({ idempotency_key: null })
    await publish({ idempotency_key: null })
    expect(await counts()).toEqual({ domain_events: 2, event_outbox: 2 })
  })

  it.each(['company_id', 'event_type', 'aggregate_type', 'aggregate_id'])('requires %s', async field => {
    await expect(publish({ [field]: null })).rejects.toMatchObject({ code: '22023', message: 'domain_event_invalid_command' })
    expect(await counts()).toEqual({ domain_events: 0, event_outbox: 0 })
  })

  it('keeps execute limited to service_role', async () => {
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`
      select r as role, has_function_privilege(r, 'public.gridex_publish_domain_event_v1(jsonb)', 'execute') as allowed
        from unnest(array['anon','authenticated','service_role']) r`)
    expect(rows).toEqual([
      { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true },
    ])
  })
})
