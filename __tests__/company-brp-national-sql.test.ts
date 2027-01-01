// R44.5 PB.03, NY.53, NY.63. Only synthetic tenants, contracts and market actors.
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './helpers/forwardMigration'
import {
  A,B,BRP,GRID,OTHER_GRID,OTHER_BRP,call,must,registration,approvedBrp,reviewBrp,revokeBrp,
  brpFieldSource,seedRunningSupply,createRegisteredSupplyDatabase,marketMidnight,stockholmDay,type Registered,
} from './helpers/registeredSupplyBasisFixture'

// Riktiga RPC i den lokala databasen och ordinarie månadskontroll.
// Provet stannar före val av rutt och lämnar ingen avsändningskö.
const io=vi.hoisted(()=>({rpc:vi.fn(),route:vi.fn(),intent:vi.fn(),queue:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc}}))
vi.mock('@/lib/ediel/core/kernel',()=>({resolveCanonicalOutboundContext:io.route}))
vi.mock('@/lib/ediel/intent/intentEngine',()=>({createEdielMessageIntent:io.intent}))
vi.mock('@/lib/ediel/intent/brpChangeGateway',()=>({renderAndQueueBrpChange:io.queue}))
vi.mock('@/lib/cis/db',()=>({createOutboundRequest:vi.fn()}))
vi.mock('@/lib/supabase/tenantDb',()=>({tenantDb:vi.fn()}))
import { prepareAndQueueBrpChangeZ09 } from '@/lib/ediel/flows/prodatBrpChange'

let db:PGlite
beforeAll(async()=>{
  db=await createRegisteredSupplyDatabase()
  await applyForwardMigration(db,'20270120679287_company_brp_national.sql')
  await applyForwardMigration(db,'20270120680636_chosen_balance_responsible.sql')
},180000)
beforeEach(async()=>{ await db.exec('begin') })
afterEach(async()=>{ await db.exec('rollback') })
afterAll(async()=>{ await db?.close() })

const national=(changes:Record<string,unknown>={},company=A,actor=company.registrar)=>call<Registered>(db,'service_role','ediel_register_company_brp_v1',{
  p_company_id:company.company,p_actor_user_id:actor,p_registration:{...registration(),gridAreaCode:null,dsoEdielId:null,direction:'both',...changes},
})
const choose=async(direction:string,grid=GRID,day=0,company=A,environment='test',read=false)=>{
  const fn=read?'gridex_production_settings.read_registered_brp_v1':'gridex_brp_changes.registered_brp_v1'
  return (await db.query<{result:unknown}>('select '+fn+'($1,$2,$3,$4,$5,$6) as result',[
    company.company,environment,grid.ediel,grid.area,direction,marketMidnight(stockholmDay(day)),
  ])).rows[0].result
}
async function owner(grid=GRID){
  const res=await db.query<{id:string}>('insert into public.platform_grid_owners(name,ediel_id,market_actor_id) values ($1,$2,$3) returning id',
    ['Syntetisk '+grid.ediel,grid.ediel,grid.actor])
  await db.query('insert into public.platform_grid_areas(grid_area_code,grid_owner_id) values ($1,$2)',[grid.area,res.rows[0].id])
}
async function approve(changes:Record<string,unknown>={}){
  const reg=await must(national(changes))
  return {...reg,...await must(reviewBrp(db,A,reg))}
}

