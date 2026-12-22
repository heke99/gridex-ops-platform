// ediel-defect: D-DATASKYDD-GALLRING (steg 9, ägarbeslut 2026-12-10)
// Gallring av avvikelserapporten (24 månader efter resolved_at) och bevakningen
// (mottagna rader 13 månader efter received_at), med dry-run, legal hold och
// revisionslogg, per bolag. Migreringarna körs i PGlite.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runDataAttributionRetentionForCompanies } from '@/lib/gdpr/dataAttributionRetention'

const root = path.resolve(import.meta.dirname, '..')
const read = (file: string) => fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8')

const id = (n: number) => `a7e70000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const A = id(1), B = id(2), POINT_A = id(31), POINT_B = id(32), ACTOR = id(99)

const fixture = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
  entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
CREATE TABLE public.companies (id uuid PRIMARY KEY);
CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid);
CREATE TABLE public.customer_sites (id uuid PRIMARY KEY, company_id uuid, customer_id uuid);
CREATE TABLE public.metering_points (id uuid PRIMARY KEY, company_id uuid, customer_id uuid);
CREATE UNIQUE INDEX metering_points_company_id_id_uidx ON public.metering_points (company_id, id);
CREATE TABLE public.powers_of_attorney (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, site_id uuid, customer_site_id uuid, metering_point_id uuid, status text, revoked_at timestamptz);
CREATE TABLE public.authorization_scopes (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, status text, revoked_at timestamptz, metadata jsonb, updated_at timestamptz);
CREATE TABLE public.customer_supply_periods (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, metering_point_id uuid, start_date date, end_date date,
  actual_start_date date, actual_end_date date, market_start_at timestamptz, market_end_at timestamptz, status text);
CREATE TABLE public.normalized_metering_values (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, metering_point_id uuid, period_start timestamptz,
  period_end timestamptz, status text, revision_status text);
INSERT INTO public.companies VALUES ('${A}'), ('${B}');
INSERT INTO public.metering_points VALUES ('${POINT_A}', '${A}', NULL), ('${POINT_B}', '${B}', NULL);
`

let db: PGlite
beforeEach(async () => {
  db = new PGlite()
  await db.exec(fixture)
  for (const file of ['20261211000100_data_attribution_poa_company_point.sql', '20261211000400_metering_daily_control_series_watch.sql',
    '20261211000800_data_attribution_retention.sql']) await db.exec(read(file))
  await db.exec(`
    INSERT INTO public.data_attribution_anomalies (company_id, anomaly_kind, source_table, source_row_id, resolved_at, legal_hold) VALUES
      ('${A}', 'customer_identity_duplicate', 'customers', '${id(41)}', now() - interval '25 months', false),
      ('${A}', 'customer_identity_duplicate', 'customers', '${id(42)}', now() - interval '25 months', true),
      ('${A}', 'customer_identity_duplicate', 'customers', '${id(43)}', now() - interval '23 months', false),
      ('${A}', 'customer_identity_invalid', 'customers', '${id(44)}', NULL, false),
      ('${B}', 'customer_identity_duplicate', 'customers', '${id(45)}', now() - interval '25 months', false),
      (NULL, 'poa_company_unresolved', 'powers_of_attorney', '${id(46)}', now() - interval '25 months', false),
      (NULL, 'poa_company_unresolved', 'powers_of_attorney', '${id(47)}', now() - interval '25 months', true),
      (NULL, 'poa_company_unresolved', 'powers_of_attorney', '${id(48)}', NULL, false);
    INSERT INTO public.metering_series_watch (company_id, metering_point_id, measurement_day, status, preliminary_due_at, final_due_date, received_at) VALUES
      ('${A}', '${POINT_A}', '2025-01-01', 'mottagen', now(), '2025-01-13', now() - interval '14 months'),
      ('${A}', '${POINT_A}', '2025-01-02', 'mottagen', now(), '2025-01-14', now() - interval '12 months'),
      ('${A}', '${POINT_A}', '2025-01-03', 'forsenad', now(), '2025-01-15', NULL),
      ('${B}', '${POINT_B}', '2025-01-01', 'mottagen', now(), '2025-01-13', now() - interval '14 months');`)
})
afterEach(async () => { await db.close() })

const purge = (company: string | null, dryRun: boolean, actor: string | null = ACTOR) =>
  db.query<{ r: Record<string, number | string> }>(`SELECT public.gridex_purge_data_attribution_records_v1($1, $2, $3) AS r`, [company, actor, dryRun]).then(r => r.rows[0].r)

