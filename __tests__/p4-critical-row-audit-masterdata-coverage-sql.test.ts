import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

// P4 (ägarbeslut 2026-12-05): gridex_audit_critical_row_change() i migrationskedjan (compare-or-create),
// sessionsaktör + delad masterdata-scope + bokföringsfilter, och triggrar på grid_owners/customer_internal_notes.
// Migrationerna körs mot en minimal katalog med produktionens äldre masterdata-audit (log_masterdata_change)
// för att visa att den fortsätter skriva oförändrat parallellt.
const capture = readFileSync('supabase/migrations/20261207100000_capture_p4_critical_row_audit.sql', 'utf8')
const actorScope = readFileSync('supabase/migrations/20261207100100_p4_session_actor_and_shared_masterdata_scope.sql', 'utf8')
const masterdataTriggers = readFileSync('supabase/migrations/20261207100200_p4_audit_grid_owners_and_internal_notes.sql', 'utf8')
const audit19Pin = readFileSync('supabase/migrations/20261207100300_audit19_requalify_p4_critical_row_change.sql', 'utf8')
const coverageCheck = readFileSync('scripts/sql/p4-legacy-coverage-check.sql', 'utf8')

const companyA = '11111111-1111-4111-8111-111111111111'
const companyB = '22222222-2222-4222-8222-222222222222'
const sessionUser = '33333333-3333-4333-8333-333333333333'
const rowUser = '44444444-4444-4444-8444-444444444444'
const gridOwner = '55555555-5555-4555-8555-555555555555'
const note = '66666666-6666-4666-8666-666666666666'
const site = '77777777-7777-4777-8777-777777777777'
const mp = '88888888-8888-4888-8888-888888888888'
const customerA = '99999999-9999-4999-8999-999999999999'

// Production prosrc of gridex_audit_critical_row_change (sha256 c83228b7…), captured in 20261207100000.
const prodBody = capture.slice(capture.indexOf('AS $p4_body$') + 'AS $p4_body$'.length, capture.indexOf('$p4_body$;'))

const base = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$ select coalesce(current_setting('test.platform_admin', true), '') = 'on' $$;
create function public.gridex_user_company_ids() returns setof uuid language sql stable as $$ select nullif(current_setting('test.company', true), '')::uuid $$;
create function public.gridex_is_current_session_allowed() returns boolean language sql stable as $$ select true $$;
create table public.companies (id uuid primary key);
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text not null,
  entity_id text not null, action text not null, old_values jsonb, new_values jsonb, metadata jsonb,
  created_at timestamptz not null default now());
alter table public.audit_logs enable row level security;
-- Produktionens tenant-skydd för SELECT (permissiv true + restriktiv bolagsvakt). Produktionens ytterligare
-- audit_log_technical_platform_read (endast plattformsadmin) utelämnas här så att tenantläsning kan testas.
create policy gridex_perf_authenticated_select_v1 on public.audit_logs for select to authenticated using (true);
create policy tenant_lifecycle_select_guard on public.audit_logs as restrictive for select to authenticated
  using ((select gridex_is_current_session_allowed()) and ((select gridex_user_is_platform_admin()) or company_id in (select gridex_user_company_ids())));
grant select on public.audit_logs to authenticated;
grant all on public.audit_logs to service_role;
create table public.grid_owners (id uuid primary key, name text not null, company_id uuid, updated_at timestamptz,
  verification_checked_at timestamptz, verification_metadata jsonb not null default '{}', created_by uuid, updated_by uuid);
create table public.customer_internal_notes (id uuid primary key, customer_id uuid not null, body text not null,
  company_id uuid, updated_at timestamptz not null default now(), created_by uuid, updated_by uuid, visibility text not null default 'internal');
create table public.customer_sites (id uuid primary key, company_id uuid, name text, updated_by uuid, created_by uuid);
create table public.metering_points (id uuid primary key, company_id uuid, gsrn text, updated_by uuid, created_by uuid);
create table public.masterdata_audit_log (id uuid primary key default gen_random_uuid(), entity_type text not null,
  entity_id uuid not null, action text not null, performed_by uuid, old_data jsonb, new_data jsonb, created_at timestamptz not null default now());
-- Produktionens äldre masterdata-audit (log_masterdata_change, md5 24f35724…), förkortad till samma effekt.
create function public.log_masterdata_change() returns trigger language plpgsql security definer
  set search_path to 'public', 'auth', 'extensions' as $$