it('kräver rätt bolag, behörighet och oförändrat original även för Sverige',async()=>{
  const reg=await must(national())
  expect(await must(national())).toMatchObject({status:'existing',registrationId:reg.registrationId})
  expect((await national({},A,B.registrar)).error?.code).toBe('42501')
  expect((await reviewBrp(db,A,reg,'approve',B.reviewer)).error?.code).toBe('42501')
  expect((await reviewBrp(db,A,{...reg,sourceSha256:'0'.repeat(64)})).error?.code).toBe('22023')
  expect((await reviewBrp(db,B,reg)).error?.code).toBe('P0002')
  expect(await choose('consumption')).toMatchObject({status:'held',missing:['registered_brp_not_approved']})
  // Den som registrerade får själv godkänna. Ägarbeslut: ingen andra person krävs.
  await must(reviewBrp(db,A,reg,'approve',A.registrar))
  const list=(company= A)=>must(call(db,'service_role','ediel_list_company_brp_v1',{p_company_id:company.company,p_actor_user_id:company.registrar}))
  expect(await list()).toMatchObject([{status:'approved',direction:'both',gridAreaCode:null,dsoEdielId:null,sourceSha256:reg.sourceSha256}])
  expect(await list(B)).toEqual([])
  expect((await db.query('select count(*)::int as n from public.audit_logs where company_id=$1 and entity_id=$2 and action like $3',[A.company,reg.registrationId,'ediel.company_brp.%'])).rows).toEqual([{n:2}])
})

it('följer nya områden utan ny granskning och visar korrekt källa för kundens avtal',async()=>{
  const {registryGroundId}=await approve()
  expect(await choose('production',OTHER_GRID)).toMatchObject({status:'held'})
  await owner();await owner(OTHER_GRID)
  for(const grid of [GRID,OTHER_GRID])for(const direction of ['consumption','production']){
    const chosen=await choose(direction,grid)
    expect(chosen).toMatchObject({status:'authorized',direction,brpEdielId:BRP.ediel,registryGroundId})
    expect(await choose(direction,grid,0,A,'test',true)).toEqual(chosen)
    expect(await choose(direction,grid,0,B)).toMatchObject({status:'held'})
    expect(await choose(direction,grid,0,A,'production')).toMatchObject({status:'held'})
  }
  expect(await choose('consumption',{...GRID,ediel:OTHER_GRID.ediel})).toMatchObject({status:'held'})
  expect(await choose('unknown')).toMatchObject({status:'held'})
  expect(await must(brpFieldSource(db,A,stockholmDay(14)))).toMatchObject({status:'authorized',companyId:A.company,
    brpEdielId:BRP.ediel,registryGroundId,sourceKind:'registered_company_brp'})
  expect(await must(brpFieldSource(db,B,stockholmDay(14)))).toMatchObject({status:'held'})
  expect((await db.query('select count(*)::int as n from gridex_brp_changes.events')).rows).toEqual([{n:0}])
})

it('tillämpar undantag bara för rätt område, riktning och hela marknadsdygn',async()=>{
  await owner();await owner(OTHER_GRID)
  await approve({validFrom:stockholmDay(-5),validThrough:stockholmDay(5)})
  await approvedBrp(db,A,{validFrom:stockholmDay(-2),validThrough:stockholmDay(2),brpEdielId:OTHER_BRP.ediel})
  for(const day of [-6,-5,-3,-2,0,2,3,5,6]){
    const chosen=await choose('consumption',GRID,day)
    expect(chosen).toMatchObject(Math.abs(day)>5?{status:'held'}:{status:'authorized',brpEdielId:Math.abs(day)<=2?OTHER_BRP.ediel:BRP.ediel})
  }
  expect(await choose('production')).toMatchObject({brpEdielId:BRP.ediel})
  expect(await choose('consumption',OTHER_GRID)).toMatchObject({brpEdielId:BRP.ediel})
  const duplicate=await must(national({validFrom:stockholmDay(5)}))
  expect((await reviewBrp(db,A,duplicate)).error?.code).toBe('23505')
})

it('stoppar återkallelse, motstridiga underlag, utgången behörighet och ändrade marknadsuppgifter',async()=>{
  await owner()
  const reg=await approve()
  const local=await approvedBrp(db,A,{brpEdielId:OTHER_BRP.ediel})
  await revokeBrp(db,A,local.registrationId)
  expect(await choose('consumption')).toMatchObject({status:'held'})
  expect(await choose('production')).toMatchObject({status:'authorized'})
  await db.query('update public.platform_actor_roles set is_active=false where actor_id=$1',[BRP.actor])
  expect(await choose('production')).toMatchObject({status:'held'})
  await revokeBrp(db,A,reg.registrationId)
  expect(await choose('production')).toMatchObject({status:'held'})
  for(const change of [{direction:'production'},{dsoEdielId:GRID.ediel},{gridAreaCode:GRID.area},{brpEdielId:GRID.ediel}]){
    expect((await national(change)).error?.code).toBe('22023')
  }
})

