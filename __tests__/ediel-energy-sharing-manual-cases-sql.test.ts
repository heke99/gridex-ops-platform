// finding: V2-ED-DDQ (manuell del). Kör migreringen i PGlite mot ett minimalt underlag
// och bevisar livscykel, bolagsisolering (RLS), behörighet, revisionslogg och gallring,
// samt registret över ingående uttags- och inmatningspunkter (elmarknadslagen 13 kap. 9 och 11 §§).
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertEdielFutureCapabilityHeld } from '@/lib/ediel/core/futureCapabilityPolicy'

const root = path.resolve(import.meta.dirname, '..')
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261208700000_ediel_energy_sharing_manual_cases.sql'), 'utf8')
const profileMigration = fs.readFileSync(path.join(root, 'supabase/migrations/20261208700100_ediel_energy_sharing_staff_role_profile.sql'), 'utf8')

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const HANDLER_A = '00000000-0000-4000-8000-0000000000a1'
const HANDLER_B = '00000000-0000-4000-8000-0000000000b1'
const OUTSIDER = '00000000-0000-4000-8000-0000000000c1'
const CUSTOMER_A = '00000000-0000-4000-8000-0000000000ca'
const CUSTOMER_B = '00000000-0000-4000-8000-0000000000cb'
const POINT = '735999000000000001'
const UTTAG_1 = '735999000000000101'
const UTTAG_2 = '735999000000000102'
const INMATNING = '735999000000000103'
const POINT_B = '735999000000000201'

const fixture = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
CREATE TABLE public.companies (id uuid PRIMARY KEY);
CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL);
CREATE TABLE public.metering_points (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, ediel_metering_point_id text);
CREATE TABLE public.permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text UNIQUE, name text, category text, description text, is_active boolean);
CREATE TABLE public.roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text);
CREATE TABLE public.role_permissions (role_id uuid, role_key text, permission_id uuid, permission_key text, effect text);
CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid,
  entity_type text NOT NULL, entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
CREATE TABLE public.test_grants (user_id uuid, company_id uuid, permission text);
CREATE FUNCTION public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT FROM public.test_grants g WHERE g.user_id = p_actor_user_id AND g.company_id = p_company_id AND g.permission = p_permission) $$;
GRANT EXECUTE ON FUNCTION public.gridex_actor_has_company_permission(uuid, uuid, text) TO authenticated;
CREATE TABLE public.test_members (user_id uuid, company_id uuid);
CREATE FUNCTION public.gridex_can_read_company(p_company_id uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT FROM public.test_members m WHERE m.user_id = auth.uid() AND m.company_id = p_company_id) $$;
GRANT EXECUTE ON FUNCTION public.gridex_can_read_company(uuid) TO authenticated;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
INSERT INTO public.roles(key) VALUES ('super_admin'), ('company_admin'), ('admin'), ('operations_manager'), ('operations_agent'), ('customer_service_agent');
CREATE FUNCTION public.gridex_staff_role_profile_v1(p_role_key text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $profile$
SELECT coalesce(array_agg(value ORDER BY value), ARRAY[]::text[])
FROM jsonb_array_elements_text(coalesce(('{"super_admin":["a"],"company_admin":["a"],"admin":["a"],"operations_manager":["a"],"operations_agent":["a"],"customer_service_agent":["a"]}'::jsonb)->p_role_key, '[]'::jsonb)) AS value;
$profile$;
INSERT INTO public.companies VALUES ('${A}'), ('${B}');
INSERT INTO public.customers VALUES ('${CUSTOMER_A}', '${A}'), ('${CUSTOMER_B}', '${B}');
INSERT INTO public.metering_points (company_id, ediel_metering_point_id) VALUES
  ('${A}', '${UTTAG_1}'), ('${A}', '${UTTAG_2}'), ('${A}', '${INMATNING}'), ('${B}', '${POINT_B}');
-- OUTSIDER är medlem i bolag A men saknar behörigheten.
INSERT INTO public.test_members VALUES ('${HANDLER_A}', '${A}'), ('${HANDLER_B}', '${B}'), ('${OUTSIDER}', '${A}');
INSERT INTO public.test_grants VALUES ('${HANDLER_A}', '${A}', 'ediel.energy_sharing.manage'), ('${HANDLER_B}', '${B}', 'ediel.energy_sharing.manage');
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
  ORDER BY 1`

let db: PGlite

async function as<T>(uid: string, sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.uid', '${uid}', false);`)
  try {
    return (await db.query<T>(sql, params)).rows
  } finally {
    await db.exec('RESET ROLE')
  }
}

