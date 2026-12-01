// masterplan: none (PR #948 port: T5/005 missing RPC, T5/007 cross-user role read)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261202060200_gridex_get_user_roles_self_scoped.sql', 'utf8')
function definition(name: string): string {
  const tail = schema.slice(schema.indexOf(`CREATE FUNCTION ${name}(`))
  const m = /\bAS\s+(\$[A-Za-z0-9_]*\$)/i.exec(tail)
  if (!m || !tail.startsWith(`CREATE FUNCTION ${name}(`)) throw new Error(`missing ${name}`)
  return tail.slice(0, tail.indexOf(`${m[1]};`, m.index + m[0].length) + m[1].length + 1)
}
const me = '20000000-0000-4000-8000-000000000001'
const other = '20000000-0000-4000-8000-000000000002'
const fakeAdmin = '20000000-0000-4000-8000-000000000003'
const platform = '20000000-0000-4000-8000-000000000004'
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, deleted_at timestamptz, banned_until timestamptz);
    CREATE TABLE public.user_profiles(id uuid PRIMARY KEY, user_status text);
    CREATE TABLE public.roles(id uuid PRIMARY KEY, key text, name text NOT NULL, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.user_roles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, company_id uuid, role text,
      role_id uuid, status text NOT NULL DEFAULT 'active', is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.company_memberships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, role text, role_id uuid,
      status text NOT NULL DEFAULT 'active', is_active boolean NOT NULL DEFAULT true, membership_role text DEFAULT 'member', role_key text);
    CREATE TABLE public.admin_users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, role text NOT NULL DEFAULT 'admin',
      is_active boolean NOT NULL DEFAULT true);
    ${definition('public.gridex_normalize_platform_role')}
    ${definition('public.canonical_actor_is_platform_admin')}
    INSERT INTO auth.users(id) VALUES ('${me}'), ('${other}'), ('${fakeAdmin}'), ('${platform}');
    INSERT INTO public.user_profiles VALUES ('${me}','active'), ('${other}','active'), ('${fakeAdmin}','active'), ('${platform}','active');
    INSERT INTO public.company_memberships(user_id, role_key) VALUES ('${me}', 'billing_admin'), ('${other}', 'customer_service'),
      ('${fakeAdmin}', 'Platform-Admin');
    INSERT INTO public.company_memberships(user_id, role_key, is_active) VALUES ('${me}', 'inactive_role', false);
    INSERT INTO public.admin_users(user_id, role) VALUES ('${platform}', 'platform_admin');`)
  await db.exec(forward)
})
afterAll(async () => { await db.close() })

async function rolesAs(caller: string | null, role: string, target: string): Promise<string[]> {
  await db.exec(`SELECT set_config('request.jwt.claim.sub', '${caller ?? ''}', false), set_config('request.jwt.claim.role', '${role}', false)`)
  const rows = (await db.query<{ role_key: string }>('SELECT role_key FROM public.gridex_get_user_roles($1) ORDER BY 1', [target])).rows
  return rows.map((r) => r.role_key)
}

describe('gridex_get_user_roles is present and self-scoped', () => {
  it('returns the caller own active roles', async () => {
    expect(await rolesAs(me, 'authenticated', me)).toEqual(['billing_admin'])
  })
  it('returns nothing for another user id', async () => {
    expect(await rolesAs(me, 'authenticated', other)).toEqual([])
  })
  it('lets service_role read any user', async () => {
    expect(await rolesAs(null, 'service_role', other)).toEqual(['customer_service'])
  })
  it('never yields a platform role from free-text membership roles', async () => {
    expect(await rolesAs(fakeAdmin, 'authenticated', fakeAdmin)).toEqual([])
  })
  it('returns a canonical platform admin role', async () => {
    expect(await rolesAs(platform, 'authenticated', platform)).toEqual(['platform_admin'])
  })
  it('is not executable by anon', async () => {
    const acl = (await db.query<{ a: boolean; u: boolean }>(`SELECT has_function_privilege('anon','public.gridex_get_user_roles(uuid)','EXECUTE') a,
      has_function_privilege('authenticated','public.gridex_get_user_roles(uuid)','EXECUTE') u`)).rows[0]
    expect(acl).toEqual({ a: false, u: true })
  })
})
