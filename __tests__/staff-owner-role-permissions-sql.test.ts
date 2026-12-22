import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { normalizeRoleKey } from '@/lib/rbac/roleKeys'
import { staffPermissions } from '@/lib/staff-api/context'

const policy = readFileSync('supabase/migrations/20261004083640_staff_user_commands.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261224100000_staff_owner_role_permissions.sql', 'utf8')
const company = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const otherCompany = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const owner = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const admin = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const OTHER_ROLES = [null, '', '  Company Admin ', 'company_admin', 'company_owner', 'tenant_admin', 'bolagsansvarig', 'admin',
  'kundservice', 'support', 'Ekonomi', 'compliance_officer', 'customer', 'viewer', 'member', 'super_admin', 'platformsuperadmin',
  'platform_admin', 'white_label_platform_admin', 'co_owner', 'owner_readonly', 'åäÖ']
let db: PGlite
const before = new Map<string | null, string | null>()

const normalize = async (role: string | null) =>
  (await db.query<{ role: string | null }>('SELECT public.gridex_staff_normalize_role_v1($1) AS role', [role])).rows[0].role
const permissions = async (companyId: string, userId: string) =>
  (await db.query<{ permissions: string[] }>('SELECT public.gridex_staff_actor_permissions_v1($1,$2,false) AS permissions', [companyId, userId])).rows[0].permissions

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE TABLE company_memberships(company_id uuid,user_id uuid,role_key text,membership_role text,status text,is_active boolean,accepted_at timestamptz);
    CREATE TABLE user_profiles(id uuid,user_status text); CREATE TABLE auth.users(id uuid,deleted_at timestamptz,banned_until timestamptz);
    CREATE TABLE user_permissions(company_id uuid,user_id uuid,permission_key text,permission_id uuid,status text,is_active boolean,effect text);
    CREATE TABLE permissions(id uuid,key text,name text,is_active boolean);
    CREATE FUNCTION canonical_actor_is_platform_admin(uuid) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;`)
  await db.exec(policy.slice(0, policy.indexOf('CREATE FUNCTION public.gridex_assert_staff_command_v1')) + 'COMMIT;')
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
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`SELECT role, has_function_privilege(role,'public.gridex_staff_normalize_role_v1(text)','EXECUTE') AS allowed FROM unnest(ARRAY['anon','authenticated','service_role']) role`)
    expect(rows).toEqual([{ role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true }])
  })
})
