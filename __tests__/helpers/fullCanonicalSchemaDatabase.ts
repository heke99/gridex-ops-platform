// Loads the complete GEN export supabase/schema.sql into PGlite: every table,
// constraint, foreign key, trigger and function. Only platform objects that
// PGlite does not ship (Supabase auth/storage/vault, PostGIS geometry) are
// replaced by minimal stubs, and dump-client meta commands are dropped.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'

export const PLATFORM_STUBS_EXPORT = `
do $$ begin
  create role anon; create role authenticated; create role service_role; create role supabase_admin;
  create role gridex_ediel_certificate_authority_owner; create role gridex_ediel_fixture_authority_owner;
  create role gridex_ediel_retention_owner; create role gridex_ediel_transport_exception_owner;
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
  /^(VIEW|ACL|COMMENT) (TABLE |VIEW )?(company_dashboard_summary_v|canonical_migration_readiness_v|gridex_company_operations_statistics_v|gridex_db1_storage_gap_v|gridex_db1_backfill_readiness_v|gridex_launch_error_summary_v)$/,
  /^(FUNCTION|ACL) (FUNCTION )?gridex_admin_dashboard_summary\(/,
  /^FK CONSTRAINT ops_migration_provenance_receipts ops_migration_provenance_receipts_applied_ledger_version_fkey$/,
]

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

async function buildFullCanonicalDatabase(schema: string): Promise<PGlite> {
  const db = new PGlite({ extensions: { btree_gist } })
  await db.exec(PLATFORM_STUBS_EXPORT)
  const failures: string[] = []
  for (const section of schema.split(/\n(?=--\n-- Name: )/)) {
    try { await db.exec(section) } catch (error) {
      const name = /^-- Name: (.*); Type: (.*); Schema:/m.exec(section)
      const label = name ? `${name[2]} ${name[1]}` : section.slice(0, 80)
      if (!UNHOSTED_OBJECTS.some((pattern) => pattern.test(label))) throw new Error(`${label}: ${(error as Error).message}`)
      failures.push(label)
    }
  }
  return db
}

// The schema build costs ~13 s per test file. The first file to need a given schema
// builds it once and stores a PGlite data-directory snapshot keyed by the sha256 of
// everything that shapes the result (schema text, stubs, unhosted list, PGlite version);
// every later file restores a fresh, independent database from that snapshot.
// GRIDEX_PGLITE_SCHEMA_SNAPSHOT=0 disables the cache and always builds from SQL.
const SNAPSHOT_LOCK_STALE_MS = 180_000

function snapshotPath(schema: string) {
  // The package does not export ./package.json; locate it from the resolved entry point.
  const entry = createRequire(import.meta.url).resolve('@electric-sql/pglite')
  const root = entry.slice(0, entry.lastIndexOf('@electric-sql/pglite') + '@electric-sql/pglite'.length)
  const pglite = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version
  const key = createHash('sha256')
    .update(`pglite ${pglite}\0`).update(PLATFORM_STUBS_EXPORT).update('\0')
    .update(UNHOSTED_OBJECTS.map(String).join('\n')).update('\0').update(schema)
    .digest('hex')
  return join(tmpdir(), `gridex-pglite-canonical-schema-${key}.tar`)
}

async function snapshotFor(schema: string): Promise<Uint8Array | null> {
  const file = snapshotPath(schema)
  const lock = `${file}.lock`
  for (;;) {
    if (existsSync(file)) return readFileSync(file)
    let fd: number
    try { fd = openSync(lock, 'wx') } catch {
      // Another worker is building this snapshot; wait, or take over a stale lock.
      try { if (Date.now() - statSync(lock).mtimeMs > SNAPSHOT_LOCK_STALE_MS) unlinkSync(lock) } catch { /* raced */ }
      await new Promise((resolve) => setTimeout(resolve, 250))
      continue
    }
    try {
      const db = await buildFullCanonicalDatabase(schema)
      const dump = new Uint8Array(await (await db.dumpDataDir('none')).arrayBuffer())
      await db.close()
      const partial = `${file}.${process.pid}.partial`
      writeFileSync(partial, dump)
      renameSync(partial, file)
      return dump
    } finally {
      closeSync(fd)
      try { unlinkSync(lock) } catch { /* already removed */ }
    }
  }
}

export async function createFullCanonicalDatabase(captureRef?: string): Promise<PGlite> {
  const schema = canonicalSchemaForPglite(captureRef)
  let db: PGlite
  if (process.env.GRIDEX_PGLITE_SCHEMA_SNAPSHOT === '0') {
    db = await buildFullCanonicalDatabase(schema)
  } else {
    // Any snapshot failure (unwritable tmpdir, dump/load error) falls back to the SQL build.
    const snapshot = await snapshotFor(schema).catch(() => null)
    if (snapshot) {
      db = new PGlite({ extensions: { btree_gist }, loadDataDir: new Blob([snapshot as Uint8Array<ArrayBuffer>]) })
      // A data directory holds no session state; replay the dump's session settings
      // (check_function_bodies, row_security, client_min_messages, ...) in order, as the build leaves them.
      await db.exec(schema.match(/^(SET \w+ = .*;|SELECT pg_catalog\.set_config\(.*\);)$/gm)?.join('\n') ?? '')
    } else {
      db = await buildFullCanonicalDatabase(schema)
    }
  }
  await db.exec(`select pg_catalog.set_config('search_path', 'public, extensions', false)`)
  return db
}
