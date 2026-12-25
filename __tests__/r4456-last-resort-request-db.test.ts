// r4456: NY.49, NY.50, NY.51, NY.52, J05, J06, J07, J08
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { A, B, GRID, approvedBrp, call, createRegisteredSupplyDatabase, must } from './helpers/registeredSupplyBasisFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { seed, uid, refusal } from './helpers/newBusinessGateDatabase'

let db: PGlite
const owner = uid(44), publication = uid(45), link = uid(46), caseId = uid(47)
const spot = uid(50), fixed = uid(51), expired = uid(52), foreign = uid(53), contract = uid(54)
const day = '2027-08-10'
const args = { p_company_id: A.company, p_environment: 'test', p_actor_user_id: A.registrar }
const input = { ...args, p_grid_owner_id: owner, p_grid_area: GRID.area, p_day: day }
const check = (changes = {}) => call<boolean>(db,'service_role','last_resort_request_role_v1',{...input,...changes})
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await db.exec('set check_function_bodies=on; set row_security=on')
  await applyForwardMigration(db,'20270110120000_last_resort_role.sql')
  await applyForwardMigration(db,'20270110130000_last_resort_takeover.sql')
  await applyForwardMigration(db,'20270110140000_last_resort_request.sql')
  await applyForwardMigration(db,'20270110164000_preserve_offer_choice.sql')
  await seed(db,`
    insert into permissions(key,name,is_active) values ('switching.read','Läsa',true),('switching.write','Skriva',true) on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select m.user_id,m.company_id,p.id,p.key,'allow','active',true from company_memberships m
      cross join permissions p where p.key in ('switching.read','switching.write');
    update companies set test_ediel_id='${A.supplier}', org_number='5560000001',operating_environment='test' where id='${A.company}';
    insert into grid_owners(id,name,ediel_id,owner_code,environment) values ('${owner}','Testnät','${GRID.ediel}','${GRID.ediel}','test');
    update metering_points set product_direction='consumption',grid_owner_id='${owner}' where id='${A.point}';
    insert into last_resort_area_sources(id, company_id, environment, kind,area_code,area_version,grid_owner_id,
      valid_from,source_reference,publisher,published_on,retrieved_on,supplier_name,supplier_org_number,supplier_ediel_id,
      registered_by,reviewed_by,reviewed_at,review_note)
      values ('${publication}','${A.company}','test','publication','Nät 1','v1','${owner}','2027-07-01','Publicering','Testnät',
        '2027-06-01','2027-06-02','A','5560000001','${A.supplier}','${A.registrar}','${A.reviewer}',now(),'Kontrollerad');
    insert into last_resort_area_sources(id,company_id,environment,kind,area_code,area_version,grid_owner_id,
      grid_area_code,metering_point_id,valid_from,source_reference,publisher,registered_by,reviewed_by,reviewed_at,review_note)
      values ('${link}','${A.company}','test','area_link','Nät 1','v1','${owner}','${GRID.area}','${A.point}','2027-07-01',
      'Områdeskarta','Testnät','${A.registrar}','${A.reviewer}',now(),'Kontrollerad');
    insert into public_contract_offers(id,company_id,public_name,contract_type,energy_direction,is_public,published_at,valid_to,closed_at)
      values ('${spot}','${A.company}','Spot','variable','consumption',true,'2027-08-09T22:00Z','${day}',null),
        ('${fixed}','${A.company}','Fast','fixed','consumption',true,'2027-07-01',null,null),
        ('${expired}','${A.company}','Stängt','fixed','consumption',true,'2027-07-01',null,'2027-08-09T22:00Z'),
        ('${foreign}','${B.company}','Annat','variable','consumption',true,'2027-07-01',null,null);
    insert into customer_contracts(id,company_id,customer_id,metering_point_id,contract_number,status,public_contract_offer_id)
      values ('${contract}','${A.company}','${A.customer}','${A.point}','Test 1','signed','${fixed}')`)
  await applyForwardMigration(db,'20270110166000_last_resort_read_only.sql')
}, 300000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

async function activate() {
  await approvedBrp(db,A)
  await must(call(db,'service_role','gridex_last_resort_set_role_v1',{...args,p_role:{
    gridOwnerId:owner,publicationId:publication,gridAreas:[GRID.area],validFrom:'2027-07-01',validUntil:'2028-07-01',
    sourceReference:'Beslut',mode:'enabled',channel:'written' }}))

}

const state = {kind:'request',environment:'test',day,gridAreaCode:GRID.area,gridAgreementReference:'Nätavtal 42',
  forecast:{kwh:'99999'},review:{effect:'deliver_on_request',linkSourceId:link,publicationSourceId:publication},choice:null}
const choice = {offeredIds:[fixed,spot],offerId:fixed,selectedOn:day,reference:'Kundens val'}
const close = {outcome:'contract_started',contractId:contract}
const open = (patch = {}) => db.query(`insert into customer_cases(id,company_id,customer_id,metering_point_id,source_business_process,
    title,updated_by,metadata) values ($1,$2,$3,$4,'last_resort_supply','Test',$5,$6)`,
    [caseId,A.company,A.customer,A.point,A.registrar,{lastResort:{...state,...patch}}])
