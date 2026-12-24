// r4456: NY.53, PB.03, NY.63
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, B, BRP, OTHER_BRP, approvedBrp, call, createRegisteredSupplyDatabase, GRID, OTHER_GRID, must, registerBrp, reviewBrp } from './helpers/registeredSupplyBasisFixture'
import { GRIDEX, GRIDEX_ACTOR, PLATFORM_ADMIN, uid } from './helpers/newBusinessGateDatabase'

let db: PGlite
const own = { ...A, company: GRIDEX, registrar: uid(91), reviewer: uid(92) }
const third = '33333'
const companies = [[A,BRP.ediel],[B,OTHER_BRP.ediel],[own,third]] as const
const scope = (company:string, environment='test') => ({ p_company_id:company,p_environment:environment })
type Result = { ready:boolean, expected:string[], areas:{ code:string, expected:boolean, consumption:string|null, production:string|null }[] }
const read = (company:string,env='test') => must(call<Result>(db,'service_role','gridex_admin_supplier_areas_v1',scope(company,env)))
const save = (company:string,codes:string[],actor=PLATFORM_ADMIN) => call(db,'service_role','gridex_admin_set_supplier_areas_v1',
  {...scope(company),p_actor_user_id:actor,p_codes:codes})

beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies = on')
  await db.exec(readFileSync('supabase/migrations/20270110040000_expected_areas.sql','utf8'))
  await db.exec(readFileSync('supabase/migrations/20270110041000_supplier_audit.sql','utf8'))
  await db.exec(`set session_replication_role = replica;
    insert into auth.users(id,email_confirmed_at) values ('${PLATFORM_ADMIN}',now()),('${own.registrar}',now()),('${own.reviewer}',now());
    insert into user_profiles(id,user_status) values ('${PLATFORM_ADMIN}','active'),('${own.registrar}','active'),('${own.reviewer}','active');
    insert into admin_users(user_id,role,is_active) values ('${PLATFORM_ADMIN}','platform_admin',true);
    insert into companies(id,name,status,is_active) values ('${GRIDEX}','Egen handel','active',true);
    insert into platform_market_actors(id,name,status,match_status) values ('${GRIDEX_ACTOR}','Ombud','active','verified'),('${uid(93)}','Tredje','active','verified');
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${uid(93)}','EdielId','${third}',true);
    insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${uid(93)}','balance_responsible',true);
    update metering_points set is_test_data=true where company_id in ('${A.company}','${B.company}');
    ${[A,B].map(t=>`insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type)
      values ('${t.company}','test','${GRIDEX_ACTOR}','ediel_transport_agent')`).join(';')};
    ${[own.registrar,own.reviewer].map(user=>`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      values ('${GRIDEX}','${user}','admin','active',true,now());
      insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${user}','${GRIDEX}',p.id,p.key,'allow','active',true from permissions p where p.is_active`).join(';')};
    set session_replication_role = origin`)
},300000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

it('tre bolag har olika balansansvariga i samma område, utan förval eller lån', async () => {
  for (const [t,id] of companies) {
    await must(save(t.company,[GRID.area]))
    expect((await read(t.company)).areas).toEqual([{code:GRID.area,expected:true,consumption:null,production:null}])
    await approvedBrp(db,t,{brpEdielId:id})
    const row = await must(registerBrp(db,t,{direction:'production',brpEdielId:id}))
    expect(await read(t.company)).toMatchObject({ready:false,areas:[{consumption:id,production:null}]})
    await must(reviewBrp(db,t,row))
  }
  for (const [t,id] of companies) {
    expect(await read(t.company)).toMatchObject({ready:true,areas:[{code:GRID.area,consumption:id,production:id}]})
    expect(await read(t.company,'production')).toMatchObject({ready:false,expected:[]})
  }
  await must(save(A.company,[GRID.area,OTHER_GRID.area]))
  expect((await read(A.company)).ready).toBe(false)
  expect((await read(B.company)).ready).toBe(true)
  expect((await read(GRIDEX)).ready).toBe(true)
})

it('visar mätpunkt och avtalsområde utanför listan, ändrar inte utkastet', async () => {
  await db.exec(`set local session_replication_role=replica;
    update customer_contracts set grid_area_code_used='${OTHER_GRID.area}' where id='${A.contract}' and company_id='${A.company}';
    set local session_replication_role=origin`)
  await must(save(A.company,['X']))
  const result = await read(A.company)
  expect(result.expected).toEqual(['X'])
  expect(result.areas.filter(a=>!a.expected).map(a=>a.code)).toEqual([OTHER_GRID.area,GRID.area].sort())
  expect(result.ready).toBe(false)
  await expect(db.query('update tenant_counterparty_relations set is_enabled=true where company_id=$1',[A.company])).rejects.toThrow('supplier_areas_incomplete')
})

it('stoppar tom lista och fel behörighet', async () => {
  expect((await save(A.company,[])).error?.message).toBe('supplier_areas_invalid')
  expect((await save(A.company,['X'],B.registrar)).error?.code).toBe('42501')
  expect((await call(db,{user:B.registrar},'gridex_admin_supplier_areas_v1',scope(A.company))).error?.code).toBe('42501')
  expect((await read(A.company)).ready).toBe(false)
})

it('loggar den sparade områdeslistan före och efter ändring, med bolag, person och tid',async()=>{
  await must(save(A.company,[GRID.area]))
  await must(save(A.company,[GRID.area,OTHER_GRID.area]))
  await must(save(A.company,[OTHER_GRID.area,GRID.area]))
  expect((await save(B.company,[GRID.area],A.registrar)).error?.code).toBe('42501')
  const rows = await db.query(`select company_id,actor_user_id,created_at is not null as timed,old_values,new_values
    from audit_logs where action='ediel_supplier_areas.saved' order by old_values nulls first`)
  const base = {company_id:A.company,actor_user_id:PLATFORM_ADMIN,timed:true}
  const initial = {environment:'test',codes:[GRID.area]}
  expect(rows.rows).toEqual([
    {...base,old_values:null,new_values:initial},
    {...base,old_values:initial,new_values:{environment:'test',codes:[GRID.area,OTHER_GRID.area].sort()}},
  ])
})
