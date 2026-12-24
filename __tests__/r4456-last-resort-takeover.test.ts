// r4456: NY.51, NY.52, J05, J06
import type { PGlite } from '@electric-sql/pglite'
import { existsSync, readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, B, GRID, approvedBrp, call, createRegisteredSupplyDatabase, must } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { seed, uid } from './helpers/newBusinessGateDatabase'

let db: PGlite
const owner = uid(44), publication = uid(45), message = uid(46), caseId = uid(47)
const day = '2028-06-30', next = '2028-07-01'
const args = { p_company_id: A.company, p_environment: 'test', p_actor_user_id: A.registrar }
const input = { ...args, p_grid_owner_id: owner, p_metering_point_id: A.point, p_grid_area: GRID.area,
  p_day: day, p_message_id: message }
const check = (changes = {}) => call(db,'service_role','gridex_last_resort_takeover_v1',{...input,...changes})
const line = (n: number, point: string, start: string, reason = 'Z26') =>
  `LIN+${n}++${point}:Z01'RFF+Z05:${GRID.area}'DTM+92:${start}0000:203'CCI++Z13'CAV+${reason}'`
const first = line(1,B.pointId,'20280703'), second = line(2,A.pointId,'20280701')
const header = `UNH+1+PRODAT:D:97A:UN'BGM+Z04+123'DTM+137:202806301200:203'NAD+FR+${GRID.ediel}:160:SVK'NAD+DO+${A.supplier}:160:SVK'`
async function notice(raw: string) {
  await db.exec('set session_replication_role=replica')
  await db.query('update ediel_messages set raw_payload=$1 where id=$2',[raw,message])
  await db.exec('set session_replication_role=origin')
}
const roleSql = process.env.LAST_RESORT_ROLE_SQL ?? 'supabase/migrations/20270110120000_last_resort_role.sql'
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies=on; set row_security=on')
  await applyForwardMigration(db,'20270110130000_last_resort_takeover.sql')
  await seed(db,`
    insert into permissions(key,name,is_active) values ('switching.read','Läsa',true),('switching.write','Skriva',true) on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select m.user_id,m.company_id,p.id,p.key,'allow','active',true from company_memberships m
      cross join permissions p where p.key in ('switching.read','switching.write');
    update companies set test_ediel_id='${A.supplier}', org_number='5560000001',operating_environment='test' where id='${A.company}';
    insert into grid_owners(id,name,ediel_id,owner_code,environment) values ('${owner}','Testnät','${GRID.ediel}','${GRID.ediel}','test');
    update metering_points set product_direction='consumption',grid_owner_id='${owner}',estimated_annual_consumption_kwh=150000 where id='${A.point}';
    insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,message_received_at)
      values ('${message}','${A.company}','inbound','PRODAT','Z04','test','2028-07-01');
    insert into last_resort_area_sources(id, company_id, environment, kind,area_code,area_version,grid_owner_id,
      valid_from,source_reference,publisher,published_on,retrieved_on,supplier_name,supplier_org_number,supplier_ediel_id,
      registered_by,reviewed_by,reviewed_at,review_note)
      values ('${publication}','${A.company}','test','publication','Nät 1','v1','${owner}','2027-07-01','Publicering','Testnät',
        '2027-06-01','2027-06-02','A','5560000001','${A.supplier}','${A.registrar}','${A.reviewer}',now(),'Kontrollerad')`)
  await notice(header+first+second+"UNT+15+1'")
  if (existsSync(roleSql) && !(await db.query("select from pg_proc where proname='gridex_last_resort_lookup_v1'")).rows.length) {
    await db.exec(readFileSync(roleSql,'utf8'))
  }
}, 300000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

it('hämtar fält 205 ur huvudet och 210 bara för den egna punkten, av utan rollfunktion',async () => {
  await db.exec('drop function if exists public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text)')
  expect(await must(check())).toMatchObject({enabled:false,documentDay:day,startDay:next})
  expect(await must(check({p_message_id:null}))).toMatchObject({enabled:false,documentDay:null,startDay:null})
})

it('isolerar användare, bolag, miljö, nät och punkt', async () => {
  for (const change of [{p_company_id:B.company},{p_actor_user_id:B.registrar},{p_environment:'production'},
    {p_grid_owner_id:uid(999)},{p_metering_point_id:B.point},{p_grid_area:'ABC'}])
    expect((await check(change)).error).toBeTruthy()
  await seed(db,`update ediel_messages set company_id='${B.company}' where id='${message}'`)
  expect((await check()).error?.message).toBe('last_resort_message_not_in_company')
})

