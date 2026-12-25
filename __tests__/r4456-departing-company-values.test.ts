// r4456: NY.53, NY.54, NY.58, B14, B15
// Ett sent E66 för en redan levererad dag. Nätet och mottagningsbevisen
// är syntetiska. Kvalificering, mätvärdeslagring och läsfilter är ordinarie.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { companies, gridex as own, clientA as a, id, NETWORK, smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { meterDay, setupMeters } from './helpers/agentMeterDay'
import { APPROVER, REGISTRAR, seed } from './helpers/newBusinessGateDatabase'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { addProductionConstraints } from './helpers/r443ProductionForm'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const stack = createNativeRestStack()
const accounts = companies.map((c,i) => ({
  c,customer:id(501+i),site:id(511+i),point:id(521+i),kwh:i+1,
  facility:['735999888000000017','735999888000000024','735999888000000031'][i],
}))
const sql = async <T>(query:string,args:unknown[]=[]) => (await stack.db().query<T>(query,args)).rows
beforeAll(async()=>{
  for(const [key,value] of Object.entries(smtpEnvironment)) vi.stubEnv(key,value)

  await stack.start(async db => {
    await loadRetentionCatalogs(db)
    await db.exec(readFileSync('supabase/migrations/20261223700300_ediel_rule_edition_z13s_repeat.sql','utf8'))
    await insertMigrationReferenceRows(db, ['public.ediel_rule_packs','public.ediel_rule_pack_sources',
      'gridex_ediel_readiness.source_editions','gridex_correction_process.epochs',
      'gridex_ediel_transport.technical_expectation_editions','gridex_ediel_ack_guide.editions',
      'gridex_ediel_ack_guide.edition_extensions','gridex_ediel_ack_guide.err_reason_source_editions'])
    await setupMeters(db)
    await db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1()')
    await seed(db,`
      ${[REGISTRAR,APPROVER].map(actor=>`
        insert into auth.users(id,email_confirmed_at) values ('${actor}',now());
        insert into user_profiles(id,user_status) values ('${actor}','active');
        insert into admin_users(user_id,role,is_active) values ('${actor}','super_admin',true)`).join(';')};
      insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,source,is_verified,valid_from)
        values ('${own.actor}','EdielId','${own.ediel}','manual',true,'2025-01-01');
      insert into permissions(key,name,is_active) select key,key,true from unnest(array[
        'ediel.read','metering.read','metering.write','communication.write','communication.read','customers.read']) key on conflict do nothing;
      ${accounts.map(({c,customer,site,point,facility})=>`
        insert into auth.users(id,email_confirmed_at) values ('${c.actor}',now());
        insert into user_profiles(id,user_status) values ('${c.actor}','active');
        insert into companies(id,name,status,lifecycle_status,is_active) values ('${c.id}','${c.key}','active','active',true);
        insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key)
          values ('${c.id}','${c.actor}','company_admin','active',true,now(),'company_admin');
        insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
          select '${c.actor}','${c.id}',p.id,p.key,'allow','active',true from permissions p
          where p.key in ('ediel.read','metering.read','metering.write','communication.write','communication.read','customers.read');
        insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
          values ('${c.id}','test','${c.actor}','EdielId','${c.ediel}','2025-01-01');
        insert into tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from)
          values ('${c.id}','test','electricity',true,'2025-01-01');
        insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
          values ('${c.id}','test','${c.actor}','electricity_supplier','2025-01-01');
        insert into grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code)
          values ('${c.grid}','${c.id}','Provnät','${NETWORK}','test',true,'active','TES');
        insert into customers(id,company_id,customer_number) values ('${customer}','${c.id}','Provkund');
        insert into customer_sites(id,company_id,customer_id,facility_id,grid_owner_id)
          values ('${site}','${c.id}','${customer}','${facility}','${c.grid}');
        insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,
            ediel_metering_point_id,meter_point_id,grid_owner_id,grid_owner_ediel_id,grid_area_code)
          values ('${point}','${c.id}','${customer}','${site}','${site}','${facility}','${facility}','${facility}','${c.grid}','${NETWORK}','TES')
      `).join(';')};
      insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values ('${a.id}','${REGISTRAR}','admin','active',true,now()),('${a.id}','${APPROVER}','admin','active',true,now());
      insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select '${APPROVER}','${a.id}',id,key,'allow','active',true from permissions where key='metering.write';
      ${companies.slice(1).map(c=>`
        insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,
          is_enabled,valid_from,valid_to,edi_agreement_reference,edi_agreement_signed_on,mandate_roles,svk_approved_on)
          values ('${c.id}','test','${own.actor}','ediel_transport_agent',true,'2025-01-01',
          ${c===a ? "'2026-12-06T23:00:00Z'" : 'null'},'EDI-${c.ediel}','2025-01-01','{electricity_supplier}','2025-01-01')`).join(';')}`)
  })
  await stack.db().exec(addProductionConstraints(false))
},360_000)
afterAll(async()=>{
  await stack.stop()
  vi.unstubAllEnvs()

  expect(stack.unsupported).toEqual([])
  expect(delivery).not.toHaveBeenCalled()
})

