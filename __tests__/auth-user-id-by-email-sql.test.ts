// Security audit 2026-12-02 (previously owned by #1035/#1043): the invitation and
// password reset lookups must find an existing auth user regardless of how many
// users exist. Runs the real migration in PGlite against a minimal auth.users
// with the columns the function reads; everything rolls back with the instance.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const migration = fs.readFileSync(path.resolve(import.meta.dirname,
  '../supabase/migrations/20261203070000_auth_user_id_by_email_lookup.sql'), 'utf8')
let db: PGlite

async function lookup(email: string | null, role = 'service_role') {
  await db.exec(`set role ${role}`)
  try {
    const result = await db.query<{ id: string | null }>('select public.gridex_find_auth_user_id_by_email_v1($1) as id', [email])
    return result.rows[0].id
  } finally {
    await db.exec('reset role')
  }
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email varchar(255), is_sso_user boolean not null default false,
      created_at timestamptz, deleted_at timestamptz);
    grant usage on schema public to anon, authenticated, service_role;
  `)
  await db.exec(migration)
}, 30_000)
afterEach(async () => { await db.close() })

describe('gridex_find_auth_user_id_by_email_v1', () => {
  it('finds a user beyond the first 20 000 auth users', async () => {
    await db.exec(`insert into auth.users(id, email, created_at)
      select md5('u' || n)::uuid, 'user' || n || '@example.invalid', timestamptz '2026-01-01' + n * interval '1 second'
      from generate_series(1, 25000) n`)
    expect(await lookup('user24999@example.invalid')).toBe(
      (await db.query<{ id: string }>("select md5('u24999')::uuid::text as id")).rows[0].id)
  }, 60_000)

  it('matches case-insensitively and ignores surrounding whitespace', async () => {
    await db.exec(`insert into auth.users(id, email, created_at) values
      ('00000000-0000-4000-8000-000000000001', 'anna@example.invalid', now()),
      ('00000000-0000-4000-8000-000000000002', 'Legacy.Mixed@Example.invalid', now())`)
    expect(await lookup('  ANNA@example.INVALID ')).toBe('00000000-0000-4000-8000-000000000001')
    expect(await lookup('legacy.mixed@example.invalid')).toBe('00000000-0000-4000-8000-000000000002')
  })

  it('prefers the non-SSO identity when an SSO identity shares the address', async () => {
    await db.exec(`insert into auth.users(id, email, is_sso_user, created_at) values
      ('00000000-0000-4000-8000-000000000003', 'shared@example.invalid', true, '2025-01-01'),
      ('00000000-0000-4000-8000-000000000004', 'shared@example.invalid', false, '2026-01-01')`)
    expect(await lookup('shared@example.invalid')).toBe('00000000-0000-4000-8000-000000000004')
  })

  it('answers null for unknown, empty and null addresses and never matches by pattern', async () => {
    await db.exec(`insert into auth.users(id, email, created_at) values ('00000000-0000-4000-8000-000000000005', 'anna_berg@example.invalid', now())`)
    expect(await lookup('nobody@example.invalid')).toBeNull()
    expect(await lookup('anna%@example.invalid')).toBeNull()
    expect(await lookup('anna_berg@example.invali_')).toBeNull()
    expect(await lookup('   ')).toBeNull()
    expect(await lookup(null)).toBeNull()
  })

  it.each(['anon', 'authenticated'])('is not executable by %s', async role => {
    await expect(lookup('anna@example.invalid', role)).rejects.toThrow(/permission denied/)
  })

  it('is security definer with an empty search_path', async () => {
    const { rows } = await db.query<{ secdef: boolean; config: string[] | null }>(`select prosecdef as secdef, proconfig as config
      from pg_proc where proname = 'gridex_find_auth_user_id_by_email_v1'`)
    expect(rows).toEqual([{ secdef: true, config: ['search_path=""'] }])
  })
})
