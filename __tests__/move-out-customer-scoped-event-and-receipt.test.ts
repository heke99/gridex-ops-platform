// API-60, API-62: the move-out domain event key is scoped per customer like the
// receipt, and a SQL replay returns the original receipt status, not the
// case's current workflow status.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const MIGRATION = 'supabase/migrations/20261201160000_move_out_customer_scoped_event_key_and_receipt_status.sql'

const company = '00000000-0000-4000-8000-000000000001'
const customerA = '00000000-0000-4000-8000-000000000002'
const customerB = '00000000-0000-4000-8000-000000000003'
const client = '00000000-0000-4000-8000-000000000004'

let db: PGlite

async function install(withFix: boolean) {
  const original = readFileSync('supabase/migrations/20260730153000_customer_portal_api_production_completion.sql', 'utf8')
  const commandDefinition = original.match(/create or replace function public\.gridex_submit_customer_move_out_v1\([\s\S]*?\n\$\$;/)?.[0]
  expect(commandDefinition).toBeTruthy()
  await db.exec(`
    create schema auth;
    create function auth.role() returns text language sql as $$ select 'service_role'::text $$;
    create table public.customers (id uuid, company_id uuid, external_customer_id text, customer_number text);
    create table public.customer_sites (id uuid default gen_random_uuid(), company_id uuid, customer_id uuid, facility_reference text);
    create table public.customer_contracts (id uuid);
    create table public.customer_portal_completions (
      company_id uuid, api_client_id uuid, customer_id uuid, completion_type text,
      idempotency_key text, request_hash text, completion_reference text default gen_random_uuid()::text,
      status text, created_at timestamptz default now(), id uuid default gen_random_uuid(),
      site_id uuid, submitted_payload jsonb, result_payload jsonb, linked_case_id uuid, updated_at timestamptz
    );
    create table public.customer_cases (
      id uuid default gen_random_uuid(), company_id uuid, customer_id uuid, site_id uuid, customer_contract_id uuid,
      case_type text, status text, priority text, title text, description text, next_action text, source text, metadata jsonb
    );
    create table public.domain_events (
      id uuid default gen_random_uuid(), company_id uuid, event_type text, aggregate_type text,
      aggregate_id text, subject_customer_id uuid, source text, idempotency_key text, payload jsonb
    );
    -- Same definition as the deployed index.
    create unique index domain_events_idempotency_key_idx on public.domain_events (idempotency_key) where idempotency_key is not null;
    create table public.event_outbox (
      company_id uuid, domain_event_id uuid, destination_type text, destination_key text, payload jsonb
    );
    create table public.audit_logs (
      company_id uuid, actor_user_id uuid, entity_type text, entity_id text, action text,
      new_values jsonb, metadata jsonb
    );
  `)
  await db.exec(commandDefinition!)
  await db.exec(readFileSync('supabase/migrations/20261122152000_move_out_stockholm_receipt_replay.sql', 'utf8'))
  await db.exec(readFileSync('supabase/migrations/20261122154500_coalesce_active_move_out_submissions.sql', 'utf8'))
  if (withFix) await db.exec(readFileSync(MIGRATION, 'utf8'))
  await db.query("insert into customers values ($1, $3, 'cust-a', null), ($2, $3, 'cust-b', null)", [customerA, customerB, company])
  await db.query("insert into customer_sites (company_id, customer_id, facility_reference) values ($1, $2, 'site-a'), ($1, $3, 'site-b')", [company, customerA, customerB])
}

async function futureDate() {
  const { rows: [row] } = await db.query<{ day: string }>(
    "select ((statement_timestamp() at time zone 'Europe/Stockholm')::date + 30)::text as day")
  return row.day
}

const submit = (command: Record<string, unknown>) => db.query<{ receipt: Record<string, unknown> }>(
  'select public.gridex_submit_customer_move_out_v1($1::jsonb) as receipt', [JSON.stringify(command)],
)

beforeEach(() => { db = new PGlite() })
afterEach(async () => { await db.close() })

describe.each([
  { withFix: false, label: 'before the fix' },
  { withFix: true, label: 'after the fix' },
])('move-out SQL $label', ({ withFix }) => {
  it('accepts the same API key for two customers of the same API client (API-60)', async () => {
    await install(withFix)
    const day = await futureDate()
    const base = { company_id: company, api_client_id: client, idempotency_key: 'shared-client-key', requested_move_out_date: day }
    await submit({ ...base, customer_id: customerA, facility_reference: 'site-a' })
    const second = submit({ ...base, customer_id: customerB, facility_reference: 'site-b' })
    if (!withFix) {
      await expect(second).rejects.toThrow(/duplicate key|unique/i)
      return
    }
    expect((await second).rows[0].receipt).toMatchObject({ replayed: false, status: 'submitted' })
    const { rows } = await db.query<{ idempotency_key: string; subject_customer_id: string }>(
      'select idempotency_key, subject_customer_id from domain_events order by idempotency_key')
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.idempotency_key).toContain(row.subject_customer_id)
  })

  it('replays the original submitted status after the case moved on (API-62)', async () => {
    await install(withFix)
    const day = await futureDate()
    const command = { company_id: company, api_client_id: client, customer_id: customerA, idempotency_key: 'replay-key', requested_move_out_date: day, facility_reference: 'site-a' }
    const first = (await submit(command)).rows[0].receipt
    await db.query("update customer_portal_completions set status = 'in_review'")
    const replay = (await submit(command)).rows[0].receipt
    expect(replay).toMatchObject({ completion_reference: first.completion_reference, replayed: true, submitted_at: first.submitted_at })
    expect(replay.status).toBe(withFix ? 'submitted' : 'in_review')
  })
})
