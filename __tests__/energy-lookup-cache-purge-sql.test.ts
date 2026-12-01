// API-94: expired energy lookup cache rows are purged in bounded batches.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20261201180600_energy_lookup_cache_expired_purge.sql', 'utf8')
let db: PGlite
const purge = async (limit: number) => (await db.query<{ deleted: number }>(
  'SELECT public.gridex_purge_expired_energy_lookup_cache_v1($1) AS deleted', [limit])).rows[0].deleted
const keys = async () => (await db.query<{ lookup_key: string }>('SELECT lookup_key FROM public.platform_energy_lookup_cache ORDER BY lookup_key')).rows.map(row => row.lookup_key)

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE public.platform_energy_lookup_cache (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lookup_key text NOT NULL UNIQUE,
      result jsonb NOT NULL DEFAULT '{}', expires_at timestamptz)`)
  await db.exec(migration)
})
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`DELETE FROM public.platform_energy_lookup_cache;
    INSERT INTO public.platform_energy_lookup_cache (lookup_key, expires_at) VALUES
      ('expired-old', now() - interval '90 days'), ('expired-mid', now() - interval '2 days'), ('expired-new', now() - interval '1 minute'),
      ('live', now() + interval '10 minutes'), ('no-expiry', NULL)`)
})

describe('energy lookup cache purge', () => {
  it('deletes the oldest expired rows up to the batch limit and keeps live and non-expiring rows', async () => {
    expect(await purge(2)).toBe(2)
    expect(await keys()).toEqual(['expired-new', 'live', 'no-expiry'])
    expect(await purge(100)).toBe(1)
    expect(await purge(100)).toBe(0)
    expect(await keys()).toEqual(['live', 'no-expiry'])
  })

  it('rejects unbounded batches and is executable only by service_role', async () => {
    await expect(purge(0)).rejects.toThrow('energy_lookup_cache_purge_limit_invalid')
    await expect(purge(5001)).rejects.toThrow('energy_lookup_cache_purge_limit_invalid')
    const { rows } = await db.query<{ role: string; allowed: boolean }>(`SELECT r AS role,
      has_function_privilege(r, 'public.gridex_purge_expired_energy_lookup_cache_v1(integer)', 'EXECUTE') AS allowed
      FROM unnest(ARRAY['service_role', 'anon', 'authenticated']) r`)
    expect(rows).toEqual([{ role: 'service_role', allowed: true }, { role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }])
  })
})