declare actor uuid; begin
  actor := auth.uid();
  if tg_op = 'INSERT' then insert into public.masterdata_audit_log (entity_type, entity_id, action, performed_by, old_data, new_data) values (tg_table_name, new.id, 'insert', actor, null, to_jsonb(new)); return new;
  elsif tg_op = 'UPDATE' then insert into public.masterdata_audit_log (entity_type, entity_id, action, performed_by, old_data, new_data) values (tg_table_name, new.id, 'update', actor, to_jsonb(old), to_jsonb(new)); return new;
  elsif tg_op = 'DELETE' then insert into public.masterdata_audit_log (entity_type, entity_id, action, performed_by, old_data, new_data) values (tg_table_name, old.id, 'delete', actor, to_jsonb(old), null); return old;
  end if; return null; end $$;
create trigger trg_grid_owners_audit after insert or delete or update on public.grid_owners for each row execute function log_masterdata_change();
create trigger trg_customer_internal_notes_audit after insert or delete or update on public.customer_internal_notes for each row execute function log_masterdata_change();
create trigger trg_customer_sites_audit after insert or delete or update on public.customer_sites for each row execute function log_masterdata_change();
create trigger trg_metering_points_audit after insert or delete or update on public.metering_points for each row execute function log_masterdata_change();
grant usage on schema public, auth to anon, authenticated, service_role;
insert into public.companies values ('${companyA}'), ('${companyB}');
`
// Produktionsformad installation: funktionen och triggrarna finns redan (som i produktionen).
const productionShaped = `
create function public.gridex_audit_critical_row_change() returns trigger language plpgsql security definer
  set search_path to 'public', 'auth', 'extensions' as $p4_body$${prodBody}$p4_body$;
