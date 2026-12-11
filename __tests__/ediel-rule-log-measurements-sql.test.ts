// Mätning av regler i läget logg: migreringen 20261213510000 körs i PGlite med
// check_function_bodies = on. RLS per bolag, restriktivt bolagsskydd, bolagsscopad
// unik nyckel, idempotens och gallring inom golv och tak prövas mot verkliga objekt.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TENANT_INVARIANT_BREACHES_SQL } from './helpers/tenantIsolationInvariantSql'

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const X = uid(1), Y = uid(2)
const TABLE = 'ediel_rule_log_measurements'
let db: PGlite

const insert = (company: string, message: string, rule: string, outcome: string, code = '', at = '2026-12-10T12:00:00Z') => db.query(
  `insert into public.${TABLE}(company_id, ediel_message_id, rule_id, counterparty, message_code, outcome, error_code, measured_at)
   values ($1,$2,$3,'7359992890047','E66',$4,$5,$6) on conflict do nothing`, [company, message, rule, outcome, code, at])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`set check_function_bodies = on;
    create role anon; create role authenticated; create role service_role;
    create table public.companies(id uuid primary key);
    create table public.platform_table_classification (table_name text primary key, kind text not null, rationale text not null, null_company_meaning text, classified_by text);
    create table public.ediel_mailboxes(id uuid primary key, locked_by text, locked_at timestamptz);
    create table public.ediel_inbound_poll_runs(id uuid primary key default gen_random_uuid(), started_at timestamptz not null);
    create table public.user_profiles(id uuid primary key, user_status text);
    create table public.ediel_outbox(id uuid primary key, company_id uuid, status text not null, attempts integer not null default 0, locked_by text);
    create table public.ediel_gate_admin_audit(id uuid primary key default gen_random_uuid(), company_id uuid not null, actor_user_id uuid not null, action text not null, reason text not null,
      before_state jsonb not null, after_state jsonb not null, recorded_at timestamptz not null default clock_timestamp());
    create table public.session_fixture(company_id uuid, platform_admin boolean);
    create function public.gridex_can_read_company(p_company_id uuid) returns boolean language sql stable as
      'select exists(select 1 from public.session_fixture f where f.company_id = p_company_id or f.platform_admin)';
    create function public.gridex_user_is_platform_admin() returns boolean language sql stable as
      'select exists(select 1 from public.session_fixture f where f.platform_admin)';
    grant select on public.session_fixture to authenticated;
    insert into public.companies values ('${X}'), ('${Y}');`)
  await db.exec(migration('20261208820000_ediel_s4_mailbox_lease_heartbeat_and_drift_alarms.sql'))
  await db.exec(migration('20261208820100_ediel_s4_smtp_throttle_retention_bounds.sql'))
  await db.exec(migration('20261213510000_ediel_rule_log_measurements.sql'))
}, 120_000)
afterAll(async () => { await db?.close() })

const visible = async () => {
  await db.exec('set role authenticated')
  try { return (await db.query<{ company_id: string }>(`select distinct company_id from public.${TABLE} order by 1`)).rows.map(r => r.company_id) }
  finally { await db.exec('reset role') }
}

describe('ediel_rule_log_measurements: tenant och RLS', () => {
  it('kör med check_function_bodies = on', async () => {
    expect((await db.query('show check_function_bodies')).rows).toEqual([{ check_function_bodies: 'on' }])
  })
  it('klassas som tenant och har restriktivt bolagsskydd, bolagsscopad unik nyckel och inga verkningslösa policyer', async () => {
    expect((await db.query('select kind from public.platform_table_classification where table_name = $1', [TABLE])).rows).toEqual([{ kind: 'tenant' }])
    expect((await db.query(TENANT_INVARIANT_BREACHES_SQL, [[TABLE]])).rows).toEqual([])
    const uniq = await db.query<{ def: string }>('select pg_get_indexdef(i.indexrelid) def from pg_index i join pg_class c on c.oid = i.indrelid where c.relname = $1 and i.indisunique and not i.indisprimary', [TABLE])
    expect(uniq.rows.map(r => r.def)).toEqual([expect.stringContaining('(company_id, ediel_message_id, rule_id, outcome, error_code)')])
  })
  it('klienter har bara SELECT; anon når ingenting', async () => {
    const r = await db.query(`select has_table_privilege('authenticated', $1, 'SELECT') s, has_table_privilege('authenticated', $1, 'INSERT, UPDATE, DELETE') w, has_table_privilege('anon', $1, 'SELECT') a`, [`public.${TABLE}`])
    expect(r.rows).toEqual([{ s: true, w: false, a: false }])
  })
  it('X ser inte Y; plattformsadmin ser alla bolag', async () => {
    await insert(X, uid(11), 'UTILTS-MOTT-206-SVENSK-OFFSET', 'would_reject', 'ERC 42')
    await insert(Y, uid(12), 'UTILTS-MOTT-206-SVENSK-OFFSET', 'passed')
    expect(await visible()).toEqual([])
    await db.query('insert into public.session_fixture values ($1, false)', [X])
    expect(await visible()).toEqual([X])
    await db.exec('update public.session_fixture set platform_admin = true')
    expect(await visible()).toEqual([X, Y])
    await db.exec('delete from public.session_fixture')
  })
  it('är idempotent per meddelande, regel, utfall och felkod och avvisar ogiltiga rader', async () => {
    await insert(X, uid(11), 'UTILTS-MOTT-206-SVENSK-OFFSET', 'would_reject', 'ERC 42')
    expect((await db.query(`select count(*)::int n from public.${TABLE} where company_id = $1`, [X])).rows).toEqual([{ n: 1 }])
    await expect(insert(X, uid(13), 'UTILTS-MOTT-206-SVENSK-OFFSET', 'passed', 'ERC 42')).rejects.toThrow(/passed_has_no_code/)
    await expect(insert(X, uid(13), 'utan versaler', 'passed')).rejects.toThrow(/check constraint/)
  })
})

describe('gallring inom golv och tak', () => {
  it('gallrar mätningen äldre än valt antal dagar och avvisar värden utanför 90–400', async () => {
    await insert(X, uid(21), 'UTILTS-MOTT-202-KOD', 'passed', '', '2026-01-01T00:00:00Z')
    const purge = (days: number | null) => db.query<{ n: number }>(`select public.gridex_purge_ediel_operational_logs_v1('ediel_rule_log_measurements', $1, '2026-12-11T00:00:00Z') n`, [days])
    await expect(purge(30)).rejects.toThrow(/ediel_retention_outside_bounds/)
    expect((await purge(90)).rows).toEqual([{ n: 1 }])
    expect((await db.query(`select count(*)::int n from public.${TABLE}`)).rows).toEqual([{ n: 2 }])
    expect((await db.query<{ n: number }>(`select public.gridex_purge_ediel_operational_logs_v1('ediel_inbound_poll_runs', null, now()) n`)).rows).toEqual([{ n: 0 }])
  })
})