const change = (patch = {}) => db.query('update customer_cases set metadata=$1 where id=$2',
  [{lastResort:{...state,...patch}},caseId])

it('säkrar användare, bolag, miljö, datum och nätområde',async () => {
  await activate()
  expect(await must(check())).toBe(true)
  for (const patch of [{p_grid_owner_id:uid(777)},{p_grid_area:'XYZ'},{p_environment:'production'},{p_day:'2028-07-01'}])
    expect(await must(check(patch))).toBe(false)
  expect((await check({p_actor_user_id:B.registrar})).error?.code).toBe('42501')
  expect((await call(db,{user:A.registrar},'last_resort_request_role_v1',input)).error?.code).toBe('42501')
})

it('saknad roll spärrar både nytt beslut och övergång från brådskande prövning',async () => {
  await db.exec('drop function if exists public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text)')
  expect(await must(check())).toBe(false)
  expect((await refusal(db,()=>open()))?.message).toBe('last_resort_role_inactive')
  await open({review:{effect:'urgent'}})
  expect((await refusal(db,()=>change()))?.message).toBe('last_resort_role_inactive')
})

it('kräver dokumenterat nätavtal även med aktiv roll', async () => {
  await activate()
  for (const ref of [null,'','  '])
    expect((await refusal(db,()=>open({gridAgreementReference:ref})))?.message).toBe('last_resort_grid_agreement_required')
  await open()
})

it('kräver alla marknadsförda avtal på valdagen och tillåter ett bundet kundval',async () => {
  await activate()
  await open()
  for (const offeredIds of [null,[fixed],[fixed,spot,spot],[fixed,spot,expired],[fixed,spot,foreign]]) {
    expect((await refusal(db,()=>change({choice:{...choice,offeredIds}})))?.message).toBe('last_resort_offers_invalid')
  }
  expect((await refusal(db,()=>change({choice:{...choice,offerId:expired}})))?.message).toBe('last_resort_offers_invalid')
  await change({choice})
  const rows = await db.query("select metadata#>'{lastResort,choice,offeredIds}' as offered from customer_cases where id=$1",[caseId])
  expect(rows.rows).toEqual([{offered:[fixed,spot]}])
})

it('avslut kräver tecknat avtal för exakt kundens val', async () => {
  await activate()
  await open()
  await change({choice:{...choice,offerId:spot}})
  expect((await refusal(db,()=>change({choice,close})))?.message).toBe('last_resort_offers_invalid')
  await change({choice})
  expect((await refusal(db,()=>change({choice,close:{...close,contractId:A.contract}})))?.message)
    .toBe('last_resort_contract_offer_mismatch')
  await change({choice,close})
})

it('äldre val kan omprövas men måste bekräftas med hela utbudet före avslut',async () => {
  await activate()
  await open()
  const old = {...choice,offeredIds:undefined}
  await db.exec('set session_replication_role=replica')
  await change({choice:old})
  await db.exec('set session_replication_role=origin')
  await change({choice:old,review:{effect:'urgent'}})
  expect((await refusal(db,()=>change({choice:old,close})))?.message).toBe('last_resort_offers_invalid')
  await change({choice})
  await change({choice,close})
})

it.each([fixed,spot])('utbudet på valdagen består när %s arkiveras tio dagar senare',async id=>{
  await activate()
  await open()
  await change({choice})
  await seed(db,`update public_contract_offers set is_public=false, archived_at='2027-08-20T12:00Z' where id='${id}' and company_id='${A.company}'`)
  expect((await refusal(db,()=>change({choice:{...choice,offeredIds:[fixed]}})))?.message).toBe('last_resort_offers_invalid')
  expect((await refusal(db,()=>change({choice:null})))?.message).toBe('last_resort_offers_invalid')
  await change({choice,close})
  const saved=await db.query("select metadata#>'{lastResort,choice}' as value from customer_cases where company_id=$1 and id=$2",[A.company,caseId])
  expect(saved.rows).toEqual([{value:choice}])
})

it('NY.49–52: samma roll prövas för både begäran och övertagande i samma transaktion',async()=>{
  const takeover = {kind:'takeover',environment:'test',day,gridAreaCode:GRID.area,notifyingGridOwnerId:owner,
    basis:{source:'letter',reference:'Provbrev'},review:{effect:'takeover'}}
  await activate()
  await open({creditCondition:'advance'})
  const take = (steps:object) => db.query(`insert into customer_cases(id,company_id,customer_id,metering_point_id,source_business_process,
    title,updated_by,metadata) values ($1,$2,$3,$4,'last_resort_supply','Test',$5,$6)`,
    [uid(980),A.company,A.customer,A.point,A.registrar,{lastResort:{...takeover,steps}}])
  expect((await refusal(db,()=>take({takeover:{}})))?.message).toBe('last_resort_brp_reference')
  await take({takeover:{brpReference:'Meddelande 1'}})
  expect((await refusal(db,()=>change({gridAgreementReference:null})))?.message).toBe('last_resort_grid_agreement_required')
  await change({choice,creditCondition:'advance'})
})