it('S05 kräver en och samma balansansvarig i båda riktningarna under hela perioden',async()=>{
  await owner()
  await approve()
  const sender=async(company=A,brp=BRP.ediel)=>(await db.query("select gridex_utilts_binding.s05_sender_registered_v1($1,'test',$2) as ok",
    [company.company,JSON.stringify({sender:brp,gridAreaId:GRID.area,periodStart:marketMidnight(stockholmDay(0)),periodEnd:marketMidnight(stockholmDay(5))})])).rows
  expect(await sender()).toEqual([{ok:true}])
  expect(await sender(B)).toEqual([{ok:false}])
  expect(await sender(A,OTHER_BRP.ediel)).toEqual([{ok:false}])
  await approvedBrp(db,A,{brpEdielId:OTHER_BRP.ediel,validFrom:stockholmDay(2),validThrough:stockholmDay(2)})
  expect(await sender()).toEqual([{ok:false}])
})

it('bevarar tidigare källor och spärrar när den avtalade uppgiften är en annan',async()=>{
  await owner()
  const {registryGroundId}=await approve()
  const signed=async ()=>(await db.query(`select gridex_brp_declaration_intake.scope_v1($1,'test',$2,$3,document_sha256,'9') as value
    from public.customer_contracts where id=$2`,[A.company,A.contract,registryGroundId])).rows
  const verify=async(brp:string)=>(await db.query(`select gridex_brp_changes.match_national_source_v1($1,'test',$2,$3,null,now(),$4) as answer`,
    [A.company,A.point,A.contract,JSON.stringify({status:'authorized',legalReceiverId:GRID.ediel,gridArea:GRID.area,brpEdielId:brp})])).rows
  expect(await verify(BRP.ediel)).toMatchObject([{answer:{status:'authorized',brpEdielId:BRP.ediel}}])
  expect(await verify(OTHER_BRP.ediel)).toMatchObject([{answer:{status:'held',missing:['registered_brp_conflict']}}])
  // Den äldre deklarationen kräver dessutom ett eget nätintyg.
  expect(await signed()).toEqual([{value:null}])
  await db.exec(`create or replace function gridex_network_registry_sources.network_for_company_v1(c uuid, network_id text, env text)
    returns jsonb language sql as $f$ select jsonb_build_object('status','authorized')
      where c='${A.company}' and network_id='${GRID.ediel}' and env='test' $f$`)
  expect(await signed()).toMatchObject([{value:{brpEdielId:BRP.ediel,registryGroundId}}])
  await approvedBrp(db,A,{brpEdielId:OTHER_BRP.ediel})
  expect(await signed()).toEqual([{value:null}])
  expect(await verify(BRP.ediel)).toMatchObject([{answer:{status:'held'}}])
})

