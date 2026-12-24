// r4456: NY.58
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { Publication } from '@/app/admin/ediel/ombud/publication'
import { applyForwardMigration } from './helpers/forwardMigration'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { createNewBusinessDatabase, CLIENT_A as A, CLIENT_B as B, GRIDEX, REGISTRAR, OUTSIDER, refusal } from './helpers/newBusinessGateDatabase'

const rpc = vi.hoisted(()=>vi.fn())
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
vi.mock('@/app/admin/ediel/ombud/actions',()=>({savePublicationAction:vi.fn()}))

let db: PGlite
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec(addProductionConstraints(false))
  await db.exec('SET check_function_bodies=on')
  await applyForwardMigration(db,'20270110006000_publication_deadline.sql')
  await applyForwardMigration(db,'20270110162000_publication_correction.sql')
},180000)
afterAll(async () => { await db?.close() })

it('visar den sparade dagen i bolagets rättningsformulär',async()=>{
  rpc.mockResolvedValueOnce({data:{publishedOn:'2026-03-01',deadline:'2026-05-30',daysLeft:14}})
  const html = renderToStaticMarkup(await Publication({company:A}))
  expect(html).toContain('Rätta publiceringsdag')
  expect(html).toContain('value="2026-03-01"')
  expect(html).toContain('value="'+A+'"')
})
it('loggar båda dagarna, räknar om bevakningen och lämnar andra bolag orörda',async()=>{
  await db.exec('BEGIN')
  try {
    const save = (company:string, elapsed:number, actor=REGISTRAR) => db.query(
      "select gridex_admin_set_agent_publication_v1($1,(now() at time zone 'Europe/Stockholm')::date - $2::integer,$3)", [company,elapsed,actor])
    const read = async (company:string) => (await db.query<{overview:{publishedOn:string}}>(
      'select gridex_agent_publication_v1($1) as overview',[company])).rows[0].overview
    const logs = async () => (await db.query(`select actor_user_id,metadata from audit_logs
      where company_id=$1 and action='ediel_agent_publication_saved'`,[A])).rows
    await db.exec('SET LOCAL ROLE service_role')
    for (const id of [A,B,GRIDEX]) await save(id,75)
    const [before,b,g] = [await read(A),await read(B),await read(GRIDEX)]
    expect(before).toMatchObject({daysLeft:15,taskOpen:false})
    expect((await refusal(db,()=>save(A,76,OUTSIDER)))?.code).toBe('42501')
    expect((await refusal(db,()=>save(A,-1)))?.message).toContain('agent_publication_invalid')
    await save(A,76)
    await save(A,76)
    const after=await read(A)
    expect(after).toMatchObject({daysLeft:14,taskOpen:true})
    expect(await read(B)).toEqual(b)
    expect(await read(GRIDEX)).toEqual(g)
    await db.exec('RESET ROLE')
    expect(await logs()).toHaveLength(2)
    expect(await logs()).toContainEqual({actor_user_id:REGISTRAR,metadata:expect.objectContaining({
      previousPublishedOn:before.publishedOn,publishedOn:after.publishedOn,
    })})
  } finally { await db.exec('ROLLBACK') }
})
