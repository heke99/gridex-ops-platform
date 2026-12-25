// r4456: NY.19, NY.35, SV.08
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { pendingConsumption } from './helpers/productionReference'
import { seed } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { companies, noticeWire, receive, smtpEnvironment, startSupplyReceptionStack } from './helpers/supplyReceptionStack'
const io=vi.hoisted(()=>({db:null as unknown as PGlite}))
vi.mock('nodemailer',()=>({default:{createTransport(){throw Error('delivery_forbidden')}}}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>{
  const client=pgliteServiceClient(()=>io.db)
  return {supabaseService:{from:client.from,rpc:(name:string,args?:Record<string,unknown>)=>{
    const reply=client.rpc(name,args)
    return Object.assign(reply,{abortSignal:()=>reply})
  }}}
})
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
const [c,b,third]=companies
const artifact=randomUUID(), ground=randomUUID(), point=randomUUID()
let message:string
const link=async (co=c, reason='Kontrollerat mot inkommen anvisning', actor=co.actor) =>
  io.db.transaction(async tx=>{
    await tx.exec("set local role service_role")
    return tx.query<{v:boolean}>('select public.gridex_link_received_supply_ground_v1($1,$2,$3,$4,$5) v',[co.id,actor,message,artifact,reason])
  })
beforeAll(async()=>{
  for(const [key,value] of Object.entries(smtpEnvironment)) vi.stubEnv(key,value)
  io.db=await startSupplyReceptionStack(async db=>{
    for(const name of ['20261227000000_ediel_supply_reception','20270110120000_last_resort_role','20270120330000_ediel_match_production_reference',
      '20270120335000_ediel_saved_production_reference','20270120433001_ediel_first_production_reference']) await applyForwardMigration(db,name)
    await applyForwardMigration(db,'20270120541600_late_supply_ground')
    await applyForwardMigration(db, '20270120602000_ediel_prodat_receive_every_subtype')
  })
  await pendingConsumption(io.db,c,'735123456789012352')
  await seed(io.db,['tenant_actor_identifiers','tenant_actor_roles','tenant_ediel_profiles'].map(t=>
    `update ${t} set valid_from='2026-01-01' where company_id='${c.id}'`).join(';'))
  const wire=noticeWire(c,{subtype:'A',document:'202612221200',start:'202701150000'})
  message=await receive(io.db,c,wire,'2026-12-22T11:05:00Z')
  await processInboundEdielMessage({actorUserId:c.actor,edielMessageId:message})
  await seed(io.db,`
   insert into permissions(key,name,is_active) select key,key,true from unnest(array['contracts.read','metering.write','ediel.regulated_supply.review']) key on conflict do nothing;
   insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select '${c.actor}','${c.id}',p.id,p.key,'allow','active',true from permissions p where p.key in ('contracts.read','metering.write','ediel.regulated_supply.review') on conflict do nothing;
   insert into gridex_received_sources.regulated_supply_ground_versions(id,company_id,environment,legal_actor_id,dso_actor_id,grid_area_code,process,
    bilateral_agreement_id,source_reference,source_sha256,legal_decision_reference,registry_version,approved_by,approved_at,valid_from)
   values ('${ground}','${c.id}','test','${c.actor}',gen_random_uuid(),'TES','assigned_supply',gen_random_uuid(),'synthetic',repeat('a',64),'x','v1','${c.actor}','2026-12-22T11:10:00Z','2026-01-01');
   insert into gridex_regulated_supply.origins(ground_id,company_id,artifact_id,review_id,ground_binding)
    values ('${ground}','${c.id}','${artifact}',gen_random_uuid(),'{}');
   with w as (select gridex_received_sources.normal_switch_wire_v1(raw_payload) wire from ediel_messages where id='${message}')
   insert into metering_points(id,company_id,customer_id,site_id,ediel_metering_point_id,metering_point_id,grid_owner_ediel_id,grid_area_code)
    select '${point}','${c.id}',gen_random_uuid(),gen_random_uuid(),wire#>>'{objects,0,point}',wire#>>'{objects,0,point}',wire->>'sender',wire#>>'{objects,0,gridArea}' from w;
   insert into customers(id,company_id,customer_type,full_name,personal_number) select customer_id,company_id,'private','Synthetic Customer','199001011234' from metering_points where id='${point}';
   insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
    select g.dso_actor_id,'EdielId',mp.grid_owner_ediel_id,true from gridex_received_sources.regulated_supply_ground_versions g
    join metering_points mp on mp.id='${point}' where g.id='${ground}';
   insert into tenant_bilateral_agreements(id,company_id,environment,counterparty_actor_id,capability_code,terms,is_enabled,valid_from,source_reference)
    select bilateral_agreement_id,company_id,environment,dso_actor_id,process,'{}',true,valid_from,source_reference
    from gridex_received_sources.regulated_supply_ground_versions where id='${ground}'`)
  // The issuer's approval is a fixture. The success path invokes the actual
  // period writer, which also has to produce a matching effect receipt.
  await io.db.exec(`create or replace function gridex_regulated_supply.ground_wire_current_v1(ground uuid,company uuid,point uuid,effective timestamptz,own jsonb)
   returns boolean language sql as $$select ground='${ground}' and point='${point}' and company='${c.id}'$$;
   alter function public.ediel_apply_supply_source_v1(uuid,uuid,uuid) rename to fixture_apply_supply;
   create table public.test_period_calls(message uuid);
   create or replace function public.ediel_apply_supply_source_v1(p_company_id uuid,p_source_message_id uuid,p_actor_user_id uuid) returns jsonb language plpgsql as $$
    begin
     if (select gridex_regulated_supply.source_capability_v1(m)#>>'{objects,0,profileVersionId}' from public.ediel_messages m where id=p_source_message_id)
       is distinct from '${ground}' then raise exception 'missing_link';end if;
     insert into public.test_period_calls values(p_source_message_id);
     case current_setting('fixture.period',true)
      when 'hold' then return '{"applied":false}';
      when 'missing' then return '{"applied":true}';
      when 'other' then return '{"applied":true,"partition":[{"disposition":"applied","object":{"registers":[{"segmentIndex":-1}]}}]}';
      else return public.fixture_apply_supply(p_company_id,p_source_message_id,p_actor_user_id);
     end case;
    end$$;`)
},300000)
afterAll(async()=>{vi.unstubAllEnvs();await io.db?.close()})
it('nekar fel bolag, fel handläggare och tomt skäl',async()=>{
  for(const other of [b,third]) {
    await expect(link(other)).rejects.toThrow()
    await expect(link(c,undefined,other.actor)).rejects.toThrow()
  }
  await expect(link(c,'  ')).rejects.toThrow()
})
it.each(['hold','other','missing'])('rullar tillbaka både koppling och effekt vid %s',async mode=>{
  await io.db.query("select set_config('fixture.period',$1,false)",[mode])
  try {
    await expect(link()).rejects.toThrow('supply_link_not_applied')
    expect((await io.db.query('select * from gridex_regulated_supply.late_links')).rows).toEqual([])
    expect((await io.db.query('select * from test_period_calls')).rows).toEqual([])
  } finally {await io.db.exec("reset fixture.period")}
})
it('kan inte starta en leverans efter att avtalet med nätägaren har stängts',async()=>{
  const agreement = `where id=(select bilateral_agreement_id from gridex_received_sources.regulated_supply_ground_versions where id='${ground}')`
  await seed(io.db,'update tenant_bilateral_agreements set is_enabled=false '+agreement)
  try {
    await expect(link()).rejects.toThrow('supply_link_not_applied')
    expect((await io.db.query('select * from gridex_regulated_supply.late_links')).rows).toEqual([])
  } finally {await seed(io.db,'update tenant_bilateral_agreements set is_enabled=true '+agreement)}
})
it('kräver koppling, loggar skälet och går genom leveransflödet bara en gång',async()=>{
  expect((await io.db.query('select gridex_regulated_supply.source_capability_v1(m) v from public.ediel_messages m where id=$1',[message])).rows).toEqual([{v:null}])
  expect((await link()).rows).toEqual([{v:true}])
  expect((await link()).rows).toEqual([{v:true}])
  expect((await io.db.query('select * from test_period_calls')).rows).toEqual([{message}])
  expect((await io.db.query("select metering_point_id from customer_supply_periods where company_id=$1 and source_message_id=$2",[c.id,message])).rows)
    .toEqual([{metering_point_id:point}])
  expect((await io.db.query('select company_id,actor_id,reason from gridex_regulated_supply.late_links')).rows)
    .toEqual([{company_id:c.id,actor_id:c.actor,reason:'Kontrollerat mot inkommen anvisning'}])
},60000)
