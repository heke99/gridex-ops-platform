// API-41: the customer event feed returns one representation per linked customer/domain event.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

// Finite table ports with the production column names used by the read model.
// The original read model and the forward migration are executed unchanged.
const original = readFileSync('supabase/migrations/20260809191135_portal_event_keyset_read_model.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261201120000_portal_customer_events_linked_representation.sql', 'utf8')

const id = (value: number) => `20000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), customer = id(3), otherCustomer = id(4)
let db: PGlite

type FeedRow = { id: string; source_table: string; occurred_at: string }

async function page(cursor?: FeedRow & { source_rank: number }, limit = 2) {
  return (await db.query<FeedRow & { source_rank: number }>(
    `select id, source_table, source_rank, occurred_at::text as occurred_at
       from public.portal_customer_events_page_v1($1, $2, $3, $4, $5, $6)`,
    [company, customer, cursor?.occurred_at ?? null, cursor?.source_rank ?? null, cursor?.id ?? null, limit],
  )).rows
}

async function customerEvent(rowId: string, occurredAt: string, owner = company, subject = customer) {
  await db.query(`insert into public.customer_events(id, company_id, customer_id, event_type, occurred_at, created_at)
    values ($1, $2, $3, 'customer.updated', $4, '2026-11-30T12:00:00Z')`, [rowId, owner, subject, occurredAt])
}

async function domainEvent(rowId: string, payload: Record<string, unknown>, owner = company, subject = customer) {
  await db.query(`insert into public.domain_events(id, company_id, subject_customer_id, event_type, aggregate_type, aggregate_id, source, payload, occurred_at, created_at)
    values ($1, $2, $3, 'customer.updated', 'customer', 'synthetic', 'website_customer_events', $4, '2026-11-30T12:00:00Z', '2026-11-30T12:00:00Z')`,
  [rowId, owner, subject, JSON.stringify(payload)])
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.customer_events (
      id uuid primary key, company_id uuid not null, customer_id uuid, event_type text not null,
      source text not null default 'website', payload jsonb not null default '{}', occurred_at timestamptz not null default now(),
      created_at timestamptz not null default now());
    create table public.domain_events (
      id uuid primary key, company_id uuid, subject_customer_id uuid, event_type text not null,
      aggregate_type text not null, aggregate_id text not null, source text not null default 'application',
      payload jsonb not null default '{}', occurred_at timestamptz not null default now(), created_at timestamptz not null default now());
  `)
  await db.exec(original)
  await db.exec(forward)
})

afterAll(async () => db?.close())

beforeEach(async () => {
  await db.exec('truncate public.customer_events, public.domain_events')
})

describe('portal_customer_events_page_v1 linked representation', () => {
  it('returns a back-dated linked event once, with the submitted time, across pages', async () => {
    await customerEvent(id(10), '2026-11-01T08:00:00Z')
    await domainEvent(id(11), { customer_event_id: id(10) })
    await domainEvent(id(12), { note: 'standalone' })
    await customerEvent(id(13), '2026-11-15T08:00:00Z')

    const first = await page()
    const second = await page(first.at(-1))
    const all = [...first, ...second, ...(await page(second.at(-1)))]

    expect(all.map(row => row.id)).toEqual([id(12), id(13), id(10)])
    expect(all.find(row => row.id === id(10))).toMatchObject({ source_table: 'customer_events' })
    expect(all.find(row => row.id === id(10))?.occurred_at).toMatch(/^2026-11-01 08:00:00/)
  })

  it('keeps standalone and unresolvable domain events', async () => {
    await domainEvent(id(20), {})
    await domainEvent(id(21), { customer_event_id: 'not-a-uuid' })
    await domainEvent(id(22), { customer_event_id: id(99) })

    expect((await page(undefined, 10)).map(row => row.id).sort()).toEqual([id(20), id(21), id(22)])
  })

  it('does not let another tenant or customer row hide the domain event', async () => {
    await customerEvent(id(30), '2026-11-01T08:00:00Z', otherCompany, otherCustomer)
    await customerEvent(id(31), '2026-11-01T08:00:00Z', company, otherCustomer)
    await domainEvent(id(32), { customer_event_id: id(30) })
    await domainEvent(id(33), { customer_event_id: id(31) })

    expect((await page(undefined, 10)).map(row => row.id).sort()).toEqual([id(32), id(33)])
  })

  it('keeps execute limited to service_role', async () => {
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`
      select r as role, has_function_privilege(r, 'public.portal_customer_events_page_v1(uuid,uuid,timestamptz,integer,uuid,integer)', 'execute') as allowed
        from unnest(array['anon','authenticated','service_role']) r`)
    expect(rows).toEqual([
      { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true },
    ])
  })
})
