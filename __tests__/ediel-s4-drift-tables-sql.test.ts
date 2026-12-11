// ediel-s4: spår C:s migreringar 20261208820000 och 20261208820100 körs i PGlite.
// Tenantinvarianterna (F-6, F-8/F-10, F-14) prövas med samma frågor som
// scripts/sql/tenant-isolation-invariants.sql, och driftlarmen, strypningen och
// gallringsgränserna prövas mot de verkliga funktionerna.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TENANT_INVARIANT_BREACHES_SQL } from './helpers/tenantIsolationInvariantSql'

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uid(1), other = uid(2)
const tables = ['ediel_drift_alarms', 'ediel_retention_bounds', 'ediel_smtp_throttle_buckets', 'ediel_smtp_throttle_limits', 'ediel_smtp_throttle_waits']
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
}, 120_000)
afterAll(async () => { await db?.close() })

describe('tenantinvarianter för spår C:s tabeller (F-6, F-8/F-10, F-14)', () => {
  it('klassar larmen som mixed, strypningens tabeller som tenant och gallringsgränserna som system', async () => {
    expect((await db.query('select table_name, kind, null_company_meaning is not null as explains_null from public.platform_table_classification order by 1')).rows).toEqual([
      { table_name: 'ediel_drift_alarms', kind: 'mixed', explains_null: true },
      { table_name: 'ediel_retention_bounds', kind: 'system', explains_null: false },
      { table_name: 'ediel_smtp_throttle_buckets', kind: 'tenant', explains_null: false },
      { table_name: 'ediel_smtp_throttle_limits', kind: 'tenant', explains_null: false },
      { table_name: 'ediel_smtp_throttle_waits', kind: 'tenant', explains_null: false }])
  })
  it('har restriktivt bolagsskydd för alla kommandon, bolagsscopade unika nycklar och inga verkningslösa policyer', async () => {
    expect((await db.query(TENANT_INVARIANT_BREACHES_SQL, [tables])).rows).toEqual([])
  })
  it('klienter når bara larmen och gränserna, och bara med SELECT', async () => {
    const reach = await db.query(`select c.relname, has_table_privilege('authenticated', c.oid, 'SELECT') as can_select,
        has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE') as can_write, has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE') as anon
      from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public' where c.relname = any($1) order by 1`, [tables])
    expect(reach.rows).toEqual([
      { relname: 'ediel_drift_alarms', can_select: true, can_write: false, anon: false },
      { relname: 'ediel_retention_bounds', can_select: false, can_write: false, anon: false },
      { relname: 'ediel_smtp_throttle_buckets', can_select: false, can_write: false, anon: false },
      { relname: 'ediel_smtp_throttle_limits', can_select: true, can_write: false, anon: false },
      { relname: 'ediel_smtp_throttle_waits', can_select: false, can_write: false, anon: false }])
  })
  it('en inloggad användare ser bara sitt bolags larm; plattformslarm bara som plattformsadmin', async () => {
    expect((await raise(company, 'ack_deadline_overdue')).rows[0].r).toBe('created')
    expect((await raise(other, 'ack_deadline_overdue')).rows[0].r).toBe('created')
    expect((await raise(null, 'cron_missed')).rows[0].r).toBe('created')
    const visible = async () => {
      await db.exec('set role authenticated')
      try { return (await db.query<{ company_id: string | null }>('select company_id from public.ediel_drift_alarms order by 1 nulls last')).rows.map(row => row.company_id) }
      finally { await db.exec('reset role') }
    }
    expect(await visible()).toEqual([])
    await db.query('insert into public.session_fixture values ($1, false)', [company])
    expect(await visible()).toEqual([company])
    await db.exec('update public.session_fixture set platform_admin = true')
    expect(await visible()).toEqual([company, other, null])
    await db.exec('delete from public.session_fixture')
  })
})

