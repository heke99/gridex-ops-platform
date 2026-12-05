import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

// P11 (ägarbeslut 2026-12-03, borttagning godkänd 2026-12-04): forward-migrationen som tar bort
// oanvända legacy-objekt. Fixturen byggs med exakt den kolumnsignatur som lästes read-only i
// produktionen och som migrationen själv kräver.
const migration = readFileSync('supabase/migrations/20261205120000_drop_dead_legacy_objects_p11.sql', 'utf8')

type Expected = { name: string; kind: 'r' | 'v'; cols: string }
const EXPECTED: Expected[] = [...migration.matchAll(/^ {4}\(\d+, '([a-z0-9_]+)', '([rv])', '([^']+)'\)/gm)].map(
  ([, name, kind, cols]) => ({ name, kind: kind as 'r' | 'v', cols }),
)
const TABLES = EXPECTED.filter((e) => e.kind === 'r').map((e) => e.name)
const VIEWS = EXPECTED.filter((e) => e.kind === 'v').map((e) => e.name)

function columns(cols: string) {
  return cols.split(/,(?=[a-z_0-9]+:)/).map((c) => {
    const sep = c.indexOf(':')
    const name = c.slice(0, sep)
    const rawType = c.slice(sep + 1)
    const notNull = rawType.endsWith('!')
    return { name, type: notNull ? rawType.slice(0, -1) : rawType, notNull }
  })
}
function tableDdl(e: Expected) {
  const cols = columns(e.cols).map((c) => `${c.name} ${c.type}${c.notNull ? ' not null' : ''}`)
  return `create table public.${e.name} (${cols.join(', ')});`
}
function viewDdl(e: Expected) {
  if (e.name === 'gridex_db3_final_readiness_v') {
    // Läser de två gap-vyerna, precis som i produktionen.
    return `create view public.${e.name} as
      select 'data'::text as check_key, count(*)::integer as issue_count, 'x'::text as description from public.gridex_db3_tenant_data_gaps_v
      union all select 'policy'::text, count(*)::integer, 'y'::text from public.gridex_db3_tenant_policy_gaps_v;`
  }
  const cols = columns(e.cols).map((c) => `null::${c.type} as ${c.name}`)
  return `create view public.${e.name} as select ${cols.join(', ')};`
}

const base = `
create role authenticated nologin; create role service_role nologin bypassrls;
create table public.companies (id uuid primary key);
create table public.customers (id uuid primary key, company_id uuid not null references public.companies(id));
create table public.platform_table_classification (table_name text primary key, kind text not null, rationale text not null);
create function public.gridex_guard_history_truncate_v1() returns trigger language plpgsql as $$ begin raise exception 'history_truncate_blocked'; end $$;
`
function fixture() {
  const views = [...VIEWS].sort((a, b) => (a === 'gridex_db3_final_readiness_v' ? 1 : b === 'gridex_db3_final_readiness_v' ? -1 : 0))
  return [
    ...EXPECTED.filter((e) => e.kind === 'r').map(tableDdl),
    ...views.map((v) => viewDdl(EXPECTED.find((e) => e.name === v)!)),
    // Egna beroenden som följer med tabellen: PK, FK ut, policy, trunkeringsskydd, index.
    `alter table public.access_logs add primary key (id);`,
    `alter table public.billing_disputes add constraint billing_disputes_customer_id_fkey foreign key (customer_id) references public.customers(id);`,
    `alter table public.billing_disputes enable row level security;`,
    `create policy tenant_lifecycle_select_guard on public.billing_disputes for select to authenticated using (company_id is not null);`,
    `create trigger gridex_history_truncate_guard before truncate on public.customer_notes for each statement execute function public.gridex_guard_history_truncate_v1();`,
    `create index data_quality_findings_issue on public.data_quality_findings (issue_key);`,
    `alter table public.ediel_ai_list_jobs alter column id set default gen_random_uuid();`,
    `insert into public.platform_table_classification select unnest(array[${TABLES.map((t) => `'${t}'`).join(',')}, 'customers']), 'tenant', 'test';`,
  ].join('\n')
}

