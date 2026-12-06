// Systemkonto för schemalagd gallring av kunddata (ägarbeslut 2026-12-05):
// kör den riktiga migrationen 20261207500000 i PGlite över faktisk DDL från
// supabase/schema.sql och prövar medlemskapet mot den riktiga aktörskontrollen i
// gridex_set_case_attachment_retention_class_v1 (20261205100000).
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const purgeMigration = readFileSync('supabase/migrations/20261205100000_customer_derived_data_purge.sql', 'utf8')
const migrationPath = 'supabase/migrations/20261207500000_customer_data_purge_system_actor.sql'
const SYS = '7e5e0000-0000-4000-8000-00000000d0a1'
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const T = '33333333-3333-4333-8333-333333333333'
const N = '44444444-4444-4444-8444-444444444444'
const human = '55555555-5555-4555-8555-555555555555'

function table(name: string) {
  const start = schema.indexOf('CREATE TABLE ' + name + ' (')
  if (start < 0) throw new Error('Missing actual table: ' + name)
  const ddl = schema.slice(start, schema.indexOf('\n);', start) + 3)
  const keep = name === 'public.company_memberships'
  const lines = ddl.split('\n').filter(l => (keep || !/^\s+CONSTRAINT /.test(l)) && !/GENERATED ALWAYS|\b(public|private|gridex_[a-z_]+)\.[a-z_0-9]+\(/.test(l))
  return lines.join('\n').replace(/,(\s*\n\);)$/, '$1')
}
function fn(sql: string, name: string) {
  const start = sql.indexOf('CREATE FUNCTION ' + name + '(')
  const end = sql.indexOf('$fn$;', sql.indexOf('AS $fn$', start) + 7)
  if (start < 0 || end < 0) throw new Error('Missing actual function: ' + name)
  return sql.slice(start, end + 5)
}
const migration = () => readFileSync(migrationPath, 'utf8').replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '')

let db: PGlite
const rows = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows
async function classify(company: string, actor: string) {
  await db.exec('set role service_role')
  try {
    await db.query(`select public.gridex_set_case_attachment_retention_class_v1($1,$2,gen_random_uuid(),'ordinary',null,null,null,null,'x')`, [company, actor])
    return 'ok'
  } catch (e) { return (e as Error).message } finally { await db.exec('reset role') }
}

