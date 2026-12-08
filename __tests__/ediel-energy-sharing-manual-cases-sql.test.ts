// finding: V2-ED-DDQ (manuell del). Kör migreringen i PGlite mot ett minimalt underlag
// och bevisar livscykel, bolagsisolering (RLS), behörighet, revisionslogg och gallring.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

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

const fixture = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
CREATE TABLE public.companies (id uuid PRIMARY KEY);
CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL);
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
-- OUTSIDER är medlem i bolag A men saknar behörigheten.
INSERT INTO public.test_members VALUES ('${HANDLER_A}', '${A}'), ('${HANDLER_B}', '${B}'), ('${OUTSIDER}', '${A}');
INSERT INTO public.test_grants VALUES ('${HANDLER_A}', '${A}', 'ediel.energy_sharing.manage'), ('${HANDLER_B}', '${B}', 'ediel.energy_sharing.manage');
`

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

describe('V2-ED-DDQ energidelningsregister i databasen', () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(fixture)
    await db.exec(migration)
    await db.exec(profileMigration)
  }, 30_000)
  afterAll(async () => { await db.close() })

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
