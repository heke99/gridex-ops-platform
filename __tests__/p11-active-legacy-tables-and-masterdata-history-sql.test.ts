import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

// P11 (ägarbeslut 2026-12-03): aktiva produktionstabeller under versionsstyrning och
// masterdata_audit_log som skrivskyddad historik. Migrationerna körs mot en minimal katalog
// med repo-förutsättningarna (bolag, kunder, auth.users, policyhjälpare, trunkeringsskydd).
const capture = readFileSync('supabase/migrations/20261204163000_capture_active_legacy_tables_p11.sql', 'utf8')
const masterdata = readFileSync('supabase/migrations/20261204163100_masterdata_audit_log_read_only_history.sql', 'utf8')

const ACTIVE = [
  'customer_import_batches', 'customer_import_rows', 'production_route_wizard_runs', 'tenant_governance_events',
  'ediel_test_customers', 'ediel_test_expected_acks', 'ediel_test_expected_values', 'ediel_test_facilities',
  'ediel_test_field_values', 'ediel_test_metering_points',
]
const PROD_ACL = '{postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'
const FRESH_ACL = '{postgres=arwdDxtm/postgres,authenticated=arwd/postgres,service_role=arwdDxtm/postgres}'
const companyA = '11111111-1111-4111-8111-111111111111'
const user = '33333333-3333-4333-8333-333333333333'

const base = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select current_user::text $$;
create table public.companies (id uuid primary key);
create table public.customers (id uuid primary key, company_id uuid not null references public.companies(id),
  constraint customers_id_company_uk unique (id, company_id));
create table public.ediel_test_data_sets (id uuid primary key default gen_random_uuid());
create table public.platform_table_classification (table_name text primary key, kind text not null, rationale text not null,
  null_company_meaning text, classified_at timestamptz not null default now(), classified_by text not null default 'migration');