describe('gallring av avvikelser och bevakning', () => {
  it('dry-run räknar förfallna rader och raderar inget', async () => {
    expect(await purge(A, true, null)).toMatchObject({ mode: 'dry_run', dueAnomalies: 1, dueWatch: 1, legalHold: 1, deletedAnomalies: 0 })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.data_attribution_anomalies`)).rows[0].n).toBe(8)
  })

  it('raderar efter 24 respektive 13 månader, inte vid legal hold, öppna eller andra bolag, och loggar', async () => {
    expect(await purge(A, false)).toMatchObject({ mode: 'execute', deletedAnomalies: 1, deletedWatch: 1, legalHold: 1 })
    const anomalies = (await db.query<{ source_row_id: string }>(`SELECT source_row_id FROM public.data_attribution_anomalies ORDER BY 1`)).rows.map(r => r.source_row_id)
    // Bolagsgallringen rör aldrig rader utan bolag.
    expect(anomalies).toEqual([id(42), id(43), id(44), id(45), id(46), id(47), id(48)])
    const watch = (await db.query<{ company_id: string; day: string }>(`SELECT company_id, measurement_day::text AS day FROM public.metering_series_watch ORDER BY 1, 2`)).rows
    expect(watch).toEqual([{ company_id: A, day: '2025-01-02' }, { company_id: A, day: '2025-01-03' }, { company_id: B, day: '2025-01-01' }])
    const audit = (await db.query<{ company_id: string; action: string; deleted: string; actor_user_id: string }>(
      `SELECT company_id, action, new_values->>'deleted' AS deleted, actor_user_id FROM public.audit_logs ORDER BY action`)).rows
    expect(audit).toEqual([
      { company_id: A, action: 'data_attribution.anomalies_purged', deleted: '1', actor_user_id: ACTOR },
      { company_id: A, action: 'metering_series_watch.purged', deleted: '1', actor_user_id: ACTOR },
    ])
    // Idempotent.
    expect(await purge(A, false)).toMatchObject({ deletedAnomalies: 0, deletedWatch: 0 })
  })

  it('gallrar avvikelser utan bolag en gång per körning, med legal hold och revisionslogg', async () => {
    const platform = (dryRun: boolean, actor: string | null = ACTOR) => db.query<{ r: Record<string, number | string> }>(
      `SELECT public.gridex_purge_unattributed_anomalies_v1($1, $2) AS r`, [actor, dryRun]).then(r => r.rows[0].r)
    expect(await platform(true, null)).toMatchObject({ mode: 'dry_run', due: 1, legalHold: 1, deleted: 0 })
    expect(await platform(false)).toMatchObject({ mode: 'execute', deleted: 1, legalHold: 1 })
    const left = (await db.query<{ source_row_id: string }>(`SELECT source_row_id FROM public.data_attribution_anomalies WHERE company_id IS NULL ORDER BY 1`)).rows.map(r => r.source_row_id)
    expect(left).toEqual([id(47), id(48)])
    expect((await db.query<{ company_id: string | null; action: string }>(`SELECT company_id, action FROM public.audit_logs`)).rows)
      .toEqual([{ company_id: null, action: 'data_attribution.unattributed_anomalies_purged' }])
    await expect(platform(false, null)).rejects.toThrow(/data_attribution_retention_invalid_command/)
  })

  it('kräver bolag och aktör vid skarp körning', async () => {
    await expect(purge(null, true)).rejects.toThrow(/data_attribution_retention_invalid_command/)
    await expect(purge(A, false, null)).rejects.toThrow(/data_attribution_retention_invalid_command/)
  })
})

describe('gdpr-jobbets steg för dataattribution', () => {
  it('kör båda funktionerna per bolag med samma dry-run och aktör, och ett fel stoppar inte nästa bolag', async () => {
    const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => args.p_company_id === 'bad' && fn === 'gridex_purge_permission_data_v1'
      ? { data: null, error: { message: 'permission_data_retention_invalid_command' } }
      : { data: { mode: 'dry_run', fn } as never, error: null })
    const result = await runDataAttributionRetentionForCompanies({ companyIds: ['bad', 'good'], actorUserId: null, dryRun: true, rpc: rpc as never })
    expect(result).toEqual([
      { companyId: 'bad', ok: false, records: { mode: 'dry_run', fn: 'gridex_purge_data_attribution_records_v1' }, errorCode: 'permission_data_retention_invalid_command' },
      { companyId: 'good', ok: true, records: { mode: 'dry_run', fn: 'gridex_purge_data_attribution_records_v1' }, permissionData: { mode: 'dry_run', fn: 'gridex_purge_permission_data_v1' },
        customerLegal: { mode: 'dry_run', fn: 'gridex_purge_customer_legal_records_v1' }, invoiceEvidence: { mode: 'dry_run', fn: 'gridex_purge_invoice_evidence_v1' } },
    ])
    expect(rpc).toHaveBeenCalledWith('gridex_purge_data_attribution_records_v1', { p_company_id: 'good', p_actor_user_id: null, p_dry_run: true })
  })

  it('skarp körning utan automationsaktör körs inte', async () => {
    const rpc = vi.fn()
    expect(await runDataAttributionRetentionForCompanies({ companyIds: ['c1'], actorUserId: null, dryRun: false, rpc: rpc as never }))
      .toEqual([{ companyId: 'c1', ok: false, errorCode: 'data_attribution_retention_actor_not_configured' }])
    expect(rpc).not.toHaveBeenCalled()
  })
})
