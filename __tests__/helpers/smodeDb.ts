// Gemensam PGlite-rigg för S-läget (R44.3 rad 128, 145–150, 298). Laddar
// energidelningsregistret och platform_table_classification ur supabase/schema.sql
// och S-lägets framåtmigreringar. Bara plattformens behörighetsfunktioner, auth.uid()
// och databasklockan är ersatta av testtabeller/inställningar.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

export type Row = Record<string, unknown>
export const SMODE_MIGRATIONS = [
  'supabase/migrations/20261222100000_ediel_smode_request_ledger.sql',
  'supabase/migrations/20261222100100_ediel_smode_responses.sql',
] as const

const schema = readFileSync('supabase/schema.sql', 'utf8')
function slice(start: string, end: string) {
  const from = schema.indexOf(start)
  const to = schema.indexOf(end, from)
  if (from < 0 || to < 0) throw Error(start)
  return schema.slice(from, to + end.length)
}

export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const companyA = uid(1), companyB = uid(2)
export const operatorA = uid(11), operatorB = uid(12), outsider = uid(13), platformAdmin = uid(14)
export const customerA = uid(21), customerB = uid(22)
export const caseA = uid(31), caseB = uid(32)
export const pointA = '735999999999999001', pointA2 = '735999999999999002', pointB = '735999999999999003'

