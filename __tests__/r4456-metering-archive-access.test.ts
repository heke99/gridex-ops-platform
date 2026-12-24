// r4456: NY.42
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

const id = (n:number) => `d217b000-0000-4000-8000-${String(n).padStart(12,'0')}`
const owner = id(11), handler = id(20), admin = id(21), peer = id(22)
const key = 'metering.archive.read'
let db: PGlite
async function value(sql:string,args:unknown[]=[]){
  return (await db.query<{v:unknown}>(`select ${sql} v`,args)).rows[0].v
}
async function as(actor:string,sql:string,args:unknown[]=[]){
  await db.exec(`savepoint call_rpc; set local request.jwt.claims='{"sub":"${actor}","role":"authenticated"}'; set local role authenticated`)
  try {
    const result = await value(sql,args)
    await db.exec('reset role; release savepoint call_rpc')
    return result
  } catch(e) {
    await db.exec('rollback to savepoint call_rpc; release savepoint call_rpc')
    throw e
  }
}
const decide = (enabled:boolean, user=handler, actor=owner, company=id(1)) =>
  as(actor,'public.gridex_set_metering_archive_access_v1($1,$2,$3)',[company,user,enabled])
const inspect = (actor:string,company=id(1)) => as(actor,'public.gridex_metering_archive_access_v1($1)',[company])
const list = (actor=owner) => as(actor,'public.gridex_metering_archive_members_v1($1)',[id(1)])
const denied = {code:'42501'}
async function fixture(sql:string){
  await db.exec(`set local session_replication_role=replica; ${sql}; set local session_replication_role=origin`)
}
beforeAll(async()=>{
  db = await createFullCanonicalDatabase()
  await db.exec('begin')
  for(const n of [1,2,3]){
    await fixture(`insert into companies(id,name,status) values('${id(n)}','C${n}','active')`)
    for(const user of [id(10+n),handler,...(n===1?[admin,peer]:[])]){
      await fixture(`insert into auth.users(id,email_confirmed_at,email) values('${user}',now(),'${user}@example.test') on conflict do nothing;
      insert into user_profiles(id,user_status,full_name) values('${user}','active','Testperson') on conflict do nothing;
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values('${id(n)}','${user}','${user===id(10+n)?'owner':user===admin?'admin':'member'}','active',true,now())`)
    }
  }
  await fixture(`insert into admin_users(user_id,role) values('${admin}','super_admin')`)
  await db.exec('commit')
  await applyForwardMigration(db, '20270120170100_metering_archive_access')
},180_000)
afterAll(async()=>{ await db?.close() })
beforeEach(async()=>{ await db.exec('begin') })
afterEach(async()=>{ await db.exec('rollback') })

