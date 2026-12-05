import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

// Fångst av public.admin_users (platform_shared), som bara fanns i produktionen. Funktionskroppen nedan är
// produktionens prosrc byte för byte (sha256 a1e15b67…), eftersom migrationen jämför kroppens hash.
// Membership-granskningstriggern ägs av #1294 och ska inte röras här.
const capture = readFileSync('supabase/migrations/20261207410000_capture_admin_users.sql', 'utf8')

const ADMIN_USERS_AUDIT_SRC = "\nbegin\n  insert into public.admin_users_audit_events(admin_user_id, action, actor_user_id, old_row, new_row)\n  values (\n    case\n      when tg_op = 'INSERT' then coalesce(to_jsonb(new)->>'id', to_jsonb(new)->>'user_id')\n      when tg_op = 'UPDATE' then coalesce(to_jsonb(new)->>'id', to_jsonb(old)->>'id', to_jsonb(new)->>'user_id', to_jsonb(old)->>'user_id')\n      else coalesce(to_jsonb(old)->>'id', to_jsonb(old)->>'user_id')\n    end,\n    tg_op,\n    auth.uid(),\n    case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) else null end,\n    case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) else null end\n  );\n\n  if tg_op = 'DELETE' then\n    return old;\n  end if;\n  return new;\nend;\n"
const REPLAY_SELECT_QUAL = "((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin) OR ((( SELECT auth.role() AS role) = 'service_role'::text) OR ( SELECT gridex_user_is_platform_admin() AS gridex_user_is_platform_admin)) OR (user_id = ( SELECT auth.uid() AS uid)))"
const FRESH_ACL = '{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=arwdDxtm/postgres}'
const PROD_ACL = '{postgres=arwdDxtm/postgres,authenticated=rm/postgres,service_role=arwdDxtm/postgres}'

const adminUser = '11111111-1111-4111-8111-111111111111'
const plainUser = '22222222-2222-4222-8222-222222222222'
const companyA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const companyB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const base = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema extensions;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('test.role', true), ''), 'authenticated') $$;
create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$ select coalesce(current_setting('test.platform_admin', true), '') = 'on' $$;
create table public.platform_table_classification (table_name text primary key, kind text not null, rationale text not null,
  null_company_meaning text, classified_at timestamptz not null default now(), classified_by text not null default 'migration');
create table public.company_memberships (id uuid primary key default gen_random_uuid(), company_id uuid not null, user_id uuid not null,
  membership_role text not null default 'member', created_by uuid);
create table public.audit_logs (id bigserial primary key, company_id uuid, actor_user_id uuid, entity_type text, entity_id text,
  action text, old_values jsonb, new_values jsonb, metadata jsonb);
create table public.admin_users_audit_events (id bigserial primary key, admin_user_id text, action text, actor_user_id uuid,
  old_row jsonb, new_row jsonb);
create function public.gridex_audit_admin_users_change() returns trigger language plpgsql security definer
  set search_path to 'public', 'auth', 'extensions' as $fn$${ADMIN_USERS_AUDIT_SRC}$fn$;