export async function createSmodeDb(migrations: readonly string[] = SMODE_MIGRATIONS) {
  const db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO service_role, authenticated;
    CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE TABLE public.companies (id uuid PRIMARY KEY);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL);
    CREATE TABLE public.test_permissions (user_id uuid, company_id uuid, permission text);
    CREATE TABLE public.test_platform_admins (user_id uuid PRIMARY KEY);
    GRANT SELECT ON public.test_permissions, public.test_platform_admins TO authenticated;
    CREATE FUNCTION public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.test_permissions t
        WHERE t.user_id = p_actor_user_id AND t.company_id = p_company_id AND t.permission = p_permission) $$;
    CREATE FUNCTION public.gridex_can_read_company(p_company_id uuid) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.test_permissions t
        WHERE t.user_id = auth.uid() AND t.company_id = p_company_id) $$;
    CREATE FUNCTION public.canonical_actor_is_platform_admin(p_user_id uuid) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM public.test_platform_admins WHERE user_id = p_user_id) $$;
  `)
  await db.exec(slice('CREATE TABLE public.platform_table_classification (', '\n);'))
  if (!schema.includes('ADD CONSTRAINT platform_table_classification_pkey PRIMARY KEY (table_name);')) throw Error('classification pkey')
  await db.exec('ALTER TABLE public.platform_table_classification ADD CONSTRAINT platform_table_classification_pkey PRIMARY KEY (table_name)')
  await db.exec(slice('CREATE TABLE public.energy_sharing_cases (', '\n);'))
  await db.exec(slice('CREATE TABLE public.energy_sharing_case_points (', '\n);'))
  for (const constraint of ['energy_sharing_cases_company_id_key UNIQUE (company_id, id);',
    'energy_sharing_case_points_case_fkey FOREIGN KEY (company_id, case_id) REFERENCES public.energy_sharing_cases(company_id, id) ON DELETE CASCADE;']) {
    if (!schema.includes('ADD CONSTRAINT ' + constraint)) throw Error(constraint)
    await db.exec(`ALTER TABLE public.${constraint.startsWith('energy_sharing_cases') ? 'energy_sharing_cases' : 'energy_sharing_case_points'} ADD CONSTRAINT ${constraint}`)
  }
  for (const path of migrations) await db.exec(readFileSync(path, 'utf8'))
  // Endast klockan byts: testerna styr serverns tid via en inställning.
  await db.exec(`CREATE OR REPLACE FUNCTION public.gridex_ediel_smode_now_v1() RETURNS timestamptz
    LANGUAGE sql STABLE SET search_path TO '' AS $$ SELECT pg_catalog.current_setting('test.now')::timestamptz $$`)
  await db.query(`INSERT INTO public.companies VALUES ($1),($2)`, [companyA, companyB])
  await db.query(`INSERT INTO public.customers VALUES ($1,$2),($3,$4)`, [customerA, companyA, customerB, companyB])
  await db.query(`INSERT INTO public.test_permissions VALUES ($1,$2,'ediel.energy_sharing.manage'),($3,$4,'ediel.energy_sharing.manage')`,
    [operatorA, companyA, operatorB, companyB])
  await db.query(`INSERT INTO public.test_platform_admins VALUES ($1)`, [platformAdmin])
  return db
}

export async function seedCases(db: PGlite) {
  await db.query(`INSERT INTO public.energy_sharing_cases (id, company_id, customer_id, metering_point_id, status, notified_at, confirmed_at, created_by)
    VALUES ($1,$2,$3,$4,'bekraftad','2027-01-10T10:00:00Z','2027-01-20T10:00:00Z',$5),
           ($6,$7,$8,$9,'bekraftad','2027-01-10T10:00:00Z','2027-01-20T10:00:00Z',$10)`,
  [caseA, companyA, customerA, pointA, operatorA, caseB, companyB, customerB, pointB, operatorB])
  await db.query(`INSERT INTO public.energy_sharing_case_points (company_id, case_id, metering_point_id, point_type, share, valid_from, created_by)
    VALUES ($1,$2,$3,'inmatning',1,'2027-01-20',$4)`, [companyA, caseA, pointA2, operatorA])
}

/** Kör som service_role vid en given servertid (UTC-instant). */
export async function at<T = Row>(db: PGlite, now: string, sql: string, params: unknown[] = []): Promise<T> {
  await db.exec(`BEGIN; SET LOCAL ROLE service_role; SELECT set_config('test.now', '${new Date(now).toISOString()}', true)`)
  try {
    const { rows } = await db.query<{ result: T }>(sql, params)
    await db.exec('COMMIT')
    return rows[0]?.result as T
  } catch (error) {
    await db.exec('ROLLBACK')
    throw error
  }
}

export const evidence = (dgi: string, effectiveFrom = '2027-04-01') => ({
  dgiEdielId: dgi, dgiRoleVerificationRef: 'syntetisk-dgi-verifiering', legalAuthorityDecisionRef: 'syntetiskt-rattsligt-beslut',
  processAuthorityDecisionRef: 'syntetiskt-processbeslut', capabilityOwnerRegisterRef: 'syntetiskt-formageregister-v1',
  individualTestResultRef: 'syntetiskt-individuellt-prov', effectiveFrom,
})

export const activate = (db: PGlite, company: string, dgi: string, now = '2027-03-01T10:00:00Z') =>
  at(db, now, `SELECT to_jsonb(public.gridex_ediel_smode_record_activation_v1($1,$2,'test',$3)) result`,
    [company, platformAdmin, JSON.stringify(evidence(dgi))])

export const prepare = (db: PGlite, now: string, fields: Record<string, string>, company = companyA, actor = operatorA, caseId = caseA) =>
  at(db, now, `SELECT public.gridex_ediel_smode_prepare_z13s_v1($1,$2,'test',$3,$4) result`, [company, actor, caseId, JSON.stringify(fields)])

export const markSent = (db: PGlite, now: string, requestId: string, company = companyA, actor = operatorA) =>
  at(db, now, `SELECT public.gridex_ediel_smode_mark_sent_v1($1,$2,'test',$3) result`, [company, actor, requestId])

export const releaseHolds = (db: PGlite, now: string, company = companyA, actor = operatorA) =>
  at<number>(db, now, `SELECT public.gridex_ediel_smode_release_holds_v1($1,$2,'test') result`, [company, actor])

export const z13s = (reference: string, start = '202704010000', patch: Record<string, string> = {}) => ({
  207: '11111', 208: '22222', 217: 'Z04', 222: 'W', 223: 'S19', 226: reference, 261: 'avtal-' + reference,
  302: start, 323: 'B71', 506: '8716867000030', 513: 'E17', ...patch,
}) as Record<string, string>

export async function rows(db: PGlite, table: string, company?: string) {
  const { rows } = await db.query<Row>(`SELECT * FROM public.${table}${company ? ' WHERE company_id = $1' : ''} ORDER BY 1`, company ? [company] : [])
  return rows
}