const open: PGlite[] = []
afterEach(async () => { while (open.length) await open.pop()!.close() })
async function db(sql = '') {
  const pg = new PGlite()
  open.push(pg)
  await pg.exec(base + sql)
  return pg
}
async function present(pg: PGlite) {
  const r = await pg.query<{ relname: string }>(
    `select relname from pg_class where relnamespace = 'public'::regnamespace and relname = any($1::text[]) order by 1`,
    [EXPECTED.map((e) => e.name)],
  )
  return r.rows.map((x) => x.relname)
}
async function classified(pg: PGlite) {
  return (await pg.query<{ table_name: string }>(`select table_name from public.platform_table_classification order by 1`)).rows.map((r) => r.table_name)
}
async function expectAbort(pg: PGlite, code: RegExp) {
  await expect(pg.exec(migration)).rejects.toThrow(code)
  await pg.exec('rollback')
  expect(await present(pg)).toHaveLength(EXPECTED.length)
  expect(await classified(pg)).toHaveLength(TABLES.length + 1)
}

describe('P11 drop of dead legacy objects', { timeout: 60_000 }, () => {
  it('covers exactly the approved objects and excludes the kept ones', () => {
    expect(TABLES).toHaveLength(9)
    expect(VIEWS).toHaveLength(21)
    expect(VIEWS[0]).toBe('gridex_db3_final_readiness_v')
    for (const kept of ['platform_tenant_governance_overview', 'masterdata_audit_log', 'customer_import_batches', 'sites', 'onboarding_sessions']) {
      expect(EXPECTED.map((e) => e.name)).not.toContain(kept)
    }
    expect(migration.replace(/--.*$/gm, "")).not.toMatch(/\bcascade\b/i)
  })

  it('drops every object of the production shape, keeps others and removes their classification rows', async () => {
    const pg = await db(fixture() + `create view public.platform_tenant_governance_overview as select 1 as x;`)
    expect(await present(pg)).toHaveLength(30)
    await pg.exec(migration)
    expect(await present(pg)).toEqual([])
    expect(await classified(pg)).toEqual(['customers'])
    const kept = await pg.query(`select to_regclass('public.platform_tenant_governance_overview') as k, to_regclass('public.customers') as c`)
    expect(kept.rows[0]).toEqual({ k: 'platform_tenant_governance_overview', c: 'customers' })
  })

  it('is idempotent on rerun and a no-op when the objects are absent', async () => {
    const pg = await db(fixture())
    await pg.exec(migration)
    await pg.exec(migration)
    expect(await present(pg)).toEqual([])

    const fresh = await db(`insert into public.platform_table_classification values ('customers', 'tenant', 'test');`)
    await fresh.exec(migration)
    expect(await classified(fresh)).toEqual(['customers'])
  })

  it('aborts with nothing dropped on a column shape mismatch', async () => {
    const pg = await db(fixture() + `alter table public.platform_session_revocations add column extra text;`)
    await expectAbort(pg, /p11_drop_shape_mismatch: platform_session_revocations/)
  })

  it('aborts with nothing dropped on a kind mismatch', async () => {
    const pg = await db(fixture().replace(
      /create view public\.ediel_retry_candidates_v as (select [^;]+);/,
      'create materialized view public.ediel_retry_candidates_v as $1;',
    ))
    await expectAbort(pg, /p11_drop_shape_mismatch: ediel_retry_candidates_v har typ m/)
  })

  it('aborts with nothing dropped when a table has rows', async () => {
    const pg = await db(fixture() + `insert into public.customer_notes (id, customer_id, note, is_internal, created_at) values (gen_random_uuid(), gen_random_uuid(), 'n', false, now());`)
    await expectAbort(pg, /p11_drop_table_not_empty: customer_notes \(1 rader\)/)
  })

  it('aborts with nothing dropped when an outside view depends on an object', async () => {
    const pg = await db(fixture() + `create view public.outside_reader as select id from public.access_logs;`)
    await expectAbort(pg, /p11_drop_has_dependent: access_logs \(pg_rewrite:/)
  })

  it('aborts with nothing dropped when an outside table has a foreign key to an object', async () => {
    const pg = await db(fixture() + `alter table public.access_logs add constraint al_uk unique (id);
      create table public.outside_ref (log_id uuid references public.access_logs(id));`)
    await expectAbort(pg, /p11_drop_has_dependent: access_logs \(pg_constraint:/)
  })

  it('aborts with nothing dropped when a function names an object', async () => {
    const pg = await db(fixture() + `create function public.outside_fn() returns bigint language plpgsql as $$ begin return (select count(*) from public.ediel_file_exchange_runs); end $$;`)
    await expectAbort(pg, /p11_drop_has_dependent: ediel_file_exchange_runs nämns i funktionen outside_fn\(\)/)
  })

  it('does not treat a longer identifier containing the name as a reference', async () => {
    const pg = await db(fixture() + `create function public.merge_like() returns text language sql as $$ select 'customer_portal_api_access_logs'::text $$;`)
    await pg.exec(migration)
    expect(await present(pg)).toEqual([])
  })
})
