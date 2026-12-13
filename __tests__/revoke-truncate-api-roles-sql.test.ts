// Hardening: anon and authenticated lose TRUNCATE (which bypasses RLS) on every
// application table, keep their other grants (RLS-governed reads still work),
// service_role keeps TRUNCATE, tables created later by postgres in public no
// longer grant TRUNCATE to the API roles, and the migration is idempotent.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const migration = readFileSync(resolve('supabase/migrations/20261214100000_revoke_truncate_from_api_roles.sql'), 'utf8')
const company = '11111111-1111-4111-8111-111111111111'
const tables = ['public.company_memberships', 'public.customers', 'app_private.audit_trail'] as const

let db: PGlite

async function as(role: string, sql: string) {
  await db.exec('BEGIN')
  try {
    await db.exec(`SET LOCAL ROLE ${role}; SET LOCAL app.company = '${company}';`)
    return await db.query(sql)
  } finally {
    await db.exec('ROLLBACK')
  }
}
const denied = (role: string, sql: string) => expect(as(role, sql)).rejects.toThrow(/permission denied/)
const can = async (role: string, table: string, privilege: string) =>
  (await db.query<{ ok: boolean }>(`SELECT has_table_privilege($1, $2, $3) AS ok`, [role, table, privilege])).rows[0].ok

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA app_private;
    GRANT USAGE ON SCHEMA public, app_private TO anon, authenticated, service_role;
    -- Supabase default: postgres-created tables in public grant ALL to the API roles.
    ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  `)
  for (const t of tables) {
    await db.exec(`
      CREATE TABLE ${t} (id serial PRIMARY KEY, company_id uuid NOT NULL);
      ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY own_company ON ${t} FOR ALL TO anon, authenticated USING (company_id = current_setting('app.company')::uuid);
      GRANT ALL ON ${t} TO anon, authenticated, service_role;
      INSERT INTO ${t} (company_id) VALUES ('${company}');
    `)
  }
})

afterAll(async () => { await db?.close() })

describe('before the migration (production-like grants)', () => {
  it('authenticated can truncate a table despite RLS', async () => {
    await expect(as('authenticated', 'TRUNCATE public.customers CASCADE')).resolves.toBeDefined()
  })
})

describe('after the migration', () => {
  beforeAll(async () => {
    await db.exec(migration)
    await db.exec(migration) // idempotent
  })

  it.each(tables)('anon and authenticated can no longer truncate %s', async (t) => {
    for (const role of ['anon', 'authenticated']) {
      await denied(role, `TRUNCATE ${t}`)
      expect(await can(role, t, 'TRUNCATE')).toBe(false)
    }
  })

  it.each(tables)('other grants and RLS-governed reads on %s are unchanged', async (t) => {
    expect((await as('authenticated', `SELECT * FROM ${t}`)).rows).toHaveLength(1)
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REFERENCES', 'TRIGGER']) {
      expect(await can('authenticated', t, privilege), `${t} ${privilege}`).toBe(true)
    }
  })

  it.each(tables)('service_role keeps TRUNCATE on %s', async (t) => {
    expect(await can('service_role', t, 'TRUNCATE')).toBe(true)
  })

  it('tables created later by postgres in public do not grant TRUNCATE to the API roles', async () => {
    await db.exec('CREATE TABLE public.created_after (id int)')
    expect(await can('authenticated', 'public.created_after', 'TRUNCATE')).toBe(false)
    expect(await can('anon', 'public.created_after', 'TRUNCATE')).toBe(false)
    expect(await can('authenticated', 'public.created_after', 'SELECT')).toBe(true)
    expect(await can('service_role', 'public.created_after', 'TRUNCATE')).toBe(true)
  })
})
