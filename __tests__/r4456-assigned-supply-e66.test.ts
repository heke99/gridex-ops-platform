// r4456: 19.0, 15.4, NY.29, NY.54
import { applyForwardMigration } from './helpers/forwardMigration'
import { randomUUID } from 'node:crypto'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { pendingConsumption } from './helpers/productionReference'
import { seed } from './helpers/newBusinessGateDatabase'
import { meterDay } from './helpers/agentMeterDay'
import { productionForm } from './helpers/r443ProductionForm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { smtpEnvironment, gridex, noticeWire, NETWORK } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals, receive } from './helpers/agentSupplyChain'
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-01' })
beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  let installed = Date.parse('2026-11-20T08:00:00Z')
  const clock = vi.spyOn(Date,'now').mockImplementation(()=>++installed)
  try { await chain.start() } finally { clock.mockRestore() }
  await applyForwardMigration(stack.db(), '20270120600000_former_customer_billing_period')
  await applyForwardMigration(stack.db(), '20270120600001_e66_supply_observation')
  await applyForwardMigration(stack.db(), '20270120600002_e66_ownership_review')
  for (const c of productionForm.checks.filter(row => ['public.customer_operation_tasks','public.ediel_unresolved_items'].includes(row.table))) {
    await stack.db().exec(`alter table ${c.table} add constraint "r154_${c.name}" ${c.production} not valid`)
  }
}, 300000)
afterAll(async () => {
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})


it.each(principals.slice(0,3))('anvisad leverans via Z04A och Z26 i $key lagrar E66 utan att skapa avtal',async c=>{
  vi.setSystemTime(new Date('2027-01-16T08:00:00Z'))
  const db=stack.db(), ground=randomUUID(), artifact=randomUUID(), point=randomUUID()
  const external=['735999888000000017','735999888000000024','735999888000000031'][c.n-1]
  await pendingConsumption(db,c,external)
  const wire=noticeWire(c,{subtype:'A',document:'202612221200',start:'202701150000',point:external})
    .replace('+'+c.ediel+':14+','+'+gridex.ediel+':14+')
  const message=await receive(db,c,wire,'Z04','2026-12-22T11:05:00Z')
  await processInboundEdielMessage({actorUserId:c.actor,edielMessageId:message})

  await seed(db,`
   insert into permissions(key,name,is_active) select key,key,true from unnest(array['contracts.read','metering.write','ediel.regulated_supply.review']) key on conflict do nothing;
   insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select '${c.actor}','${c.id}',p.id,p.key,'allow','active',true from permissions p where p.key in ('contracts.read','metering.write','ediel.regulated_supply.review') on conflict do nothing;
   insert into gridex_received_sources.regulated_supply_ground_versions(id,company_id,environment,legal_actor_id,dso_actor_id,grid_area_code,process,
    bilateral_agreement_id,source_reference,source_sha256,legal_decision_reference,registry_version,approved_by,approved_at,valid_from)
   values ('${ground}','${c.id}','test','${c.actor}','00000000-0000-4000-8000-000000000910','TES','assigned_supply',gen_random_uuid(),'synthetic',repeat('a',64),'x','v1','${c.actor}','2026-12-22T11:10:00Z','2026-01-01');
   insert into gridex_regulated_supply.origins(ground_id,company_id,artifact_id,review_id,ground_binding)
    values ('${ground}','${c.id}','${artifact}',gen_random_uuid(),'{}');
   with w as (select gridex_received_sources.normal_switch_wire_v1(raw_payload) wire from ediel_messages where id='${message}')
   insert into metering_points(id,company_id,customer_id,site_id,ediel_metering_point_id,metering_point_id,grid_owner_ediel_id,grid_area_code)
    select '${point}','${c.id}',gen_random_uuid(),gen_random_uuid(),wire#>>'{objects,0,point}',wire#>>'{objects,0,point}',wire->>'sender',wire#>>'{objects,0,gridArea}' from w;
   insert into customers(id,company_id,customer_type,full_name,personal_number) select customer_id,company_id,'private','Synthetic Customer','199001011234' from metering_points where id='${point}';
   insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
    select g.dso_actor_id,'EdielId',mp.grid_owner_ediel_id,true from gridex_received_sources.regulated_supply_ground_versions g
    join metering_points mp on mp.id='${point}' where g.id='${ground}' on conflict do nothing;
   insert into tenant_bilateral_agreements(id,company_id,environment,counterparty_actor_id,capability_code,terms,is_enabled,valid_from,source_reference)
    select bilateral_agreement_id,company_id,environment,dso_actor_id,process,'{}',true,valid_from,source_reference
    from gridex_received_sources.regulated_supply_ground_versions where id='${ground}'`)

  await seed(db,`
    update metering_points set grid_owner_id='${c.grid}',customer_site_id=site_id,meter_point_id=ediel_metering_point_id where id='${point}';
    insert into customer_sites(id,company_id,customer_id,facility_id,grid_owner_id)
    select site_id,company_id,customer_id,ediel_metering_point_id,grid_owner_id from metering_points where id='${point}';
    insert into metering_period_attribution_settings(company_id,mode) values ('${c.id}','${c.n===3?'logg':'aktiv'}')`)
  // External authorisation is synthetic. The late link, supply writer,
  // receipt, market confirmation and metering applications are real.
  await db.exec(`create or replace function gridex_regulated_supply.ground_wire_current_v1(ground uuid,company uuid,point uuid,effective timestamptz,own jsonb)
    returns boolean language sql as $$select ground='${ground}' and point='${point}' and company='${c.id}'$$`)
  await db.transaction(async tx=>{
    await tx.exec('set local role service_role')
    expect((await tx.query('select public.gridex_link_received_supply_ground_v1($1,$2,$3,$4,$5) v',
      [c.id,c.actor,message,artifact,'Kontrollerad anvisning i lokalt prov'])).rows).toEqual([{v:true}])
  })
  const [period]=(await db.query<{id:string;customer_id:string;site_id:string}>(`select s.id,s.customer_id,m.site_id,s.contract_id,s.status from customer_supply_periods s
    join metering_points m on m.id=s.metering_point_id and m.company_id=s.company_id
    where s.company_id=$1 and s.source_message_id=$2 and s.metering_point_id=$3`,[c.id,message,point])).rows
  expect(period).toMatchObject({status:'confirmed_by_grid_owner',contract_id:null})
  if(c.n===3) await seed(db,`insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,market_start_at,market_end_at,status)
    values ('${c.id}',gen_random_uuid(),'${point}','2027-01-10','2027-01-10 00:00+01','2027-01-15 00:00+01','ended')`)
  const {source,count}=await meterDay(db,{companyId:c.id,actorUserId:c.actor,pointId:point,customerId:period.customer_id,siteId:period.site_id,
    gridId:c.grid,external,sender:c.ediel,agent:gridex.ediel,receiver:NETWORK},'2027-01-15',c.n)
  expect(count).toBe(24)
  expect((await db.query(`select customer_id,supply_period_id,count(*)::int hours from normalized_metering_values
    where company_id=$1 and source_message_id=$2 and metering_point_id=$3 group by 1,2`,[c.id,source,point])).rows)
    .toEqual([{customer_id:period.customer_id,supply_period_id:period.id,hours:24}])
  expect((await db.query('select id from billing_underlays where company_id=$1 and metering_point_id=$2',[c.id,point])).rows).toEqual([])
},180000)
