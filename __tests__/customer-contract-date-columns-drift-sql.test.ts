// Schema drift: customer_contracts.starts_at, ends_at and termination_notice_date are date in the
// repository schema but timestamptz in an older database (found on ops-dev 2026-12-20). Runs the
// real forward migration 20261219809000 in PostgreSQL (PGlite) against a table in the drifted shape
// with a dependent security_invoker view, view grants, a comment, a view returned by a function and an
// UPDATE OF trigger, as on ops-dev. Proves: values become the Stockholm calendar day; the view, its options, grants and
// comment and the trigger come back; a second run and an already-date table are no-ops; the
// (ends_at + 1) arithmetic from 20261219000200 works afterwards. Not hosted qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

const MIGRATION = fs.readFileSync(
  path.join(process.cwd(), 'supabase/migrations/20261219809000_customer_contract_date_columns_drift.sql'), 'utf8')

let db: PGlite | undefined
afterEach(async () => { await db?.close(); db = undefined })

async function drifted(columnType: 'timestamptz' | 'date') {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE TABLE public.customer_contracts (
      id int PRIMARY KEY,
      company_id uuid NOT NULL,
      starts_at ${columnType},
      ends_at ${columnType},
      termination_notice_date ${columnType},
      signed_at timestamptz,
      CONSTRAINT customer_contracts_ends_not_before_starts CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at >= starts_at)
    );
    CREATE INDEX customer_contracts_company_customer_ends_idx ON public.customer_contracts (company_id, ends_at);
    CREATE VIEW public.customer_contract_lifecycle_readiness_v WITH (security_invoker = true) AS
      SELECT c.id, c.company_id, c.starts_at, c.ends_at, c.termination_notice_date,
             (c.ends_at >= CURRENT_DATE) AS ends_in_future
        FROM public.customer_contracts c;
    REVOKE ALL ON public.customer_contract_lifecycle_readiness_v FROM PUBLIC;
    GRANT SELECT ON public.customer_contract_lifecycle_readiness_v TO authenticated;
    GRANT SELECT, INSERT ON public.customer_contract_lifecycle_readiness_v TO service_role;
    COMMENT ON VIEW public.customer_contract_lifecycle_readiness_v IS 'lifecycle readiness';
    CREATE TABLE public.companies (id uuid PRIMARY KEY);
    CREATE VIEW public.company_dashboard_summary_v WITH (security_invoker = true) AS
      SELECT c.id AS company_id,
             (SELECT count(*) FROM public.customer_contracts x
               WHERE x.company_id = c.id AND x.ends_at >= CURRENT_DATE
                 AND x.ends_at <= (CURRENT_DATE + '30 days'::interval)) AS ending_soon
        FROM public.companies c;
    GRANT SELECT ON public.company_dashboard_summary_v TO authenticated;
    CREATE FUNCTION public.gridex_admin_dashboard_summary(p uuid) RETURNS SETOF public.company_dashboard_summary_v
      LANGUAGE sql STABLE AS $$ SELECT * FROM public.company_dashboard_summary_v WHERE company_id = p $$;
    CREATE TABLE public.notice_log (id int, old_value text, new_value text);
    CREATE FUNCTION public.log_notice() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO public.notice_log VALUES (new.id, old.termination_notice_date::text, new.termination_notice_date::text);
      RETURN new;
    END $$;
    CREATE TRIGGER customer_contracts_termination_notice_first_wins
      BEFORE UPDATE OF termination_notice_date ON public.customer_contracts
      FOR EACH ROW EXECUTE FUNCTION public.log_notice();
  `)
  return db
}

const columnTypes = async (pg: PGlite) => (await pg.query<{ attname: string; type: string }>(`
  SELECT attname, format_type(atttypid, atttypmod) AS type FROM pg_attribute
   WHERE attrelid = 'public.customer_contracts'::regclass
     AND attname IN ('starts_at', 'ends_at', 'termination_notice_date') ORDER BY attname`)).rows

describe('20261219809000 customer_contracts date drift', () => {
  it('converts timestamptz columns to the Stockholm calendar day and keeps view, grants and trigger', async () => {
    const pg = await drifted('timestamptz')
    // 23:00 UTC on 31 Dec is 00:00 on 1 Jan in Stockholm; 22:00 UTC on 30 Jun is 00:00 on 1 Jul (DST).
    await pg.exec(`INSERT INTO public.customer_contracts VALUES
      (1, '00000000-0000-4000-8000-000000000001', '2026-06-30T22:00:00Z', '2026-12-31T23:00:00Z', NULL, now()),
      (2, '00000000-0000-4000-8000-000000000002', NULL, NULL, '2027-03-14T22:59:59Z', now())`)

    await pg.exec(`INSERT INTO public.companies VALUES ('00000000-0000-4000-8000-000000000001')`)
    const dashboardOid = (await pg.query<{ oid: number }>(`SELECT 'public.company_dashboard_summary_v'::regclass::oid AS oid`)).rows[0].oid

    await pg.exec(MIGRATION)

    // The view a function returns keeps its identity, options and grant, and counts correctly again.
    const dashboard = (await pg.query<{ oid: number; reloptions: string[] }>(`SELECT oid, reloptions FROM pg_class
      WHERE oid = 'public.company_dashboard_summary_v'::regclass`)).rows[0]
    expect(dashboard).toEqual({ oid: dashboardOid, reloptions: ['security_invoker=true'] })
    expect((await pg.query(`SELECT grantee FROM information_schema.role_table_grants
      WHERE table_name = 'company_dashboard_summary_v' AND grantee = 'authenticated'`)).rows).toEqual([{ grantee: 'authenticated' }])
    await pg.exec(`UPDATE public.customer_contracts SET ends_at = CURRENT_DATE + 10 WHERE id = 1`)
    expect((await pg.query<{ ending_soon: number }>(`SELECT ending_soon::int FROM public.gridex_admin_dashboard_summary(
      '00000000-0000-4000-8000-000000000001')`)).rows).toEqual([{ ending_soon: 1 }])
    await pg.exec(`UPDATE public.customer_contracts SET ends_at = '2027-01-01' WHERE id = 1`)

    expect(await columnTypes(pg)).toEqual([
      { attname: 'ends_at', type: 'date' },
      { attname: 'starts_at', type: 'date' },
      { attname: 'termination_notice_date', type: 'date' },
    ])
    const rows = (await pg.query<Record<string, string | null>>(`SELECT id, starts_at::text, ends_at::text,
      termination_notice_date::text FROM public.customer_contracts ORDER BY id`)).rows
    expect(rows).toEqual([
      { id: 1, starts_at: '2026-07-01', ends_at: '2027-01-01', termination_notice_date: null },
      { id: 2, starts_at: null, ends_at: null, termination_notice_date: '2027-03-14' },
    ])

    const view = (await pg.query<{ reloptions: string[]; comment: string; type: string }>(`
      SELECT c.reloptions, obj_description(c.oid, 'pg_class') AS comment,
             format_type(a.atttypid, a.atttypmod) AS type
        FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'ends_at'
       WHERE c.oid = 'public.customer_contract_lifecycle_readiness_v'::regclass`)).rows[0]
    expect(view).toEqual({ reloptions: ['security_invoker=true'], comment: 'lifecycle readiness', type: 'date' })
    const grants = (await pg.query<{ grantee: string; privilege_type: string }>(`
      SELECT grantee, privilege_type FROM information_schema.role_table_grants
       WHERE table_name = 'customer_contract_lifecycle_readiness_v' AND grantee IN ('authenticated', 'service_role', 'PUBLIC')
       ORDER BY grantee, privilege_type`)).rows
    expect(grants).toEqual([
      { grantee: 'authenticated', privilege_type: 'SELECT' },
      { grantee: 'service_role', privilege_type: 'INSERT' },
      { grantee: 'service_role', privilege_type: 'SELECT' },
    ])
    expect((await pg.query(`SELECT id FROM public.customer_contract_lifecycle_readiness_v ORDER BY id`)).rows)
      .toEqual([{ id: 1 }, { id: 2 }])

    await pg.exec(`UPDATE public.customer_contracts SET termination_notice_date = '2027-02-01' WHERE id = 1`)
    expect((await pg.query(`SELECT * FROM public.notice_log`)).rows)
      .toEqual([{ id: 1, old_value: null, new_value: '2027-02-01' }])

    // The arithmetic in 20261219000200 now resolves.
    expect((await pg.query<{ day_after: string }>(`SELECT (ends_at + 1)::text AS day_after
      FROM public.customer_contracts WHERE id = 1`)).rows[0].day_after).toBe('2027-01-02')
    await expect(pg.exec(`INSERT INTO public.customer_contracts (id, company_id, starts_at, ends_at)
      VALUES (3, '00000000-0000-4000-8000-000000000001', '2027-02-01', '2027-01-01')`)).rejects.toThrow(/ends_not_before_starts/)
  })

  it('is a no-op on a second run and on a table that already has date columns', async () => {
    const pg = await drifted('timestamptz')
    await pg.exec(MIGRATION)
    const viewOid = (await pg.query<{ oid: number }>(`SELECT 'public.customer_contract_lifecycle_readiness_v'::regclass::oid AS oid`)).rows[0].oid
    await pg.exec(MIGRATION)
    expect((await pg.query<{ oid: number }>(`SELECT 'public.customer_contract_lifecycle_readiness_v'::regclass::oid AS oid`)).rows[0].oid).toBe(viewOid)
    await pg.close()

    const fresh = await drifted('date')
    const before = (await fresh.query<{ oid: number }>(`SELECT 'public.customer_contract_lifecycle_readiness_v'::regclass::oid AS oid`)).rows[0].oid
    await fresh.exec(MIGRATION)
    expect(await columnTypes(fresh)).toEqual([
      { attname: 'ends_at', type: 'date' },
      { attname: 'starts_at', type: 'date' },
      { attname: 'termination_notice_date', type: 'date' },
    ])
    expect((await fresh.query<{ oid: number }>(`SELECT 'public.customer_contract_lifecycle_readiness_v'::regclass::oid AS oid`)).rows[0].oid).toBe(before)
  })

  it('refuses a dependent view that other views depend on, and leaves the table unchanged', async () => {
    const pg = await drifted('timestamptz')
    await pg.exec(`CREATE VIEW public.nested_v AS SELECT id FROM public.customer_contract_lifecycle_readiness_v`)
    await expect(pg.exec(MIGRATION)).rejects.toThrow(/has dependent views/)
    await pg.exec('ROLLBACK').catch(() => undefined)
    expect((await columnTypes(pg)).map(c => c.type)).toEqual(['timestamp with time zone', 'timestamp with time zone', 'timestamp with time zone'])
  })
})
