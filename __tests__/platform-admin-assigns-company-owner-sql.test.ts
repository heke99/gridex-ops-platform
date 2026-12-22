import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { staffCapturedIdentityAuthoritySql } from './fixtures/staff-captured-identity-authority'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const file = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const migration = file('20261222970000_platform_admin_assigns_company_owner.sql').replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '')
const extract = (source: string, start: string, end: string) => {
  const first = source.indexOf(start)
  const last = source.indexOf(end, first)
  if (first < 0 || last < 0) throw new Error(`Missing actual SQL declaration: ${start}`)
  return source.slice(first, last + end.length)
}
const actualFunction = (name: string) => {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  if (start < 0) throw new Error(`Missing captured function: ${name}`)
  const delimiter = /\bAS (\$[A-Za-z_0-9]*\$)/.exec(schema.slice(start))
  if (!delimiter || delimiter.index === undefined) throw new Error(`Missing captured body: ${name}`)
  const end = schema.indexOf(`${delimiter[1]};`, start + delimiter.index + delimiter[0].length)
  if (end < 0) throw new Error(`Unterminated captured function: ${name}`)
  return schema.slice(start, end + delimiter[1].length + 1)
}
const company = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const foreignCompany = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const actor = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const target = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const client = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const platformAdmin = '99999999-9999-4999-8999-999999999999'
const second = '77777777-7777-4777-8777-777777777777'
const appoint = { company_id: company, actor_user_id: platformAdmin, user_id: target, action: 'upsert', staff_operation: 'change_role',
  role_key: 'owner', membership_role: 'owner', channel: 'ops', api_client_id: null, idempotency_key: 'appoint-owner', reason: 'Synthetic owner appointment' }
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  // Supporting tables are finite. All command/permission/scope/hash/last-admin
  // function bodies below are copied from the qualified capture without edits.
  await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA auth;CREATE SCHEMA extensions;
    CREATE FUNCTION extensions.digest(bytea,text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$SELECT sha256($1)$$;
    CREATE FUNCTION extensions.digest(text,text) RETURNS bytea LANGUAGE sql IMMUTABLE AS $$SELECT sha256(convert_to($1,'utf8'))$$;
    CREATE TABLE companies(id uuid PRIMARY KEY,name text,status text,is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
    CREATE TABLE user_profiles(id uuid PRIMARY KEY,email text,user_status text);
    CREATE TABLE admin_users(user_id uuid,role text,is_active boolean);
    CREATE TABLE company_memberships(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,user_id uuid,role_key text,membership_role text,status text,is_active boolean,accepted_at timestamptz,invited_by uuid,suspended_at timestamptz,disabled_at timestamptz,removed_at timestamptz,metadata jsonb,disabled_by uuid,status_reason text,created_at timestamptz DEFAULT now(),updated_at timestamptz,UNIQUE(company_id,user_id));
    CREATE TABLE permissions(id uuid,key text,name text,is_active boolean);
    CREATE TABLE role_permissions(role_id uuid,role_key text,permission_id uuid,permission_key text,effect text);
    CREATE TABLE user_permissions(company_id uuid,user_id uuid,permission_key text,permission_id uuid,status text,is_active boolean,effect text);
    CREATE TABLE integration_api_clients(id uuid PRIMARY KEY,company_id uuid,status text,scopes text[],deleted_at timestamptz,revoked_at timestamptz,expires_at timestamptz);
    CREATE TABLE audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,actor_user_id uuid,entity_type text,entity_id text,action text,new_values jsonb,metadata jsonb,actor_type text,request_id text,correlation_id text,resource_type text,resource_id text);
    CREATE TABLE company_invitations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),company_id uuid,invited_user_id uuid,status text,revoked_at timestamptz);`)
  await db.exec(staffCapturedIdentityAuthoritySql(schema))
  await db.exec(extract(file('01_db1_schema_repair_core_helpers_and_canonical_tables.sql'), 'create table if not exists public.roles (', ');'))
  await db.exec(extract(schema, 'CREATE TABLE public.user_roles (', ');'))
  await db.exec(`ALTER TABLE user_roles ADD PRIMARY KEY(id);
    ALTER TABLE user_roles ADD CONSTRAINT user_roles_role_id_fkey FOREIGN KEY(role_id) REFERENCES roles(id) ON DELETE CASCADE;
    ALTER TABLE user_roles ADD CONSTRAINT user_roles_company_id_fkey FOREIGN KEY(company_id) REFERENCES companies(id) ON DELETE SET NULL;
    ALTER TABLE user_roles ADD CONSTRAINT user_roles_user_id_auth_users_fk FOREIGN KEY(user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
    ALTER TABLE user_roles ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE ON user_roles TO authenticated;
    GRANT ALL ON user_roles TO service_role;
    CREATE POLICY preserved_read_policy ON user_roles FOR SELECT TO authenticated USING(company_id IS NOT NULL);`)
  for (const index of ['user_roles_company_user_role_active_uidx', 'user_roles_company_user_single_active_uidx', 'user_roles_global_user_role_uidx']) {
    await db.exec(extract(schema, `CREATE UNIQUE INDEX ${index}`, ';'))
  }
  const policy = file('20260802010000_canonical_tenant_operation_policy_lifecycle.sql')
  await db.exec(extract(policy, 'create table if not exists public.canonical_command_results', 'create index if not exists canonical_event_outbox_claim_idx').replace(/create index if not exists canonical_event_outbox_claim_idx$/, ''))
  await db.exec('ALTER TABLE canonical_command_results ADD COLUMN request_hash text NOT NULL')
  await db.exec(extract(file('20260802203000_canonical_runtime_consistency_hardening.sql'), 'create table if not exists public.canonical_tenant_access_role_mapping', '-- The historical UNIQUE'))
  const functions = [
    'gridex_normalize_platform_role', 'canonical_json_sha256', 'canonical_actor_is_platform_admin', 'canonical_actor_is_authorized',
    'canonical_command_request_hash_guard', 'gridex_staff_role_profile_v1', 'gridex_staff_normalize_role_v1',
    'gridex_staff_actor_permissions_v1', 'gridex_assert_staff_command_v1', 'canonical_change_tenant_user_access_v1_unchecked',
    'canonical_change_tenant_user_access_v2_unmapped', 'canonical_change_tenant_user_access_pre_staff_v1',
    'canonical_change_tenant_user_access', 'canonical_guard_global_platform_role_scope', 'gridex_assert_role_scope_is_consistent',
    'guard_last_functioning_tenant_admin',
  ]
  for (const name of functions) {
    await db.exec(actualFunction(name))
    const acl = schema.match(new RegExp(`^(?:REVOKE|GRANT) [^\\n;]* ON FUNCTION public\\.${name}\\([^\\n;]*\\)[^\\n;]*;`, 'gm')) ?? []
    if (acl.length) await db.exec(acl.join('\n'))
  }
  await db.exec(`CREATE TRIGGER canonical_command_results_request_hash_guard BEFORE INSERT OR UPDATE OF request_payload,request_hash ON canonical_command_results FOR EACH ROW EXECUTE FUNCTION canonical_command_request_hash_guard();
    CREATE TRIGGER gridex_user_roles_scope_consistent BEFORE INSERT OR UPDATE ON user_roles FOR EACH ROW EXECUTE FUNCTION gridex_assert_role_scope_is_consistent();
    CREATE TRIGGER user_roles_global_platform_scope_guard BEFORE INSERT OR UPDATE OF company_id,role,role_id ON user_roles FOR EACH ROW EXECUTE FUNCTION canonical_guard_global_platform_role_scope();
    CREATE TRIGGER guard_last_functioning_tenant_admin AFTER UPDATE OR DELETE ON company_memberships FOR EACH ROW EXECUTE FUNCTION guard_last_functioning_tenant_admin();`)
  await db.exec(readFileSync('scripts/sql/staff-native-role-catalog-fixture.sql', 'utf8'))
}, 30_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await db.exec(`BEGIN;
    INSERT INTO companies(id,name,status) VALUES('${company}','Synthetic company','active'),('${foreignCompany}','Synthetic foreign company','active');
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${actor}','actor@example.invalid',now()),('${target}','target@example.invalid',now());
    INSERT INTO user_profiles VALUES('${actor}','actor@example.invalid','active'),('${target}','target@example.invalid','active');
    INSERT INTO company_memberships(company_id,user_id,role_key,membership_role,status,is_active,accepted_at)
    VALUES('${company}','${actor}','company_admin','company_admin','active',true,now()),('${company}','${target}','customer_service_agent','support','active',true,now());
    INSERT INTO user_roles(company_id,user_id,role,role_id) SELECT '${company}','${actor}',key,id FROM roles WHERE key='company_admin';
    INSERT INTO user_roles(company_id,user_id,role,role_id) SELECT '${company}','${target}',key,id FROM roles WHERE key='customer_service_agent';
    WITH users AS (INSERT INTO auth.users(id,email) SELECT gen_random_uuid(),'legacy-'||n||'@example.invalid' FROM generate_series(1,6) n RETURNING id)
    INSERT INTO user_roles(company_id,user_id,role,role_id) SELECT '${foreignCompany}',users.id,roles.key,roles.id FROM users CROSS JOIN roles WHERE roles.key='customer_service_agent';
    INSERT INTO integration_api_clients(id,company_id,status,scopes) VALUES('${client}','${company}','active',ARRAY['staff_users.write']);
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES('${platformAdmin}','platform@example.invalid',now()),('${second}','second@example.invalid',now());
    INSERT INTO user_profiles VALUES('${platformAdmin}','platform@example.invalid','active'),('${second}','second@example.invalid','active');
    INSERT INTO admin_users VALUES('${platformAdmin}','super_admin',true);
    INSERT INTO company_memberships(company_id,user_id,role_key,membership_role,status,is_active,accepted_at)
    VALUES('${company}','${second}','company_admin','company_admin','active',true,now());
    INSERT INTO user_roles(company_id,user_id,role,role_id) SELECT '${company}','${second}',key,id FROM roles WHERE key='company_admin';`)
  if (process.env.GRIDEX_OWNER_SOURCE !== 'old') await db.exec(migration)
})
afterEach(async () => { await db.exec('ROLLBACK') })

async function statement(sql: string, values: unknown[] = []) {
  await db.exec('SAVEPOINT role_assertion')
  try {
    const result = await db.query<Record<string, unknown>>(sql, values)
    await db.exec('RELEASE SAVEPOINT role_assertion')
    return result
  } catch (error) {
    await db.exec('ROLLBACK TO SAVEPOINT role_assertion; RELEASE SAVEPOINT role_assertion')
    throw error
  }
}
const invoke = async (value: Record<string, unknown>) => (await statement('SELECT canonical_change_tenant_user_access($1::jsonb) AS result', [JSON.stringify(value)])).rows[0].result

const member = async (userId: string) => (await db.query<{ role_key: string; membership_role: string; status: string }>(
  'SELECT role_key,membership_role,status FROM company_memberships WHERE company_id=$1 AND user_id=$2', [company, userId])).rows[0]
const permissionsOf = async (userId: string) => (await db.query<{ value: string[] }>(
  'SELECT gridex_staff_actor_permissions_v1($1,$2,false) AS value', [company, userId])).rows[0].value

describe('N9: a platform administrator appoints the company owner', () => {
  it('stores the owner role, returns it and leaves an audit trail with before and after', async () => {
    expect(await invoke(appoint)).toMatchObject({ user_id: target, role_key: 'owner', membership_role: 'owner', status: 'active' })
    expect(await member(target)).toEqual({ role_key: 'owner', membership_role: 'owner', status: 'active' })
    expect((await db.query('SELECT role FROM user_roles WHERE company_id=$1 AND user_id=$2 AND is_active', [company, target])).rows).toEqual([{ role: 'owner' }])
    expect((await db.query('SELECT actor_user_id,action,new_values FROM audit_logs')).rows).toEqual([
      { actor_user_id: platformAdmin, action: 'STAFF_CHANGE_ROLE', new_values: expect.objectContaining({ role_key: 'owner', membership_role: 'owner' }) }])
    expect((await db.query('SELECT actor_user_id,reason,before_state,after_state FROM canonical_audit_events')).rows).toEqual([
      { actor_user_id: platformAdmin, reason: 'Synthetic owner appointment', before_state: expect.objectContaining({ membership_role: 'support' }), after_state: expect.objectContaining({ membership_role: 'owner' }) }])
  })

  it('replays the same appointment without a second change', async () => {
    const first = await invoke(appoint)
    expect(await invoke(appoint)).toEqual(first)
    expect((await db.query('SELECT 1 FROM audit_logs')).rows).toHaveLength(1)
  })

  it('gives the owner the same permissions as the company administrator', async () => {
    const administrator = await permissionsOf(actor)
    await invoke(appoint)
    expect(administrator).toContain('users.write')
    expect(await permissionsOf(target)).toEqual(administrator)
  })

  it('lets the only administrator be appointed owner', async () => {
    await invoke({ ...appoint, user_id: second, role_key: 'operations_agent', membership_role: 'operations', idempotency_key: 'leave-one-admin' })
    await invoke({ ...appoint, user_id: actor, idempotency_key: 'only-admin-becomes-owner' })
    expect(await member(actor)).toMatchObject({ membership_role: 'owner' })
  })

  it.each([
    ['another member', target, 'ops', 'staff_role_not_assignable'],
    ['themself', actor, 'ops', 'staff_self_role_change_forbidden'],
    ['another member through the staff API', target, 'staff_api', 'staff_role_not_assignable'],
  ])('refuses a company administrator who appoints %s', async (_name, userId, channel, message) => {
    await expect(invoke({ ...appoint, actor_user_id: actor, user_id: userId, channel, api_client_id: channel === 'staff_api' ? client : null, idempotency_key: `refuse-${userId}-${channel}` }))
      .rejects.toMatchObject({ message })
    expect(await member(userId)).not.toMatchObject({ membership_role: 'owner' })
    expect((await db.query('SELECT 1 FROM audit_logs')).rows).toHaveLength(0)
  })

  it('refuses the platform administrator in the staff API channel and an owner who appoints another owner', async () => {
    await expect(invoke({ ...appoint, channel: 'staff_api', api_client_id: client })).rejects.toMatchObject({ message: 'staff_permission_denied' })
    await invoke(appoint)
    await expect(invoke({ ...appoint, actor_user_id: target, user_id: second, idempotency_key: 'owner-appoints-owner' }))
      .rejects.toMatchObject({ message: 'staff_role_not_assignable' })
  })

  it('never invites someone straight to owner', async () => {
    await expect(statement('SELECT gridex_assert_staff_command_v1($1::jsonb)', [JSON.stringify({ ...appoint, staff_operation: 'invite', user_id: null })]))
      .rejects.toMatchObject({ message: 'staff_role_not_assignable' })
  })

  it('keeps at least one owner, also against the platform administrator', async () => {
    await invoke(appoint)
    const demote = { ...appoint, role_key: 'company_admin', membership_role: 'company_admin', idempotency_key: 'demote-owner' }
    await expect(invoke(demote)).rejects.toMatchObject({ message: 'last_active_owner_cannot_be_removed_or_downgraded' })
    await expect(invoke({ ...appoint, action: 'disable', staff_operation: 'disable', idempotency_key: 'disable-owner' }))
      .rejects.toMatchObject({ message: 'last_active_owner_cannot_be_removed_or_downgraded' })
    await invoke({ ...appoint, user_id: second, idempotency_key: 'second-owner' })
    expect(await invoke(demote)).toMatchObject({ membership_role: 'company_admin' })
    expect(await member(second)).toMatchObject({ membership_role: 'owner' })
  })

  it('refuses a company administrator who changes, disables or restores an owner', async () => {
    await invoke(appoint)
    await invoke({ ...appoint, user_id: second, idempotency_key: 'second-owner' })
    const asAdmin = { ...appoint, actor_user_id: actor, role_key: 'operations_agent', membership_role: 'operations' }
    await expect(invoke({ ...asAdmin, idempotency_key: 'admin-demotes' })).rejects.toMatchObject({ message: 'only_owner_or_platform_admin_can_modify_owner' })
    await expect(invoke({ ...asAdmin, action: 'disable', staff_operation: 'disable', idempotency_key: 'admin-disables' }))
      .rejects.toMatchObject({ message: 'only_owner_or_platform_admin_can_assign_owner' })
    await invoke({ ...appoint, action: 'disable', staff_operation: 'disable', idempotency_key: 'platform-disables' })
    const restore = { company_id: company, user_id: target, action: 'upsert', staff_operation: 'enable', channel: 'ops', reason: 'restore' }
    await expect(invoke({ ...restore, actor_user_id: actor, idempotency_key: 'admin-restores' })).rejects.toMatchObject({ message: 'staff_role_not_assignable' })
    expect(await invoke({ ...restore, actor_user_id: platformAdmin, idempotency_key: 'platform-restores' })).toMatchObject({ membership_role: 'owner', status: 'active' })
  })

  it('copies permissions the company administrator got after the owner role was created', async () => {
    await db.exec(`INSERT INTO role_permissions(role_id,role_key,permission_id,permission_key,effect)
      SELECT id,'company_admin',gen_random_uuid(),'synthetic.late.permission','allow' FROM roles WHERE key='company_admin'`)
    await db.exec(migration)
    await db.exec(migration)
    expect((await db.query("SELECT role_key,effect FROM role_permissions WHERE permission_key='synthetic.late.permission' ORDER BY role_key")).rows)
      .toEqual([{ role_key: 'company_admin', effect: 'allow' }, { role_key: 'owner', effect: 'allow' }])
  })
})
