import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

// GDPR erasure (docs/gdpr/erasure-flow.md): the actual table DDL of the
// affected customer tables and the actual helper functions are taken from the
// GEN export supabase/schema.sql; the real migrations run on top. Foreign keys,
// RLS policies and unrelated trigger graphs (partner events, Ediel retention,
// billing profile history) are not installed here; the native regression
// scripts/customer-gdpr-erasure-regression.sql covers the full schema.
const schema = readFileSync('supabase/schema.sql', 'utf8')

export const GDPR_TABLES = [
  'customers', 'customer_contacts', 'customer_addresses', 'customer_portal_accounts', 'customer_portal_identities',
  'customer_internal_notes', 'customer_case_attachments', 'customer_documents', 'customer_readiness_snapshots',
  'customer_invoices', 'customer_billing_profile_revisions', 'customer_contracts', 'customer_supply_periods',
  'customer_sites', 'customer_cases', 'audit_logs',
] as const

const HELPER_FUNCTIONS = [
  'gridex_normalize_personal_number', 'gridex_normalize_org_number', 'gridex_normalize_email',
  'gridex_normalize_phone', 'gridex_new_public_resource_reference', 'gridex_normalize_facility_id',
]

/** Table DDL from the GEN export; a bare name is in public, otherwise schema-qualified. */
export function schemaTable(name: string): string {
  const qualified = name.includes('.') ? name : `public.${name}`
  const start = schema.indexOf(`CREATE TABLE ${qualified} (\n`)
  if (start < 0) throw new Error(`Missing table DDL: ${name}`)
  const end = schema.indexOf('\n);\n', start)
  return schema.slice(start, end + 4)
}

export function schemaFunction(name: string): string {
  const match = schema.match(new RegExp(`CREATE FUNCTION public\\.${name}\\([\\s\\S]*?\\n(\\$\\$|\\$_\\$|\\$function\\$);\\n`))
  if (!match) throw new Error(`Missing function DDL: ${name}`)
  return match[0]
}

export const migration = (file: string) => readFileSync(`supabase/migrations/${file}`, 'utf8')

export const ANONYMIZE_ORIGINAL = '20261002214000_customer_legal_anonymization.sql'
export const ANONYMIZE_FIX = '20261203020000_customer_anonymize_clears_portal_identity.sql'
export const ERASURE_PERMISSION = '20261203020010_customer_erasure_permission_profile.sql'
export const ERASURE_CASES = '20261203020020_customer_gdpr_erasure_cases.sql'
export const ERASURE_FOUR_EYES = '20261203020030_customer_erasure_four_eyes.sql'
export const ERASURE_FORWARDS = [ANONYMIZE_FIX, ERASURE_PERMISSION, ERASURE_CASES, ERASURE_FOUR_EYES]
export const PROCESSING_RESTRICTIONS = '20261203020040_customer_processing_restrictions.sql'
export const RESTRICTION_ENFORCEMENT = '20261203020050_customer_processing_restriction_enforcement.sql'
export const RESTRICTION_PERMISSION = '20261203020060_customer_restriction_permission_profile.sql'
export const RESTRICTION_COMMANDS_PERMISSION = '20261203020065_customer_restriction_commands_permission.sql'
export const INVOICE_EXPORT_RESTRICTION_HOLDS = '20261203020070_invoice_export_restriction_holds.sql'

/** Fresh database with the predecessor state of the anonymization function. */
export async function createGdprDatabase(
  options: { forwards?: string[]; extraTables?: string[]; beforeTables?: string; afterTables?: string } = {},
): Promise<PGlite> {
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.role() returns text language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'anon') $$;
    create table public.companies(id uuid primary key, name text, status text default 'active');
    create table public.permissions(id uuid primary key default gen_random_uuid(), key text unique, name text, description text, category text, is_active boolean default true);
    create table public.roles(id uuid primary key default gen_random_uuid(), key text unique, name text);
    create table public.role_permissions(role_id uuid, role_key text, permission_id uuid, permission_key text, effect text);
    -- Finite port of gridex_actor_has_company_permission: explicit fixture grants per company.
    create table public.test_actor_grants(actor uuid, company uuid, permission text);
    create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
      returns boolean language sql stable as $$
      select exists(select 1 from public.permissions p where p.key = p_permission and p.is_active)
        and exists(select 1 from public.test_actor_grants g where g.actor = p_actor_user_id and g.company = p_company_id and g.permission = p_permission)
    $$;
  `)
  for (const name of HELPER_FUNCTIONS) await db.exec(schemaFunction(name))
  if (options.beforeTables) await db.exec(options.beforeTables)
  for (const name of [...GDPR_TABLES, ...(options.extraTables ?? [])]) await db.exec(schemaTable(name))
  await db.exec(schemaFunction('gridex_normalize_audit_context_v1'))
  await db.exec(`create trigger audit_logs_normalize_context_v1 before insert or update on public.audit_logs
    for each row execute function public.gridex_normalize_audit_context_v1()`)
  await db.exec(`
    alter table public.customers add constraint customers_pkey primary key (id);
    alter table public.customers add constraint customers_id_company_uk unique (id, company_id);
  `)
  if (options.afterTables) await db.exec(options.afterTables)
  await db.exec(migration(ANONYMIZE_ORIGINAL))
  for (const file of options.forwards ?? []) await db.exec(migration(file))
  return db
}

export const asServiceRole = `select set_config('request.jwt.claims', '{"role":"service_role"}', false)`
