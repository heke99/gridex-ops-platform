import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { ElectricityChangesPreview } from '@/app/admin/ediel/actors/review/ElectricityChangesPreview'

const mocks = vi.hoisted(() => ({ states:[] as unknown[] }))
vi.mock('@/app/admin/ediel/actors/review/previewChangesAction', () => ({ previewChangesAction:vi.fn() }))
vi.mock('@/app/admin/ediel/actors/review/confirmChangesAction', () => ({ confirmChangesAction:vi.fn() }))
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useActionState:() => mocks.states.shift(),
}))

const names = ['ediel_commit_registry_changes_v1','ediel_confirm_registry_changes_v1','ediel_preview_registry_changes_v1']
let db: PGlite
type Fn = { name:string; config:string[]; definer:boolean; body:string; roles:string[] }
const functions = async () => (await db.query<Fn>(`
  SELECT p.proname AS name, p.proconfig AS config, p.prosecdef AS definer, p.prosrc AS body,
    ARRAY(SELECT r.rolname::text FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')
      AND has_function_privilege(r.oid,p.oid,'execute') ORDER BY 1) AS roles
  FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname=ANY($1) ORDER BY 1`,[names])).rows
let before: Fn[]
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  before = await functions()
  await applyForwardMigration(db,'20270120679277_registry_change_timeout')
},300000)
afterAll(async () => { await db?.close() })

it('stores a 60 second limit on exactly the three full-register calls and keeps every other property', async () => {
  const after = await functions()
  expect(after.map(row => row.name)).toEqual(names)
  for (const [index,row] of after.entries()) {
    expect([...row.config].sort(),row.name).toEqual(['TimeZone=UTC','search_path=pg_catalog','statement_timeout=60s'])
    expect(row.definer,row.name).toBe(true)
    expect(row.roles,row.name).toEqual(['service_role'])
    expect(row.body,row.name).toBe(before[index].body)
    expect(row.body,row.name).toContain('p_actor_user_id,p_preview_id,p_recomputed_plan,p_records')
  }
  // The role and session defaults are unchanged.
  expect((await db.query('SHOW statement_timeout')).rows).toEqual([{ statement_timeout:'0' }])
  expect((await db.query(`SELECT FROM pg_db_role_setting s WHERE s.setconfig::text ~ 'statement_timeout'`)).rows).toEqual([])
})

it('gives the review page room for three such calls and adds no shorter client limit', () => {
  const page = readFileSync('app/admin/ediel/actors/review/page.tsx','utf8')
  const limit = Number(/^export const maxDuration = (\d+)$/m.exec(page)?.[1])
  expect(limit).toBeGreaterThan(3 * 60)
  expect(limit).toBeLessThanOrEqual(300)
  for (const file of ['lib/supabase/service.ts','lib/supabase/scopedServiceFetch.ts',
    'lib/actor-registry/previewElectricityChanges.ts','lib/actor-registry/confirmElectricityChanges.ts']) {
    expect(readFileSync(file,'utf8'),file).not.toMatch(/abortSignal|AbortSignal|setTimeout|requestDeadline/)
  }
})

const id = '00000000-0000-4000-8000-000000000001', sha = 'a'.repeat(64)
const render = () => renderToStaticMarkup(createElement(ElectricityChangesPreview,{ previewId:id,sourceSha256:sha }))
it('tells the user to wait and disables the button while comparing', () => {
  mocks.states = [[null,vi.fn(),true]]
  const html = render()
  expect(html).toContain('upp till en minut')
  expect(html).toContain('Extra klick på knappen gör ingen skada')
  expect(html).toMatch(/<button type="submit" disabled=""[^>]*>Jämför med registret, vänta…/)
})
it('tells the user to wait and disables the button while saving', () => {
  const approval = { reference:'b'.repeat(64),legacy:[],previous:[],hasPrevious:false }
  const state = { requestedId:id,result:{ previewId:id,sourceSha256:sha,effects:[],approval } }
  mocks.states = [[state,vi.fn(),false],[null,vi.fn(),true]]
  const html = render()
  expect(html).toContain('Beslutet sparas och registret uppdateras')
  expect(html).toContain('Extra klick på knappen gör ingen skada')
  expect(html).toMatch(/<button type="submit" disabled=""[^>]*>Sparar beslutet, vänta…/)
})
