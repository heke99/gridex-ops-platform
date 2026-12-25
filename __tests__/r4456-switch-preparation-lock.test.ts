import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { canonicalSchema, functionDdl, tableDdl } from './helpers/canonicalPgliteSchema'

// The actual lock RPCs, PK and service role grants. Simulate a lost response by
// keeping a committed acquisition without attempting its release.
it('24.2d, endast innehavaren får släppa låset och ett avbrott kan återhämtas efter timeout', async () => {
  const db = new PGlite()
  try {
    const rights = canonicalSchema.match(/^(?:REVOKE|GRANT) ALL ON FUNCTION public\.gridex_(?:acquire|release)_automation_lock\(.*;$/gm)
    expect(rights).toHaveLength(4)
    await db.exec([
      'CREATE ROLE service_role;',
      tableDdl('public.automation_locks'),
      functionDdl('public.gridex_acquire_automation_lock'),
      functionDdl('public.gridex_release_automation_lock'),
      ...rights!, 'SET ROLE service_role;',
    ].join('\n'))
    const company = '00000000-0000-4000-8000-000000000001'
    const key = `supplier-switch:${company}:00000000-0000-4000-8000-000000000002`
    const first = '00000000-0000-4000-8000-000000000003'
    const second = '00000000-0000-4000-8000-000000000004'
    const result = async (stmt: string, values: unknown[]) =>
      (await db.query<{ ok: boolean }>(stmt, values)).rows[0].ok
    const acquire = (token: string) => result('select public.gridex_acquire_automation_lock($1,$2,$3,300) ok', [key, token, company])
    const release = (token: string) => result('select public.gridex_release_automation_lock($1,$2) ok', [key, token])

    expect(await acquire(first)).toBe(true)
    expect(await acquire(second)).toBe(false)
    expect(await release(second)).toBe(false)
    expect(await acquire(second)).toBe(false)
    await db.exec('RESET ROLE')
    expect(await result('select expires_at - locked_at = interval \'300 seconds\' ok from public.automation_locks where lock_key=$1 and company_id=$2', [key, company])).toBe(true)
    await db.query("update public.automation_locks set expires_at=now()-interval '1 second' where lock_key=$1", [key])
    await db.exec('SET ROLE service_role')
    expect(await acquire(second)).toBe(true)
    expect(await release(first)).toBe(false)
    expect(await acquire(first)).toBe(false)
    expect(await release(second)).toBe(true)
    expect(await acquire(first)).toBe(true)
    expect(await release(first)).toBe(true)
  } finally {
    await db.close()
  }
}, 60_000)
