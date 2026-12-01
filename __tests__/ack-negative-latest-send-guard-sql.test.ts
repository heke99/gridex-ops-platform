// masterplan: ACK-01
// Forward migration 20261201200010 runs in PGlite against declared column ports of
// outbound_requests/ediel_messages (types as in supabase/schema.sql). Triggers, RLS
// and the full schema graph are not installed; concurrency is proven by the row lock
// only in the native run.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const forward = readFileSync('supabase/migrations/20261201200010_ack_negative_outcome_latest_send_guard.sql', 'utf8')
const id = (n: number) => `20000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), other = id(2), request = id(3), send1 = id(4), send2 = id(5), foreignSend = id(6)
let db: PGlite

const apply = async (input: { company?: string; send?: string; allowed?: string[] | null; status?: string } = {}) => {
  const { rows } = await db.query<{ result: string }>(
    'select public.gridex_apply_negative_ack_to_latest_send_v1($1,$2,$3,$4,$5,$6,$7,$8) as result',
    [input.company ?? company, request, input.send ?? send2, input.status ?? 'application_rejected', input.allowed === undefined ? null : input.allowed,
      JSON.stringify({ canonicalAck: { outcome: 'negative' } }), 'APERAK avvisade meddelandet.', '2026-12-01T10:00:00Z'],
  )
  return rows[0]!.result
}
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
  await db.query(`insert into public.outbound_requests(id, company_id, status, acknowledged_at) values ($1, $2, 'sent', '2026-11-30T00:00:00Z')`, [request, company])
  await db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, outbound_request_id, message_sent_at) values
    ($1, $4, 'outbound', 'PRODAT', $3, '2026-11-01T10:00:00Z'),
    ($2, $4, 'outbound', 'PRODAT', $3, '2026-11-02T10:00:00Z'),
    ($5, $6, 'outbound', 'PRODAT', $3, '2026-11-09T10:00:00Z')`, [send1, send2, request, company, foreignSend, other])
})

describe('gridex_apply_negative_ack_to_latest_send_v1', () => {
  it('applies a negative outcome correlated to the latest send', async () => {
    expect(await apply()).toBe('applied')
    expect(await requestRow()).toMatchObject({ status: 'application_rejected', failure_reason: 'APERAK avvisade meddelandet.', acknowledged_at: null })
  })

  it('never rejects a resent request from an ACK for an earlier send', async () => {
    expect(await apply({ send: send1 })).toBe('superseded_send')
    expect(await requestRow()).toMatchObject({ status: 'sent', failure_reason: null })
  })

  it('ignores ACK, unsent-last ordering and other-tenant rows when choosing the latest send', async () => {
    await db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, outbound_request_id, message_sent_at) values
      ($1, $2, 'outbound', 'CONTRL', $3, '2026-11-20T00:00:00Z'), ($4, $2, 'outbound', 'PRODAT', $3, null)`, [id(7), company, request, id(8)])
    expect(await apply()).toBe('applied')
  })

  it('respects the allowed status list for replays and stays tenant scoped', async () => {
    await db.query(`update public.outbound_requests set status = 'confirmed' where id = $1`, [request])
    expect(await apply({ allowed: ['queued', 'prepared', 'sent', 'application_rejected'] })).toBe('status_mismatch')
    expect((await requestRow()).status).toBe('confirmed')
    expect(await apply({ company: other, send: foreignSend })).toBe('missing')
  })

  it('rejects non-negative target statuses and missing scope', async () => {
    await expect(apply({ status: 'application_accepted' })).rejects.toThrow('ack_negative_latest_send_status_invalid')
    await expect(db.query('select public.gridex_apply_negative_ack_to_latest_send_v1($1,$2,null,$3,null,null,null,null)', [company, request, 'syntax_rejected']))
      .rejects.toThrow('ack_negative_latest_send_scope_required')
  })

  it('is security definer with a fixed empty search_path and executable only by service_role', async () => {
    const { rows } = await db.query<Record<string, unknown>>(`
      select p.prosecdef, p.proconfig,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
        has_function_privilege('service_role', p.oid, 'execute') as service
      from pg_proc p where p.proname = 'gridex_apply_negative_ack_to_latest_send_v1'`)
    expect(rows).toEqual([{ prosecdef: true, proconfig: ['search_path=""'], anon: false, authenticated: false, service: true }])
  })
})
