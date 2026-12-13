// ediel-defect: G2-DGI-HOLD (ägarbeslut M-06), hållbarhet
// Migreringen 20261214010000 lägger till driftlarmet held_dgi_e66_sweep. Körs i PGlite efter
// spår C:s migreringar och reservplanens larmtyp; larmet prövas mot de verkliga funktionerna.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uid(1), other = uid(2)
const actor = uid(9)
let db: PGlite
const raise = (companyId: string | null, kind: string, key = 'k') => db.query<{ r: string }>(
  `select public.gridex_raise_ediel_drift_alarm_v1($1,'production',$2,$3,'critical','Syntetiskt larm','{}'::jsonb,'2026-12-08T12:00:00Z') r`, [companyId, kind, key])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create role service_role;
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
      'select exists(select 1 from public.session_fixture f where f.company_id = p_company_id)';
    create function public.gridex_user_is_platform_admin() returns boolean language sql stable as
      'select exists(select 1 from public.session_fixture f where f.platform_admin)';
    grant select on public.session_fixture to authenticated;
    insert into public.companies values ('${company}'), ('${other}');
    insert into public.user_profiles values ('${actor}', 'active'), ('${uid(8)}', 'disabled');`)
  await db.exec(migration('20261208820000_ediel_s4_mailbox_lease_heartbeat_and_drift_alarms.sql'))
  await db.exec(migration('20261208820100_ediel_s4_smtp_throttle_retention_bounds.sql'))
  await db.exec(migration('20261212100000_ediel_rule_reserve_hold_alarm.sql'))
  await db.exec(migration('20261214010000_ediel_held_dgi_e66_sweep_alarm.sql'))
}, 120_000)
afterAll(async () => { await db?.close() })

it('a company-scoped held_dgi_e66_sweep alarm is raised once, repeated and resolved by the existing functions', async () => {
  expect((await raise(company, 'held_dgi_e66_sweep', 'ediel_automation_actor_unavailable')).rows).toEqual([{ r: 'created' }])
  expect((await raise(company, 'held_dgi_e66_sweep', 'ediel_automation_actor_unavailable')).rows).toEqual([{ r: 'existing' }])
  expect((await raise(other, 'held_dgi_e66_sweep', 'ediel_automation_actor_unavailable')).rows).toEqual([{ r: 'created' }])
  expect((await db.query(`select company_id, raise_count from public.ediel_drift_alarms where alarm_kind = 'held_dgi_e66_sweep' order by company_id`)).rows)
    .toEqual([{ company_id: company, raise_count: 2 }, { company_id: other, raise_count: 1 }])
  expect((await db.query<{ n: number }>(`select public.gridex_resolve_ediel_drift_alarms_v1('production','held_dgi_e66_sweep',array[]::text[],'2026-12-08T13:00:00Z') n`)).rows).toEqual([{ n: 2 }])
})

it('the sweep alarm is never a platform alarm, and the earlier kinds are still accepted', async () => {
  await expect(raise(null, 'held_dgi_e66_sweep')).rejects.toThrow(/ediel_drift_alarm_company_required/)
  for (const kind of ['cron_missed', 'ack_deadline_overdue', 'smtp_from_fallback', 'crl_send_stopped', 'rule_reserve_hold'])
    expect((await raise(company, kind, `kept-${kind}`)).rows).toEqual([{ r: 'created' }])
  await expect(raise(company, 'unknown_kind')).rejects.toThrow(/ediel_drift_alarms_alarm_kind_check/)
})