revoke all on function public.gridex_audit_critical_row_change() from public;
grant execute on function public.gridex_audit_critical_row_change() to service_role;
create trigger gridex_audit_customer_sites after insert or delete or update on public.customer_sites for each row execute function gridex_audit_critical_row_change();
create trigger gridex_audit_metering_points after insert or delete or update on public.metering_points for each row execute function gridex_audit_critical_row_change();
create trigger gridex_audit_companies after insert or delete or update on public.companies for each row execute function gridex_audit_critical_row_change();
`

const open: PGlite[] = []
afterEach(async () => { while (open.length) await open.pop()!.close() })
async function db(sql = '') {
  const pg = new PGlite()
  open.push(pg)
  await pg.exec(base + sql)
  return pg
}
async function chain(pg: PGlite) {
  await pg.exec(capture)
  await pg.exec(actorScope)
  await pg.exec(masterdataTriggers)
}
async function snapshot(pg: PGlite) {
  const r = await pg.query<{ snap: unknown }>(`select jsonb_build_object(
    'fn', (select jsonb_agg(jsonb_build_array(p.oid, md5(p.prosrc), p.proacl::text, p.proconfig) order by p.oid) from pg_proc p where p.pronamespace='public'::regnamespace),
    'trg', (select jsonb_agg(jsonb_build_array(t.oid, t.tgname, t.tgenabled) order by t.oid) from pg_trigger t where not t.tgisinternal),
    'pol', (select jsonb_agg(jsonb_build_array(p.oid, p.polname) order by p.oid) from pg_policy p)) as snap`)
  return r.rows[0].snap
}
async function asSession(pg: PGlite, sub: string | null, sql: string) {
  await pg.exec(`select set_config('request.jwt.claims', '${sub ? JSON.stringify({ sub, role: 'authenticated' }) : JSON.stringify({ role: 'service_role' })}', false)`)
  await pg.exec(sql)
  await pg.exec(`select set_config('request.jwt.claims', '', false)`)
}
type AuditRow = { company_id: string | null; actor_user_id: string | null; action: string; old_values: Record<string, unknown> | null; new_values: Record<string, unknown> | null; metadata: Record<string, unknown> }
// Statements in one fast PGlite session can share a now() timestamp; the append-only
// audit heap's ctid preserves write order, an action-name tiebreak does not.
async function p4Rows(pg: PGlite, table: string) {
  return (await pg.query<AuditRow>(`select company_id, actor_user_id, action, old_values, new_values, metadata from public.audit_logs where entity_type = $1 order by created_at, ctid`, [table])).rows
}
async function legacyRows(pg: PGlite, table: string) {
  return (await pg.query<{ action: string; performed_by: string | null }>(`select action, performed_by from public.masterdata_audit_log where entity_type = $1 order by created_at, ctid`, [table])).rows
}
async function tenantRead(pg: PGlite, company: string, admin = false) {
  await pg.exec(`set role authenticated; select set_config('test.company', '${company}', false); select set_config('test.platform_admin', '${admin ? 'on' : ''}', false)`)
  const rows = (await pg.query<{ entity_type: string; company_id: string | null }>(`select entity_type, company_id from public.audit_logs order by entity_type`)).rows
  await pg.exec('reset role')
  return rows
}

describe('P4 critical-row audit: capture, actor/scope, masterdata coverage', { timeout: 60_000 }, () => {
  it('fresh install creates the production function and triggers; the whole chain is idempotent', async () => {
    const pg = await db()
    await pg.exec(capture)
    const fn = (await pg.query<{ h: string; acl: string; secdef: boolean }>(`select encode(sha256(convert_to(prosrc,'UTF8')),'hex') h, proacl::text acl, prosecdef secdef from pg_proc where oid='public.gridex_audit_critical_row_change()'::regprocedure`)).rows[0]
    expect(fn).toEqual({ h: 'c83228b7722adb500cb341597f174afeaf88e97cc5511acaf2e190a8c8ec812c', acl: '{postgres=X/postgres,service_role=X/postgres}', secdef: true })
    await pg.exec(actorScope)
    await pg.exec(masterdataTriggers)
    const triggers = (await pg.query<{ tgname: string }>(`select tgname from pg_trigger where tgfoid='public.gridex_audit_critical_row_change()'::regprocedure order by 1`)).rows.map((r) => r.tgname)
    expect(triggers).toEqual(['gridex_audit_companies', 'gridex_audit_customer_internal_notes', 'gridex_audit_customer_sites', 'gridex_audit_grid_owners', 'gridex_audit_metering_points'])
    const after = await pg.query<{ h: string }>(`select encode(sha256(convert_to(prosrc,'UTF8')),'hex') h from pg_proc where oid='public.gridex_audit_critical_row_change()'::regprocedure`)
    expect(after.rows[0].h).toBe('e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0')
    const before = await snapshot(pg)
    await chain(pg)
    expect(await snapshot(pg)).toEqual(before)
  })

  it('is a catalog no-op on a production-shaped install (capture step)', async () => {
    const pg = await db(productionShaped)
    const before = await snapshot(pg)
    await pg.exec(capture)
    expect(await snapshot(pg)).toEqual(before)
  })

  it.each([
    ['changed body', `create or replace function public.gridex_audit_critical_row_change() returns trigger language plpgsql security definer set search_path to 'public', 'auth', 'extensions' as $x$ begin return null; end $x$`],
    ['authenticated EXECUTE', 'grant execute on function public.gridex_audit_critical_row_change() to authenticated'],
    ['search_path drift', `alter function public.gridex_audit_critical_row_change() set search_path to public`],
    ['disabled trigger', 'alter table public.customer_sites disable trigger gridex_audit_customer_sites'],
    ['foreign trigger', 'create trigger gridex_audit_grid_owners_x after insert on public.grid_owners for each row execute function gridex_audit_critical_row_change()'],
  ])('compare-or-create aborts on drift: %s', async (_label, drift) => {
    const pg = await db(productionShaped)
    await pg.exec(drift)
    await expect(pg.exec(capture)).rejects.toThrow(/p4_capture_critical_row_audit_(function|trigger|unexpected)/)
  })

  it('actor/scope step refuses an unknown predecessor body', async () => {
    const pg = await db(productionShaped)
    await pg.exec(`create or replace function public.gridex_audit_critical_row_change() returns trigger language plpgsql security definer set search_path to 'public', 'auth', 'extensions' as $x$ begin return null; end $x$`)
    await expect(pg.exec(actorScope)).rejects.toThrow(/p4_actor_scope_predecessor_failed/)
  })

  it('grid_owners: shared-masterdata scope, actor source, before/after, bookkeeping-only update skipped', async () => {
    const pg = await db(productionShaped)
    await chain(pg)
    await asSession(pg, null, `insert into public.grid_owners (id, name, updated_by, verification_metadata) values ('${gridOwner}', 'Nät AB', '${rowUser}', '{"o6_4_role_aware_readiness_at":"t0","next_action":"a"}')`)
    // Jobbuppdatering som bara rör bokföringen: loggas inte i P4, loggas i legacy.
    await asSession(pg, null, `update public.grid_owners set updated_at = now(), verification_checked_at = now(), verification_metadata = jsonb_set(verification_metadata, '{o6_4_role_aware_readiness_at}', '"t1"') where id = '${gridOwner}'`)
    // Substantiell ändring i verification_metadata loggas.
    await asSession(pg, null, `update public.grid_owners set verification_metadata = jsonb_set(verification_metadata, '{next_action}', '"b"') where id = '${gridOwner}'`)
    await asSession(pg, sessionUser, `update public.grid_owners set name = 'Nät AB 2', updated_at = now() where id = '${gridOwner}'`)
    await asSession(pg, sessionUser, `delete from public.grid_owners where id = '${gridOwner}'`)
    const rows = await p4Rows(pg, 'grid_owners')
    expect(rows.map((r) => r.action)).toEqual(['grid_owners_insert', 'grid_owners_update', 'grid_owners_update', 'grid_owners_delete'])
    for (const r of rows) {
      expect(r.company_id).toBeNull()
      expect(r.metadata.scope).toBe('shared_masterdata')
    }
    expect(rows[0]).toMatchObject({ actor_user_id: rowUser, old_values: null, new_values: { name: 'Nät AB' }, metadata: { actor_source: 'row_column', actor_column: 'new.updated_by' } })
    expect(rows[1].metadata).toMatchObject({ actor_source: 'row_column' })
    expect(rows[2]).toMatchObject({ actor_user_id: sessionUser, old_values: { name: 'Nät AB' }, new_values: { name: 'Nät AB 2' }, metadata: { actor_source: 'session' } })
    expect(rows[2].metadata.actor_column).toBeUndefined()
    expect(rows[3]).toMatchObject({ actor_user_id: sessionUser, new_values: null, old_values: { name: 'Nät AB 2' }, metadata: { actor_source: 'session', operation: 'DELETE' } })
    // Legacy oförändrad: alla 5 händelser, aktör = auth.uid().
    expect(await legacyRows(pg, 'grid_owners')).toEqual([
      { action: 'insert', performed_by: null }, { action: 'update', performed_by: null }, { action: 'update', performed_by: null },
      { action: 'update', performed_by: sessionUser }, { action: 'delete', performed_by: sessionUser },
    ])
  })

  it('customer_internal_notes: company scope, body changes logged, updated_at-only skipped, actor none', async () => {
    const pg = await db(productionShaped)
    await chain(pg)
    await asSession(pg, sessionUser, `insert into public.customer_internal_notes (id, customer_id, company_id, body) values ('${note}', '${customerA}', '${companyA}', 'v1')`)
    await asSession(pg, null, `update public.customer_internal_notes set updated_at = now() + interval '1 hour' where id = '${note}'`)
    await asSession(pg, null, `update public.customer_internal_notes set body = 'v2', updated_at = now() where id = '${note}'`)
    await asSession(pg, null, `delete from public.customer_internal_notes where id = '${note}'`)
    const rows = await p4Rows(pg, 'customer_internal_notes')
    expect(rows.map((r) => r.action)).toEqual(['customer_internal_notes_insert', 'customer_internal_notes_update', 'customer_internal_notes_delete'])
    for (const r of rows) expect(r).toMatchObject({ company_id: companyA, metadata: { scope: 'company' } })
    expect(rows[0]).toMatchObject({ actor_user_id: sessionUser, metadata: { actor_source: 'session' }, new_values: { body: 'v1' } })
    expect(rows[1]).toMatchObject({ actor_user_id: null, metadata: { actor_source: 'none' }, old_values: { body: 'v1' }, new_values: { body: 'v2' } })
    expect(rows[2]).toMatchObject({ old_values: { body: 'v2' }, new_values: null })
    expect((await legacyRows(pg, 'customer_internal_notes')).map((r) => r.action)).toEqual(['insert', 'update', 'update', 'delete'])
  })

  it.each([
    ['customer_sites', site, 'name'],
    ['metering_points', mp, 'gsrn'],
  ])('%s: every op logged (incl. no bookkeeping filter), company scope, row fallback actor', async (table, id, column) => {
    const pg = await db(productionShaped)
    await chain(pg)
    await asSession(pg, null, `insert into public.${table} (id, company_id, ${column}, created_by) values ('${id}', '${companyB}', 'a', '${rowUser}')`)
    await asSession(pg, sessionUser, `update public.${table} set ${column} = 'a' where id = '${id}'`)
    await asSession(pg, null, `delete from public.${table} where id = '${id}'`)
    const rows = await p4Rows(pg, table)
    expect(rows.map((r) => r.action)).toEqual([`${table}_insert`, `${table}_update`, `${table}_delete`])
    expect(rows[0]).toMatchObject({ company_id: companyB, actor_user_id: rowUser, metadata: { scope: 'company', actor_source: 'row_column', actor_column: 'new.created_by' } })
    expect(rows[1]).toMatchObject({ actor_user_id: sessionUser, metadata: { actor_source: 'session' } })
    expect(rows[2]).toMatchObject({ actor_user_id: rowUser, metadata: { actor_column: 'old.created_by' }, new_values: null })
    expect((await legacyRows(pg, table)).map((r) => r.action)).toEqual(['insert', 'update', 'delete'])
  })

  it('a tenant reads only its own company rows: never another tenant or shared masterdata; platform admin reads shared', async () => {
    const pg = await db(productionShaped)
    await chain(pg)
    await asSession(pg, null, `insert into public.grid_owners (id, name) values ('${gridOwner}', 'Nät AB')`)
    await asSession(pg, null, `insert into public.customer_sites (id, company_id, name) values ('${site}', '${companyA}', 'A')`)
    await asSession(pg, null, `insert into public.metering_points (id, company_id, gsrn) values ('${mp}', '${companyB}', 'B')`)
    expect(await tenantRead(pg, companyA)).toEqual([{ entity_type: 'customer_sites', company_id: companyA }])
    expect(await tenantRead(pg, companyB)).toEqual([{ entity_type: 'metering_points', company_id: companyB }])
    expect((await tenantRead(pg, companyA, true)).map((r) => r.entity_type)).toEqual(['customer_sites', 'grid_owners', 'metering_points'])
    // Den nya restriktiva policyn bär regeln ensam även om bolagsvakten tas bort.
    await pg.exec('drop policy tenant_lifecycle_select_guard on public.audit_logs')
    expect((await tenantRead(pg, companyA)).map((r) => r.entity_type)).toEqual(['customer_sites', 'metering_points'])
  })

  it('masterdata trigger step aborts on a drifted existing trigger', async () => {
    const pg = await db(productionShaped)
    await pg.exec(capture)
    await pg.exec(actorScope)
    await pg.exec('create trigger gridex_audit_grid_owners after insert on public.grid_owners for each row execute function gridex_audit_critical_row_change()')
    await expect(pg.exec(masterdataTriggers)).rejects.toThrow(/p4_masterdata_triggers_mismatch: grid_owners/)
  })

  it('zero-miss coverage query pairs legacy rows with P4 rows and ignores skipped bookkeeping updates', async () => {
    const pg = await db(productionShaped)
    await chain(pg)
    await asSession(pg, null, `insert into public.grid_owners (id, name) values ('${gridOwner}', 'Nät AB')`)
    await asSession(pg, null, `update public.grid_owners set updated_at = now() where id = '${gridOwner}'`)
    await asSession(pg, null, `update public.grid_owners set name = 'X' where id = '${gridOwner}'`)
    await pg.exec(`alter table public.customer_sites disable trigger gridex_audit_customer_sites`)
    await asSession(pg, null, `insert into public.customer_sites (id, company_id, name) values ('${site}', '${companyA}', 'A')`)
    const result = await pg.query<{ table_name: string; operation: string; legacy_rows: number; expected_p4_rows: number; missing: number }>(coverageCheck)
    const by = (t: string, o: string) => result.rows.find((r) => r.table_name === t && r.operation === o)
    expect(result.rows).toHaveLength(12)
    expect(by('grid_owners', 'update')).toMatchObject({ legacy_rows: 2, expected_p4_rows: 1, missing: 0 })
    expect(by('grid_owners', 'insert')).toMatchObject({ legacy_rows: 1, missing: 0 })
    expect(by('customer_sites', 'insert')).toMatchObject({ legacy_rows: 1, missing: 1 })
  })

  it('audit19 pin migration swaps exactly the P4 pin against the exact predecessor contract', () => {
    expect(audit19Pin).toContain("'a6cde9c6e7a7681fab5745a15625963b6d12b59441d04d8a2bf21d4e31706391'")
    expect(audit19Pin).toContain('"public.gridex_audit_critical_row_change":"c83228b7722adb500cb341597f174afeaf88e97cc5511acaf2e190a8c8ec812c"')
    expect(audit19Pin).toContain('"public.gridex_audit_critical_row_change":"e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0"')
    expect(actorScope).toContain("'e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0'")
  })
})
