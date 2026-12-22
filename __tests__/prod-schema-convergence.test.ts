// Prod-schema-konvergens 20261221400000..400400: guardad framåtmigrering som för produktionens
// avvikande katalog till mains definition och är no-op på main/staging.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

const dir = 'supabase/migrations/'
const files = {
  policies: `${dir}20261221400000_prod_schema_convergence_policies.sql`,
  grants: `${dir}20261221400100_prod_schema_convergence_grants.sql`,
  constraints: `${dir}20261221400200_prod_schema_convergence_constraints.sql`,
}

// Kör den verkliga migreringen begränsad till de objekt som testschemat innehåller.
// Motor, repr-funktion och objektrader är oförändrade; bara övriga objektrader utelämnas.
function migration(file: string, labels: string[]): string {
  const sql = readFileSync(file, 'utf8')
  const open = 'v_items text[] := ARRAY[\n'
  const start = sql.indexOf(open) + open.length
  const end = sql.indexOf('\n  ];\n', start)
  const rows = sql.slice(start, end).split(/,\n(?=    ARRAY\[)/)
  const kept = rows.filter((r) => labels.some((x) => r.endsWith(`$q$${x}$q$]::text[]`)))
  expect(kept).toHaveLength(labels.length)
  return sql.slice(0, start) + kept.join(',\n') + sql.slice(end)
}

let db: PGlite
async function boot(extra: string) {
  db = new PGlite()
  await db.exec(`
    do $r$ begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
    end $r$;
    create schema if not exists extensions;
    create schema auth;
    create function auth.role() returns text language sql stable as $f$ select nullif(current_setting('request.jwt.claim.role', true), '') $f$;
    create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $f$ select current_setting('test.admin', true) = 'on' $f$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.role(), public.gridex_user_is_platform_admin() to authenticated, anon;
    ${extra}`)
}
// De fyra tabeller som får USING (true) måste redan ha RLS och den restriktiva tenantspärren.
const guardTables = ['communication_log_events', 'company_capabilities', 'email_event_rules', 'user_permission_overrides']
const guardedTables = (skip = '') => guardTables.filter((t) => t !== skip).map((t) => `
      create table public.${t}(id int primary key);
      alter table public.${t} enable row level security;
      create policy tenant_lifecycle_select_guard on public.${t} as restrictive for select to authenticated using (true);`).join('')
const one = async <T>(sql: string) => (await db.query<T>(sql)).rows[0]

describe('prod schema convergence migrations', () => {
  afterEach(async () => { await db?.close() })

  it('changes the production ON DELETE CASCADE foreign key to main RESTRICT, idempotently and without data change', async () => {
    const fk = 'con:public.customer_internal_notes.customer_internal_notes_customer_id_fkey'
    await boot(`
      create table public.customers(id uuid primary key, company_id uuid not null);
      create table public.customer_internal_notes(id uuid primary key, customer_id uuid not null,
        constraint customer_internal_notes_customer_id_fkey foreign key (customer_id) references public.customers(id) on delete cascade);
      insert into public.customers values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1');
      insert into public.customer_internal_notes values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000001');`)
    const sql = migration(files.constraints, [fk])
    await db.exec(sql)
    await db.exec(sql)
    expect(await one(`select confdeltype from pg_constraint where conname = 'customer_internal_notes_customer_id_fkey'`)).toEqual({ confdeltype: 'r' })
    await expect(db.query(`delete from public.customers`)).rejects.toMatchObject({ code: '23503' })
    expect(await one(`select count(*)::int n from public.customer_internal_notes`)).toEqual({ n: 1 })
  })

  it('is a no-op when the catalog already has the main definition', async () => {
    const fk = 'con:public.customer_internal_notes.customer_internal_notes_customer_id_fkey'
    await boot(`
      create table public.customers(id uuid primary key);
      create table public.customer_internal_notes(id uuid primary key, customer_id uuid not null,
        constraint customer_internal_notes_customer_id_fkey foreign key (customer_id) references public.customers(id) on delete restrict);`)
    const before = await one<{ oid: number }>(`select oid from pg_constraint where conname = 'customer_internal_notes_customer_id_fkey'`)
    await db.exec(migration(files.constraints, [fk]))
    expect(await one(`select oid from pg_constraint where conname = 'customer_internal_notes_customer_id_fkey'`)).toEqual(before)
  })

  it('adds supplier switch variant H to both CHECK constraints and keeps rejecting unknown variants', async () => {
    await boot(`
      create table public.supplier_switch_requests(id int primary key, prodat_variant text, z03_variant text,
        constraint supplier_switch_requests_prodat_variant_check check (prodat_variant is null or prodat_variant = any (array['L','LK'])),
        constraint supplier_switch_requests_z03_variant_check check (z03_variant is null or z03_variant = any (array['L','LK'])));`)
    await expect(db.query(`insert into public.supplier_switch_requests values (1, 'H', 'H')`)).rejects.toMatchObject({ code: '23514' })
    await db.exec(migration(files.constraints, [
      'con:public.supplier_switch_requests.supplier_switch_requests_prodat_variant_check',
      'con:public.supplier_switch_requests.supplier_switch_requests_z03_variant_check',
    ]))
    await db.query(`insert into public.supplier_switch_requests values (1, 'H', 'H')`)
    await expect(db.query(`insert into public.supplier_switch_requests values (2, 'X', null)`)).rejects.toMatchObject({ code: '23514' })
    await expect(db.query(`insert into public.supplier_switch_requests values (3, null, 'X')`)).rejects.toMatchObject({ code: '23514' })
  })

  it('stops without changing anything when existing rows violate the main CHECK', async () => {
    await boot(`
      create table public.customer_lifecycle_decisions(id int primary key, decision_type text not null,
        constraint customer_lifecycle_decisions_decision_type_check check (decision_type = any (array['withdrawal','cancelled','rejected'])));
      insert into public.customer_lifecycle_decisions values (1, 'cancelled');`)
    await expect(db.exec(migration(files.constraints, ['con:public.customer_lifecycle_decisions.customer_lifecycle_decisions_decision_type_check'])))
      .rejects.toThrow(/prod_schema_convergence_data_violates_constraint[\s\S]*1 rader/)
    expect(await one(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'customer_lifecycle_decisions_decision_type_check'`))
      .toEqual({ d: `CHECK ((decision_type = ANY (ARRAY['withdrawal'::text, 'cancelled'::text, 'rejected'::text])))` })
  })

  it('match_confidence: adds the range to the production integer column, idempotently', async () => {
    await boot(`create table public.ediel_inbound_cases(id int primary key, match_confidence integer);
      insert into public.ediel_inbound_cases values (1, 0), (2, 100), (3, null);`)
    const sql = migration(files.constraints, ['con:public.ediel_inbound_cases.ediel_inbound_cases_match_confidence_range'])
    await db.exec(sql)
    await db.exec(sql)
    for (const bad of [-1, 101]) {
      await expect(db.query(`insert into public.ediel_inbound_cases values (9, ${bad})`)).rejects.toMatchObject({ code: '23514' })
    }
  }, 30_000)

  it('match_confidence: is a no-op on main, where the column is numeric and the range already exists', async () => {
    await boot(`create table public.ediel_inbound_cases(id int primary key, match_confidence numeric,
      constraint ediel_inbound_cases_match_confidence_range check (((match_confidence is null) or ((match_confidence >= (0)::numeric) and (match_confidence <= (100)::numeric)))));`)
    const oid = () => one(`select oid::int o from pg_constraint where conname = 'ediel_inbound_cases_match_confidence_range'`)
    const before = await oid()
    await db.exec(migration(files.constraints, ['con:public.ediel_inbound_cases.ediel_inbound_cases_match_confidence_range']))
    expect(await oid()).toEqual(before)
  }, 30_000)

  it('stops on an unexpected production definition instead of guessing', async () => {
    await boot(`
      create table public.customers(id uuid primary key);
      create table public.customer_internal_notes(id uuid primary key, customer_id uuid not null,
        constraint customer_internal_notes_customer_id_fkey foreign key (customer_id) references public.customers(id) on delete set null);`)
    await expect(db.exec(migration(files.constraints, ['con:public.customer_internal_notes.customer_internal_notes_customer_id_fkey'])))
      .rejects.toThrow(/prod_schema_convergence_unexpected_definition/)
  })

  it('converges a widened production policy to main and drops a prod-only true policy for authenticated', async () => {
    await boot(`${guardedTables()}
      create table public.billing_export_run_items(id int primary key);
      create table public.audit_logs(id int primary key);
      alter table public.billing_export_run_items enable row level security;
      alter table public.audit_logs enable row level security;
      grant select, delete on public.billing_export_run_items, public.audit_logs to authenticated;
      insert into public.billing_export_run_items values (1), (2);
      insert into public.audit_logs values (1);
      create policy gridex_mp_36e1514ae5982ac8511e on public.billing_export_run_items as permissive for delete to authenticated
        using ((select auth.role()) = 'service_role' or (select public.gridex_user_is_platform_admin()));
      create policy read_all on public.billing_export_run_items for select to authenticated using (true);
      create policy gridex_perf_authenticated_select_v1 on public.audit_logs as permissive for select to authenticated using (true);`)
    const asAdminUser = async (sql: string) => {
      await db.exec(`set test.admin = 'on'; set request.jwt.claim.role = 'authenticated'; set role authenticated;`)
      try { return await db.query(sql) } finally { await db.exec('reset role') }
    }
    expect((await asAdminUser(`delete from public.billing_export_run_items where id = 1 returning id`)).rows).toHaveLength(1)
    expect((await asAdminUser(`select id from public.audit_logs`)).rows).toHaveLength(1)

    const sql = migration(files.policies, [
      'pol:public.billing_export_run_items.gridex_mp_36e1514ae5982ac8511e',
      'polw:public.audit_logs.gridex_perf_authenticated_select_v1',
    ])
    await db.exec(sql)
    await db.exec(sql)

    expect((await asAdminUser(`delete from public.billing_export_run_items where id = 2 returning id`)).rows).toHaveLength(0)
    expect((await asAdminUser(`select id from public.audit_logs`)).rows).toHaveLength(0)
    expect(await one(`select count(*)::int n from pg_policy where polname = 'gridex_perf_authenticated_select_v1'`)).toEqual({ n: 0 })
    expect(await one(`select pg_get_expr(polqual, polrelid) q from pg_policy where polname = 'gridex_mp_36e1514ae5982ac8511e'`))
      .toEqual({ q: `(( SELECT auth.role() AS role) = 'service_role'::text)` })
  })

  it('stops when a prod-only policy no longer has the analysed roles', async () => {
    await boot(`${guardedTables()}
      create table public.audit_logs(id int primary key);
      create policy gridex_perf_authenticated_select_v1 on public.audit_logs as permissive for select to service_role using (true);`)
    await expect(db.exec(migration(files.policies, ['polw:public.audit_logs.gridex_perf_authenticated_select_v1'])))
      .rejects.toThrow(/prod_schema_convergence_unexpected_definition/)
  })

  it('stops before adding any policy when a USING (true) table lacks the restrictive tenant guard', async () => {
    await boot(`${guardedTables('email_event_rules')}
      create table public.email_event_rules(id int primary key);
      alter table public.email_event_rules enable row level security;
      create table public.audit_logs(id int primary key);
      create policy gridex_perf_authenticated_select_v1 on public.audit_logs as permissive for select to authenticated using (true);`)
    await expect(db.exec(migration(files.policies, ['polw:public.audit_logs.gridex_perf_authenticated_select_v1'])))
      .rejects.toThrow(/tenant_guard_missing email_event_rules/)
    expect(await one(`select count(*)::int as n from pg_policies where tablename = 'audit_logs'`)).toEqual({ n: 1 })
  })

  it('revokes the extra anon EXECUTE grant and never adds anon/PUBLIC grants', async () => {
    await boot(`
      create function public.canonical_company_capability_enabled(p_company_id uuid, p_capability_code text) returns boolean language sql as $f$ select true $f$;
      grant execute on function public.canonical_company_capability_enabled(uuid, text) to anon, authenticated, service_role;
      create function public.gridex_default_customer_number_prefix(p_company_id uuid) returns text language sql as $f$ select 'K' $f$;
      revoke execute on function public.gridex_default_customer_number_prefix(uuid) from public;
      grant execute on function public.gridex_default_customer_number_prefix(uuid) to service_role;`)
    const sql = migration(files.grants, [
      'fgr:canonical_company_capability_enabled(uuid,text)',
      'fgr:gridex_default_customer_number_prefix(uuid)',
    ])
    await db.exec(sql)
    await db.exec(sql)
    const acl = async (fn: string) => (await one<{ a: string[] }>(
      `select array(select (case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end) || ':' || x.privilege_type from pg_proc p,
         aclexplode(p.proacl) x where p.oid = '${fn}'::regprocedure and x.grantee <> p.proowner order by 1) a`)).a
    expect(await acl('public.canonical_company_capability_enabled(uuid,text)')).not.toContain('anon:EXECUTE')
    expect(await acl('public.canonical_company_capability_enabled(uuid,text)')).toContain('authenticated:EXECUTE')
    expect(await acl('public.gridex_default_customer_number_prefix(uuid)')).toEqual(['authenticated:EXECUTE', 'service_role:EXECUTE'])
  })
})
