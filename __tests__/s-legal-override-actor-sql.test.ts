// Bolagets egen lagtext publiceras och arkiveras bara av plattformens administratör, även i databasen.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createDatabaseBefore } from './helpers/signingChainDatabase'

let db: Awaited<ReturnType<typeof createDatabaseBefore>>
const MIGRATION = '20270120679707_legal_override_actor_check.sql'
const company = randomUUID(), other = randomUUID(), admin = randomUUID(), staff = randomUUID()
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role=replica')
  try { await db.query(sql, args) } finally { await db.exec('set session_replication_role=origin') }
}
let version = 0
async function draft() {
  const id = randomUUID()
  await db.query(`insert into tenant_legal_overrides(id,company_id,module_key,legal_mode,version_number,version_label,title,body,content_sha256,status)
    values($1,$2,'terms','replacement',$3::int,$3::text,'Villkor','Text '||$3::text,$4,'draft')`, [id, company, ++version, (randomUUID() + randomUUID()).replaceAll('-', '')])
  return id
}
const status = async (id: string) => (await db.query<{ status: string }>('select status from tenant_legal_overrides where id=$1', [id])).rows[0].status
const publish = (id: string, actor: string | null, owner = company) => db.query('select gridex_publish_tenant_legal_override($1,$2,$3)', [owner, id, actor])
const archive = (id: string, actor: string | null, owner = company) => db.query('select gridex_archive_draft_tenant_legal_override_v2($1,$2,$3)', [owner, id, actor])

beforeAll(async () => {
  db = await createDatabaseBefore(MIGRATION)
  for (const id of [company, other]) await seed(`insert into companies(id,name,status,is_active) values($1,'Prov','active',true)`, [id])
  await seed(`insert into legal_templates(module_key,name,status) values('terms','terms','active') on conflict (module_key) do nothing`)
  for (const id of [admin, staff]) {
    await seed('insert into auth.users(id) values($1)', [id])
    await seed(`insert into user_profiles(id,user_status) values($1,'active')`, [id])
  }
  await seed(`insert into admin_users(user_id,role) values($1,'platform_admin')`, [admin])
}, 180000)
afterAll(async () => { await db?.close() })

it('före ändringen publicerar databasen åt vem som helst som når tjänstekontot', async () => {
  const id = await draft()
  await publish(id, staff)
  expect(await status(id)).toBe('published')
  await db.exec(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))
})
it.each([['en annan person', staff], ['ingen person', null]])('nekar %s', async (_, actor) => {
  const id = await draft()
  await expect(publish(id, actor)).rejects.toThrow('tenant_legal_actor_forbidden')
  await expect(archive(id, actor)).rejects.toThrow('tenant_legal_actor_forbidden')
  expect(await status(id)).toBe('draft')
})
it('plattformens administratör kan publicera och arkivera, men inte i fel bolag', async () => {
  const [first, second] = [await draft(), await draft()]
  await expect(publish(first, admin, other)).rejects.toThrow('tenant_legal_override_not_publishable')
  await expect(archive(second, admin, other)).rejects.toThrow()
  await publish(first, admin)
  await archive(second, admin)
  expect([await status(first), await status(second)]).toEqual(['published', 'archived'])
  await expect(archive(first, admin)).rejects.toThrow('published_tenant_legal_override_is_immutable')
})
it('den gamla arkiveringen nås inte längre av tjänstekontot, bara den nya', async () => {
  const { rows } = await db.query(`select p.proname, has_function_privilege('service_role',p.oid,'execute') service, has_function_privilege('authenticated',p.oid,'execute') staff
    from pg_proc p where p.proname like 'gridex_archive_draft_tenant_legal_override%' order by 1`)
  expect(rows).toEqual([{ proname: 'gridex_archive_draft_tenant_legal_override', service: false, staff: false },
    { proname: 'gridex_archive_draft_tenant_legal_override_v2', service: true, staff: false }])
})
