import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

const names = ['ediel_register_recipient_lookup_v1','ediel_registry_recipient_lookup_projection_v1',
  'ediel_registry_recipient_preview_v1','ediel_verify_imported_grid_owners_v1']
const single = 'ediel_registry_recipient_row_v1'
let db: PGlite
type Fn = { name:string; config:string[]; definer:boolean; body:string; roles:string[] }
const functions = async (wanted = names) => (await db.query<Fn>(`
  SELECT p.proname AS name, p.proconfig AS config, p.prosecdef AS definer, p.prosrc AS body,
    ARRAY(SELECT r.rolname::text FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')
      AND has_function_privilege(r.oid,p.oid,'execute') ORDER BY 1) AS roles
  FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=ANY($1) ORDER BY 1`,[wanted])).rows
let before: Fn[]
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  before = await functions()
  if (!(await functions(['ediel_registry_recipient_receipt_v1'])).length) await applyForwardMigration(db,'20270120679800_registry_recipient_receipt')
  if (!(await functions([single])).length) await applyForwardMigration(db,'20270120679801_registry_recipient_row')
  await applyForwardMigration(db,'20270120679802_recipient_call_timeout')
},300000)
afterAll(async () => { await db?.close() })

it('adds a 60 second limit to exactly the four slow calls and changes nothing else', async () => {
  const after = await functions()
  expect(after.map(row => row.name)).toEqual(names)
  for (const [index,row] of after.entries()) {
    const old = before[index].config.filter(value => !value.startsWith('statement_timeout='))
    expect([...row.config].sort(),row.name).toEqual([...old,'statement_timeout=60s'].sort())
    expect({ ...row,config:null },row.name).toEqual({ ...before[index],config:null })
    expect(row.roles,row.name).toEqual(['service_role'])
  }
})

it('installs the single read against the real schema for the server only', async () => {
  const [row] = await functions([single])
  expect([...row.config].sort()).toEqual(['TimeZone=UTC','lock_timeout=2s','search_path=pg_catalog','statement_timeout=60s'])
  expect(row).toMatchObject({ definer:true,roles:['service_role'] })
  await expect(db.query(`SELECT public.${single}(gen_random_uuid(),gen_random_uuid(),'70101')`)).rejects.toThrow()
})