it('keeps owner and superadmin outside the archive and scopes a named decision to one company',async()=>{
  expect(await value("(select count(*)::int from role_permissions r join permissions p on p.id=r.permission_id where p.key=$1)",[key])).toBe(0)
  expect(await inspect(owner)).toEqual({companyId:id(1),owner:true,canRead:false})
  expect(await inspect(admin)).toEqual({companyId:id(1),owner:false,canRead:false})
  await expect(list(admin)).rejects.toMatchObject(denied)
  await expect(decide(true,handler,admin)).rejects.toMatchObject(denied)
  await expect(decide(true,owner)).rejects.toMatchObject(denied)
  await expect(decide(true,id(12))).rejects.toMatchObject(denied)
  await expect(decide(true,handler,owner,id(2))).rejects.toMatchObject(denied)
  expect(await decide(true)).toEqual({companyId:id(1),userId:handler,enabled:true,changed:true})
  expect(await decide(true)).toMatchObject({changed:false})
  expect(await list()).toMatchObject({companyId:id(1),members:expect.arrayContaining([{userId:handler,enabled:true,eligible:true,name:'Testperson',email:handler+'@example.test'}])})
  for(const n of [1,2,3]) expect(await inspect(handler,id(n))).toEqual({companyId:id(n),owner:false,canRead:n===1})
  expect(await decide(false)).toMatchObject({enabled:false,changed:true})
  expect(await inspect(handler)).toMatchObject({canRead:false})
  expect(await value('(select array_agg(enabled order by seq) from gridex_ediel_ack_replay.metering_archive_decisions)')).toEqual([true,false])
})
it('ignores allow rows and obeys tenant and global denies even for a designated superadmin',async()=>{
  await fixture(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect)
    select '${peer}','${id(1)}',id,key,'allow' from permissions where key='${key}'`)
  expect(await inspect(peer)).toMatchObject({canRead:false})
  await decide(true,admin)
  expect(await inspect(admin)).toMatchObject({canRead:true})
  await fixture(`insert into user_permissions(user_id,company_id,permission_id,effect)
    select '${admin}','${id(1)}',id,'deny' from permissions where key='${key}'`)
  expect(await inspect(admin)).toMatchObject({canRead:false})
  await decide(true)
  await fixture(`insert into user_permission_overrides(user_id,permission_key,effect,valid_from) values('${handler}','${key}','deny',now())`)
  expect(await inspect(handler)).toMatchObject({canRead:false})
  await expect(decide(true)).rejects.toMatchObject(denied)
  expect(await decide(false)).toMatchObject({enabled:false,changed:true})
})
it.each(["update auth.users set email_confirmed_at=null where id=", "update user_profiles set user_status='disabled' where id=",
  "update company_memberships set accepted_at=null where user_id=", "update auth.users set banned_until=now()+interval '1 hour' where id="])
('stops a previously designated handler when ineligible and still allows revocation (%s)',async update=>{
  await decide(true)
  await fixture(`${update}'${handler}'`)
  expect(await value('gridex_ediel_ack_replay.may_read_metering_archive_v1($1,$2)',[id(1),handler])).toBe(false)
  await expect(decide(true)).rejects.toMatchObject(denied)
  expect(await decide(false)).toMatchObject({changed:true})
})
it('protects the decision log and rejects an unverified owner',async()=>{
  await decide(true)
  await fixture(`update auth.users set email_confirmed_at=null where id='${owner}'`)
  await expect(decide(true,peer)).rejects.toMatchObject(denied)
  await expect(list()).rejects.toMatchObject(denied)
  await expect(as(handler,'(select count(*) from gridex_ediel_ack_replay.metering_archive_decisions)')).rejects.toMatchObject(denied)
  await expect(db.exec('delete from gridex_ediel_ack_replay.metering_archive_decisions')).rejects.toThrow(/immutable/)
})
it('limits role denial to its company and keeps an appointment tied to its accepted membership',async()=>{
  await decide(true)
  await decide(true,handler,id(12),id(2))
  await fixture(`insert into roles(id,key,name) values('${id(41)}','operations_agent','Test');
    insert into role_permissions(role_id,permission_id,effect)
      select '${id(41)}',id,'deny' from permissions where key='${key}';
    insert into user_roles(user_id,company_id,role_id) values('${handler}','${id(1)}','${id(41)}')`)
  expect(await inspect(handler)).toMatchObject({canRead:false})
  expect(await inspect(handler,id(2))).toMatchObject({canRead:true})
  await fixture(`update company_memberships set accepted_at=clock_timestamp() where company_id='${id(2)}' and user_id='${handler}'`)
  expect(await inspect(handler,id(2))).toMatchObject({canRead:false})
  expect(await decide(true,handler,id(12),id(2))).toMatchObject({changed:true})
  expect(await inspect(handler,id(2))).toMatchObject({canRead:true})
})
it('prevents assigning access through service role or a session without accepted membership',async()=>{
  expect(await value("has_function_privilege('service_role','public.gridex_set_metering_archive_access_v1(uuid,uuid,boolean)','execute')")).toBe(false)
  expect(await value("has_function_privilege('anon','public.gridex_metering_archive_members_v1(uuid)','execute')")).toBe(false)
  await fixture(`update company_memberships set accepted_at=null where user_id='${owner}'`)
  await expect(decide(true)).rejects.toMatchObject(denied)
})
it.each([
  "update company_memberships set role_key='partner_api_user' where user_id=",
  "update company_memberships set role='customer' where user_id=",
  "update company_memberships set role_key='integration' where user_id=",
  "update auth.users set raw_app_meta_data='{\"system_account\":true}' where id=",
])('excludes non-staff identities even with a verified membership (%s)',async update=>{
  await fixture(`${update}'${handler}'`)
  await expect(decide(true)).rejects.toMatchObject(denied)
  expect((await list() as {members:{userId:string}[]}).members.some(m=>m.userId===handler)).toBe(false)
})
it('withdraws read eligibility after an integration role is added through the ordinary role path',async()=>{
  await decide(true)
  await fixture(`insert into roles(id,key,name) values('${id(41)}','partner_api_user','Test');
    insert into user_roles(user_id,company_id,role_id) values('${handler}','${id(1)}','${id(41)}')`)
  expect(await value('gridex_ediel_ack_replay.may_read_metering_archive_v1($1,$2)',[id(1),handler])).toBe(false)
  expect(await decide(false)).toMatchObject({changed:true})
})
