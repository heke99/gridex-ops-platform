// Simulation finding 20261029-3f1a8ab1/claude-track2/015, port of PR #938 (no masterplan ID).
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const forward = 'supabase/migrations/20261215200000_contract_termination_first_notice_wins.sql'
const company = '00000000-0000-0000-0000-00000000c001'
const customer = '00000000-0000-0000-0000-00000000a001'
const contract = '00000000-0000-0000-0000-00000000b001'
const actor = '00000000-0000-0000-0000-00000000d001'

// Isolated command execution on synthetic rows. Only the columns the command
// reads or writes are modelled; other production triggers, RLS and PostgREST
// stay outside this proof.
const harness = `
  create schema auth; create schema extensions;
  create role anon; create role authenticated; create role service_role;
  create function auth.role() returns text language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
  create function extensions.digest(value text, algorithm text) returns bytea
    language sql immutable as $$ select sha256(convert_to(value, 'UTF8')) $$;
  create table public.customer_contracts (
    id uuid primary key, company_id uuid not null, customer_id uuid not null,
    status text not null, lifecycle_stage text, starts_at date, actual_start_date date, signed_at timestamptz,
    locked_at timestamptz, signature_snapshot_sha256 text, contract_publication_version_id uuid,
    contract_product_version_id uuid, legal_bundle_version_id uuid, contract_price_snapshot_id uuid,
    ends_at date, ended_at timestamptz, termination_notice_date date, termination_reason text,
    withdrawal_requested_at timestamptz, rejected_reason text, status_reason_code text,
    metadata jsonb default '{}'::jsonb, updated_by uuid, updated_at timestamptz);
  create table public.customer_contract_events (
    id uuid primary key default gen_random_uuid(), company_id uuid not null,
    customer_contract_id uuid not null, customer_id uuid not null, event_type text not null,
    happened_at timestamptz not null, note text, metadata jsonb, actor_user_id uuid,
    created_at timestamptz not null default clock_timestamp());
  create table public.domain_events (
    id uuid primary key default gen_random_uuid(), company_id uuid, event_type text,
    aggregate_type text, aggregate_id uuid, actor_user_id uuid, source text,
    idempotency_key text unique, payload jsonb);
  create table public.event_outbox (
    id uuid primary key default gen_random_uuid(), company_id uuid, domain_event_id uuid unique,
    destination_type text, destination_key text, payload jsonb);
  -- 20261124005300
  create schema gridex_contract_notice_receipts;
  create table gridex_contract_notice_receipts.receipts (
    event_id uuid primary key references public.customer_contract_events(id) on delete cascade,
    recorded_order bigint generated always as identity unique,
    company_id uuid not null, customer_id uuid not null, contract_id uuid not null,
    notice_received_on date not null, planned_contract_end_on date, stored_ended_at timestamptz,
    check (isfinite(notice_received_on)),
    check (planned_contract_end_on is null or (
      isfinite(planned_contract_end_on) and planned_contract_end_on >= notice_received_on
      and stored_ended_at is not null and isfinite(stored_ended_at))));
`


const calendar = fs.readFileSync('supabase/migrations/20261215402000_contract_notice_calendar_days.sql', 'utf8')

