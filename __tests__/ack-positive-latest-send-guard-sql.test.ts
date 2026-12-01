// masterplan: ACK-01
// Forward migration 20261201200020 runs in PGlite against declared column ports of
// outbound_requests/ediel_messages (types as in supabase/schema.sql). Triggers, RLS
// and the full schema graph are not installed; lock serialization is proven natively.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const forward = readFileSync('supabase/migrations/20261201200020_ack_positive_outcome_latest_send_guard.sql', 'utf8')
const id = (n: number) => `30000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), other = id(2), request = id(3), send1 = id(4), send2 = id(5)
let db: PGlite

const apply = async (input: { company?: string; send?: string; status?: string } = {}) => (await db.query<{ result: string }>(
  'select public.gridex_apply_positive_ack_to_latest_send_v1($1,$2,$3,$4,$5,$6) as result',
  [input.company ?? company, request, input.send ?? send2, input.status ?? 'application_accepted', JSON.stringify({ canonicalAck: { outcome: 'positive' } }), '2026-12-01T10:00:00Z'],
)).rows[0]!.result
const requestRow = async () => (await db.query<Record<string, unknown>>('select status, failure_reason, failed_at, acknowledged_at from public.outbound_requests where id = $1', [request])).rows[0]!

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.outbound_requests(id uuid primary key, company_id uuid, status text not null default 'queued',
      response_payload jsonb not null default '{}'::jsonb, acknowledged_at timestamptz, failed_at timestamptz, failure_reason text,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now());
    create table public.ediel_messages(id uuid primary key, company_id uuid, direction text not null, message_family text not null,
      outbound_request_id uuid, message_sent_at timestamptz, created_at timestamptz not null default now());
  `)
  await db.exec(forward)
})
afterAll(async () => { await db.close() })

beforeEach(async () => {
  await db.exec('truncate public.outbound_requests, public.ediel_messages')
  await db.query(`insert into public.outbound_requests(id, company_id, status, failure_reason, failed_at) values ($1, $2, 'sent', 'old', '2026-11-01T00:00:00Z')`, [request, company])
  await db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, outbound_request_id, message_sent_at) values
    ($1, $4, 'outbound', 'PRODAT', $3, '2026-11-01T10:00:00Z'), ($2, $4, 'outbound', 'PRODAT', $3, '2026-11-02T10:00:00Z'),
    ($5, $6, 'outbound', 'PRODAT', $3, '2026-11-09T10:00:00Z'), ($7, $4, 'outbound', 'APERAK', $3, '2026-11-20T10:00:00Z')`,
  [send1, send2, request, company, id(6), other, id(7)])
})

describe('gridex_apply_positive_ack_to_latest_send_v1', () => {
  it('applies a positive outcome correlated to the latest send', async () => {
    expect(await apply()).toBe('applied')
    expect(await requestRow()).toMatchObject({ status: 'application_accepted', failure_reason: null, failed_at: null })
  })

  it('never moves a resent request from an ACK for an earlier send', async () => {
    expect(await apply({ send: send1 })).toBe('superseded_send')
    expect(await requestRow()).toMatchObject({ status: 'sent', failure_reason: 'old' })
  })

  it('reports business responses and rejections without changing them', async () => {
    for (const [status, result] of [['confirmed', 'business_response'], ['business_response_received', 'business_response'], ['syntax_rejected', 'rejected'], ['application_rejected', 'rejected']]) {
      await db.query('update public.outbound_requests set status = $2 where id = $1', [request, status])
      expect(await apply()).toBe(result)
      expect((await requestRow()).status).toBe(status)
    }
  })

  it('stays tenant scoped and rejects non-positive targets', async () => {
    expect(await apply({ company: other })).toBe('missing')
    await expect(apply({ status: 'application_rejected' })).rejects.toThrow('ack_positive_latest_send_status_invalid')
  })

  it('is security definer with a fixed empty search_path and executable only by service_role', async () => {
    const { rows } = await db.query<Record<string, unknown>>(`
      select p.prosecdef, p.proconfig,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
        has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_proc p where p.proname = 'gridex_apply_positive_ack_to_latest_send_v1'`)
    expect(rows).toEqual([{ prosecdef: true, proconfig: ['search_path=""'], anon: false, authenticated: false, service: true }])
  })
})