describe('driftlarm, strypning och gallringsgränser', () => {
  it('tar emot larmslaget crl_send_stopped per bolag, förnyar det öppna larmet och avvisar det utan bolag', async () => {
    expect((await raise(company, 'crl_send_stopped', 'receiver:22222')).rows[0].r).toBe('created')
    expect((await raise(company, 'crl_send_stopped', 'receiver:22222')).rows[0].r).toBe('existing')
    expect((await raise(other, 'crl_send_stopped', 'receiver:22222')).rows[0].r).toBe('created')
    expect((await db.query(`select company_id, raise_count from public.ediel_drift_alarms where alarm_kind = 'crl_send_stopped' order by 1`)).rows)
      .toEqual([{ company_id: company, raise_count: 2 }, { company_id: other, raise_count: 1 }])
    await expect(raise(null, 'crl_send_stopped')).rejects.toThrow(/ediel_drift_alarm_company_required/)
    await expect(raise(null, 'smtp_from_fallback')).rejects.toThrow(/ediel_drift_alarm_company_required/)
    await expect(raise(company, 'unknown_kind')).rejects.toThrow(/ediel_drift_alarms_alarm_kind_check/)
  })
  type Take = { allowed: boolean; retryAfterSeconds: number; capacity: number; refillPerMinute: number; source: string }
  const take = async (companyId: string, at: string, counterparty = 'ediel:22222', outboxId: string | null = null) => (await db.query<{ r: Take }>(
    `select public.gridex_take_ediel_smtp_token_v1($1,$2,'production',$3,$4) r`, [companyId, counterparty, outboxId, at])).rows[0].r
  const setLimit = (companyId: string, counterparty: string | null, capacity: number | null, refill: number | null, by = actor, reason = 'Syntetiskt skäl') => db.query<{ r: { effective: Take } }>(
    `select public.ediel_admin_set_smtp_throttle_limit_v1($1,$2,'production',$3,$4,$5,$6) r`, [companyId, by, counterparty, capacity, refill, reason])

  it('plattformens standard: 60 i följd, därefter 30 per minut, per bolag och motpart', async () => {
    for (let n = 0; n < 60; n += 1) expect((await take(company, '2026-12-08T12:00:00Z')).allowed).toBe(true)
    expect(await take(company, '2026-12-08T12:00:00Z')).toEqual({ allowed: false, retryAfterSeconds: 5, capacity: 60, refillPerMinute: 30, source: 'platform_default' })
    expect((await take(other, '2026-12-08T12:00:00Z')).allowed).toBe(true)
    expect((await take(company, '2026-12-08T12:00:00Z', 'ediel:33333')).allowed).toBe(true)
    expect((await take(company, '2026-12-08T12:00:03Z')).allowed).toBe(true)
    expect((await take(company, '2026-12-08T12:00:03Z')).allowed).toBe(false)
  })

  it('gränsen är konfiguration: motpartens åsidosättning går före bolagets standard, som går före plattformens', async () => {
    expect((await setLimit(company, null, 3, 1)).rows[0].r.effective).toMatchObject({ capacity: 3, refillPerMinute: 1, source: 'company_default' })
    expect((await setLimit(company, ' EDIEL:44444 ', 2, 120)).rows[0].r.effective).toMatchObject({ capacity: 2, refillPerMinute: 120, source: 'counterparty_override' })
    const at = '2026-12-09T12:00:00Z'
    const burst = async (counterparty: string, count: number) => {
      const results: boolean[] = []
      for (let n = 0; n < count; n += 1) results.push((await take(company, at, counterparty)).allowed)
      return results
    }
    expect(await burst('ediel:44444', 3)).toEqual([true, true, false])
    expect(await burst('ediel:55555', 4)).toEqual([true, true, true, false])
    // Väntan följer påfyllnaden och hålls inom 5–120 sekunder.
    expect((await take(company, at, 'ediel:55555')).retryAfterSeconds).toBe(60)
    expect((await take(company, at, 'ediel:44444')).retryAfterSeconds).toBe(5)
    // Ett annat bolag påverkas inte av bolagets rader.
    expect(await take(other, at, 'ediel:44444')).toMatchObject({ allowed: true, source: 'platform_default', capacity: 60 })
    // Borttagen åsidosättning: bolagets standard gäller; borttagen standard: plattformens.
    expect((await setLimit(company, 'ediel:44444', null, null)).rows[0].r.effective).toMatchObject({ source: 'company_default', capacity: 3 })
    expect((await setLimit(company, null, null, null)).rows[0].r.effective).toMatchObject({ source: 'platform_default', capacity: 60, refillPerMinute: 30 })
  })

  it('skyddstaket och behörigheten hålls i databasen, och varje ändring loggas med före- och efterläge', async () => {
    await expect(setLimit(company, null, 601, 30)).rejects.toThrow(/ediel_smtp_throttle_limit_outside_bounds/)
    await expect(setLimit(company, null, 60, 601)).rejects.toThrow(/ediel_smtp_throttle_limit_outside_bounds/)
    await expect(setLimit(company, null, 0, 30)).rejects.toThrow(/ediel_smtp_throttle_limit_outside_bounds/)
    await expect(setLimit(company, null, 60, null)).rejects.toThrow(/ediel_smtp_throttle_limit_invalid/)
    await expect(setLimit(company, '22222', 60, 30)).rejects.toThrow(/ediel_smtp_throttle_limit_invalid/)
    await expect(setLimit(company, null, 60, 30, actor, 'x')).rejects.toThrow(/ediel_smtp_throttle_limit_invalid/)
    await expect(setLimit(uid(77), null, 60, 30)).rejects.toThrow(/ediel_gate_admin_company_missing/)
    await expect(setLimit(company, null, 60, 30, uid(8))).rejects.toThrow(/ediel_smtp_throttle_limit_actor_forbidden/)
    await expect(db.exec(`insert into public.ediel_smtp_throttle_limits(company_id, environment, capacity, refill_per_minute, updated_by) values ('${company}','test',601,30,'${actor}')`)).rejects.toThrow(/check/)
    const audit = (await db.query<{ action: string; before: number; after: number; capacity: number | null }>(
      `select action, jsonb_array_length(before_state) before, jsonb_array_length(after_state) after, (after_state->0->>'capacity')::int capacity
         from public.ediel_gate_admin_audit where company_id = $1 order by recorded_at`, [company])).rows
    expect(audit).toEqual([
      { action: 'smtp_throttle_limit.set', before: 0, after: 1, capacity: 3 },
      { action: 'smtp_throttle_limit.set', before: 0, after: 1, capacity: 2 },
      { action: 'smtp_throttle_limit.set', before: 1, after: 0, capacity: null },
      { action: 'smtp_throttle_limit.set', before: 1, after: 0, capacity: null }])
    expect((await db.query('select count(*)::int n from public.ediel_smtp_throttle_limits')).rows[0]).toEqual({ n: 0 })
  })

  it('en strypt outbox-post fördröjs bara: den ligger kvar som queued under väntan och tas sedan upp', async () => {
    const box = uid(60), foreign = uid(61)
    await db.query(`insert into public.ediel_outbox(id, company_id, status) values ($1,$2,'queued'), ($3,$4,'queued')`, [box, company, foreign, other])
    await setLimit(company, 'ediel:66666', 1, 1)
    const now = new Date()
    expect((await take(company, now.toISOString(), 'ediel:66666', box)).allowed).toBe(true)
    expect((await db.query('select count(*)::int n from public.ediel_smtp_throttle_waits')).rows[0]).toEqual({ n: 0 })
    expect(await take(company, now.toISOString(), 'ediel:66666', box)).toMatchObject({ allowed: false, retryAfterSeconds: 60 })
    // Ett annat bolags outbox-post kan aldrig få en väntan genom detta bolags anrop.
    await take(company, now.toISOString(), 'ediel:66666', foreign)
    expect((await db.query('select outbox_id, company_id from public.ediel_smtp_throttle_waits')).rows).toEqual([{ outbox_id: box, company_id: company }])
    const claim = (id: string) => db.query(`update public.ediel_outbox set status = 'sending', attempts = attempts + 1, locked_by = 'worker' where id = $1 and status = 'queued' returning id`, [id])
    // Under väntan uteblir hela uppdateringen: status, lås och räknare är orörda.
    expect((await claim(box)).rows).toEqual([])
    expect((await db.query('select status, attempts, locked_by from public.ediel_outbox where id = $1', [box])).rows).toEqual([{ status: 'queued', attempts: 0, locked_by: null }])
    // Andra poster påverkas inte, och posten kan fortfarande skrivas i övrigt.
    expect((await claim(foreign)).rows).toEqual([{ id: foreign }])
    expect((await db.query(`update public.ediel_outbox set status = 'queued' where id = $1 returning id`, [box])).rows).toEqual([{ id: box }])
    // När väntan har passerat tas posten upp som vanligt, och en beviljad token tar bort väntan.
    await db.query(`update public.ediel_smtp_throttle_waits set not_before = clock_timestamp() - interval '1 second' where outbox_id = $1`, [box])
    expect((await claim(box)).rows).toEqual([{ id: box }])
    expect((await take(company, new Date(now.getTime() + 61_000).toISOString(), 'ediel:66666', box)).allowed).toBe(true)
    expect((await db.query('select count(*)::int n from public.ediel_smtp_throttle_waits')).rows[0]).toEqual({ n: 0 })
    await setLimit(company, 'ediel:66666', null, null)
  })

  it('gallrar bara inom golv och tak (90–400 respektive 365–1096 dagar)', async () => {
    expect((await db.query('select retention_class, floor_days, ceiling_days from public.ediel_retention_bounds order by 1')).rows).toEqual([
      { retention_class: 'ediel_drift_alarms_resolved', floor_days: 365, ceiling_days: 1096 },
      { retention_class: 'ediel_inbound_poll_runs', floor_days: 90, ceiling_days: 400 }])
    const purge = (cls: string, days: number | null) => db.query<{ r: number }>(`select public.gridex_purge_ediel_operational_logs_v1($1,$2,'2026-12-08T12:00:00Z') r`, [cls, days])
    await db.exec(`insert into public.ediel_inbound_poll_runs(started_at) values ('2026-10-01T00:00:00Z'), ('2026-08-01T00:00:00Z'), ('2025-01-01T00:00:00Z')`)
    await expect(purge('ediel_inbound_poll_runs', 89)).rejects.toThrow(/ediel_retention_outside_bounds/)
    await expect(purge('ediel_inbound_poll_runs', 401)).rejects.toThrow(/ediel_retention_outside_bounds/)
    await expect(purge('okänd', 100)).rejects.toThrow(/ediel_retention_class_unknown/)
    expect((await purge('ediel_inbound_poll_runs', null)).rows[0].r).toBe(1)
    expect((await purge('ediel_inbound_poll_runs', 90)).rows[0].r).toBe(1)
    expect((await db.query('select count(*)::int n from public.ediel_inbound_poll_runs')).rows[0]).toEqual({ n: 1 })
  })
})
