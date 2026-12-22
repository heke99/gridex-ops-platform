import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { normalizeRoleKey } from '@/lib/rbac/roleKeys'
import { staffPermissions } from '@/lib/staff-api/context'

const policy = readFileSync('supabase/migrations/20261004083640_staff_user_commands.sql', 'utf8')
// The bodies in force before this migration.
const current = readFileSync('supabase/migrations/20261013084535_ops_api_staff_deny_and_migration_provenance.sql', 'utf8')
  .match(/CREATE OR REPLACE FUNCTION public\.gridex_staff_(?:actor_permissions|permission_overrides)_v1\([\s\S]*?\$function\$;/g) ?? []
const migration = readFileSync('supabase/migrations/20261222060000_staff_owner_role_permissions.sql', 'utf8')
const company = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const otherCompany = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const owner = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const admin = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const platform = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const OTHER_ROLES = [null, '', '  Company Admin ', 'company_admin', 'company_owner', 'tenant_admin', 'bolagsansvarig', 'admin',
  'kundservice', 'support', 'Ekonomi', 'compliance_officer', 'customer', 'viewer', 'member', 'super_admin', 'platformsuperadmin',
  'platform_admin', 'white_label_platform_admin', 'co_owner', 'owner_readonly', 'åäÖ']
let db: PGlite
const before = new Map<string | null, string | null>()

const normalize = async (role: string | null) =>
  (await db.query<{ role: string | null }>('SELECT public.gridex_staff_normalize_role_v1($1) AS role', [role])).rows[0].role
const permissions = async (companyId: string, userId: string, ops = false) =>
  (await db.query<{ permissions: string[] }>('SELECT public.gridex_staff_actor_permissions_v1($1,$2,$3) AS permissions', [companyId, userId, ops])).rows[0].permissions

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE TABLE company_memberships(company_id uuid,user_id uuid,role_key text,membership_role text,status text,is_active boolean,accepted_at timestamptz);
    CREATE TABLE user_profiles(id uuid,user_status text); CREATE TABLE auth.users(id uuid,deleted_at timestamptz,banned_until timestamptz);
    CREATE TABLE user_permissions(company_id uuid,user_id uuid,permission_key text,permission_id uuid,status text,is_active boolean,effect text);
    CREATE TABLE permissions(id uuid,key text,name text,is_active boolean);
    CREATE TABLE user_permission_overrides(company_id uuid,user_id uuid,permission_key text,effect text,is_active boolean,valid_from timestamptz,valid_to timestamptz);
    CREATE FUNCTION canonical_actor_is_platform_admin(p uuid) RETURNS boolean LANGUAGE sql AS $$SELECT p='${platform}'$$;`)
  await db.exec(policy.slice(0, policy.indexOf('CREATE FUNCTION public.gridex_assert_staff_command_v1')) + 'COMMIT;')
  expect(current).toHaveLength(2)
  await db.exec(current.join('\n'))
  await db.exec(`INSERT INTO permissions SELECT gen_random_uuid(),key,key,true FROM (SELECT DISTINCT unnest(public.gridex_staff_role_profile_v1(role)) AS key FROM unnest(ARRAY['company_admin','super_admin']) role) catalog;`)
  await db.exec(`INSERT INTO auth.users(id) VALUES('${owner}'),('${admin}'); INSERT INTO user_profiles VALUES('${owner}','active'),('${admin}','active');
    INSERT INTO company_memberships VALUES('${company}','${owner}','owner','owner','active',true,now()),('${company}','${admin}','company_admin','company_admin','active',true,now());`)
  for (const role of OTHER_ROLES) before.set(role, await normalize(role))
  // The defect: an active owner has no staff permissions at all.
  expect(await permissions(company, owner)).toEqual([])
  await db.exec(migration)
}, 20_000)
afterAll(async () => { await db?.close() })

describe('company owner in the native staff policy', () => {
  it('gives the owner exactly the company administrator permissions, in their own company only', async () => {
    const expected = await permissions(company, admin)
    expect(expected).toEqual(expect.arrayContaining(['cases.read', 'cases.write', 'users.write']))
    expect(await permissions(company, owner)).toEqual(expected)
    expect(await permissions(otherCompany, owner)).toEqual([])
  })
  it('keeps deny overrides and inactive memberships in force for the owner', async () => {
    await db.exec(`INSERT INTO user_permissions VALUES('${company}','${owner}','cases.write',null,'active',true,'deny')`)
    expect(await permissions(company, owner)).toEqual((await permissions(company, admin)).filter(key => key !== 'cases.write'))
    await db.exec(`DELETE FROM user_permissions; UPDATE company_memberships SET status='disabled',is_active=false WHERE user_id='${owner}'`)
    expect(await permissions(company, owner)).toEqual([])
    await db.exec(`UPDATE company_memberships SET status='active',is_active=true WHERE user_id='${owner}'`)
  })
  it.each([
    ['an invitation that is not accepted', `UPDATE company_memberships SET accepted_at=null WHERE user_id='${owner}'`, `UPDATE company_memberships SET accepted_at=now() WHERE user_id='${owner}'`],
    ['a banned account', `UPDATE auth.users SET banned_until=now()+interval '1 day' WHERE id='${owner}'`, `UPDATE auth.users SET banned_until=null WHERE id='${owner}'`],
    ['a deleted account', `UPDATE auth.users SET deleted_at=now() WHERE id='${owner}'`, `UPDATE auth.users SET deleted_at=null WHERE id='${owner}'`],
    ['a profile that is not active', `UPDATE user_profiles SET user_status='disabled' WHERE id='${owner}'`, `UPDATE user_profiles SET user_status='active' WHERE id='${owner}'`],
  ])('gives the owner nothing with %s', async (_reason, stop, restore) => {
    await db.exec(stop)
    expect(await permissions(company, owner)).toEqual([])
    await db.exec(restore)
    expect(await permissions(company, owner)).toEqual(await permissions(company, admin))
  })
  it('applies a current deny in the override table to the owner, and not an expired one', async () => {
    await db.exec(`INSERT INTO user_permission_overrides VALUES('${company}','${owner}','cases.write','deny',true,now()-interval '1 day',null),
      ('${company}','${owner}','cases.read','deny',true,now()-interval '2 days',now()-interval '1 day')`)
    expect(await permissions(company, owner)).toEqual((await permissions(company, admin)).filter(key => key !== 'cases.write'))
    await db.exec('DELETE FROM user_permission_overrides')
  })
  it('removes permissions that are inactive in the catalogue from the owner, as for the administrator', async () => {
    const denied = async (userId: string) => (await db.query('SELECT * FROM public.gridex_staff_permission_overrides_v1($1,$2) ORDER BY 1', [company, userId])).rows
    expect(await denied(owner)).toEqual([])
    await db.exec(`UPDATE permissions SET is_active=false WHERE key='cases.read'`)
    expect(await denied(owner)).toEqual([{ permission_key: 'cases.read', effect: 'deny', status: 'active', is_active: true }])
    expect(await denied(owner)).toEqual(await denied(admin))
    await db.exec(`UPDATE permissions SET is_active=true WHERE key='cases.read'`)
  })
  it('leaves the OPS console user administration as it was', async () => {
    expect(await permissions(company, owner, true)).toEqual([])
    expect(await permissions(company, admin, true)).toEqual(await permissions(company, admin))
    expect(await permissions(company, platform, true)).toContain('users.write')
    expect(await permissions(company, platform)).toEqual([])
  })
  it('changes no other role and matches the TypeScript staff rule', async () => {
    for (const role of OTHER_ROLES) {
      expect(await normalize(role)).toBe(before.get(role))
      expect(await normalize(role)).toBe(normalizeRoleKey(role))
    }
    expect(await normalize(' Owner ')).toBe('company_admin')
    const member = { user_id: owner, membership_role: 'owner', status: 'active', is_active: true }
    expect(staffPermissions({ ...member, role_key: ' Owner ' }, [])).toEqual(staffPermissions({ ...member, role_key: 'company_admin' }, []))
  })
  it('stays executable by the service role only', async () => {
    for (const name of ['gridex_staff_normalize_role_v1(text)', 'gridex_staff_actor_permissions_v1(uuid,uuid,boolean)']) {
      const { rows } = await db.query<{ role: string; allowed: boolean }>(`SELECT role, has_function_privilege(role,'public.${name}','EXECUTE') AS allowed FROM unnest(ARRAY['anon','authenticated','service_role']) role`)
      expect(rows).toEqual([{ role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true }])
    }
  })
})