const register = (uid: string, company: string, customer: string | null, point = POINT) =>
  as<{ id: string }>(uid, 'SELECT public.gridex_energy_sharing_register_v1($1, $2, $3, $4, $5, $6) AS id',
    [company, customer, point, '2027-01-02T09:00:00+01:00', '2027-02-01', null]).then(rows => rows[0].id)

const transition = (uid: string, company: string, id: string, to: string, note: string | null = null) =>
  as(uid, 'SELECT public.gridex_energy_sharing_transition_v1($1, $2, $3, $4)', [company, id, to, note])

const addPoint = (uid: string, company: string, caseId: string, point: string, type: string, share: number | string,
  validFrom = '2027-02-01', validTo: string | null = null) =>
  as<{ id: string }>(uid, 'SELECT public.gridex_energy_sharing_add_point_v1($1, $2, $3, $4, $5, $6, $7, $8) AS id',
    [company, caseId, point, type, share, validFrom, validTo, null]).then(rows => rows[0].id)

type PointRow = { metering_point_id: string; point_type: 'uttag' | 'inmatning'; share: string; valid_from: string; valid_to: string | null }
const points = (uid: string, caseId: string) => as<PointRow>(uid,
  `SELECT metering_point_id, point_type, share::text AS share, valid_from::text AS valid_from, valid_to::text AS valid_to
   FROM public.energy_sharing_case_points WHERE case_id = $1 ORDER BY point_type, metering_point_id`, [caseId])

