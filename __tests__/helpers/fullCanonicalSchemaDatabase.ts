// Loads the complete GEN export supabase/schema.sql into PGlite: every table,
// constraint, foreign key, trigger and function. Only platform objects that
// PGlite does not ship (Supabase auth/storage/vault, PostGIS geometry) are
// replaced by minimal stubs, and dump-client meta commands are dropped.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'

export const PLATFORM_STUBS_EXPORT = `
do $$ begin
  create role anon; create role authenticated; create role service_role; create role supabase_admin;
  create role gridex_ediel_certificate_authority_owner; create role gridex_ediel_fixture_authority_owner;
  -- Match the dedicated no-login owner from 20261001000459. No application role changes.
  create role gridex_ediel_retention_owner nologin noinherit bypassrls; create role gridex_ediel_transport_exception_owner;
  create role gridex_price_series_inspection_reader;
exception when duplicate_object then null; end $$;
-- Supabase platform roles named by captured policies (e.g. white_label_platform_memberships_select_v2).
do $$ begin create role authenticator; exception when duplicate_object then null; end $$;
do $$ begin create role dashboard_user; exception when duplicate_object then null; end $$;
do $$ begin create role supabase_privileged_role; exception when duplicate_object then null; end $$;
create schema if not exists extensions;
create function extensions.gen_random_uuid() returns uuid language sql volatile as $$ select pg_catalog.gen_random_uuid() $$;
create function extensions.digest(data text, kind text) returns bytea language sql immutable as
  $$ select case lower(kind) when 'sha256' then pg_catalog.sha256(convert_to(data, 'UTF8')) when 'sha512' then pg_catalog.sha512(convert_to(data, 'UTF8')) else pg_catalog.decode(pg_catalog.md5(data), 'hex') end $$;
create function extensions.digest(data bytea, kind text) returns bytea language sql immutable as
  $$ select case lower(kind) when 'sha256' then pg_catalog.sha256(data) when 'sha512' then pg_catalog.sha512(data) else pg_catalog.decode(pg_catalog.md5(data), 'hex') end $$;
create function extensions.hmac(data text, key text, kind text) returns bytea language sql immutable as
  $$ select pg_catalog.sha256(convert_to(key || data, 'UTF8')) $$;
create function extensions.hmac(data bytea, key bytea, kind text) returns bytea language sql immutable as
  $$ select pg_catalog.sha256(key || data) $$;
create function extensions.gen_random_bytes(n integer) returns bytea language sql volatile as
  $$ select substring(pg_catalog.sha512(convert_to(pg_catalog.gen_random_uuid()::text, 'UTF8')) from 1 for n) $$;
create extension if not exists btree_gist with schema extensions;
create schema auth;
create table auth.users(id uuid primary key default gen_random_uuid(), email text, raw_app_meta_data jsonb default '{}'::jsonb,
  raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now(), deleted_at timestamptz, banned_until timestamptz,
  last_sign_in_at timestamptz, email_confirmed_at timestamptz, phone text, is_sso_user boolean default false, is_anonymous boolean default false);
create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid, created_at timestamptz default now(), updated_at timestamptz, not_after timestamptz, aal text);
create table auth.refresh_tokens(id bigserial primary key, user_id text, session_id uuid, revoked boolean, token text);
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
create schema storage;
create table storage.buckets(id text primary key, name text, public boolean default false, created_at timestamptz default now(),
  file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid,
  metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(), path_tokens text[]);
-- The private schema is not part of the GEN export; its trigger functions are pass-through stubs here.
create schema private;
create function private.ediel_requeue_outbox_after_send_lock_release_trigger() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.ediel_send_lock_state_convergence_trigger() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_complete_tenant_website_receipt_on_launch_ready_v1() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_guard_site_resolution_materialization_v1() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_learn_verified_postal_mapping_from_site_v1() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_partner_customer_event_v2() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_partner_invoice_event_v2() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_partner_poa_event_v2() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_partner_site_event_v2() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_require_consumption_forecast_customer_source() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_require_locked_pricing_run_for_invoice_export() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_select_provisional_grid_owner_from_unique_postal_city_v1() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.gridex_validate_manual_inbound_tenant_graph() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.normalize_website_application_legal_blockers() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create function private.reconcile_website_application_terms_acceptance() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
create schema supabase_migrations;
create table supabase_migrations.schema_migrations(version text primary key, name text, statements text[], created_by text, idempotency_key text, rollback text[]);
create schema vault;
create table vault.secrets(id uuid primary key default gen_random_uuid(), name text, secret text, description text);
create view vault.decrypted_secrets as select *, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(secret text, name text default null, description text default '') returns uuid
  language sql as $$ insert into vault.secrets(name, secret, description) values (name, secret, description) returning id $$;
`

// Read models over objects outside the export (private helpers, the platform migration
// ledger); they hold no rows and nothing references them in the customer graph.
const UNHOSTED_OBJECTS = [
  /^(VIEW|ACL|COMMENT) (TABLE |VIEW )?(canonical_migration_readiness_v|gridex_company_operations_statistics_v|gridex_db1_storage_gap_v|gridex_db1_backfill_readiness_v|gridex_launch_error_summary_v)$/,
  /^FK CONSTRAINT ops_migration_provenance_receipts ops_migration_provenance_receipts_applied_ledger_version_fkey$/,
]

