import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const company = '00000000-0000-4000-8000-000000000311'
const other = '00000000-0000-4000-8000-000000000312'
const supplier = 'supplier'
const service = 'energy_service_company'
const register = (companyId: string | null, role: string, key: string, mirror: string | null = role,
  sub = '', actorKey = key, environment = 'production', active = true) => db.query<{ id: string }>(`
  insert into ediel_actor_settings(company_id, environment, actor_name, actor_role, role,
    actor_ediel_id, ediel_id, receiver_subaddress, is_active)
  values($1, $2, 'Exempel', $3, $4, $5, $6, $7, $8) returning id`,
[companyId, environment, role, mirror, actorKey, key, sub, active])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await loadRetentionCatalogs(db)
  for (const id of [company, other]) await db.query(
    "insert into companies(id,name,status,is_active) values ($1,'Exempel', 'active',true)", [id])
  await register(company, supplier, '51691')
  const rows = () => db.query('select * from ediel_actor_settings order by id').then(result => result.rows)
  const before = await rows()
  await applyForwardMigration(db, '20270120679194_production_actor_profiles_by_role')
  expect(await rows()).toEqual(before)
}, 150_000)
afterAll(async () => db?.close())

it('behåller leverantören och två separata sändspärrar för samma Ediel-id', async () => {
  await register(company, service, '51691')
  const profiles = await db.query(`select actor_role from ediel_actor_settings
    where company_id=$1 and environment='production' and ediel_id='51691'
    and production_send_lock_enabled and not first_production_send_approved order by actor_role`, [company])
  expect(profiles.rows).toEqual([{ actor_role: service }, { actor_role: supplier }])
  const result = await db.query('select gridex_resolve_ediel_route_for_process($1) as answer', [company])
  expect(result.rows).toEqual([{ answer: { status: 'blocked', blockers: ['production_profile_identity_ambiguous'] } }])
  const effects = await db.query('select (select count(*) from ediel_outbox)::int as sent, (select count(*) from platform_market_actors)::int as actors')
  expect(effects.rows).toEqual([{ sent: 0, actors: 0 }])
})

it('nekar annat bolag, global profil, dubblerad roll och tvetydiga äldre profiler', async () => {
  await register(company, supplier, 'R51692', null)
  for (const [owner, role, mirror, key] of [
    [other, service, service, 'R51692'], [null, service, service, 'R51692'],
    [company, service, supplier, 'R51692'],
  ] as const) {
    await expect(register(owner, role, 'R51692', mirror, 'B', key)).rejects.toMatchObject({ code: '23P01' })
  }
  await expect(register(other, service, 'R51693', service, 'B', 'R51692')).rejects.toMatchObject({ code: '23514' })
  await expect(register(other, service, 'r51692')).rejects.toMatchObject({ code: '23P01' })
  await expect(register(company, 'electricity_supplier', 'R51692', 'supplier', 'B')).rejects.toMatchObject({ code: '23505' })
  await expect(register(company, supplier, 'R51692', null, 'B')).rejects.toMatchObject({ code: '23505' })
  await expect(register(company, 'esco', 'R51692', null)).rejects.toMatchObject({ code: expect.stringMatching(/^23(P01|505)$/) })
  await register(company, service, 'R51692', null)
})

it('skyddar också ändrad ägare och aktivering, utan att ta över testmiljön', async () => {
  await register(other, service, '51694')
  const inactive = (await register(company, supplier, '51694', supplier, '', '51694', 'production', false)).rows[0].id
  await expect(db.query('update ediel_actor_settings set is_active = true where id = $1', [inactive])).rejects.toMatchObject({ code: '23P01' })
  await register(company, supplier, '51694', supplier, '', '51694', 'test')
  await register(company, supplier, '51695')
  const active = (await register(company, service, '51695')).rows[0].id
  await expect(db.query('update ediel_actor_settings set company_id = $1 where id = $2', [other, active])).rejects.toMatchObject({ code: '23P01' })
})
