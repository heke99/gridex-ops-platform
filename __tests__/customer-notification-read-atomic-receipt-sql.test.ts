// API-177: marking notifications read and storing the replayable receipt commit together.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const forward = readFileSync('supabase/migrations/20261201120200_customer_notification_read_atomic_receipt.sql', 'utf8')
const id = (value: number) => `50000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const company = id(1), otherCompany = id(2), customer = id(3), otherCustomer = id(4), client = id(5)
const ledger = id(6)
const ROUTE = '/api/v1/customer/notifications/read'
let db: PGlite

type Receipt = { status: number; body: { data: { updated_count: number; notification_references: string[]; read_at: string } }; replayed: boolean }

async function markRead(ids: string[], options: { record?: string; owner?: string; subject?: string } = {}) {
  const { rows } = await db.query<{ result: Receipt }>(
    'select public.gridex_mark_customer_notifications_read_v1($1, $2, $3, $4, $5::uuid[], $6::text[]) as result',
    [options.owner ?? company, options.subject ?? customer, client, options.record ?? ledger, ids, ids.map(value => `notification_${value}`)])
  return rows[0].result
}

async function notification(rowId: number, readAt: string | null = null, owner = company, subject = customer) {
  await db.query(`insert into public.customer_notifications(id, company_id, customer_id, title, status, read_at)
    values ($1, $2, $3, 'Synthetic', $4, $5)`, [id(rowId), owner, subject, readAt ? 'read' : 'unread', readAt])
}

async function ledgerRow() {
  return (await db.query<Record<string, unknown>>('select status, response_status, response_body from public.customer_portal_write_idempotency where id = $1', [ledger])).rows[0]
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.customer_notifications (
      id uuid primary key, company_id uuid not null, customer_id uuid not null, title text not null,
      status text not null default 'unread', read_at timestamptz, updated_at timestamptz not null default now());
    create table public.customer_portal_write_idempotency (
      id uuid primary key, company_id uuid not null, api_client_id uuid not null, customer_id uuid,
      route text not null, idempotency_key text not null, request_hash text not null, status text not null,
      response_status integer, response_body jsonb, error_code text, started_at timestamptz not null default now(),
      completed_at timestamptz, updated_at timestamptz not null default now());
    create function public.synthetic_receipt_failure() returns trigger language plpgsql as $$
    begin raise exception 'synthetic receipt failure' using errcode = '08006'; end $$;
  `)
  await db.exec(forward)
})

afterAll(async () => db?.close())

beforeEach(async () => {
  await db.exec(`drop trigger if exists synthetic_receipt_failure on public.customer_portal_write_idempotency;
    truncate public.customer_notifications, public.customer_portal_write_idempotency`)
  await db.query(`insert into public.customer_portal_write_idempotency(id, company_id, api_client_id, customer_id, route, idempotency_key, request_hash, status)
    values ($1, $2, $3, $4, $5, 'synthetic-key', 'synthetic-hash', 'processing')`, [ledger, company, client, customer, ROUTE])
})

describe('gridex_mark_customer_notifications_read_v1', () => {
  it('marks unread rows, keeps read times and completes the ledger with the same receipt', async () => {
    await notification(10)
    await notification(11, '2026-10-01T00:00:00Z')

    const receipt = await markRead([id(10), id(11)])

    expect(receipt).toMatchObject({ status: 200, replayed: false, body: { data: { updated_count: 1 } } })
    expect(receipt.body.data.read_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(await ledgerRow()).toEqual({ status: 'completed', response_status: 200, response_body: receipt.body })
    const { rows } = await db.query<{ id: string; read_at: string }>(
      `select id, to_char(read_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as read_at from public.customer_notifications order by id`)
    expect(rows).toEqual([{ id: id(10), read_at: receipt.body.data.read_at }, { id: id(11), read_at: '2026-10-01T00:00:00.000Z' }])
  })

  it('replays the original receipt instead of recounting after the first attempt committed', async () => {
    await notification(20)
    const first = await markRead([id(20)])
    const second = await markRead([id(20)])

    expect(second).toEqual({ ...first, replayed: true })
    expect(second.body.data.updated_count).toBe(1)
  })

  it('confirms one notification read under two operation keys without resetting the saved time', async () => {
    await notification(60)
    const second = id(61)
    await db.query(`insert into public.customer_portal_write_idempotency(id, company_id, api_client_id, customer_id, route, idempotency_key, request_hash, status)
      values ($1, $2, $3, $4, $5, 'synthetic-key-2', 'synthetic-hash', 'processing')`, [second, company, client, customer, ROUTE])

    const first = await markRead([id(60)])
    const other = await markRead([id(60)], { record: second })

    expect([first.body.data.updated_count, other.body.data.updated_count]).toEqual([1, 0])
    expect(other.body.data.read_at).toBe(first.body.data.read_at)
  })

  it('leaves notifications unread when the receipt cannot be stored', async () => {
    await notification(30)
    await db.exec('create trigger synthetic_receipt_failure before update on public.customer_portal_write_idempotency for each row execute function public.synthetic_receipt_failure()')

    await expect(markRead([id(30)])).rejects.toMatchObject({ code: '08006' })

    const { rows } = await db.query('select status, read_at from public.customer_notifications')
    expect(rows).toEqual([{ status: 'unread', read_at: null }])
    await db.exec('drop trigger synthetic_receipt_failure on public.customer_portal_write_idempotency')
    expect((await markRead([id(30)])).body.data.updated_count).toBe(1)
  })

  it('rolls back when a requested notification is not owned by the customer', async () => {
    await notification(40)
    await notification(41, null, company, otherCustomer)
    await notification(42, null, otherCompany, customer)

    await expect(markRead([id(40), id(41)])).rejects.toThrow(/customer_notification_read_incomplete/)
    await expect(markRead([id(40), id(42)])).rejects.toThrow(/customer_notification_read_incomplete/)
    const { rows } = await db.query<{ status: string }>('select status from public.customer_notifications order by id')
    expect(rows.map(row => row.status)).toEqual(['unread', 'unread', 'unread'])
  })

  it('accepts only the processing ledger row of the same tenant, client, customer and route', async () => {
    await notification(50)

    await expect(markRead([id(50)], { record: id(99) })).rejects.toThrow(/customer_notification_read_ledger_unavailable/)
    await expect(markRead([id(50)], { owner: otherCompany })).rejects.toThrow(/customer_notification_read_ledger_unavailable/)
    await db.exec(`update public.customer_portal_write_idempotency set status = 'failed'`)
    await expect(markRead([id(50)])).rejects.toThrow(/customer_notification_read_ledger_unavailable/)
  })

  it('keeps execute limited to service_role', async () => {
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`
      select r as role, has_function_privilege(r, 'public.gridex_mark_customer_notifications_read_v1(uuid,uuid,uuid,uuid,uuid[],text[])', 'execute') as allowed
        from unnest(array['anon','authenticated','service_role']) r`)
    expect(rows).toEqual([
      { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true },
    ])
  })
})
