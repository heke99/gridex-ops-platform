// 21.9. Only synthetic companies and users in a disposable local database.
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import {
  createNewBusinessDatabase, CLIENT_A, CLIENT_B, GRIDEX, PLATFORM_ADMIN, REGISTRAR, seed, uid,
} from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

let db: PGlite
const companies = [GRIDEX, CLIENT_A, CLIENT_B]
const roleUser = uid(2109), directUser = uid(2110)
const signature = 'public.gridex_admin_save_ediel_contact_v2(uuid,text,text,text,text,uuid,text)'
const catalog = async () => (await db.query<{ definition: string; properties: unknown }>(
  'select prosrc as definition, to_jsonb(p) - \'prosrc\' as properties from pg_proc p where oid=$1::regprocedure',
  [signature],
)).rows[0]
let original: Awaited<ReturnType<typeof catalog>>

beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec('SET check_function_bodies=on')
  for (const migration of ['20270110020000_supplier_guide','20270110030000_agent_contacts',
    '20270110031000_supplier_agent_setting','20270110050000_contact_channels']) {
    await applyForwardMigration(db, migration)
  }
  original = await catalog()
  await applyForwardMigration(db, '20270120609000_ediel_contact_authority')
  await seed(db, `
    insert into permissions(key,name,is_active) values ('communication.write','Kommunikation',true) on conflict do nothing;
    insert into roles(key,name) values ('company_admin','Bolagsadministratör') on conflict do nothing;
    insert into role_permissions(role_id,permission_id) select r.id,p.id from roles r cross join permissions p
      where r.key='company_admin' and p.key='communication.write' on conflict do nothing;
    ${[[CLIENT_A,roleUser], [CLIENT_B,directUser]].map(([company,user])=>`
      insert into auth.users(id,email,email_confirmed_at) values ('${user}','${user}@example.test',now());
      insert into user_profiles(id,email,user_status) values ('${user}','${user}@example.test','active');
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values ('${company}','${user}','member','active',true,now());`).join('')}
    insert into user_roles(user_id,company_id,role_id)
      select '${roleUser}','${CLIENT_A}',id from roles where key='company_admin';
    insert into user_permissions(company_id,user_id,permission_id,permission_key,effect,status,is_active)
      select '${CLIENT_B}','${directUser}',id,key,'allow','active',true from permissions where key='communication.write';
  `)
}, 300_000)
beforeEach(async () => { await db.exec('begin; set local role service_role') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

it('kontrollerar aktuell behörighet i databasen före skrivningen med oförändrad signatur och exekveringsrätt',async()=>{
  const { definition, properties } = await catalog()
  expect(properties).toEqual(original.properties)
  const beforeWrite = definition.split(/insert into public\.ediel_contact_profiles/i)[0]
  expect(beforeWrite).toMatch(/public\.canonical_actor_is_platform_admin\(p_actor_user_id\)/i)
  expect(beforeWrite).toMatch(/public\.gridex_actor_has_company_permission\(p_actor_user_id,\s*p_company_id,\s*'communication.write'\)/i)
  const grants = await db.query("select has_function_privilege('service_role',$1,'execute') as service", [signature])
  expect(grants.rows).toEqual([{service:true}])
})

async function save(company:string,actor:string,phone:string) {
  const {rows} = await db.query(
    "select public.gridex_admin_save_ediel_contact_v2($1,'Kund',' Bolag ','kund@example.test',$2,$3,'retur@example.test') as company",
    [company,phone,actor])
  expect(rows).toEqual([{company}])
}

it.each([REGISTRAR,PLATFORM_ADMIN])('plattformsadministratör %s registrerar separat kontakt och logg för vart och ett av tre bolag',async actor=>{
  expect((await db.query('select public.canonical_actor_is_platform_admin($1) as active',[actor])).rows).toEqual([{active:true}])
  for(const [i,c] of companies.entries()) await save(c,actor,String(i+100))
  expect((await db.query('select company_id,contact_name,contact_phone,updated_by from ediel_contact_profiles order by company_id')).rows)
    .toEqual(companies.map((c,i)=>({company_id:c,contact_name:'Bolag',contact_phone:String(i+100),updated_by:actor})))
  expect((await db.query("select company_id,actor_user_id from audit_logs where action='ediel_contact_profile_saved' order by company_id")).rows)
    .toEqual(companies.map(c=>({company_id:c,actor_user_id:actor})))
})

it.each([[CLIENT_A,roleUser],[CLIENT_B,directUser]])('bolag %s uppdaterar kontakt med sin aktuella kommunikationsbehörighet',async(company,actor)=>{
  await save(company,PLATFORM_ADMIN,'100')
  const permission=await db.query(`select public.canonical_actor_is_platform_admin($1) as platform,
    public.gridex_actor_has_company_permission($1,$2,'communication.write') as permitted`,[actor,company])
  expect(permission.rows).toEqual([{platform:false,permitted:true}])
  await save(company,actor,'200')
  expect((await db.query('select company_id,updated_by,contact_phone,return_email from ediel_contact_profiles')).rows)
    .toEqual([{company_id:company,updated_by:actor,contact_phone:'200',return_email:'retur@example.test'}])
  expect((await db.query(`select count(*)::int as entries from audit_logs
    where action='ediel_contact_profile_saved' and company_id=$1 and actor_user_id=$2`,[company,actor])).rows)
    .toEqual([{entries:1}])
})

it('behåller den senaste godkända kontakten när bolagsbehörigheten upphör',async()=>{
  await save(CLIENT_B,directUser,'300')
  await db.query("update user_permissions set is_active=false where user_id=$1 and company_id=$2 and permission_key='communication.write'",[directUser,CLIENT_B])
  await db.exec('savepoint after_revocation')
  await expect(save(CLIENT_B,directUser,'400')).rejects.toMatchObject({code:'42501'})
  await db.exec('rollback to after_revocation')
  expect((await db.query('select company_id,contact_phone from ediel_contact_profiles')).rows)
    .toEqual([{company_id:CLIENT_B,contact_phone:'300'}])
  expect((await db.query("select count(*)::int entries from audit_logs where action='ediel_contact_profile_saved'")).rows)
    .toEqual([{entries:1}])
})
