// masterplan: none (PR #1039 port: canonical schema lacks ediel_test_run_locks, ediel_agt_readiness, ediel_unlinked_test_messages)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261202061200_ediel_operations_tables_replay_completeness.sql', 'utf8')
const tables = ['ediel_agt_readiness', 'ediel_test_run_locks', 'ediel_unlinked_test_messages']
function block(start: string, end: string): string {
  const a = schema.indexOf(start)
  if (a < 0) throw new Error(`missing ${start}`)
  return schema.slice(a, schema.indexOf(end, a) + end.length)
}
const A = '00000000-0000-4000-8000-000000000001'
const B = '00000000-0000-4000-8000-000000000002'
let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  // Canonical prerequisites copied from supabase/schema.sql; the three tables are absent there.
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;
    ${block('CREATE TYPE public.ediel_environment_type AS ENUM (', ');')}
    CREATE TABLE public.companies(id uuid PRIMARY KEY);
    ${block('CREATE TABLE public.platform_table_classification (', '\n);')}
    ${block('CREATE FUNCTION public.gridex_guard_history_truncate_v1()', '$$;')}
    ALTER TABLE public.platform_table_classification ADD CONSTRAINT platform_table_classification_pkey PRIMARY KEY (table_name);
    REVOKE ALL ON FUNCTION public.gridex_guard_history_truncate_v1() FROM PUBLIC;
    INSERT INTO public.companies VALUES ('${A}'), ('${B}');`)
})
afterEach(async () => { await db.close() })

const present = async () => (await db.query<{ t: string; present: boolean }>(
  `SELECT t, to_regclass('public.' || t) IS NOT NULL AS present FROM unnest($1::text[]) t ORDER BY t`, [tables])).rows

describe('ediel operations tables reconstruction', () => {
  it('the canonical schema alone lacks the three tables', async () => {
    expect((await present()).every((r) => !r.present)).toBe(true)
  })

  it('creates the tables closed to client roles, with RLS, a service-role policy and tenant FKs where attributed', async () => {
    await db.exec(forward)
    expect((await present()).every((r) => r.present)).toBe(true)
    for (const t of tables) {
      const row = (await db.query<{ rls: boolean; anon: boolean; auth: boolean; pol: number; fk: number }>(`SELECT c.relrowsecurity rls,
        has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE') anon,
        has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE') auth,
        (SELECT count(*)::int FROM pg_policies p WHERE p.tablename=$1 AND p.policyname=$1 || '_service_role_all') pol,
        (SELECT count(*)::int FROM pg_constraint k WHERE k.conrelid=c.oid AND k.contype='f' AND k.confrelid='public.companies'::regclass) fk
        FROM pg_class c WHERE c.oid=('public.' || $1)::regclass`, [t])).rows[0]
      // Unlinked test messages are not yet attributed to a company (nullable company_id, as in the original design).
      expect(row, t).toEqual({ rls: true, anon: false, auth: false, pol: 1, fk: t === 'ediel_unlinked_test_messages' ? 0 : 1 })
    }
  })

  it('rejects rows for a company that does not exist', async () => {
    await db.exec(forward)
    await expect(db.exec(`INSERT INTO public.ediel_test_run_locks(company_id, actor_role, message_family, environment_type, expires_at)
      VALUES ('00000000-0000-4000-8000-0000000000ff', 'supplier', 'UTILTS', 'agt_test', now() + interval '1 hour')`)).rejects.toThrow(/foreign key/)
  })

  it('is idempotent and preserves rows on re-application', async () => {
    await db.exec(forward)
    await db.exec(`INSERT INTO public.ediel_test_run_locks(company_id, actor_role, message_family, environment_type, expires_at)
      VALUES ('${A}', 'supplier', 'UTILTS', 'agt_test', now() + interval '1 hour')`)
    await db.exec(forward)
    expect((await db.query<{ n: number }>('SELECT count(*)::int n FROM public.ediel_test_run_locks')).rows[0].n).toBe(1)
  })
})
