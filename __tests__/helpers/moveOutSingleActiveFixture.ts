// Shared synthetic fixture for the move-out single-active rule (K23 follow-up).
// Declares only the columns the API and portal move-out commands read or write,
// then installs the real migrations in order. Used by the PGlite test and by the
// native two-session concurrency test.
import { readFileSync } from 'node:fs'

export const MOVE_OUT_SINGLE_ACTIVE_MIGRATION = 'supabase/migrations/20261203010000_move_out_single_active_submission.sql'

const read = (file: string) => readFileSync(file, 'utf8')

export function moveOutSingleActiveFixtureSql(): string {
  const original = read('supabase/migrations/20260730153000_customer_portal_api_production_completion.sql')
  const apiCommand = original.match(/create or replace function public\.gridex_submit_customer_move_out_v1\([\s\S]*?\n\$\$;/)?.[0]
  if (!apiCommand) throw new Error('move-out API command definition not found')
  const tables = `
    do $roles$ begin
      if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
      if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
      if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
    end $roles$;
    create schema auth; create schema gridex_portal_intake;
    create function auth.role() returns text language sql stable
      as $$ select coalesce(nullif(current_setting('test.jwt_role', true), ''), 'service_role') $$;
    create table auth.users(id uuid primary key, deleted_at timestamptz, banned_until timestamptz);
    create table auth.sessions(id uuid primary key, user_id uuid not null, not_after timestamptz);
    create table public.customers(id uuid primary key, company_id uuid not null, merged_into_customer_id uuid,
      external_customer_id text, customer_number text);
    create table public.customer_portal_accounts(id uuid primary key default gen_random_uuid(), user_id uuid not null,
      customer_id uuid not null, company_id uuid, is_active boolean not null, status text not null, role text not null,
      activated_at timestamptz);
    create table public.customer_sites(id uuid primary key, company_id uuid not null, customer_id uuid not null, facility_reference text);
    create unique index on public.customer_sites(company_id, facility_reference);
    create table public.customer_contracts(id uuid primary key, company_id uuid not null, customer_id uuid not null,
      customer_site_id uuid, site_id uuid, status text not null, customer_contract_reference text);
    create table public.customer_cases(id uuid primary key default gen_random_uuid(), company_id uuid not null, customer_id uuid not null,
      site_id uuid, customer_contract_id uuid, case_type text, status text, priority text, title text, description text,
      reason_category text, next_action text, source text, metadata jsonb not null default '{}');
    create table public.customer_portal_completions(id uuid primary key default gen_random_uuid(), company_id uuid not null,
      customer_id uuid not null, site_id uuid, completion_type text not null, status text not null, submitted_payload jsonb,
      result_payload jsonb, created_by_user_id uuid, api_client_id uuid, idempotency_key text, request_hash text,
      linked_case_id uuid, completion_reference text not null default 'completion_' || substr(md5(random()::text), 1, 12),
      created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
      check (status in ('submitted','in_review','accepted','rejected','cancelled')));
    create unique index on public.customer_portal_completions(company_id, completion_reference);
    create unique index on public.customer_portal_completions(company_id, api_client_id, customer_id, idempotency_key)
      where completion_type = 'move_out' and idempotency_key is not null;
    create table gridex_portal_intake.portal_attempts(company_id uuid not null, customer_id uuid not null, user_id uuid not null,
      attempt_id uuid not null, request_hash bytea not null,
      completion_id uuid not null unique references public.customer_portal_completions(id) on delete cascade,
      primary key(company_id, customer_id, user_id, attempt_id));
    create table public.domain_events(id uuid primary key default gen_random_uuid(), company_id uuid, event_type text,
      aggregate_type text, aggregate_id text, subject_customer_id uuid, source text, idempotency_key text unique, payload jsonb);
    create table public.event_outbox(id uuid primary key default gen_random_uuid(), company_id uuid, domain_event_id uuid unique,
      destination_type text, destination_key text, payload jsonb);
    create table public.audit_logs(id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid,
      entity_type text, entity_id text, action text, new_values jsonb, metadata jsonb);
    create table public.permissions(id uuid primary key default gen_random_uuid(), key text unique, name text not null,
      description text, category text, is_active boolean not null default true);
    create table public.roles(id uuid primary key default gen_random_uuid(), key text unique, name text not null);
    create table public.role_permissions(id uuid primary key default gen_random_uuid(), role_id uuid, role_key text,
      permission_id uuid, permission_key text, effect text not null default 'allow');
    create function public.ediel_require_portal_retention_access_v1(uuid, uuid) returns void language sql as 'select';
  `
  return [
    tables,
    apiCommand,
    read('supabase/migrations/20261122152000_move_out_stockholm_receipt_replay.sql'),
    read('supabase/migrations/20261122154500_coalesce_active_move_out_submissions.sql'),
    read('supabase/migrations/20261201160000_move_out_customer_scoped_event_key_and_receipt_status.sql'),
    read('supabase/migrations/20261202170100_customer_move_out_self_service_and_handler_permission.sql'),
    read(MOVE_OUT_SINGLE_ACTIVE_MIGRATION),
  ].join('\n;\n')
}

/** Today's Stockholm date plus `offset` days, as YYYY-MM-DD. */
export function stockholmDay(offset: number): string {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date())
  const date = new Date(`${today}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}
