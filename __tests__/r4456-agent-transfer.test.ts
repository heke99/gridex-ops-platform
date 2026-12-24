// r4456: NY.53, NY.58
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { CLIENT_A as A, CLIENT_B as B, GRIDEX, GRIDEX_ACTOR, OUTSIDER, REGISTRAR, createNewBusinessDatabase, refusal, seed, uid } from './helpers/newBusinessGateDatabase'

let db: PGlite
let change: string
const agent = uid(401)
const setAgent = (id = '91101') => db.query("select gridex_admin_set_platform_agent_v1('production',$1,$2)",[id,REGISTRAR])
const transfer = (company = A, date = change, user = REGISTRAR, env = 'production') => db.query(
  "select gridex_admin_transfer_agent_v1($1,$2,(now() at time zone 'Europe/Stockholm')::date,$3,$4)",[company,env,date,user])
beforeAll(async () => {
  db = await createNewBusinessDatabase()
  await db.exec("set check_function_bodies = on; set timezone = 'America/New_York'")
  for (const migration of ['20270110000000_agent_mandate','20270110001000_agent_notice','20270110003000_agent_handover_task',
    '20270110010000_agent_handover','20270110020000_supplier_guide','20270110031000_supplier_agent_setting','20270110032000_agent_transfer','20270110040000_expected_areas','20270110041000_supplier_audit']) {
    await db.exec(readFileSync('supabase/migrations/' + migration + '.sql','utf8'))
  }
  await seed(db,`
    insert into platform_market_actors(id,name) values ('${agent}','Nytt ombud'),('${GRIDEX_ACTOR}','Gammalt ombud');
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${agent}','EdielId','91101',true);
    insert into tenant_ediel_profiles(company_id,environment,is_enabled,valid_from)
      select id,'production',true,'2026-01-01' from companies where id in ('${A}','${B}','${GRIDEX}');
    update companies c set production_ediel_id=i.identifier_value from tenant_actor_identifiers i
      where c.id=i.company_id and i.environment='production' and i.identifier_type='EdielId';
  `)
  change = (await db.query<{day:string}>(`select (gridex_withdrawal_business_day_end_v1(
    ((now() at time zone 'Europe/Stockholm')::date+15)::timestamp at time zone 'Europe/Stockholm'
    ) at time zone 'Europe/Stockholm')::date::text as day`)).rows[0].day
}, 180000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

it('behåller gamla vägen fram till bytesdagen, och skapar bara ett avstängt uppdrag i rätt bolag', async () => {
  await setAgent()
  const profiles = () => db.query('select * from tenant_ediel_profiles order by id')
  const before = await profiles()
  expect((await refusal(db, () => transfer()))?.message).toContain('agent_transfer_previous_open')
  await db.query(`select gridex_admin_close_agent_mandate_v1($1,$2,(now() at time zone 'Europe/Stockholm')::date,
    $3::date-1,'Överlämning dokumenterad',$4)`,[A,uid(61),change,REGISTRAR])
  const existing = () => db.query('select * from tenant_counterparty_relations where company_id=any($1) and counterparty_actor_id=$2 order by id',[[A,B,GRIDEX],GRIDEX_ACTOR])
  const previous = await existing()
  await transfer()
  expect((await existing()).rows).toEqual(previous.rows)
  expect((await profiles()).rows).toEqual(before.rows)
  expect((await db.query(`select company_id,is_enabled,valid_from=($1::date::timestamp at time zone 'Europe/Stockholm') as starts,
    agent_start_notice_on=(now() at time zone 'Europe/Stockholm')::date as notified
    from tenant_counterparty_relations where counterparty_actor_id=$2`,[change,agent])).rows)
    .toEqual([{company_id:A,is_enabled:false,starts:true,notified:true}])
  await expect(transfer()).rejects.toThrow(/overlap|already_exists/)
})

it('avvisar eget ombud, saknad inställning, främmande användare, kort varsel och passerat datum', async () => {
  expect((await refusal(db, () => transfer()))?.message).toMatch(/platform_agent_missing/)
  await setAgent('54321')
  expect((await refusal(db, () => transfer(GRIDEX)))?.message).toContain('not_distinct')
  expect((await refusal(db, () => transfer(A,change,OUTSIDER)))?.message).toContain('forbidden')
  const tomorrow = (await db.query<{day:string}>("select ((now() at time zone 'Europe/Stockholm')::date+1)::text as day")).rows[0].day
  expect((await refusal(db, () => transfer(A,tomorrow)))?.message).toMatch(/agent_first_possible_day \d{4}-\d{2}-\d{2}/)
  expect((await refusal(db, () => transfer(A,'2020-01-01')))?.message).toContain('agent_first_possible_day')
  expect((await refusal(db, () => transfer(A,change,REGISTRAR,'test')))?.message).toMatch(/profile|platform_agent_missing/)
  expect((await db.query('select count(*)::int as n from tenant_counterparty_relations')).rows).toEqual([{n:2}])
})

it('loggar bara ett genomfört ombudsbyte, med föregående och ny relation, handläggare och tid', async () => {
  await setAgent()
  expect((await refusal(db, () => transfer()))?.message).toContain('agent_transfer_previous_open')
  await db.query(`select gridex_admin_close_agent_mandate_v1($1,$2,(now() at time zone 'Europe/Stockholm')::date,
    $3::date-1,'Överlämning dokumenterad',$4)`,[A,uid(61),change,REGISTRAR])
  const result = await transfer()
  const id = (result.rows[0] as {gridex_admin_transfer_agent_v1:string}).gridex_admin_transfer_agent_v1
  const logs = await db.query(`select company_id,actor_user_id,created_at is not null as timed,entity_id,old_values,new_values
    from audit_logs where action='ediel_transport_agent.transferred'`)
  expect(logs.rows).toEqual([{
    company_id:A,actor_user_id:REGISTRAR,timed:true,entity_id:id,
    old_values:expect.objectContaining({relationId:uid(61),actorId:GRIDEX_ACTOR,environment:'production'}),
    new_values:expect.objectContaining({relationId:id,actorId:agent,environment:'production',changeOn:change,enabled:false}),
  }])
})