const [,departing] = accounts
async function deliver({c,customer,site,point,facility,kwh}:typeof departing,date:string,agent:string,actor=c.actor) {
  return meterDay(stack.db(),{ companyId:c.id, actorUserId:actor,pointId:point, external:facility,
    customerId:customer,siteId:site,gridId:c.grid,sender:c.ediel,agent,receiver:NETWORK},date,kwh)
}
async function visible(actor:string) {
  return stack.db().transaction(async tx => {
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({role:'authenticated',sub:actor})])
    await tx.exec('set local role authenticated; set local row_security=on')
    return (await tx.query('select company_id,count(*)::int hours from normalized_metering_values group by company_id')).rows
  })
}
const receipts = () => sql(`select m.receiver_ediel_id,r.status,r.reason,t.status tech,m.status original,
    (select count(*)::int from normalized_metering_values v where v.source_message_id=m.id) hours
    from ediel_messages m join gridex_ediel_inbound_context.receipts r on r.source_message_id=m.id
    left join gridex_ediel_technical_ack.sources t on t.source_message_id=m.id
    where m.company_id=$1 order by m.message_received_at`,[a.id])

it('bevarar äldre mätvärden på rätt bolag efter att A:s uppdrag upphört',async()=>{
  for (const account of accounts) {
    expect((await deliver(account,'2026-11-30',account===departing?a.ediel:own.ediel)).count).toBe(24)
  }
  await expect(deliver(departing,'2026-12-01',own.ediel)).rejects.toMatchObject({cause:{message:'ediel_inbound_legal_context_required'}})
  const held = {receiver_ediel_id:own.ediel,status:'held',reason:'ediel_inbound_legal_context_required',tech:'held',original:'received',hours:0}
  const processed = {receiver_ediel_id:a.ediel,status:'ready',reason:null,tech:'ready',original:'received',hours:24}
  expect(await receipts()).toEqual([processed,held])
  for (const c of companies) expect(await visible(c.actor)).toEqual([{company_id:c.id,hours:24}])
  const stored = await sql(`select v.company_id,v.customer_id,count(*)::int hours,sum(v.quantity_kwh)::int kwh,
    min(v.period_start) first,max(v.period_end) last
    from normalized_metering_values v join ediel_messages m on m.id=v.source_message_id and m.company_id=v.company_id
    where m.direction='inbound' and m.message_code='E66' and m.message_received_at>'2026-12-06T23:00:00Z'
    group by v.company_id,v.customer_id order by v.company_id`)
  expect(stored).toEqual(accounts.map(account=>({
    company_id:account.c.id,customer_id:account.customer,hours:24,kwh:24*account.kwh,
    first:new Date('2026-11-29T23:00:00Z'),last:new Date('2026-11-30T23:00:00Z'),
  })))
  const closed = await stack.db().transaction(async tx=>{
    await tx.exec("set local role service_role; set local request.jwt.claims='{\"role\":\"service_role\"}'")
    return (await tx.query(`select canonical_transition_tenant_lifecycle($1,'closed',0,'Prov av slutförd överlämning',$2,'synthetic-18-12') v`,[a.id,REGISTRAR])).rows
  })
  expect(closed).toMatchObject([{v:{changed:true,status:'closed',company_id:a.id}}])
  await expect(deliver(departing,'2026-12-02',own.ediel)).rejects.toMatchObject({cause:{message:'ediel_inbound_legal_context_required'}})
  await expect(deliver(departing,'2026-12-03',a.ediel)).rejects.toMatchObject({cause:{message:'ediel_technical_ack_current_actor_required'}})
  expect(await receipts()).toEqual([processed,held,held,{...processed,hours:0}])
  await expect(deliver(departing,'2026-12-04',a.ediel,REGISTRAR)).rejects.toThrow('utilts_execution_actor_forbidden')
  expect((await deliver(departing,'2026-12-05',a.ediel,APPROVER)).count).toBe(24)
  expect(await receipts()).toEqual([processed,held,held,{...processed,hours:0},{...processed,hours:0},processed])
  for (const c of companies) expect(await visible(c.actor)).toEqual(c===a?[]:[{company_id:c.id,hours:24}])
},300_000)