create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$ select coalesce(current_setting('test.platform_admin', true), '') = 'on' $$;
create function public.gridex_user_company_ids() returns setof uuid language sql stable as $$ select nullif(current_setting('test.company', true), '')::uuid $$;
create function public.gridex_can_read_company(uuid) returns boolean language sql stable as $$ select $1 in (select public.gridex_user_company_ids()) $$;
create function public.gridex_can_write_company(uuid) returns boolean language sql stable as $$ select $1 in (select public.gridex_user_company_ids()) $$;
create function public.gridex_is_current_session_allowed() returns boolean language sql stable as $$ select true $$;
create function public.gridex_guard_history_truncate_v1() returns trigger language plpgsql as $$ begin raise exception 'history_truncate_blocked'; end $$;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on all functions in schema public, auth to authenticated, service_role;
insert into public.companies values ('${companyA}');
insert into auth.users values ('${user}');
`
// Produktionens triggerfunktioner som kedjan ännu saknar (P1/P4): stubbar med rätt signatur.
const liveOnlyTriggerFunctions = `
create function public.gridex_assert_company_operational_for_write() returns trigger language plpgsql security definer as $$ begin return new; end $$;
create function public.gridex_audit_critical_row_change() returns trigger language plpgsql security definer as $$ begin return null; end $$;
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
    'pol', (select jsonb_agg(jsonb_build_array(p.oid, p.polname) order by p.oid) from pg_policy p),
    'trg', (select jsonb_agg(jsonb_build_array(t.oid, t.tgname) order by t.oid) from pg_trigger t where not t.tgisinternal),
    'cls', (select jsonb_agg(to_jsonb(x) order by x.table_name) from public.platform_table_classification x)) as snap`)
  return r.rows[0].snap
}
async function acl(pg: PGlite, table: string) {
  return (await pg.query<{ acl: string }>(`select relacl::text as acl from pg_class where oid = to_regclass($1)`, [`public.${table}`])).rows[0]?.acl
}
async function triggers(pg: PGlite, table: string) {
  return (await pg.query<{ tgname: string }>(`select tgname from pg_trigger where tgrelid = to_regclass($1) and not tgisinternal order by 1`, [`public.${table}`])).rows.map((r) => r.tgname)
}

describe('P11 capture of active production-only tables', { timeout: 30_000 }, () => {
  it('fresh install creates all ten tables with the production definition and is idempotent', async () => {
    const pg = await db()
    await pg.exec(capture)
    for (const table of ACTIVE) {
      expect(await acl(pg, table)).toBe(FRESH_ACL)
    }
    expect(await triggers(pg, 'customer_import_batches')).toEqual(['gridex_history_truncate_guard'])
    expect(await triggers(pg, 'tenant_governance_events')).toEqual(['gridex_history_truncate_guard'])
    expect(await triggers(pg, 'ediel_test_customers')).toEqual([])
    const classified = await pg.query<{ table_name: string; kind: string }>(
      `select table_name, kind from public.platform_table_classification order by 1`)
    expect(classified.rows).toHaveLength(10)
    expect(classified.rows.find((r) => r.table_name === 'tenant_governance_events')?.kind).toBe('mixed')
    const before = await catalog(pg)
    await pg.exec(capture)
    expect(await catalog(pg)).toEqual(before)
  })

  it('creates the live-only operational and audit triggers only when their functions exist', async () => {
    const pg = await db(liveOnlyTriggerFunctions)
    await pg.exec(capture)
    expect(await triggers(pg, 'customer_import_rows')).toEqual([
      'customer_import_rows_tenant_operational_guard_trg', 'gridex_audit_customer_import_rows', 'gridex_history_truncate_guard',
    ])
  })

  it('is a catalog no-op on a production-shaped install (production ACL and triggers)', async () => {
    const pg = await db(liveOnlyTriggerFunctions)
    await pg.exec(capture)
    for (const table of ACTIVE) await pg.exec(`grant all on table public.${table} to authenticated`)
    for (const table of ACTIVE) expect(await acl(pg, table)).toBe(PROD_ACL)
    const before = await catalog(pg)
    await pg.exec(capture)
    expect(await catalog(pg)).toEqual(before)
  })

  // One fresh PGlite per drift (each boots the whole prerequisite schema), so each case gets its own budget.
  it.each([
    'alter table public.customer_import_rows drop constraint customer_import_rows_status_check',
    'alter table public.tenant_governance_events add column extra text',
    'create policy extra_read on public.ediel_test_facilities for select to anon using (true)',
    'drop index public.customer_import_rows_company_idx',
  ])('aborts instead of overwriting a drifted table: %s', async drift => {
    const pg = await db()
    await pg.exec(capture)
    await pg.exec(drift)
    await expect(pg.exec(capture)).rejects.toThrow(/p11_capture_active_legacy_tables_definition_mismatch/)
  }, 30_000)

  it('rejects broader grants and foreign triggers on an existing table', async () => {
    const pg = await db()
    await pg.exec(capture)
    await pg.exec('grant select on table public.production_route_wizard_runs to anon')
    await expect(pg.exec(capture)).rejects.toThrow(/p11_capture_active_legacy_tables_acl_mismatch/)
    const pg2 = await db()
    await pg2.exec(capture)
    await pg2.exec(`create function public.noop_tg() returns trigger language plpgsql as $$ begin return new; end $$;
      create trigger extra_tg before insert on public.customer_import_batches for each row execute function public.noop_tg()`)
    await expect(pg2.exec(capture)).rejects.toThrow(/p11_capture_active_legacy_tables_trigger_mismatch/)
  })

  it('fails closed when a prerequisite is missing', async () => {
    const pg = await db('drop function public.gridex_guard_history_truncate_v1()')
    await expect(pg.exec(capture)).rejects.toThrow(/p11_capture_active_legacy_tables_prerequisites_missing/)
  })

  it('keeps constraints, tenant guards and the truncate guard effective', async () => {
    const pg = await db()
    await pg.exec(capture)
    const batch = (await pg.query<{ id: string }>(
      `insert into public.customer_import_batches (company_id) values ($1) returning id`, [companyA])).rows[0].id
    await expect(pg.query(`insert into public.customer_import_rows (import_batch_id, company_id, row_number, status) values ($1, $2, 1, 'bogus')`,
      [batch, companyA])).rejects.toThrow(/customer_import_rows_status_check/)
    await expect(pg.query(`insert into public.customer_import_batches (company_id) values ($1)`,
      ['22222222-2222-4222-8222-222222222222'])).rejects.toThrow(/customer_import_batches_company_id_fkey/)
    await expect(pg.exec('truncate public.customer_import_rows, public.customer_import_batches')).rejects.toThrow(/history_truncate_blocked/)
    // Klientroll utan bolagstillhörighet ser inga rader; med tillhörighet ser den sitt bolag.
    await pg.exec(`set role authenticated`)
    expect((await pg.query(`select id from public.customer_import_batches`)).rows).toHaveLength(0)
    await pg.exec(`select set_config('test.company', '${companyA}', false)`)
    expect((await pg.query(`select id from public.customer_import_batches`)).rows).toHaveLength(1)
    await expect(pg.exec('truncate public.ediel_test_customers')).rejects.toThrow(/permission denied/)
    await pg.exec('reset role')
  })
})

const masterdataProd = `
create table public.metering_points (id uuid primary key, note text);
grant select, insert, update, delete on public.metering_points to authenticated, service_role;
create table public.masterdata_audit_log (
  id uuid default gen_random_uuid() not null primary key, entity_type text not null, entity_id uuid not null,
  action text not null constraint masterdata_audit_log_action_check check (action = any (array['insert','update','delete'])),
  performed_by uuid references auth.users(id) on delete set null, old_data jsonb, new_data jsonb, created_at timestamptz default now() not null);
