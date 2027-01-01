// Bolagets enda ägare blir godkännare och driftkontakt av sig själv, i befintliga och nya bolag. Hela schemat och riktig SQL.
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { seed, uid } from './helpers/newBusinessGateDatabase'

let db: PGlite
const [single, shared, chosen, contactOnly, later] = [1, 2, 3, 4, 5].map(n => uid(4000 + n))
const person = (n: number) => uid(4100 + n), member = (n: number) => uid(4200 + n)
const mail = (n: number) => `person-${n}@forval.test`
const account = (n: number) => `insert into auth.users(id,email,email_confirmed_at) values('${person(n)}','${mail(n)}',now());
  insert into user_profiles(id,email,user_status) values('${person(n)}','${mail(n)}','active') on conflict(id) do update set email=excluded.email,user_status='active';`
const owner = (company: string, n: number, role = 'owner') => `insert into company_memberships(id,company_id,user_id,membership_role,status,is_active,accepted_at)
  values('${member(n)}','${company}','${person(n)}','${role}','active',true,now());
  insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
   select '${person(n)}','${company}',id,key,'allow','active',true from permissions where key in ('switching.read','switching.write') on conflict do nothing;`
const state = async (company: string) => (await db.query<{ approver: string | null; contact: string | null; decisions: number }>(`select
  (select owner_user_id from gridex_first_z03.assigned_owner_v1('${company}') o join gridex_first_z03.owner_bindings b on b.id=o.binding_id) approver,
  (select operations_contact->>'email' from companies where id='${company}') contact,
  (select count(*)::int from gridex_first_z03.decisions) decisions`)).rows[0]

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await seed(db, `
    insert into permissions(key,name,is_active) values('switching.read','Se byten',true),('switching.write','Hantera byten',true) on conflict do nothing;
    insert into companies(id,name,status,is_active,operations_contact) values('${single}','Ensam','onboarding',true,'{}'),('${shared}','Delad','active',true,'{}'),
      ('${chosen}','Vald','active',true,'{"email":"${mail(5)}"}'),('${contactOnly}','Driftuppgift','active',true,'{}');
    ${[1, 2, 3, 4, 5, 6].map(account).join('')}
    ${owner(single, 1)}${owner(shared, 2)}${owner(shared, 3)}${owner(chosen, 4)}${owner(chosen, 5, 'member')}${owner(contactOnly, 6)}
    insert into ediel_actor_settings(company_id,actor_name,actor_ediel_id,environment,is_active,operations_contact_email) values('${contactOnly}','D','11003','production',true,'egen@forval.test');
    insert into gridex_first_z03.owner_bindings(id,company_id,membership_id,owner_user_id,require_platform_owner,membership_accepted_at,revoked_at)
      values('${uid(4301)}','${chosen}','${member(4)}','${person(4)}',false,now(),now());`)
  await applyForwardMigration(db, '20270120680630_default_company_people')
  // När schemat redan innehåller funktionerna körs migreringens sista steg, det för befintliga bolag, för sig.
  const sql = readFileSync('supabase/migrations/20270120680630_default_company_people.sql', 'utf8')
  await db.exec(sql.slice(sql.indexOf('-- Bolagen som redan finns.'), sql.lastIndexOf('commit;')))
}, 300_000)
afterAll(async () => { await db?.close() })

it('fyller i den enda ägaren i ett befintligt bolag utan att godkänna något', async () => {
  expect(await state(single)).toEqual({ approver: person(1), contact: mail(1), decisions: 0 })
  expect((await db.query(`select approved from gridex_first_z03.current_owner_v1('${single}') where approved`)).rows).toEqual([])
  expect((await db.query(`select actor_type,system_actor,actor_user_id from audit_logs where company_id='${single}' and metadata->>'automatic'='true'`)).rows)
    .toEqual(Array(2).fill({ actor_type: 'system', system_actor: 'company_people_default', actor_user_id: null }))
})
it('lämnar två ägare som ett val', async () => {
  expect(await state(shared)).toMatchObject({ approver: null, contact: null })
})
it('skriver aldrig över ett tidigare val, inte heller efter nya ändringar', async () => {
  await db.exec(`update company_memberships set updated_at=now() where id in ('${member(4)}','${member(6)}')`)
  expect(await state(chosen)).toMatchObject({ approver: null, contact: mail(5) })
  expect(await state(contactOnly)).toMatchObject({ approver: person(6), contact: null })
})
it('fyller i ett bolag som skapas senare först när ägarens konto är klart, och behåller det när en ägare till kommer', async () => {
  // Bolagets övriga grunddata prövas i andra prov, så bara bolagsraden läggs in utan triggers.
  await seed(db, `insert into companies(id,name,status,is_active) values('${later}','Senare','onboarding',true);`)
  await db.exec(`${account(7)}${account(8)}
    update user_profiles set must_change_password=true where id='${person(7)}'; ${owner(later, 7)}`)
  expect(await state(later)).toMatchObject({ approver: null, contact: null })
  await db.exec(`update user_profiles set must_change_password=false where id='${person(7)}'`)
  expect(await state(later)).toEqual({ approver: person(7), contact: mail(7), decisions: 0 })
  await db.exec(owner(later, 8))
  expect(await state(later)).toEqual({ approver: person(7), contact: mail(7), decisions: 0 })
})
it('ett fel i förvalet stoppar inte att ägaren läggs till', async () => {
  await db.exec(`begin; alter function gridex_first_z03.assignable_v1(uuid,uuid,boolean) rename to broken_v1;
    update company_memberships set updated_at=now() where id='${member(1)}';`)
  expect((await db.query('select 1 ok')).rows).toEqual([{ ok: 1 }])
  await db.exec('rollback')
})