describe('customer data purge system actor (owner decision 2026-12-05)', () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
      create table auth.users (instance_id uuid, id uuid primary key, aud varchar(255), role varchar(255), email varchar(255),
        encrypted_password varchar(255), email_confirmed_at timestamptz, invited_at timestamptz, confirmation_token varchar(255),
        confirmation_sent_at timestamptz, recovery_token varchar(255), recovery_sent_at timestamptz, email_change_token_new varchar(255),
        email_change varchar(255), email_change_sent_at timestamptz, last_sign_in_at timestamptz, raw_app_meta_data jsonb,
        raw_user_meta_data jsonb, is_super_admin boolean, created_at timestamptz, updated_at timestamptz, phone text,
        phone_confirmed_at timestamptz, phone_change text default '', phone_change_token varchar(255) default '',
        email_change_token_current varchar(255) default '', reauthentication_token varchar(255) default '',
        banned_until timestamptz, is_sso_user boolean not null default false, deleted_at timestamptz, is_anonymous boolean not null default false);`)
    for (const t of ['public.companies', 'public.company_memberships', 'public.audit_logs', 'public.customer_case_attachments',
      'public.customer_case_attachment_retention_classes']) {
      if (t === 'public.customer_case_attachment_retention_classes' && !schema.includes('CREATE TABLE ' + t + ' (')) continue
      await db.exec(table(t))
    }
    await db.exec(`alter table public.companies add primary key (id);
      create unique index company_memberships_company_user_uidx on public.company_memberships (company_id, user_id)
        where company_id is not null and user_id is not null;
      grant usage on schema public to service_role;`)
    await db.exec(fn(purgeMigration, 'public.gridex_set_case_attachment_retention_class_v1'))
    // Faktisk normalisering av revisionsraden (actor_type m.m.) från schema.sql.
    const normStart = schema.indexOf('CREATE FUNCTION public.gridex_normalize_audit_context_v1()')
    const normEnd = schema.indexOf('$$;', schema.indexOf('AS $$', normStart) + 5)
    await db.exec(schema.slice(normStart, normEnd + 3))
    await db.exec(/^CREATE TRIGGER audit_logs_normalize_context_v1 .*;$/m.exec(schema)![0])
    await db.exec(`insert into auth.users (id, email, encrypted_password, raw_app_meta_data) values ('${human}','h@example.test','x','{}');
      insert into public.companies (id, name, status) values ('${A}','A','active'), ('${B}','B','onboarding'), ('${T}','T','deleted_test_only');`)
  })
  afterAll(async () => { await db?.close() })

  it('rejects the actor before the migration (real purge actor check)', async () => {
    expect(await classify(A, SYS)).toBe('customer_data_purge_actor_not_company_member')
  })

  it('creates a non-login system account, active viewer memberships with audit, and is idempotent', async () => {
    await db.exec(migration())
    const [u] = await rows<Record<string, unknown>>('select * from auth.users where id=$1', [SYS])
    expect(u.email).toBe('system+purge@gridex.invalid')
    expect(u.encrypted_password).toBeNull()
    expect(u.email_confirmed_at).toBeNull()
    expect(u.phone).toBeNull()
    expect((await rows<{ b: string }>("select banned_until::text b from auth.users where id=$1", [SYS]))[0].b).toBe('2126-12-31 00:00:00+00')
    expect(u.is_super_admin).toBe(false)
    expect(u.is_anonymous).toBe(false)
    expect(u.raw_app_meta_data).toMatchObject({ system_account: true, login_disabled: true, system_account_purpose: 'customer_data_purge' })
    for (const k of ['confirmation_token', 'recovery_token', 'email_change_token_new', 'email_change']) expect(u[k]).toBe('')

    const ms = await rows<{ company_id: string; membership_role: string; status: string; is_active: boolean; acc: boolean; created_by: string }>(
      `select company_id, membership_role, status, is_active, accepted_at is not null acc, created_by from public.company_memberships where user_id=$1 order by company_id`, [SYS])
    expect(ms.map(m => m.company_id)).toEqual([A, B])
    for (const m of ms) expect(m).toMatchObject({ membership_role: 'viewer', status: 'active', is_active: true, acc: true, created_by: SYS })
    const audits = await rows<{ company_id: string; actor_user_id: string }>(
      `select company_id, actor_user_id from public.audit_logs where action='company_membership.system_actor_granted' order by company_id`)
    expect(audits).toEqual([{ company_id: A, actor_user_id: SYS }, { company_id: B, actor_user_id: SYS }])

    expect(await classify(A, SYS)).toBe('customer_data_purge_attachment_not_found')
    expect(await classify(B, SYS)).toBe('customer_data_purge_attachment_not_found')
    expect(await classify(T, SYS)).toBe('customer_data_purge_actor_not_company_member')
    expect(await classify(A, human)).toBe('customer_data_purge_actor_not_company_member')

    const m = migration()
    await db.exec(/DO \$sysactor\$[\s\S]*?\$sysactor\$;/.exec(m)![0] + /^SELECT public\.gridex_grant[\s\S]*?;$/m.exec(m)![0])
    expect(await rows('select 1 from auth.users where id=$1', [SYS])).toHaveLength(1)
    expect(await rows('select 1 from public.company_memberships where user_id=$1', [SYS])).toHaveLength(2)
    expect(await rows(`select 1 from public.audit_logs where action='company_membership.system_actor_granted'`)).toHaveLength(2)
  })

  it('grants new companies automatically, but not deleted_test_only ones', async () => {
    await db.exec(`insert into public.companies (id, name, status) values ('${N}','N','active'),
      ('66666666-6666-4666-8666-666666666666','X','deleted_test_only')`)
    expect(await classify(N, SYS)).toBe('customer_data_purge_attachment_not_found')
    expect(await classify('66666666-6666-4666-8666-666666666666', SYS)).toBe('customer_data_purge_actor_not_company_member')
    expect(await rows(`select 1 from public.audit_logs where action='company_membership.system_actor_granted' and company_id=$1`, [N])).toHaveLength(1)
  })

  it('refuses every change or deletion of the system membership outside the explicit maintenance path', async () => {
    await db.exec(`grant usage on schema public to authenticated;
      grant select, insert, update, delete on public.company_memberships to authenticated, service_role;`)
    await db.exec(`insert into public.company_memberships (company_id, user_id, role, role_key, membership_role, status, is_active)
      values ('${A}','${human}','company_admin','company_admin','company_admin','active',true) on conflict do nothing`)
    const as = async (role: 'authenticated' | 'service_role' | null, sql: string) => {
      if (role) await db.exec(`set role ${role}; select set_config('request.jwt.claims', '{"role":"${role}","sub":"${human}"}', false)`)
      try { await db.exec(sql); return 'ok' } catch (e) { await db.exec('rollback').catch(() => undefined); return (e as Error).message } finally {
        await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`)
      }
    }
    const denied = 'customer_data_purge_system_actor_membership_protected'
    const sysA = `user_id='${SYS}' and company_id='${A}'`
    for (const role of ['authenticated', 'service_role', null] as const) {
      expect(await as(role, `update public.company_memberships set role='company_admin', role_key='company_admin', membership_role='company_admin' where ${sysA}`)).toContain(denied)
      expect(await as(role, `update public.company_memberships set is_active=false, status='inactive' where ${sysA}`)).toContain(denied)
      expect(await as(role, `delete from public.company_memberships where ${sysA}`)).toContain(denied)
      expect(await as(role, `update public.company_memberships set user_id='${SYS}' where user_id='${human}' and company_id='${A}'`)).toContain(denied)
    }
    // A SECURITY DEFINER command such as canonical_change_tenant_user_access is refused as well.
    await db.exec(`create function public.test_definer_disable(p_user uuid) returns void language sql security definer
      as $$ update public.company_memberships set status='inactive', is_active=false where user_id = p_user $$;
      grant execute on function public.test_definer_disable(uuid) to service_role, authenticated;`)
    expect(await as('service_role', `select public.test_definer_disable('${SYS}')`)).toContain(denied)
    // A static or session-level flag is not the maintenance path: it must name the current transaction.
    expect(await as('service_role', `select set_config('gridex.system_actor_maintenance', 'on', false);
      update public.company_memberships set status='inactive' where ${sysA}`)).toContain(denied)
    await db.exec(`select set_config('gridex.system_actor_maintenance', '', false)`)
    expect(await rows(`select 1 from public.company_memberships where ${sysA} and membership_role='viewer' and is_active and status='active'`)).toHaveLength(1)
    // Ordinary members stay editable.
    expect(await as('authenticated', `update public.company_memberships set membership_role='viewer' where user_id='${human}' and company_id='${A}'`)).toBe('ok')
    // Explicit transaction-local maintenance path (migrations / platform functions only).
    expect(await as(null, `begin; select set_config('gridex.system_actor_maintenance', pg_current_xact_id()::text, true);
      update public.company_memberships set status_reason='maintenance' where ${sysA};
      update public.company_memberships set status_reason='system_account:customer_data_purge' where ${sysA};
      delete from public.company_memberships where user_id='${SYS}' and company_id='${B}'; commit;`)).toBe('ok')
    expect(await as(null, `update public.company_memberships set status_reason='x' where ${sysA}`)).toContain(denied)
    // The grant function's ON CONFLICT path is unaffected and restores the deleted membership.
    expect((await rows<{ g: boolean }>(`select public.gridex_grant_customer_data_purge_system_actor_v1($1) g`, [A]))[0].g).toBe(false)
    expect((await rows<{ g: boolean }>(`select public.gridex_grant_customer_data_purge_system_actor_v1($1) g`, [B]))[0].g).toBe(true)
    expect(await classify(B, SYS)).toBe('customer_data_purge_attachment_not_found')
  })

  it('refuses inserting the system account into a company outside the grant path, and requires viewer even then', async () => {
    const as = async (role: 'authenticated' | 'service_role' | null, sql: string) => {
      if (role) await db.exec(`set role ${role}; select set_config('request.jwt.claims', '{"role":"${role}","sub":"${human}"}', false)`)
      try { await db.exec(sql); return 'ok' } catch (e) { await db.exec('rollback').catch(() => undefined); return (e as Error).message } finally {
        await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`)
      }
    }
    const denied = 'customer_data_purge_system_actor_membership_protected'
    const C = '77777777-7777-4777-8777-777777777777'
    await db.exec('grant select, insert on public.companies to service_role')
    await db.exec(`insert into public.companies (id, name, status) values ('${C}','C','active')`)
    // Remove C's automatic membership through the maintenance path so C lacks it.
    expect(await as(null, `begin; select set_config('gridex.system_actor_maintenance', pg_current_xact_id()::text, true);
      delete from public.company_memberships where user_id='${SYS}' and company_id='${C}'; commit;`)).toBe('ok')
    const ins = (role: string) => `insert into public.company_memberships (company_id, user_id, role, role_key, membership_role, status, is_active)
      values ('${C}','${SYS}','${role}','${role}','${role}','active',true)`
    for (const role of ['authenticated', 'service_role', null] as const) {
      expect(await as(role, ins('company_admin'))).toContain(denied)
      expect(await as(role, ins('viewer'))).toContain(denied)
      expect(await as(role, ins('viewer') + ' on conflict do nothing')).toContain(denied)
    }
    expect(await as(null, `begin; select set_config('gridex.system_actor_maintenance', pg_current_xact_id()::text, true); ${ins('company_admin')}; commit;`)).toContain(denied)
    expect(await rows('select 1 from public.company_memberships where user_id=$1 and company_id=$2', [SYS, C])).toHaveLength(0)
    // The grant function restores it as viewer and does not leave the maintenance path open afterwards.
    expect(await as(null, `begin; select public.gridex_grant_customer_data_purge_system_actor_v1('${C}');
      update public.company_memberships set membership_role='company_admin' where user_id='${SYS}' and company_id='${C}'; commit;`)).toContain(denied)
    expect((await rows<{ g: boolean }>(`select public.gridex_grant_customer_data_purge_system_actor_v1($1) g`, [C]))[0].g).toBe(true)
    expect(await rows(`select 1 from public.company_memberships where user_id=$1 and company_id=$2 and membership_role='viewer'`, [SYS, C])).toHaveLength(1)
    // The new-company trigger still grants under the insert guard.
    const D = '88888888-8888-4888-8888-888888888888'
    expect(await as('service_role', `insert into public.companies (id, name, status) values ('${D}','D','active')`)).toBe('ok')
    expect(await classify(D, SYS)).toBe('customer_data_purge_attachment_not_found')
  })

  it('cannot be executed by API roles and refuses a foreign user already holding the id', async () => {
    const acl = await rows<{ ok: boolean }>(`select has_function_privilege(r, 'public.gridex_grant_customer_data_purge_system_actor_v1(uuid)', 'execute') ok
      from unnest(array['anon','authenticated','service_role']) r`)
    expect(acl.every(r => !r.ok)).toBe(true)
    const other = new PGlite()
    try {
      await other.exec(`create schema auth; create table auth.users (id uuid primary key, raw_app_meta_data jsonb);
        insert into auth.users values ('${SYS}', '{}');`)
      const block = /DO \$sysactor\$[\s\S]*?\$sysactor\$;/.exec(migration())![0]
      await expect(other.exec(block)).rejects.toThrow('customer_data_purge_system_actor_id_taken')
    } finally { await other.close() }
  })
})