alter table public.masterdata_audit_log enable row level security;
grant all on public.masterdata_audit_log to authenticated, service_role;
create function public.gridex_has_permission(uuid, text) returns boolean language sql stable as $$ select coalesce(current_setting('test.perm', true), '') = $2 $$;
create policy masterdata_audit_log_read on public.masterdata_audit_log for select to authenticated
  using (gridex_has_permission((select auth.uid()), 'masterdata.audit.read') or gridex_has_permission((select auth.uid()), 'masterdata.write'));
create function public.log_masterdata_change() returns trigger language plpgsql security definer set search_path = public, auth as $$
begin
  if tg_op = 'DELETE' then
    insert into public.masterdata_audit_log (entity_type, entity_id, action, performed_by, old_data) values (tg_table_name, old.id, 'delete', auth.uid(), to_jsonb(old));
    return old;
  end if;
  insert into public.masterdata_audit_log (entity_type, entity_id, action, performed_by, old_data, new_data)
  values (tg_table_name, new.id, lower(tg_op), auth.uid(), case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end $$;
create trigger trg_metering_points_audit after insert or update or delete on public.metering_points for each row execute function public.log_masterdata_change();
grant execute on all functions in schema public to authenticated, service_role;
insert into public.masterdata_audit_log (entity_type, entity_id, action) values ('metering_points', gen_random_uuid(), 'insert');
`

describe('P11 masterdata_audit_log read-only history', { timeout: 30_000 }, () => {
  it('is a no-op when the table is absent (fresh install)', async () => {
    const pg = await db()
    const before = await catalog(pg)
    await pg.exec(masterdata)
    expect(await catalog(pg)).toEqual(before)
  })

  it('closes cross-tenant reads and direct writes while the legacy trigger keeps logging', async () => {
    const pg = await db(masterdataProd)
    // Före: en bolagsanvändare med masterdata.write läser hela loggen och kan skriva direkt.
    await pg.exec(`set role authenticated; select set_config('test.perm', 'masterdata.write', false)`)
    expect((await pg.query('select id from public.masterdata_audit_log')).rows).toHaveLength(1)
    await pg.exec('reset role')

    await pg.exec(masterdata)

    await pg.exec(`set role authenticated`)
    await expect(pg.query('select id from public.masterdata_audit_log')).rejects.toThrow(/permission denied/)
    await expect(pg.query(`insert into public.masterdata_audit_log (entity_type, entity_id, action) values ('x', gen_random_uuid(), 'insert')`))
      .rejects.toThrow(/permission denied/)
    await expect(pg.query('delete from public.masterdata_audit_log')).rejects.toThrow(/permission denied/)
    // Trigger via SECURITY DEFINER skriver fortfarande.
    await pg.query(`insert into public.metering_points values (gen_random_uuid(), 'a')`)
    await pg.query(`update public.metering_points set note = 'b'`)
    await pg.exec('reset role')

    await pg.exec('set role service_role')
    expect((await pg.query('select id from public.masterdata_audit_log')).rows).toHaveLength(3)
    await expect(pg.query('update public.masterdata_audit_log set action = action')).rejects.toThrow(/permission denied/)
    await expect(pg.exec('truncate public.masterdata_audit_log')).rejects.toThrow(/permission denied/)
    await pg.exec('reset role')

    const policies = await pg.query<{ polname: string }>(`select polname from pg_policy where polrelid = 'public.masterdata_audit_log'::regclass`)
    expect(policies.rows.map((r) => r.polname)).toEqual(['masterdata_audit_log_platform_admin_read'])
    expect(await acl(pg, 'masterdata_audit_log')).toBe('{postgres=arwdDxtm/postgres,service_role=r/postgres}')
    // Andra körningen: samma relationer och ACL (policyn återskapas med samma namn och regel).
    const before = await catalog(pg) as { rel: unknown }
    await pg.exec(masterdata)
    const after = await catalog(pg) as { rel: unknown }
    expect(after.rel).toEqual(before.rel)
  })

  it('refuses to revoke when the writer would lose its write path', async () => {
    const pg = await db(masterdataProd + 'alter function public.log_masterdata_change() security invoker;')
    await expect(pg.exec(masterdata)).rejects.toThrow(/p11_masterdata_audit_log_writer_not_owner_definer/)
  })
})
