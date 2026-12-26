// r4456: 24.3, 25.6, 6.3
import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'

// Börja med samling 14. Den vanliga databasbilden innehåller redan de nya läsarna.
const previous = '5eb5f351fe3a99c12bbac5830f68965cbb6619eb'
const last = '20270120650001_company_scope_in_service_functions.sql'
const files = readdirSync('supabase/migrations').filter(file =>
  file.endsWith('.sql') && file >= '20270120641001_' && file < '20270120679002_').sort()

it('installerar E66-läsarna före koden och kan vänta med tjänstens bolagsprövning till sist', async () => {
  const db = await createFullCanonicalDatabase(previous)
  const apply = (file: string) => db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
  const billing = async () => (await db.query(`select pg_get_functiondef(
    'public.gridex_begin_monthly_billing_run_v1(uuid,text,uuid,uuid,uuid)'::regprocedure) as body`)).rows
  const readers = async () => (await db.query(`select pg_get_functiondef(oid) as body, proacl::text as acl from pg_proc
    where oid in ('public.gridex_read_outbound_acks_for_source_v2(uuid,text,uuid,text)'::regprocedure,
                  'public.gridex_read_outbound_acks_for_series_v1(uuid,text,uuid,text,text[])'::regprocedure)
    and has_function_privilege('service_role',oid,'execute') and not has_function_privilege('authenticated',oid,'execute')
    and not has_function_privilege('anon',oid,'execute') order by proname`)).rows
  try {
    await prepareServiceRole(db)
    const original = await billing()
    for (const file of files) if (file !== last) await apply(file)
    expect(await billing()).toEqual(original)
    const ready = await readers()
    expect(ready).toHaveLength(2)
    for (const call of ['source_v2($1,$2,$3,$4)', 'series_v1($1,$2,$3,$4,array[\'PROV\'])']) {
      await expect(db.transaction(async tx => {
        await tx.exec('set local role service_role')
        await tx.query(`select public.gridex_read_outbound_acks_for_${call}`,
          ['00000000-0000-4000-8000-000000000001', 'APERAK', '00000000-0000-4000-8000-000000000002', 'prepare'])
      })).rejects.toMatchObject({ code: '42501', message: 'ediel_ack_replay_actor_not_authorized' })
    }
    await apply(last)
    expect(await billing()).not.toEqual(original)
    expect(await readers()).toEqual(ready)
  } finally { await db.close() }
}, 240_000)