describe.each(['date', 'timestamptz'])('contract calendar with %s columns', (type) => {
  let db: PGlite
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(harness.replace(/\b(starts_at|ends_at|termination_notice_date) date/g, '$1 ' + type))
    await db.exec(fs.readFileSync('__tests__/fixtures/contract-event-command-4871ff7a.sql', 'utf8'))
    await db.exec(fs.readFileSync(forward, 'utf8'))
    await db.exec(calendar)
    await db.exec("set time zone 'UTC'; select set_config('request.jwt.claim.role', 'service_role', false)")
  }, 30000)
  afterAll(async () => { await db.close() })
  beforeEach(async () => {
    await db.exec('truncate public.customer_contracts, public.customer_contract_events, public.domain_events, public.event_outbox, gridex_contract_notice_receipts.receipts')
    await db.query("insert into public.customer_contracts(id,company_id,customer_id,status) values ($1,$2,$3,'active')", [contract, company, customer])
  })
  const record = (at: string, key: string, metadata = {}) => db.query(
    `select public.gridex_record_customer_contract_event_v1($1,$2,$3,'termination_notice_received',
      $4::timestamptz,null,$5::jsonb,$6,null,$7)`,
    [company, contract, customer, at, JSON.stringify(metadata), actor, key])

  it.each([
    ['2026-03-01', '2026-03-01T10:00:00Z', '2026-03-01T16:00:00Z', '2026-02-28T22:59:59Z'],
    ['2026-03-29', '2026-03-28T23:00:00Z', '2026-03-29T01:30:00Z', '2026-03-28T22:59:59Z'],
    ['2026-10-25', '2026-10-24T22:00:00Z', '2026-10-25T01:30:00Z', '2026-10-24T21:59:59Z'],
  ])('uses the Swedish start day %s', async (day, start, received, tooEarly) => {
    await db.query('update public.customer_contracts set starts_at=$1', [type === 'date' ? day : start])
    await expect(record(tooEarly, 'early')).rejects.toThrow('termination_notice_before_contract_start')
    await record(received, 'first')
    await record(received, 'repeat')
    expect((await db.query('select notice_received_on::text as day from gridex_contract_notice_receipts.receipts')).rows).toEqual([{ day }])
  })

  it('applies the same calendar to the direct writer and protects an existing notice', async () => {
    await db.query('update public.customer_contracts set starts_at=$1', [type === 'date' ? '2026-03-01' : '2026-03-01T10:00:00Z'])
    await expect(db.exec("update public.customer_contracts set termination_notice_date='2026-02-28'")).rejects.toThrow('termination_notice_before_contract_start')
    await db.exec("update public.customer_contracts set termination_notice_date='2026-03-01'")
    await expect(db.exec('update public.customer_contracts set termination_notice_date=null')).rejects.toThrow('termination_notice_already_recorded')
  })

  it.each([
    ['2026-03-29', '2026-03-28T23:00:00Z', '2026-03-29T01:30:00Z'],
    ['2026-10-25', '2026-10-24T22:00:00Z', '2026-10-25T01:30:00Z'],
  ])('recognizes a direct midnight notice on %s on replay', async (day, midnight, later) => {
    await db.query('update public.customer_contracts set actual_start_date=$1, signed_at=$2', [day, midnight])
    await db.query('update public.customer_contracts set termination_notice_date=$1', [type === 'date' ? day : midnight])
    await record(later, 'same-day')
    await record(later, 'another-key')
    const retained = await db.query('select termination_notice_date = $1 as unchanged from public.customer_contracts',
      [type === 'date' ? day : midnight])
    expect(retained.rows).toEqual([{ unchanged: true }])
    expect((await db.query('select notice_received_on::text as day from gridex_contract_notice_receipts.receipts')).rows).toEqual([{ day }])
  })

  it('audits the Swedish day of an earlier direct notice', async () => {
    await db.query('update public.customer_contracts set termination_notice_date=$1',
      [type === 'date' ? '2026-09-01' : '2026-08-31T22:15:00Z'])
    await record('2026-08-19T22:15:00Z', 'correct', { override: true, override_reason: 'Documented correction' })
    const audit = await db.query<{ entry: unknown }>(`select metadata->'termination_notice_override' as entry from public.customer_contract_events`)
    expect(audit.rows[0].entry).toMatchObject({ previous_termination_notice_date: '2026-09-01', new_termination_notice_date: '2026-08-20' })
  })

  it('keeps the Swedish day on first write and retry from Tokyo', async () => {
    await db.exec("set time zone 'Asia/Tokyo'")
    try {
      await record('2026-03-28T23:15:00Z', 'tokyo-first')
      await record('2026-03-28T23:15:00Z', 'tokyo-retry')
      const day = type === 'date' ? 'termination_notice_date' : "(termination_notice_date at time zone 'Europe/Stockholm')::date"
      const result = await db.query(`select ${day}::text as day, current_setting('TimeZone') as zone from public.customer_contracts`)
      expect(result.rows).toEqual([{ day: '2026-03-29', zone: 'Asia/Tokyo' }])
    } finally {
      await db.exec("set time zone 'UTC'")
    }
  })

  it('keeps both audit dates as calendar dates', async () => {
    await record('2026-09-01T10:00:00Z', 'first')
    await record('2026-08-19T22:15:00Z', 'correct', { override: true, override_reason: 'Documented correction' })
    const audit = (await db.query<{ entry: unknown }>(`select metadata->'termination_notice_override' as entry
      from public.customer_contract_events where metadata ? 'termination_notice_override'`)).rows
    expect(audit).toHaveLength(1)
    expect(audit[0].entry).toMatchObject({ previous_termination_notice_date: '2026-09-01', new_termination_notice_date: '2026-08-20' })
  })

  it('refuses to rewrite a different predecessor', async () => {
    await expect(db.exec(calendar)).rejects.toThrow('query returned no rows')
    await db.exec('rollback')
  })
})