revoke all on function public.gridex_audit_admin_users_change() from public;
grant execute on function public.gridex_audit_admin_users_change() to service_role;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.role(), public.gridex_user_is_platform_admin() to anon, authenticated, service_role;
grant select, insert, update, delete on public.company_memberships to authenticated;
`

const open: PGlite[] = []
afterEach(async () => { while (open.length) await open.pop()!.close() })
async function db(sql = '') {
  const pg = new PGlite()
  open.push(pg)
  await pg.exec(base + sql)
  return pg
}
async function catalog(pg: PGlite) {
  const r = await pg.query<{ snap: unknown }>(`select jsonb_build_object(
    'rel', (select jsonb_agg(jsonb_build_array(c.oid, c.relname, c.relacl::text, c.relrowsecurity) order by c.relname) from pg_class c where c.relnamespace='public'::regnamespace),
    'con', (select jsonb_agg(jsonb_build_array(k.oid, k.conname) order by k.oid) from pg_constraint k where k.connamespace='public'::regnamespace),
    'pol', (select jsonb_agg(jsonb_build_array(p.oid, p.polname, pg_get_expr(p.polqual, p.polrelid)) order by p.oid) from pg_policy p),
    'trg', (select jsonb_agg(jsonb_build_array(t.oid, t.tgname, t.tgenabled) order by t.oid) from pg_trigger t where not t.tgisinternal),
    'fn', (select jsonb_agg(jsonb_build_array(p.oid, p.proname, p.proacl::text, md5(p.prosrc)) order by p.oid) from pg_proc p where p.pronamespace='public'::regnamespace),
    'cls', (select jsonb_agg(to_jsonb(x) order by x.table_name) from public.platform_table_classification x)) as snap`)
  return r.rows[0].snap
}
async function acl(pg: PGlite) {
  return (await pg.query<{ acl: string }>(`select relacl::text as acl from pg_class where oid = 'public.admin_users'::regclass`)).rows[0].acl
}
async function triggers(pg: PGlite) {
  return (await pg.query<{ tgname: string }>(`select tgname from pg_trigger where not tgisinternal
    and tgrelid in ('public.admin_users'::regclass, 'public.company_memberships'::regclass) order by 1`)).rows.map(r => r.tgname)
}
// Kedjans form (bootstrap + 20260611150000): policyn utan det redundanta OR-ledet och SELECT+MAINTAIN.
async function replayShape(pg: PGlite) {
  await pg.exec(`drop policy gridex_mp_cd63f76a9f5fb0840c32 on public.admin_users;
    create policy gridex_mp_cd63f76a9f5fb0840c32 on public.admin_users for select to authenticated using (${REPLAY_SELECT_QUAL});
    grant maintain on public.admin_users to authenticated; delete from public.platform_table_classification`)
}
async function as<T>(pg: PGlite, role: 'authenticated' | 'anon', uid: string, sql: string, admin = false) {
  await pg.exec(`select set_config('test.uid', '${uid}', false), set_config('test.platform_admin', '${admin ? 'on' : ''}', false),
    set_config('test.role', '${role}', false); set role ${role}`)
  try {
    return (await pg.query<T>(sql)).rows
  } finally {
    await pg.exec(`reset role; select set_config('test.role', '', false)`)
  }
}

describe('admin_users capture', { timeout: 60_000 }, () => {
  it('fresh install creates admin_users, classification and its audit trigger and is idempotent', async () => {
    const pg = await db()
    await pg.exec(capture)
    expect(await acl(pg)).toBe(FRESH_ACL)
    expect(await triggers(pg)).toEqual(['trg_admin_users_audit_events'])
    const cls = await pg.query(`select table_name, kind from public.platform_table_classification`)
    expect(cls.rows).toEqual([{ table_name: 'admin_users', kind: 'platform_shared' }])
    const before = await catalog(pg)
    await pg.exec(capture)
    expect(await catalog(pg)).toEqual(before)
  })

  it('on the replay/staging shape only adds the missing classification row', async () => {
    const pg = await db()
    await pg.exec(capture)
    await replayShape(pg)
    expect(await acl(pg)).toBe(PROD_ACL)
    const before = (await catalog(pg)) as Record<string, unknown>
    await pg.exec(capture)
    const after = (await catalog(pg)) as Record<string, unknown>
    expect({ ...after, cls: null }).toEqual({ ...before, cls: null })
    expect((after.cls as Array<{ kind: string }>).map(r => r.kind)).toEqual(['platform_shared'])
  })

  it('leaves company_memberships triggers untouched (owned by #1294)', async () => {
    const pg = await db()
    await pg.exec(capture)
    const rows = await pg.query(`select 1 from pg_trigger where tgrelid = 'public.company_memberships'::regclass and not tgisinternal`)
    expect(rows.rows).toHaveLength(0)
  })

  it('is a catalog no-op on a production-shaped database', async () => {
    const pg = await db()
    await pg.exec(capture)
    await pg.exec('grant maintain on public.admin_users to authenticated')
    expect(await acl(pg)).toBe(PROD_ACL)
    const before = await catalog(pg)
    await pg.exec(capture)
    expect(await catalog(pg)).toEqual(before)
  })

  it.each([
    ['alter table public.admin_users add column extra text', /admin_capture_definition_mismatch/],
    ['drop index public.ux_admin_users_user_id', /admin_capture_definition_mismatch/],
    ['create policy extra_read on public.admin_users for select to authenticated using (true)', /admin_capture_definition_mismatch/],
    ['alter table public.admin_users force row level security', /admin_capture_definition_mismatch/],
    ['grant insert on public.admin_users to authenticated', /admin_capture_acl_mismatch/],
    ['grant truncate on public.admin_users to authenticated', /admin_capture_acl_mismatch/],
    ['grant select on public.admin_users to anon', /admin_capture_acl_mismatch/],
    ['alter table public.admin_users disable trigger trg_admin_users_audit_events', /admin_capture_trigger_mismatch/],
    ['grant execute on function public.gridex_audit_admin_users_change() to authenticated', /admin_capture_audit_function_mismatch/],
    [`update public.platform_table_classification set kind = 'tenant_scoped' where table_name = 'admin_users'`, /admin_capture_classification_mismatch/],
  ])('aborts instead of overwriting drift: %s', async (drift, error) => {
    const pg = await db()
    await pg.exec(capture)
    await pg.exec(drift)
    await expect(pg.exec(capture)).rejects.toThrow(error)
  })

  it('keeps admin_users platform-only: own row, platform admin read, no client writes, anon denied', async () => {
    const pg = await db()
    await pg.exec(capture)
    await pg.exec(`insert into public.admin_users (user_id, role) values ('${adminUser}', 'platform_admin'), ('${plainUser}', 'admin')`)
    const own = await as<{ user_id: string }>(pg, 'authenticated', plainUser, 'select user_id from public.admin_users')
    expect(own.map(r => r.user_id)).toEqual([plainUser])
    const all = await as<{ user_id: string }>(pg, 'authenticated', adminUser, 'select user_id from public.admin_users order by user_id', true)
    expect(all.map(r => r.user_id)).toEqual([adminUser, plainUser])
    await expect(as(pg, 'authenticated', adminUser, `insert into public.admin_users (user_id) values ('${companyA}')`, true))
      .rejects.toThrow(/permission denied/)
    await expect(as(pg, 'authenticated', adminUser, `update public.admin_users set role = 'x'`, true)).rejects.toThrow(/permission denied/)
    await expect(as(pg, 'authenticated', adminUser, 'delete from public.admin_users', true)).rejects.toThrow(/permission denied/)
    await expect(as(pg, 'anon', plainUser, 'select 1 from public.admin_users')).rejects.toThrow(/permission denied/)
    const audit = await pg.query<{ n: number }>(`select count(*)::int as n from public.admin_users_audit_events where action = 'INSERT'`)
    expect(audit.rows[0].n).toBe(2)
  })

  it.each([
    'drop table public.platform_table_classification',
    'drop function auth.role()',
    'drop function public.gridex_user_is_platform_admin() cascade',
  ])('fails closed when a prerequisite is missing: %s', async missing => {
    const pg = await db()
    await pg.exec(missing)
    await expect(pg.exec(capture)).rejects.toThrow(/admin_capture_prerequisites_missing/)
  })
})