it('Z09B kräver egen händelse, leverans, rätt balansansvarig, månadsskifte och anmälningstid',async()=>{
  await owner()
  const {registryGroundId}=await approve()
  // Ny transaktion efter registreringens verkliga tidstämpel, precis som i drift.
  await db.exec('commit; begin')
  // Samma syntetiska leverans som övriga prov. Ersätt endast uppströms kvittot,
  // aldrig kontrollen av händelsen, anläggningen, leverantören eller tidsfristen.
  const {period}=await seedRunningSupply(db,A)
  await db.exec(`create or replace function gridex_received_sources.supply_period_source_basis_v1(
    p_company_id uuid, p_period_id uuid, p_start timestamptz, p_end timestamptz) returns jsonb language sql as $f$
    select jsonb_build_object('qualified',true,'companyId',s.company_id,'customerId',s.customer_id,'meteringPointId',s.metering_point_id,
      'legalActorId','${A.legalActor}','siteId','${A.site}','marketStateVersion',1,'sourceMessageId',s.source_message_id,
      'dsoEdielId','${GRID.ediel}','sourceObjects',jsonb_build_array(jsonb_build_object('point','${A.pointId}','identityAgency','9','gridArea','${GRID.area}')))
    from public.customer_supply_periods s where s.id=p_period_id and s.company_id=p_company_id $f$`)
  const current=async(brp:string,company=A)=>(await db.query(`select gridex_brp_changes.supply_registry_basis_v1(
    $1,'test',$2,$3,$4,$5,$6,now()) as basis`,[company.company,A.point,period,GRID.ediel,GRID.area,brp])).rows
  expect(await current(BRP.ediel)).toMatchObject([{basis:{registryGroundId}}])
  expect(await current(OTHER_BRP.ediel)).toEqual([{basis:null}])
  expect(await current(BRP.ediel,B)).toEqual([{basis:null}])
  const event=async(offset:string)=>(await db.query<{id:string}>(`insert into gridex_brp_changes.events(
      company_id,environment,supply_period_id,customer_id,metering_point_id,legal_actor_id,legal_sender_id,point_id,identity_agency,registry_ground_id,
      supply_source_message_id,supply_state_version,effective_at,brp_contract_reference,brp_contract_sha256,brp_contract_version,
      market_decision_reference,source_reference,source_sha256,source_version,approved_by,approved_at)
      select s.company_id,'test',s.id,s.customer_id,s.metering_point_id,$2,$3,$4,'9',$5,s.source_message_id,1,
       (date_trunc('month',now() at time zone 'Etc/GMT-1')+$6::interval) at time zone 'Etc/GMT-1',
       'prov',repeat('a',64),'1','prov','prov '||$6::interval,repeat('d',64),'1',$7,now()
       from public.customer_supply_periods s where s.id=$1 returning id`,[period,A.legalActor,A.supplier,A.pointId,registryGroundId,offset,A.reviewer])).rows[0].id
  const evaluate=async(id:string)=>(await db.query('select gridex_brp_changes.context_v1($1,$2,$3,true) as value',[A.company,id,A.registrar])).rows
  expect(await evaluate(A.point)).toMatchObject([{value:{status:'held'}}])
  const future=await event('3 months')
  const first=await evaluate(future)
  expect(first).toMatchObject([{value:{status:'authorized',brpEdielId:BRP.ediel,registryGroundId}}])
  io.rpc.mockImplementation((name:string,args:Record<string,unknown>)=>call(db,'service_role',name,args))
  const prepare=(eventId:string)=>prepareAndQueueBrpChangeZ09({companyId:A.company,eventId,actorUserId:A.registrar})
  const midMonth=await event('3 months 1 day')
  const late=await event('1 month')
  await expect(prepare(midMonth)).resolves.toEqual({status:'held',missing:['z09b_month_start_required']})
  expect(io.rpc).toHaveBeenCalledWith('ediel_brp_change_notice_exemption_v1',{p_company_id:A.company,p_event_id:midMonth})
  expect(await evaluate(late)).toMatchObject([{value:{status:'held',missing:['one_calendar_month_notice_boundary']}}])
  await expect(prepare(late)).resolves.toEqual({status:'held',missing:['one_calendar_month_notice_boundary']})
  expect(io.route).not.toHaveBeenCalled()
  io.route.mockRejectedValueOnce(new Error('synthetic_stop_before_route'))
  await expect(prepare(future)).rejects.toThrow('synthetic_stop_before_route')
  expect(io.route).toHaveBeenCalledTimes(1)
  expect(io.intent).not.toHaveBeenCalled()
  expect(io.queue).not.toHaveBeenCalled()
  await approvedBrp(db,A,{brpEdielId:OTHER_BRP.ediel})
  expect(await evaluate(future)).toMatchObject([{value:{status:'held',missing:['registered_brp_conflict']}}])
})