// The private schema is missing from the export, so the real function comes from its migration.
function webhookSummaryFunction(): string {
  const source = readFileSync('supabase/migrations/20261123220300_protect_webhook_delivery_diagnostics.sql', 'utf8')
  const start = source.indexOf('CREATE FUNCTION private.gridex_webhook_delivery_summary_rows_v1')
  const end = source.indexOf('PERFORM set_config', start)
  if (start < 0 || end < 0) throw new Error('webhook_summary_function_missing')
  return source.slice(start, end)
}
/** The last commit whose captured schema (up to 20270120540090) holds none of collection 12's migrations. */
export const CAPTURE_BEFORE_COLLECTION_12 = '8b4be72f82f0b03fb90c26235867e058c6b64084'

// captureRef reads an earlier GEN capture from git (the state before a forward migration under test).
export function canonicalSchemaForPglite(captureRef?: string) {
  const schema = captureRef
    ? execFileSync('git', ['show', `${captureRef}:supabase/schema.sql`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    : readFileSync('supabase/schema.sql', 'utf8')
  return schema
    .replace(/^\\(un)?restrict .*$/gm, '')
    .replace(/^SET transaction_timeout = 0;$/m, '')
    .replace(/^CREATE SCHEMA public;$/m, '')
    .replace(/extensions\.geometry\(MultiPolygon, ?3006\)/g, 'bytea')
    .replace(/^CREATE INDEX platform_grid_area_geometries_geom_gix .*$/m, '')
}

// En schemafångst innehåller inga rader. Före 680658 finns inte tabellen.
// Återställ startläget från migreringen bara när raden saknas. Ett fattat
// beslut i en sparad provbild får aldrig skrivas över.
const capturedOutboundPause = `
  do $seed$
  begin
    if to_regclass('gridex_outbound_pause.state') is not null then
      insert into gridex_outbound_pause.state(singleton,stopped,revision)
        values(true,false,0) on conflict (singleton) do nothing;
    end if;
  end $seed$;`

export async function createFullCanonicalDatabase(captureRef?: string): Promise<PGlite> {
  const image = process.env.GRIDEX_VITEST_BASE_IMAGE
  if (!captureRef && image) {
    const [file, digest] = JSON.parse(image) as [string, string]
    const bytes = readFileSync(file)
    if (createHash('sha256').update(bytes).digest('hex') !== digest) throw Error('canonical_image_changed')
    const db = new PGlite({ extensions: { btree_gist }, loadDataDir: new Blob([new Uint8Array(bytes)]) })
    // Restore session-local settings from the export, including the final search path.
    await db.exec(`SET statement_timeout = 0; SET lock_timeout = 0; SET idle_in_transaction_session_timeout = 0;
      SET client_encoding = 'UTF8'; SET standard_conforming_strings = on; SET check_function_bodies = false;
      SET xmloption = content; SET client_min_messages = warning; SET row_security = off;
      SET default_table_access_method = heap; SET search_path = public, extensions;
      ALTER ROLE gridex_ediel_retention_owner NOLOGIN NOINHERIT BYPASSRLS;
      ALTER TABLE gridex_ediel_retention.record_tombstones OWNER TO gridex_ediel_retention_owner;
      ${capturedOutboundPause}`)
    return db
  }
  const db = new PGlite({ extensions: { btree_gist } })
  await loadFullCanonicalSchema(db, captureRef)
  return db
}

export async function loadFullCanonicalSchema(db: Pick<PGlite, 'exec'>, captureRef?: string): Promise<void> {
  await db.exec(PLATFORM_STUBS_EXPORT)
  // The dashboard view reads this private helper. Its body is checked once the tables exist.
  await db.exec('set check_function_bodies = off;' + webhookSummaryFunction())
  const failures: string[] = []
  for (const section of canonicalSchemaForPglite(captureRef).split(/\n(?=--\n-- Name: )/)) {
    try { await db.exec(section) } catch (error) {
      const name = /^-- Name: (.*); Type: (.*); Schema:/m.exec(section)
      const label = name ? `${name[2]} ${name[1]}` : section.slice(0, 80)
      if (!UNHOSTED_OBJECTS.some((pattern) => pattern.test(label))) throw new Error(`${label}: ${(error as Error).message}`)
      failures.push(label)
    }
  }
  // Exporten är gjord utan ägare. Gravstenstabellen ägs av retentionsrollen i databasen, och
  // migreringar som skapar triggers på den byter till rollen.
  await db.exec(`grant usage on schema gridex_ediel_retention, public to gridex_ediel_retention_owner;
    alter table gridex_ediel_retention.blob_tombstones owner to gridex_ediel_retention_owner;
    alter table if exists gridex_ediel_retention.record_tombstones owner to gridex_ediel_retention_owner`)
  await db.exec(`select pg_catalog.set_config('search_path', 'public, extensions', false);
    ${capturedOutboundPause}`)
}
