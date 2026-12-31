// PROD-112: månadsjobbets egen begäran är avstängd per bolag tills en superadmin slår på den.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { TENANT_INVARIANT_BREACHES_SQL } from './helpers/tenantIsolationInvariantSql'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [company, other, superadmin, platformAdmin, owner, viaRole] = [1, 2, 3, 4, 5, 6].map(id)
let db: PGlite
const set = (actor: string | null, enabled: boolean | null, target = company) =>
  db.query('select gridex_metering_request_set_sending_v1($1,$2,$3)', [target, actor, enabled])
const settings = async () => (await db.query('select company_id,sending_enabled,changed_by from metering_request_settings order by 1')).rows

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270120679658_metering_request_sending')
  await db.exec(`set session_replication_role=replica;
    insert into companies(id,name) values('${company}','A'),('${other}','B');
    insert into admin_users(user_id,role,is_active) values('${superadmin}','super_admin',true),('${platformAdmin}','platform_admin',true);
    insert into roles(id,key,name) values('${id(20)}','super_admin','Superadmin prov'),('${id(21)}','company_owner','Ägare prov') on conflict do nothing;
    insert into user_roles(user_id,company_id,role,is_active,status) values('${viaRole}',null,'super_admin',true,'active'),('${owner}','${company}','super_admin',true,'active');
    set session_replication_role=origin`)
}, 120_000)
afterAll(async () => { await db.close() })

it('är av från början och kan bara ändras av superadmin', async () => {
  expect(await settings()).toEqual([])
  for (const actor of [owner, platformAdmin, null]) await expect(set(actor, true)).rejects.toThrow('metering_request_sending_forbidden')
  await expect(set(superadmin, null)).rejects.toThrow('metering_request_sending_forbidden')
  await expect(set(superadmin, true, id(99))).rejects.toThrow('metering_request_sending_forbidden')
  expect(await settings()).toEqual([])
})

it('slås på och av för ett bolag i taget och loggas', async () => {
  await set(superadmin, true)
  expect(await settings()).toEqual([{ company_id: company, sending_enabled: true, changed_by: superadmin }])
  await set(viaRole, false)
  expect(await settings()).toEqual([{ company_id: company, sending_enabled: false, changed_by: viaRole }])
  expect((await db.query(`select company_id,actor_user_id,old_values,new_values from audit_logs where action='metering_request_sending_changed' order by created_at`)).rows).toEqual([
    { company_id: company, actor_user_id: superadmin, old_values: { sending_enabled: false }, new_values: { sending_enabled: true } },
    { company_id: company, actor_user_id: viaRole, old_values: { sending_enabled: true }, new_values: { sending_enabled: false } },
  ])
})

it('kan inte läsas eller ändras direkt av en inloggad användare', async () => {
  const rights = await db.query(`select r.role, has_table_privilege(r.role,'metering_request_settings','select') as read,
      has_table_privilege(r.role,'metering_request_settings','insert,update,delete') as write,
      has_function_privilege(r.role,'gridex_metering_request_set_sending_v1(uuid,uuid,boolean)','execute') as execute
    from unnest(array['anon','authenticated','service_role']) with ordinality r(role,n) order by r.n`)
  expect(rights.rows).toEqual([
    { role: 'anon', read: false, write: false, execute: false },
    { role: 'authenticated', read: false, write: false, execute: false },
    { role: 'service_role', read: true, write: false, execute: true },
  ])
})

it('är klassad som bolagets tabell och följer reglerna för bolagsgränser', async () => {
  expect((await db.query(TENANT_INVARIANT_BREACHES_SQL, [['metering_request_settings']])).rows).toEqual([])
  expect((await db.query(`select kind from platform_table_classification where table_name='metering_request_settings'`)).rows).toEqual([{ kind: 'tenant' }])
})
