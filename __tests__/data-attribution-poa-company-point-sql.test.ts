// ediel-defect: D-FULLMAKT-BOLAG, D-FULLMAKT-ATERKALLELSE (steg 9, dataattribution)
// Kör migreringen 20261211000100 i PGlite mot ett minimalt underlag: fullmaktens
// bolag härleds ur kunden utan gissning, rader som inte kan härledas listas i
// avvikelserapporten, mätpunkten får FK inom bolaget och återkallelse sätter
// revoked_at och återkallar omfattningarna. Återställning prövas med spärren för
// slutlägen (20261219110000) ovanpå. Syntetiska id, inga personuppgifter.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '..')
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261211000100_data_attribution_poa_company_point.sql'), 'utf8')
const endedStateGuard = fs.readFileSync(path.join(root, 'supabase/migrations/20261219110000_poa_ended_state_and_signed_evidence_guard.sql'), 'utf8')

const id = (n: number) => `9a000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const A = id(1), B = id(2)
const CUSTOMER_A = id(11), CUSTOMER_B = id(12), CUSTOMER_ORPHAN = id(13)
const SITE_A = id(21), SITE_B = id(22)
const POINT_A = id(31), POINT_B = id(32)
const USER_A = id(41)

const fixture = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO authenticated, service_role;
CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
CREATE TABLE public.companies (id uuid PRIMARY KEY);
CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid);
CREATE TABLE public.customer_sites (id uuid PRIMARY KEY, company_id uuid, customer_id uuid);
CREATE TABLE public.metering_points (id uuid PRIMARY KEY, company_id uuid, customer_id uuid);
CREATE UNIQUE INDEX metering_points_company_id_id_uidx ON public.metering_points (company_id, id);
CREATE TABLE public.powers_of_attorney (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid,
  site_id uuid, customer_site_id uuid, metering_point_id uuid, status text NOT NULL DEFAULT 'draft', revoked_at timestamptz);
CREATE TABLE public.authorization_scopes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, customer_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active', revoked_at timestamptz, metadata jsonb NOT NULL DEFAULT '{}', updated_at timestamptz);
CREATE TABLE public.test_members (user_id uuid, company_id uuid);
CREATE FUNCTION public.gridex_can_read_company(p_company_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT FROM public.test_members m WHERE m.user_id = auth.uid() AND m.company_id = p_company_id) $$;
GRANT EXECUTE ON FUNCTION public.gridex_can_read_company(uuid) TO authenticated;
INSERT INTO public.companies VALUES ('${A}'), ('${B}');
INSERT INTO public.customers VALUES ('${CUSTOMER_A}', '${A}'), ('${CUSTOMER_B}', '${B}'), ('${CUSTOMER_ORPHAN}', NULL);
INSERT INTO public.customer_sites VALUES ('${SITE_A}', '${A}', '${CUSTOMER_A}'), ('${SITE_B}', '${B}', '${CUSTOMER_B}');
INSERT INTO public.metering_points VALUES ('${POINT_A}', '${A}', '${CUSTOMER_A}'), ('${POINT_B}', '${B}', '${CUSTOMER_B}');
INSERT INTO public.test_members VALUES ('${USER_A}', '${A}');
`

// Samma prövning som scripts/sql/tenant-isolation-invariants.sql (F-6 och F-8/F-10).
const F6_F8 = `
  SELECT c.relname || ':' || cmd AS breach FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  CROSS JOIN unnest(array['r','a','w','d']) AS cmd
  WHERE c.relname = ANY($1) AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND NOT p.polpermissive
    AND p.polcmd IN (cmd, '*') AND coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') LIKE '%company_id%')
  UNION ALL
  SELECT c.relname || ':' || i.relname FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class c ON c.oid = x.indrelid
  WHERE c.relname = ANY($1) AND x.indisunique AND NOT x.indisprimary AND pg_get_indexdef(x.indexrelid) NOT LIKE '%company_id%'
  UNION ALL
  SELECT c.relname || ':rls' FROM pg_class c WHERE c.relname = ANY($1) AND NOT c.relrowsecurity
  ORDER BY 1`

let db: PGlite

const anomalies = async () => (await db.query<{ company_id: string | null; anomaly_kind: string; source_row_id: string; reason: string }>(
  `SELECT company_id, anomaly_kind, source_row_id, details->>'reason' AS reason FROM public.data_attribution_anomalies ORDER BY anomaly_kind, source_row_id`)).rows

const notNull = async () => (await db.query<{ attnotnull: boolean }>(
  `SELECT attnotnull FROM pg_attribute WHERE attrelid = 'public.powers_of_attorney'::regclass AND attname = 'company_id'`)).rows[0].attnotnull

const fkValid = async () => (await db.query<{ convalidated: boolean }>(
  `SELECT convalidated FROM pg_constraint WHERE conname = 'powers_of_attorney_company_metering_point_fkey'`)).rows[0]?.convalidated

beforeEach(async () => {
  db = new PGlite()
  await db.exec(fixture)
})
afterEach(async () => { await db.close() })