describe('V2-ED-DDQ energidelningsregister i databasen', () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(fixture)
    await db.exec(migration)
    await db.exec(profileMigration)
  }, 30_000)
  afterAll(async () => { await db.close() })

  it('har restriktivt bolagsskydd för alla kommandon och bolagsscopade unika nycklar (F-6, F-8/F-10)', async () => {
    expect((await db.query(F6_F8, [['energy_sharing_cases', 'energy_sharing_case_points']])).rows).toEqual([])
  })

  it('klassar båda tabellerna som tenant (F-6)', async () => {
    const rows = (await db.query<{ table_name: string; kind: string }>(`SELECT table_name, kind FROM public.platform_table_classification ORDER BY 1`)).rows
    expect(rows).toEqual([{ table_name: 'energy_sharing_case_points', kind: 'tenant' }, { table_name: 'energy_sharing_cases', kind: 'tenant' }])
  })

  it('registrerar behörigheten och ger den till handläggarrollerna', async () => {
    const rows = (await db.query<{ role_key: string }>(`SELECT role_key FROM public.role_permissions WHERE permission_key = 'ediel.energy_sharing.manage' ORDER BY 1`)).rows
    expect(rows.map(r => r.role_key)).toEqual(['admin', 'company_admin', 'operations_agent', 'operations_manager', 'super_admin'])
    const profile = async (role: string) => (await db.query<{ p: string[] }>('SELECT public.gridex_staff_role_profile_v1($1) AS p', [role])).rows[0].p
    expect(await profile('operations_agent')).toEqual(['a', 'ediel.energy_sharing.manage'])
    expect(await profile('customer_service_agent')).toEqual(['a'])
  })

  it('går anmälan → granskning → komplettering → granskning → bekräftelse → avslut med revisionslogg', async () => {
    const id = await register(HANDLER_A, A, CUSTOMER_A)
    await transition(HANDLER_A, A, id, 'granskning')
    await expect(transition(HANDLER_A, A, id, 'komplettering')).rejects.toThrow('energy_sharing_note_required')
    await transition(HANDLER_A, A, id, 'komplettering', 'Andelar saknas i anmälan')
    await transition(HANDLER_A, A, id, 'granskning')
    await transition(HANDLER_A, A, id, 'bekraftad')
    const [confirmed] = await as<{ status: string; confirmed_at: string | null; retain_until: string | null }>(HANDLER_A,
      'SELECT status, confirmed_at, retain_until FROM public.energy_sharing_cases WHERE id = $1', [id])
    expect(confirmed).toMatchObject({ status: 'bekraftad', retain_until: null })
    expect(confirmed.confirmed_at).not.toBeNull()
    await transition(HANDLER_A, A, id, 'avslutad')
    const audit = (await db.query<{ action: string; company_id: string; actor_user_id: string }>(
      `SELECT action, company_id, actor_user_id FROM public.audit_logs WHERE entity_id = $1 ORDER BY ctid`, [id])).rows
    expect(audit.map(r => r.action)).toEqual(['energy_sharing.registered', 'energy_sharing.granskning', 'energy_sharing.komplettering',
      'energy_sharing.granskning', 'energy_sharing.bekraftad', 'energy_sharing.avslutad'])
    expect(new Set(audit.map(r => `${r.company_id}/${r.actor_user_id}`))).toEqual(new Set([`${A}/${HANDLER_A}`]))
  })

  it('nekar otillåtna övergångar, t.ex. bekräftelse direkt från anmälan', async () => {
    const id = await register(HANDLER_A, A, null, '735999000000000002')
    await expect(transition(HANDLER_A, A, id, 'bekraftad')).rejects.toThrow('energy_sharing_transition_invalid:anmald->bekraftad')
    await expect(register(HANDLER_A, A, null, '735999000000000002')).rejects.toThrow(/duplicate key|unique/)
  })

  it('isolerar bolag: läsning, skrivning och kund från annat bolag nekas', async () => {
    const idB = await register(HANDLER_B, B, CUSTOMER_B, '735999000000000003')
    const seenByA = await as<{ id: string }>(HANDLER_A, 'SELECT id FROM public.energy_sharing_cases')
    expect(seenByA.map(r => r.id)).not.toContain(idB)
    expect(await as(OUTSIDER, 'SELECT id FROM public.energy_sharing_cases')).toEqual([])
    await expect(transition(HANDLER_A, A, idB, 'granskning')).rejects.toThrow('energy_sharing_case_not_found')
    await expect(transition(HANDLER_A, B, idB, 'granskning')).rejects.toThrow('energy_sharing_forbidden')
    await expect(register(HANDLER_A, A, CUSTOMER_B, '735999000000000004')).rejects.toThrow('energy_sharing_customer_not_in_company')
    await expect(register(OUTSIDER, A, null, '735999000000000005')).rejects.toThrow('energy_sharing_forbidden')
    await expect(as(HANDLER_A, `UPDATE public.energy_sharing_cases SET status = 'bekraftad'`)).rejects.toThrow(/permission denied/)
    await expect(as(HANDLER_A, `SELECT public.gridex_purge_energy_sharing_cases_v1('${A}', '${HANDLER_A}', false)`)).rejects.toThrow(/permission denied/)
  })

  it('registrerar ärendets uttags- och inmatningspunkter med typ, andel och giltighet, bara bolagets egna', async () => {
    const id = await register(HANDLER_A, A, CUSTOMER_A, '735999000000000020')
    await addPoint(HANDLER_A, A, id, INMATNING, 'inmatning', 1)
    await addPoint(HANDLER_A, A, id, UTTAG_1, 'uttag', '0.6')
    await addPoint(HANDLER_A, A, id, UTTAG_2, 'uttag', '0.4', '2027-02-01', '2027-12-31')
    expect(await points(HANDLER_A, id)).toEqual([
      { metering_point_id: INMATNING, point_type: 'inmatning', share: '1.000000', valid_from: '2027-02-01', valid_to: null },
      { metering_point_id: UTTAG_1, point_type: 'uttag', share: '0.600000', valid_from: '2027-02-01', valid_to: null },
      { metering_point_id: UTTAG_2, point_type: 'uttag', share: '0.400000', valid_from: '2027-02-01', valid_to: '2027-12-31' },
    ])
    // Andelarna per punkttyp får inte överstiga hela energin under samma period.
    await expect(addPoint(HANDLER_A, A, id, UTTAG_1, 'uttag', '0.1', '2027-06-01')).rejects.toThrow('energy_sharing_share_total_exceeded')
    // Punkten måste tillhöra bolaget; okänd punkt eller annat bolags punkt nekas.
    await expect(addPoint(HANDLER_A, A, id, POINT_B, 'uttag', '0.1', '2028-01-01')).rejects.toThrow('energy_sharing_point_not_in_company')
    await expect(addPoint(HANDLER_A, A, id, '735999000000009999', 'uttag', '0.1', '2028-01-01')).rejects.toThrow('energy_sharing_point_not_in_company')
    await expect(addPoint(HANDLER_A, A, id, UTTAG_1, 'okand', '0.1', '2028-01-01')).rejects.toThrow('energy_sharing_invalid_command')
    await expect(addPoint(HANDLER_A, A, id, UTTAG_1, 'uttag', '0', '2028-01-01')).rejects.toThrow('energy_sharing_invalid_command')
    await expect(addPoint(HANDLER_A, A, id, UTTAG_1, 'uttag', '0.1', '2028-01-01', '2027-12-31')).rejects.toThrow('energy_sharing_invalid_command')
    // Bolagsisolering och behörighet.
    await expect(addPoint(HANDLER_B, B, id, POINT_B, 'uttag', '0.1')).rejects.toThrow('energy_sharing_case_not_found')
    await expect(addPoint(OUTSIDER, A, id, UTTAG_1, 'uttag', '0.1', '2028-01-01')).rejects.toThrow('energy_sharing_forbidden')
    expect(await as(HANDLER_B, 'SELECT id FROM public.energy_sharing_case_points')).toEqual([])
    expect(await as(OUTSIDER, 'SELECT id FROM public.energy_sharing_case_points')).toEqual([])
    await expect(as(HANDLER_A, `UPDATE public.energy_sharing_case_points SET share = 1`)).rejects.toThrow(/permission denied/)
    const audit = (await db.query<{ action: string; company_id: string }>(
      `SELECT action, company_id FROM public.audit_logs WHERE entity_id = $1 AND action = 'energy_sharing.point_added'`, [id])).rows
    expect(audit).toHaveLength(3)
    expect(new Set(audit.map(r => r.company_id))).toEqual(new Set([A]))
    // Stängt ärende tar inte emot nya punkter.
    await transition(HANDLER_A, A, id, 'granskning')
    await transition(HANDLER_A, A, id, 'avvisad', 'Test')
    await expect(addPoint(HANDLER_A, A, id, UTTAG_1, 'uttag', '0.1', '2028-01-01')).rejects.toThrow('energy_sharing_case_closed')
  })

  it('registret ger underlag (punkter och andelar) för kvartsavdraget på en syntetisk faktura; avdraget är fortsatt spärrat', async () => {
    const id = await register(HANDLER_A, A, CUSTOMER_A, '735999000000000021')
    await addPoint(HANDLER_A, A, id, INMATNING, 'inmatning', 1)
    await addPoint(HANDLER_A, A, id, UTTAG_1, 'uttag', '0.6')
    await addPoint(HANDLER_A, A, id, UTTAG_2, 'uttag', '0.4')
    const registered = await points(HANDLER_A, id)
    // SYNTETISK testfaktura för UTTAG_1, fyra kvartar (kWh). Ingen riktig mätdata.
    const production = [2.0, 1.0, 0.0, 4.0]
    const consumption = [1.0, 1.0, 0.5, 1.5]
    const day = '2027-03-01'
    const active = (row: PointRow) => row.valid_from <= day && (row.valid_to === null || row.valid_to >= day)
    const produced = registered.filter(row => row.point_type === 'inmatning' && active(row))
    const share = Number(registered.find(row => row.metering_point_id === UTTAG_1 && row.point_type === 'uttag' && active(row))!.share)
    const deduction = production.map((kwh, q) => Math.min(consumption[q], kwh * produced.reduce((sum, row) => sum + Number(row.share), 0) * share))
    expect(deduction.map(value => Number(value.toFixed(3)))).toEqual([1.0, 0.6, 0.0, 1.5])
    expect(Number(deduction.reduce((sum, value) => sum + value, 0).toFixed(3))).toBe(3.1)
    // Underlaget finns, men avdrag och DGI förblir spärrade.
    expect(() => assertEdielFutureCapabilityHeld('energy_sharing', '2027-03-01')).toThrow(/ediel_energy_sharing_activation_held/)
  })

  it('gallrar stängda ärenden efter 36 månader per bolag, inte vid legal hold och inte i dry-run', async () => {
    const old = await register(HANDLER_A, A, null, '735999000000000006')
    const held = await register(HANDLER_A, A, null, '735999000000000007')
    const otherCompany = await register(HANDLER_B, B, null, '735999000000000008')
    for (const [id, company, uid] of [[old, A, HANDLER_A], [held, A, HANDLER_A], [otherCompany, B, HANDLER_B]]) {
      await transition(uid, company, id, 'granskning')
      await transition(uid, company, id, 'avvisad', 'Ofullständig anmälan')
    }
    await db.query(`UPDATE public.energy_sharing_cases SET retain_until = now() - interval '1 day' WHERE id = ANY($1)`, [[old, held, otherCompany]])
    await db.query('UPDATE public.energy_sharing_cases SET legal_hold = true WHERE id = $1', [held])
    const purge = async (dryRun: boolean) => (await db.query<{ r: { due: number; deleted: number } }>(
      'SELECT public.gridex_purge_energy_sharing_cases_v1($1, $2, $3) AS r', [A, HANDLER_A, dryRun])).rows[0].r
    expect(await purge(true)).toMatchObject({ due: 1, deleted: 0 })
    expect(await purge(false)).toMatchObject({ due: 1, deleted: 1 })
    const left = (await db.query<{ id: string }>('SELECT id FROM public.energy_sharing_cases WHERE id = ANY($1)', [[old, held, otherCompany]])).rows.map(r => r.id)
    expect(left.sort()).toEqual([held, otherCompany].sort())
    const audit = (await db.query<{ action: string }>(`SELECT action FROM public.audit_logs WHERE entity_id = $1 ORDER BY ctid DESC LIMIT 1`, [old])).rows
    expect(audit[0].action).toBe('energy_sharing.purged')
  })
})
