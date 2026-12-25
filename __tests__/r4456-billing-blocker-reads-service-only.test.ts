// r4456: 24.3
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20270120651001_billing_blocker_reads_service_only.sql', 'utf8')
const reads = ['public.gridex_read_billing_ediel_blocker_sources_v1(uuid,uuid,uuid[])',
  'public.gridex_list_portal_billing_review_months_v1(uuid,uuid[],integer,integer)']

it.each(['open to PUBLIC', 'already closed'])('only the server may call the two billing reads when they were %s', async state => {
  const db = new PGlite()
  try {
    await db.exec('create role anon; create role authenticated; create role service_role')
    for (const name of reads) await db.exec(`create function ${name} returns integer language sql security definer as 'select 1';
      revoke all on function ${name} from public; grant execute on function ${name} to service_role`)
    const access = async () => (await db.query(`select f, proacl::text acl, has_function_privilege('anon', f, 'execute') anon,
      has_function_privilege('authenticated', f, 'execute') signed_in, has_function_privilege('service_role', f, 'execute') server
      from unnest($1::text[]) f join pg_proc on oid = f::regprocedure`, [reads])).rows as { acl: string; anon: boolean }[]
    const closed = await access()
    if (state === 'open to PUBLIC') {
      for (const name of reads) await db.exec(`grant execute on function ${name} to public`)
      expect((await access()).map(row => row.anon)).toEqual([true, true])
    }
    await db.exec(migration)
    expect(await access())).toMatchObject(reads.map(f => ({ f, anon: false, signed_in: false, server: true })))
    // Where the grants already were right not even the stored access list changes.
    if (state === 'already closed') expect(await access()).toEqual(closed)
  } finally { await db.close() }
})