describe('steg 9: fullmaktens bolag och mätpunkt', () => {
  it('härleder bolaget ur kunden, sätter NOT NULL och validerar FK när allt kan härledas', async () => {
    await db.exec(`INSERT INTO public.powers_of_attorney (id, company_id, customer_id, customer_site_id, metering_point_id)
      VALUES ('${id(101)}', NULL, '${CUSTOMER_A}', '${SITE_A}', '${POINT_A}'), ('${id(102)}', '${B}', '${CUSTOMER_B}', '${SITE_B}', '${POINT_B}')`)
    await db.exec(migration)
    const rows = (await db.query<{ id: string; company_id: string }>(`SELECT id, company_id FROM public.powers_of_attorney ORDER BY id`)).rows
    expect(rows).toEqual([{ id: id(101), company_id: A }, { id: id(102), company_id: B }])
    expect(await anomalies()).toEqual([])
    expect(await notNull()).toBe(true)
    expect(await fkValid()).toBe(true)
    await expect(db.exec(`INSERT INTO public.powers_of_attorney (company_id, customer_id, metering_point_id) VALUES ('${A}', '${CUSTOMER_A}', '${POINT_B}')`))
      .rejects.toThrow(/powers_of_attorney_company_metering_point_fkey/)
  })

  it('gissar inte: rader utan härledbart bolag eller med mätpunkt i annat bolag listas och lämnas', async () => {
    await db.exec(`INSERT INTO public.powers_of_attorney (id, company_id, customer_id, customer_site_id, metering_point_id) VALUES
      ('${id(201)}', NULL, NULL, NULL, NULL),
      ('${id(202)}', NULL, '${CUSTOMER_ORPHAN}', NULL, NULL),
      ('${id(203)}', NULL, '${CUSTOMER_A}', '${SITE_B}', NULL),
      ('${id(204)}', NULL, '${CUSTOMER_A}', NULL, '${POINT_B}'),
      ('${id(205)}', '${A}', '${CUSTOMER_A}', NULL, '${POINT_B}')`)
    await db.exec(migration)
    expect(await anomalies()).toEqual([
      { company_id: null, anomaly_kind: 'poa_company_unresolved', source_row_id: id(201), reason: 'customer_missing' },
      { company_id: null, anomaly_kind: 'poa_company_unresolved', source_row_id: id(202), reason: 'customer_company_missing' },
      { company_id: A, anomaly_kind: 'poa_company_unresolved', source_row_id: id(203), reason: 'site_or_metering_point_in_other_company' },
      { company_id: A, anomaly_kind: 'poa_company_unresolved', source_row_id: id(204), reason: 'site_or_metering_point_in_other_company' },
      { company_id: A, anomaly_kind: 'poa_metering_point_unresolved', source_row_id: id(205), reason: 'metering_point_not_in_company' },
    ])
    const unchanged = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.powers_of_attorney WHERE company_id IS NULL`)).rows[0].n
    expect(unchanged).toBe(4)
    expect(await notNull()).toBe(false)
    expect(await fkValid()).toBe(false)
    // Nya rader utan bolag spärras ändå.
    await expect(db.exec(`INSERT INTO public.powers_of_attorney (customer_id) VALUES ('${CUSTOMER_A}')`))
      .rejects.toThrow(/powers_of_attorney_company_required/)
  })

  it('är idempotent: en andra körning ger samma avvikelser', async () => {
    await db.exec(`INSERT INTO public.powers_of_attorney (id, company_id, customer_id) VALUES ('${id(301)}', NULL, NULL)`)
    await db.exec(migration)
    await db.exec(migration)
    expect((await anomalies()).length).toBe(1)
  })

  it('en åtgärdad avvikelse som uppstår igen öppnas på nytt', async () => {
    await db.exec(`INSERT INTO public.powers_of_attorney (id, company_id, customer_id) VALUES ('${id(311)}', NULL, NULL)`)
    await db.exec(migration)
    await db.exec(`UPDATE public.data_attribution_anomalies SET resolved_at = now(), resolution_note = 'åtgärdad'`)
    // Raden har fortfarande inget bolag; en ny körning loggar den igen.
    await db.exec(migration)
    const rows = (await db.query<{ resolved: boolean; note: string | null; occurrences: string }>(
      `SELECT resolved_at IS NOT NULL AS resolved, resolution_note AS note, details->>'occurrences' AS occurrences FROM public.data_attribution_anomalies`)).rows
    expect(rows).toEqual([{ resolved: false, note: null, occurrences: '1' }])
  })

  it('avvikelserapporten har RLS per bolag, restriktivt bolagsskydd och bolag i unika nycklar (F-6, F-8)', async () => {
    await db.exec(migration)
    expect((await db.query(F6_F8, [['data_attribution_anomalies']])).rows).toEqual([])
    const kind = (await db.query<{ kind: string }>(`SELECT kind FROM public.platform_table_classification WHERE table_name = 'data_attribution_anomalies'`)).rows
    expect(kind).toEqual([{ kind: 'mixed' }])
  })

  it('en användare i bolag A ser bara A:s avvikelser, aldrig rader utan bolag', async () => {
    await db.exec(`INSERT INTO public.powers_of_attorney (id, company_id, customer_id, metering_point_id) VALUES
      ('${id(401)}', NULL, NULL, NULL), ('${id(402)}', '${A}', '${CUSTOMER_A}', '${POINT_B}'), ('${id(403)}', '${B}', '${CUSTOMER_B}', '${POINT_A}')`)
    await db.exec(migration)
    await db.exec(`SET ROLE authenticated; SELECT set_config('test.uid', '${USER_A}', false);`)
    const visible = (await db.query<{ source_row_id: string }>(`SELECT source_row_id FROM public.data_attribution_anomalies`)).rows
    await expect(db.exec(`INSERT INTO public.data_attribution_anomalies (company_id, anomaly_kind, source_table, source_row_id) VALUES ('${A}', 'poa_company_unresolved', 'x', '${id(1)}')`)).rejects.toThrow()
    await db.exec('RESET ROLE')
    expect(visible).toEqual([{ source_row_id: id(402) }])
  })
})

describe('steg 9: återkallelse av fullmakt', () => {
  beforeEach(async () => {
    await db.exec(migration)
    await db.exec(`INSERT INTO public.powers_of_attorney (id, company_id, customer_id, status) VALUES ('${id(501)}', '${A}', '${CUSTOMER_A}', 'signed');
      INSERT INTO public.authorization_scopes (id, company_id, customer_id, metadata) VALUES
        ('${id(511)}', '${A}', '${CUSTOMER_A}', '{"powerOfAttorneyId":"${id(501)}"}'),
        ('${id(512)}', '${A}', '${CUSTOMER_A}', '{"powerOfAttorneyId":"${id(599)}"}'),
        ('${id(513)}', '${B}', '${CUSTOMER_B}', '{"powerOfAttorneyId":"${id(501)}"}');`)
  })

  it('sätter revoked_at och återkallar bara omfattningarna ur samma fullmakt och bolag', async () => {
    await db.exec(`UPDATE public.powers_of_attorney SET status = 'revoked' WHERE id = '${id(501)}'`)
    const poa = (await db.query<{ revoked_at: string | null }>(`SELECT revoked_at FROM public.powers_of_attorney WHERE id = '${id(501)}'`)).rows[0]
    expect(poa.revoked_at).not.toBeNull()
    const scopes = (await db.query<{ id: string; status: string; revoked: boolean }>(
      `SELECT id, status, revoked_at IS NOT NULL AS revoked FROM public.authorization_scopes ORDER BY id`)).rows
    expect(scopes).toEqual([
      { id: id(511), status: 'revoked', revoked: true },
      { id: id(512), status: 'active', revoked: false },
      { id: id(513), status: 'active', revoked: false },
    ])
  })

  // Samlad åtgärdsplan 2026-12-19, rad 3: återställningen i 20261211000100 är
  // ersatt. Sedan 20261219110000 (gridex_power_of_attorney_terminal_guard_v1)
  // stannar en återkallad fullmakt återkallad: statusen kan inte lämnas,
  // revoked_at nollställs eller flyttas aldrig och omfattningen förblir återkallad.
  it('en återkallad fullmakt kan inte återställas: revoked_at och omfattningen står kvar', async () => {
    await db.exec(`ALTER TABLE public.powers_of_attorney ADD COLUMN signer_name text, ADD COLUMN signer_identity_number text,
      ADD COLUMN method text, ADD COLUMN signed_at timestamptz, ADD COLUMN accepted_at timestamptz, ADD COLUMN legal_text_version_id uuid,
      ADD COLUMN legal_bundle_version_document_id uuid, ADD COLUMN signed_scope_snapshot jsonb, ADD COLUMN evidence_payload jsonb,
      ADD COLUMN fullmakt_snapshot jsonb`)
    await db.exec(endedStateGuard)
    await db.exec(`UPDATE public.powers_of_attorney SET status = 'revoked' WHERE id = '${id(501)}'`)
    const revoked = (await db.query<{ revoked_at: string | null }>(`SELECT revoked_at::text FROM public.powers_of_attorney WHERE id = '${id(501)}'`)).rows[0]
    expect(revoked.revoked_at).not.toBeNull()

    await expect(db.exec(`UPDATE public.powers_of_attorney SET status = 'signed' WHERE id = '${id(501)}'`)).rejects.toThrow('power_of_attorney_ended')
    await expect(db.exec(`UPDATE public.powers_of_attorney SET revoked_at = NULL WHERE id = '${id(501)}'`)).rejects.toThrow('power_of_attorney_revocation_immutable')

    const poa = (await db.query<{ status: string; revoked_at: string | null }>(`SELECT status, revoked_at::text FROM public.powers_of_attorney WHERE id = '${id(501)}'`)).rows[0]
    expect(poa).toEqual({ status: 'revoked', revoked_at: revoked.revoked_at })
    const scope = (await db.query<{ status: string }>(`SELECT status FROM public.authorization_scopes WHERE id = '${id(511)}'`)).rows[0]
    expect(scope.status).toBe('revoked')
  })
})
