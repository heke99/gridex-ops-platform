// r4456: NY.53, NY.58, NY.63, PB.03
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { A, B, BRP, OTHER_BRP, approvedBrp, call, createRegisteredSupplyDatabase, GRID, must } from './helpers/registeredSupplyBasisFixture'
import { GRIDEX, GRIDEX_ACTOR, REGISTRAR, refusal, seed, uid } from './helpers/newBusinessGateDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'

it('ansluter två bolag och egen handel med varsin balansansvarig och avslutar bara det första uppdraget', async () => {
  // Bara lokal PGlite. Fixturens testprofiler behålls och tre nya profiler skapas i den andra miljön.
  const db = await createRegisteredSupplyDatabase()
  const own = { ...A, company:GRIDEX, legalActor:GRIDEX_ACTOR, supplier:'21660', registrar:uid(91), reviewer:uid(92) }
  const companies = [[A,BRP.ediel],[B,OTHER_BRP.ediel],[own,'33333']] as const
  const environment = 'production'
  try {
    await db.exec('set check_function_bodies=on')
    for (const migration of [
      '20270110000000_agent_mandate','20270110001000_agent_notice','20270110002000_agent_evidence',
      '20270110003000_agent_handover_task','20270110004000_current_handover','20270110005000_lock_active_evidence',
      '20270110006000_publication_deadline','20270110010000_agent_handover','20270110020000_supplier_guide',
      '20270110031000_supplier_agent_setting','20270110032000_agent_transfer','20270110040000_expected_areas','20270110041000_supplier_audit',
    ]) await db.exec(readFileSync('supabase/migrations/'+migration+'.sql','utf8'))

    await seed(db,`
      insert into auth.users(id,email_confirmed_at) values ('${REGISTRAR}',now()),('${own.registrar}',now()),('${own.reviewer}',now());
      insert into user_profiles(id,user_status) values ('${REGISTRAR}','active'),('${own.registrar}','active'),('${own.reviewer}','active');
      insert into admin_users(user_id,role,is_active) values ('${REGISTRAR}','super_admin',true);
      insert into companies(id,name,status,is_active) values ('${GRIDEX}','Egen handel','active',true);
      insert into platform_market_actors(id,name,status,match_status) values ('${uid(93)}','Tredje','active','verified');
      insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${uid(93)}','EdielId','33333',true);
      insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${uid(93)}','balance_responsible',true);
      ${[own.registrar,own.reviewer].map(user=>`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values ('${GRIDEX}','${user}','admin','active',true,now());
        insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select '${user}','${GRIDEX}',p.id,p.key,'allow','active',true from permissions p where p.is_active`).join(';')};
      ${companies.map(([t])=>`
        update companies set production_ediel_id='${t.supplier}' where id='${t.company}';
        insert into platform_market_actors(id,name,status,match_status) values ('${t.legalActor}','Aktör ${t.supplier}','active','verified');
        insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${t.legalActor}','EdielId','${t.supplier}',true);
        insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${t.legalActor}','electricity_supplier',true)`).join(';')}`)
    await db.exec(addProductionConstraints(false))
    await db.exec('begin')
    const rpc = <T,>(name:string,args:Record<string,unknown>) => must(call<T>(db,'service_role',name,args))
    const areas = (company:string) => rpc('gridex_admin_supplier_areas_v1',{p_company_id:company,p_environment:environment})
    await rpc('gridex_admin_set_platform_agent_v1',{p_environment:environment,p_ediel_id:own.supplier,p_actor_user_id:REGISTRAR})
    const relations = new Map<string,string>()
    for (const [t,brpEdielId] of companies) {
      const company = {p_company_id:t.company,p_actor_user_id:REGISTRAR}
      const created = await rpc<{relationId:string|null;edielId:string}>('gridex_admin_prepare_supplier_v2',{...company,
        p_payload:{environment,validFrom:'2026-01-19T00:00:00+01:00',actorId:t.legalActor,roles:['electricity_supplier'],path:'new',
          capabilities:[{messageFamily:'PRODAT',messageCode:'Z03',direction:'outbound'}]}})
      expect(created.edielId).toBe(t.supplier)
      if (t.company===GRIDEX) expect(created.relationId).toBeNull()
      else {
        expect(created.relationId).toBeTruthy()
        relations.set(t.company,created.relationId!)
        await rpc('gridex_admin_set_agent_start_notice_v1',{...company,p_relation_id:created.relationId,p_notice_on:'2026-01-05'})
      }
      await rpc('gridex_admin_set_supplier_areas_v1',{...company,p_environment:environment,p_codes:[GRID.area]})
      expect(await areas(t.company)).toMatchObject({ready:false,areas:[{consumption:null,production:null}]})
      for (const direction of ['consumption','production']) await approvedBrp(db,t,{environment,brpEdielId,direction})
      expect(await areas(t.company)).toMatchObject({ready:true,areas:[{code:GRID.area,consumption:brpEdielId,production:brpEdielId}]})
    }
    const peers = async () => Promise.all(['tenant_ediel_profiles','tenant_actor_identifiers','tenant_actor_roles','tenant_message_capabilities',
      'tenant_counterparty_relations','ediel_supplier_areas','gridex_brp_changes.registry_registrations','ediel_agent_handover_tasks'].map(async table =>
      (await db.query(`select to_jsonb(t) as data from ${table} t where company_id in ($1,$2) order by to_jsonb(t)::text`,[B.company,GRIDEX])).rows))
    const before = await peers()
    const close = (company:string) => db.query('select gridex_admin_close_agent_mandate_v1($1,$2,$3,$4,$5,$6)',
      [company,relations.get(A.company),'2026-03-16','2026-03-29','Överlämning dokumenterad',REGISTRAR])
    for (const peer of [B.company,GRIDEX]) expect((await refusal(db,()=>close(peer)))?.message).toContain('not_found')
    await close(A.company)
    expect(await peers()).toEqual(before)
    expect((await db.query(`select company_id,is_enabled,valid_to from tenant_counterparty_relations
      where environment='production' and relation_type='ediel_transport_agent' order by company_id`)).rows).toEqual([
      {company_id:A.company,is_enabled:false,valid_to:new Date('2026-03-29T22:00:00Z')},
      {company_id:B.company,is_enabled:false,valid_to:null},
    ])
    expect((await db.query('select company_id,relation_id,status from ediel_agent_handover_tasks')).rows)
      .toEqual([{company_id:A.company,relation_id:relations.get(A.company),status:'open'}])
    for (const [t,id] of companies.slice(1)) expect(await areas(t.company)).toMatchObject({ready:true,areas:[{consumption:id,production:id}]})
    await db.exec('rollback')
  } finally { await db.close() }
},300000)