it('nekar fel aktör, annan punkt, oklara eller saknade datum och fel orsak',async () => {
  for (const raw of [header+first,header+second+second,header.replace(A.supplier,'77777')+second,
    header.replace(GRID.ediel,'55555')+second,header+second.replace(GRID.area,'ABC'),
    header+second.replace('20280701','20280230'),header+"DTM+137:202806301200:203'"+second,
    header+second.replace('Z26','Z70'),header+second.replace("DTM+92:202807010000:203'",'')]) {
    await notice(raw+"UNT+10+1'")
    expect((await check()).error?.message).toBe('last_resort_notice_invalid')
  }
})

it('tar emot Z04D för inmatning',async () => {
  await seed(db,`update metering_points set product_direction='production' where id='${A.point}'`)
  await notice(header+line(1,A.pointId,'20280630','Z70')+"UNT+10+1'")
  expect(await must(check())).toMatchObject({documentDay:day,startDay:day})
})

const state = {kind:'takeover',basis:{source:'ediel',reference:message},environment:'test',day,notifyingGridOwnerId:owner,gridAreaCode:GRID.area,
  review:{effect:'takeover'},steps:{}}
async function urgentCase() {
  await db.query(`insert into customer_cases(id,company_id,customer_id,metering_point_id,source_business_process,
    title,updated_by,source_ediel_message_id,metadata) values ($1,$2,$3,$4,'last_resort_supply','Test',$5,$6,$7)`,
    [caseId,A.company,A.customer,A.point,A.registrar,message,{lastResort:{...state,review:{effect:'urgent'}}}])
}
const change = (patch = {}) => db.query('update customer_cases set metadata=$1 where id=$2',
  [{lastResort:{...state,...patch}},caseId])

it('nekar telefon, övrigt och skriftlig anmälan utan referens',async () => {
  await urgentCase()
  await db.query('update customer_cases set source_ediel_message_id=null where id=$1',[caseId])
  for (const source of ['phone','other','letter']) {
    await db.exec('savepoint before_source')
    await expect(change({basis:{source,reference:source==='letter' ? ' ' : 'Kontrollerad'}}))
      .rejects.toThrow('last_resort_notice_invalid')
    await db.exec('rollback to before_source')
  }
})

it('stoppar nytt övertagande från brådskande prövning utan roll',async () => {
  await urgentCase()
  await expect(change({dateDecision:'Datum kontrollerat'})).rejects.toThrow('last_resort_role_inactive')
})

it('rollen gäller sista anmälningsdagen trots senare start och inläsning, tidigare övertagande fullföljs',async () => {
  await approvedBrp(db,A)
  const role = { gridOwnerId:owner,publicationId:publication,gridAreas:[GRID.area],validFrom:'2027-07-01',
    validUntil:next,sourceReference:'Beslut',mode:'enabled',channel:'z26' }
  const save = (changes = {}) => must(call(db,'service_role','gridex_last_resort_set_role_v1',{...args,p_role:{...role,...changes}}))
  // Den fristående grenen har inte alltid områdesregistret. I det fallet
  // ersätts bara uppslaget, i samma transaktion som provet.
  const real = (await db.query("select from pg_proc where proname='gridex_last_resort_lookup_v1'")).rows.length > 0
  if (!real) await db.exec(`
    create function public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text) returns jsonb
      language sql as $$ select jsonb_build_object('companyId',$1,'environment',$2,'gridArea',$3,'day',$4,
        'decision','own','enabled',$1='${A.company}' and $2='test' and $3='${GRID.area}' and $4='${day}'
          and $5='${GRID.ediel}' and $6='${A.supplier}') $$`)
  const id = real ? (await save()).id : null
  expect(await must(check())).toMatchObject({enabled:true,documentDay:day,startDay:next})
  expect(await must(check({p_message_id:null,p_day:next}))).toMatchObject({enabled:false})
  await urgentCase()
  await db.exec('savepoint before_decision')
  await expect(change({basis:{source:'letter',reference:'Annan källa'}})).rejects.toThrow('last_resort_notice_invalid')
  await db.exec('rollback to before_decision')
  await expect(change()).rejects.toThrow('last_resort_date_decision')
  await db.exec('rollback to before_decision')
  const dateDecision = 'Nätföretaget bekräftade anmälningsdagen'
  await change({dateDecision})
  if (real) await save({id,mode:'disabled'})
  else await db.exec('drop function public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text)')
  await db.exec('savepoint before_brp')
  await expect(change({dateDecision,steps:{takeover:{reference:'Klart'}}})).rejects.toThrow('last_resort_brp_reference')
  await db.exec('rollback to before_brp')
  await change({dateDecision,steps:{takeover:{reference:'Klart',brpReference:'Meddelande 1'}}})
})
