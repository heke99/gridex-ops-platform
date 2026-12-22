// Shared PGlite database for the payment method tests: the real forward migrations over the table
// columns of supabase/schema.sql. The permission function is a small stand-in (a table of rights);
// the staff API guard is the real one from 20261004093111.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
export const uid = (n: number) => `e9400000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const IDS = {
  A: uid(1), B: uid(2), NEW: uid(3),
  OWNER_A: uid(11), SUPPORT_A: uid(12), READER_A: uid(13), OWNER_B: uid(14),
  CUSTOMER_A: uid(21), CUSTOMER_A2: uid(22), CUSTOMER_B: uid(23), ARCHIVED_A: uid(24),
  PORTAL_OWNER: uid(31), PORTAL_VIEWER: uid(32), CLIENT_A: uid(41), CLIENT_B: uid(42),
}
const TABLES = ['companies', 'company_memberships', 'user_profiles', 'integration_api_clients', 'audit_logs', 'customers',
  'customer_portal_accounts', 'customer_operation_tasks', 'domain_events', 'event_outbox', 'platform_table_classification',
  // The merge, anonymization and erasure functions read or write these.
  'customer_portal_identities', 'tenant_portal_customer_links', 'customer_merge_events', 'customer_documents', 'powers_of_attorney',
  'customer_contacts', 'customer_addresses', 'customer_internal_notes', 'customer_supply_periods', 'customer_invoices',
  'customer_case_attachments', 'customer_readiness_snapshots', 'customer_contracts']

/** A function's newest definition, as exported after every earlier migration. */
export function schemaFunction(schema: string, name: string): string {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  const tag = /\bAS (\$[a-z_]*\$)/.exec(schema.slice(start))![1]
  const body = schema.indexOf(tag, start) + tag.length
  return schema.slice(start, schema.indexOf(`${tag};`, body) + tag.length + 1)
}

export async function createPaymentMethodsDb(): Promise<PGlite> {
  const db = new PGlite()
  const schema = read('supabase/schema.sql')
  await db.exec(`create schema auth; create schema extensions;
    create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql stable as $$select current_setting('test.role', true)$$;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid', true), '')::uuid$$;
    create function public.gridex_is_current_session_allowed() returns boolean language sql stable as $$select true$$;
    create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$select false$$;
    create table auth.users(id uuid primary key, deleted_at timestamptz, banned_until timestamptz);
    create table public.test_rights(user_id uuid, company_id uuid, permission text);
    create function public.gridex_staff_actor_permissions_v1(p_company_id uuid, p_actor_user_id uuid, p_flag boolean)
      returns text[] language sql stable security definer set search_path = public as
      $$select array_agg(r.permission) from test_rights r where r.company_id = $1 and r.user_id = $2$$;
    create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
      returns boolean language sql stable security definer set search_path = public as
      $$select exists(select 1 from test_rights r where r.user_id = $1 and r.company_id = $2 and r.permission = $3)$$;`)
  for (const name of TABLES) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
    const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT (public\.|\('event_)/.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
      return column
    })
    await db.exec(`create table public.${name} (${columns.join(', ')})`)
  }
  await db.exec(`alter table public.platform_table_classification add primary key (table_name);
    alter table public.customers add unique (company_id, id);
    alter table public.audit_logs alter column entity_type set not null, alter column entity_id set not null, alter column actor_type set not null,
      alter column request_id set not null, alter column correlation_id set not null, alter column resource_type set not null, alter column resource_id set not null;`)
  await db.exec(schema.match(/CREATE FUNCTION public\.gridex_can_read_company\(p_company_id uuid\)[\s\S]*?\n\$\$;/)![0])
  await db.exec(read('supabase/migrations/20261004093111_staff_write_actor_guard.sql')
    .match(/CREATE (?:OR REPLACE )?FUNCTION public\.gridex_staff_assert_write_actor_v1[\s\S]*?END\s*\$[a-z]*\$;/)![0])
  await db.exec(schemaFunction(schema, 'gridex_customer_erasure_scope_v1'))
  for (const file of ['20261224730000_contract_document_templates', '20261224741000_company_contract_document_settings',
    '20261224750000_company_contract_document_settings_writer', '20261224940000_company_payment_methods', '20261224941000_customer_payment_methods', '20261224942000_payment_methods_customer_merge_and_erasure']) {
    await db.exec(read(`supabase/migrations/${file}.sql`))
  }
  await db.query(`insert into companies(id, name, status, is_active, invoice_export_target_system, billing_provider_environment) values
    ($1, 'Alfa Test', 'active', true, 'capway_aptic', 'test'), ($2, 'Beta Test', 'active', true, 'nordfin', 'test'), ($3, 'Nystartad Test', 'onboarding', true, null, null)`,
  [IDS.A, IDS.B, IDS.NEW])
  await db.query(`insert into company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values
    ($1, $3, 'owner', 'active', true, now()), ($1, $4, 'member', 'active', true, now()), ($1, $5, 'member', 'active', true, now()), ($2, $6, 'owner', 'active', true, now())`,
  [IDS.A, IDS.B, IDS.OWNER_A, IDS.SUPPORT_A, IDS.READER_A, IDS.OWNER_B])
  await db.query(`insert into user_profiles(id, user_status) select unnest($1::uuid[]), 'active'`, [[IDS.OWNER_A, IDS.SUPPORT_A, IDS.READER_A, IDS.OWNER_B]])
  await db.query(`insert into auth.users(id) select unnest($1::uuid[])`, [[IDS.OWNER_A, IDS.SUPPORT_A, IDS.READER_A, IDS.OWNER_B]])
  await db.query(`insert into test_rights values ($3, $1, 'users.write'), ($3, $1, 'masterdata.write'), ($4, $1, 'masterdata.write'),
    ($5, $1, 'customers.read'), ($3, $6, 'users.write'), ($7, $2, 'users.write'), ($7, $2, 'masterdata.write')`,
  [IDS.A, IDS.B, IDS.OWNER_A, IDS.SUPPORT_A, IDS.READER_A, IDS.NEW, IDS.OWNER_B])
  await db.query(`insert into integration_api_clients(id, company_id, status, scopes) values ($1, $2, 'active', '{staff_customers.write}'), ($3, $4, 'active', '{staff_customers.write}')`,
    [IDS.CLIENT_A, IDS.A, IDS.CLIENT_B, IDS.B])
  await db.query(`insert into customers(id, company_id, status) values ($1, $5, 'active'), ($2, $5, 'active'), ($3, $6, 'active'), ($4, $5, 'archived')`,
    [IDS.CUSTOMER_A, IDS.CUSTOMER_A2, IDS.CUSTOMER_B, IDS.ARCHIVED_A, IDS.A, IDS.B])
  await db.query(`insert into customer_portal_accounts(company_id, user_id, customer_id, status, is_active, role) values
    ($1, $2, $3, 'active', true, 'owner'), ($1, $4, $3, 'active', true, 'viewer')`, [IDS.A, IDS.PORTAL_OWNER, IDS.CUSTOMER_A, IDS.PORTAL_VIEWER])
  await db.query(`select set_config('test.role', 'service_role', false)`)
  return db
}

export async function failure(promise: Promise<unknown>): Promise<string> {
  try { await promise } catch (error) { return (error as Error).message }
  throw new Error('expected the database call to fail')
}
