// r4456: 14.4, NY.53, NY.58, NY.68
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { renderToReadableStream } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { queue } from './helpers/responseStatusDatabase'
import { outboundMessage, BUILD, FINGERPRINT, platformEvidence } from './helpers/productionActivationDatabase'
import { applyForwardMigration, topLevelStatements } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { APPROVER, GRIDEX, GRIDEX_ACTOR, PLATFORM_ADMIN, REGISTRAR, SHARED_ADDRESS, approve, register, saveSystem, seed, uid } from './helpers/newBusinessGateDatabase'
import { A, B, BRP, GRID, OTHER_BRP, loadRetentionCatalogs, registerBrp, reviewBrp, must } from './helpers/registeredSupplyBasisFixture'

// Bara gränssnitten mot sessionen, Next och PostgREST ersätts. Guiden, formuläråtgärderna,
// driftprövningen och databasens regler körs i sin helhet i en lokal databas.
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '' }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ unstable_rethrow: (e:{url?:string}) => { if (e?.url) throw e }, redirect: (url: string) => { throw Object.assign(Error(url), { url }) } }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => {
  const guard = async () => ({ userId: io.user, roles: ['super_admin'] })
  return { requirePlatformAdminAccess: guard, requirePlatformAdminActionAccess: guard }
})
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => io.db)
  // Adaptern behöver två PostgREST-anrop till. overrideTypes ändrar bara typer i klienten.
  return { supabaseService: {
    from(table: string) {
      const query = client.from(table)
      return Object.assign(query, { overrideTypes: () => query })
    },
    rpc(name: string, args: Record<string, unknown>) {
      const result = client.rpc(name, args)
      return Object.assign(result, { single: async () => {
        const row = await result
        if (row.error) return row
        if (!Array.isArray(row.data) || row.data.length !== 1) throw Error('Väntade en rad från ' + name)
        return { ...row, data: row.data[0] }
      } })
    },
  } }
})

const own = { company: GRIDEX, supplier: '21660', legalActor: GRIDEX_ACTOR }
const companies = [own, A, B]
const environment = 'production'

async function setup(db: PGlite) {
  expect((await db.query('select id from public.companies')).rows).toEqual([])
  await prepareServiceRole(db)
  await loadRetentionCatalogs(db)
  await db.exec(addProductionConstraints(false))
  const registry = readFileSync('supabase/migrations/20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql','utf8')
  await db.exec(topLevelStatements(registry).find(s=>s.startsWith('INSERT INTO gridex_ediel_readiness.source_editions'))!)
  for (const migration of ['20261226400000_company_new_business_gate','20261226410000_ediel_rule_edition_agt_retest_window',
    '20261231870000_ediel_portal_proof_super_admin_approval']) await applyForwardMigration(db, migration)
  await applyForwardMigration(db,'20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient')
  await applyForwardMigration(db,'20270120543000_brp_onboarding_register')
  await applyForwardMigration(db,'20270120543100_agent_activation')
  await applyForwardMigration(db,'20270120543200_onboarding_routes')
  await applyForwardMigration(db,'20270120543300_ediel_operations_contact')
  for (const [k,v] of Object.entries(BUILD)) vi.stubEnv(k,v)
  // Externa förutsättningar i den tomma databasen. Inga färdiga bolag,
  // uppdrag, portalbeslut, produktionsprofiler eller bolagsrutter läggs in här.
  await seed(db, `
    ${[REGISTRAR,APPROVER,PLATFORM_ADMIN,A.registrar,A.reviewer,B.registrar,B.reviewer].map(id => `
      insert into auth.users(id,email_confirmed_at) values ('${id}',now());
      insert into public.user_profiles(id,user_status) values ('${id}','active')`).join(';')};
    insert into public.admin_users(user_id,role,is_active) values
      ('${REGISTRAR}','super_admin',true),('${APPROVER}','super_admin',true),('${PLATFORM_ADMIN}','platform_admin',true);
    insert into public.ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox)
      values ('${uid(41)}',null,'production','Delad','${SHARED_ADDRESS}',true,true);
    insert into public.platform_actor_routes(actor_id,message_family,environment,communication_address,is_verified,status)
      values ('${GRIDEX_ACTOR}','PRODAT','production','${SHARED_ADDRESS}',true,'active');
    insert into public.platform_actor_certificates(actor_id,environment,status) values ('${GRIDEX_ACTOR}','test','valid');
    ${platformEvidence('TGT')};${platformEvidence('RESTORE_REPLAY')};
    insert into public.ediel_rule_packs(id,market,family,guide_version,guide_revision,unh_association_code,valid_from,status,source_document,source_hash)
      values ('${uid(221)}','electricity','PRODAT','1','1','X','2026-01-01','active','prov','${'1'.repeat(64)}'),
             ('${uid(222)}','electricity','UTILTS','1','1','X','2026-01-01','active','prov','${'2'.repeat(64)}');
    insert into public.ediel_message_profiles(id,rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      values ('${uid(223)}','${uid(221)}','Z03','L','outbound','x','a','{"reasonForTransaction":"Z22"}',true),
             ('${uid(225)}','${uid(222)}','E73','','outbound','x','c','{}',true);
    insert into public.platform_release_receipts(release_sha,ci_run_id,deployment_id,environment,schema_migration_version,status,verified_at,capability_fingerprint,capability_components)
      values ('${'c'.repeat(40)}','1','1','production','${BUILD.EDIEL_CAPABILITY_MIGRATION_HEAD}','verified',now(),'${FINGERPRINT}',
      '{"editionHash":"${EDIEL_RULE_EDITION_PUBLISHED.dataHash}","migrationHead":"${BUILD.EDIEL_CAPABILITY_MIGRATION_HEAD}","bundleHash":"${BUILD.EDIEL_CAPABILITY_BUNDLE_HASH}"}');
    insert into public.platform_runtime_readiness(id,schema_version,schema_fingerprint,is_ready,verified_at,migration_version)
      values (true,'1','${'d'.repeat(64)}',true,now(),'${BUILD.EDIEL_CAPABILITY_MIGRATION_HEAD}');
    insert into public.permissions(key,name,is_active) select k,k,true from unnest(array['communication.read','communication.write',
      'communication.send','customers.write','contracts.write','ediel.source.review','ediel_testing.write','ediel_testing.attest']) k on conflict do nothing;
    ${[...companies.map(t=>[t.legalActor,t.supplier,'electricity_supplier']),
       [GRID.actor,GRID.ediel,'grid_owner'], [BRP.actor,BRP.ediel,'balance_responsible'],[OTHER_BRP.actor,OTHER_BRP.ediel,'balance_responsible']]
      .map(([actor,ediel,role])=>`
        insert into public.platform_market_actors(id,name,status,match_status) values ('${actor}','Aktör ${ediel}','active','verified');
        insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${actor}','EdielId','${ediel}',true);
        insert into public.platform_actor_roles(actor_id,actor_role,is_active) values ('${actor}','${role}',true)`).join(';')}`)
  const client = pgliteServiceClient(() => db)
  for (const t of companies) {
    const provision = await client.rpc('canonical_provision_company',{p_command:{
      actor_user_id:REGISTRAR, company_id:t.company, name:'Elhandel '+t.supplier, slug:'prov-'+t.supplier,
      organization_number:['999990-1235','999991-1234','999992-1233'][companies.indexOf(t)], primary_contact_email:`kontakt@${t.supplier}.test`, idempotency_key:'prov-'+t.supplier,
    }})
    expect(provision.error).toBeNull()
    expect(provision.data).toMatchObject({ company_id:t.company, external_delivery_queued:false })
    const update = await client.from('companies').update({production_ediel_id:t.supplier}).eq('id',t.company)
    expect(update.error).toBeNull()
  }
  // Kontona representerar redan inloggade handläggare. Inga inbjudningar skickas.
  for (const t of [A,B]) {
    await seed(db, [t.registrar,t.reviewer].map(user=>`
      insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values ('${t.company}','${user}','admin','active',true,now());
      insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select '${user}','${t.company}',p.id,p.key,'allow','active',true from public.permissions p where p.is_active`).join(';'))
  }
}

async function submit(action: (form: FormData) => Promise<unknown>, fields: Record<string,string | string[]>) {
  const form = new FormData()
  for (const [key,values] of Object.entries(fields)) for (const value of [values].flat()) form.append(key,value)
  try { await action(form) } catch (error) {
    if (!(error as {url?:string}).url) throw error
    return new URL((error as {url:string}).url,'https://prov.test').searchParams
  }
  throw Error('Omdirigeringen saknas')
}

async function guide(company = A.company, step?: string) {
  const page = (await import('@/app/admin/ediel/ny-elhandlare/page')).default
  const stream = await renderToReadableStream(await page({searchParams:Promise.resolve({company,environment,step})}))
  return (await new Response(stream).text()).replaceAll('<!-- -->','')
}

async function agentProof(db: PGlite) {
  const agent = await import('@/app/admin/ediel/ombud/actions')
  const rows = (await db.query<{id:string;company_id:string;is_enabled:boolean}>(
    "select id,company_id,is_enabled from public.tenant_counterparty_relations where environment='production' and relation_type='ediel_transport_agent' order by company_id",
  )).rows
  expect(rows.map(r => [r.company_id,r.is_enabled])).toEqual([[A.company,false],[B.company,false]])
  const scope = {company_id:A.company,relation_id:rows[0].id}
  const save = async (action: (form:FormData) => Promise<unknown>, values:Record<string,string>) => {
    const result = await submit(action,{...scope,...values})
    expect(result.get('status'),action.name+' '+result.get('message')).toBe('ok')
  }
  await save(agent.saveTransportAgentAgreementAction,{edi_agreement_reference:'Avtal A',edi_agreement_signed_on:'2026-01-02',
    mandate_roles:'electricity_supplier',mandate_scope:'Elhandel'})
  await save(agent.saveAgentMandateAction,{processing_reference:'Biträde A',mandate_functions:'Registrera byten'})
  await save(agent.saveStartNoticeAction,{notice_on:'2026-01-05'})
  await save(agent.saveEvidenceAction,{scope:'agent',agent_edi_reference:'Ombud',agent_edi_signed_on:'2026-01-02',
    svk_approval_reference:'Beslut',svk_approved_on:'2026-01-02'})
  await save(agent.saveEvidenceAction,{scope:'company',notice_reference:'Anmälan A',assignment_reference:'Uppdrag A',
    assignment_signed_on:'2026-01-02',processing_signed_on:'2026-01-02'})
  return scope
}

async function areas(db:PGlite) {
  const {saveAreasAction} = await import('@/app/admin/ediel/ny-elhandlare/area-actions')
  const {areasReady} = await import('@/app/admin/ediel/ny-elhandlare/areas')
  expect((await submit(saveAreasAction,{company_id:A.company,environment,codes:GRID.area})).get('saved')).toBe('1')
  expect(await areasReady(A.company,environment)).toBe(false)
  const client = pgliteServiceClient(() => db)
  const lifecycle = await client.rpc('canonical_transition_tenant_lifecycle',{
    p_company_id:A.company,p_target_status:'active',p_expected_state_version:0,
    p_actor_user_id:REGISTRAR,p_idempotency_key:'prov-bolag-a',p_reason:'Öppna bolaget för administrativ registrering',
  })
  expect(lifecycle.error).toBeNull()
  expect(lifecycle.data).toMatchObject({
    code:'tenant_not_operationally_ready',changed:false,
    blocking_reasons:expect.arrayContaining([expect.objectContaining({code:'tenant_ediel_go_live_not_ready'})]),
  })
  // Medlemskap och alla tre skrivbehörigheter är på plats, bolaget står kvar under anslutning.
  expect((await db.query(`select c.status,m.status as member,
    gridex_requested_changes.scoped_permission_v1(c.id,m.user_id,'customers.write') as customer,
    gridex_requested_changes.scoped_permission_v1(c.id,m.user_id,'contracts.write') as contract,
    gridex_requested_changes.scoped_permission_v1(c.id,m.user_id,'communication.write') as communication
    from public.companies c join public.company_memberships m on m.company_id=c.id where c.id=$1 and m.user_id=$2`,
    [A.company,A.registrar])).rows).toEqual([{status:'onboarding',member:'active',customer:true,contract:true,communication:true}])
  await db.exec('begin')
  for (const [direction,brpEdielId] of [['consumption',BRP.ediel],['production',OTHER_BRP.ediel]]) {
    const row = await registerBrp(db,A,{environment,brpEdielId,direction,validFrom:'2026-01-19'})
    expect(row.error).toBeNull()
    expect(row.data?.status).toBe('registered')
    expect((await must(reviewBrp(db,A,row.data!))).registryGroundId).toBeTruthy()
  }
  await db.exec('commit')
  expect(await areasReady(A.company,environment)).toBe(true)
  expect(await guide(A.company,'Balansansvar')).toContain(GRID.area)
  expect(await guide(B.company,'Balansansvar')).not.toContain(GRID.area)
}

async function settings(db:PGlite) {
  const client = pgliteServiceClient(() => db)
  const company_id = A.company
  // Ett testcertifikat godtas aldrig för produktion.
  expect(await guide(company_id,'Gemensamma uppgifter')).not.toContain('Gemensamma uppgifter ✓')
  expect((await db.query("select id from public.platform_actor_certificates where environment='production'")).rows).toEqual([])
  expect((await client.from('platform_actor_certificates').insert({actor_id:GRIDEX_ACTOR,environment,status:'valid'})).error).toBeNull()
  expect(await guide(company_id,'Gemensamma uppgifter')).toContain('Adress saknas för UTILTS')
  await db.query(`insert into public.platform_actor_routes(actor_id,message_family,environment,communication_address,is_verified,status)
    values ($1,'UTILTS','production',$2,true,'active')`,[GRIDEX_ACTOR,SHARED_ADDRESS])
  expect(await guide(company_id,'Gemensamma uppgifter')).toContain('Gemensamma uppgifter ✓')
  const title = 'Bolagets inställningar'
  expect(await guide(company_id,title)).not.toContain(title+' ✓')
  expect((await client.from('companies').update({billing_terms_summary:'Testvillkor A'}).eq('id',company_id)).error).toBeNull()
  expect((await client.from('tenant_email_domains').insert({company_id,domain:'bolag-a.test',status:'pending_dns'})).error).toBeNull()
  expect((await client.from('price_plans').insert({company_id,name:'Prisplan A',plan_code:'PROVA',status:'draft'})).error).toBeNull()
  expect((await client.from('billing_provider_connections').insert({company_id,provider:'manual_export',environment,status:'disabled'})).error).toBeNull()
  const summary = await guide(company_id,title)
  expect(summary).not.toContain(title+' ✓')
  for (const value of ['Verifiera avsändardomänen','Publicera ett pris','Aktivera faktureringspartnern','Testvillkor A']) expect(summary).toContain(value)
  await db.query("update public.tenant_email_domains set status='verified' where company_id=$1",[company_id])
  await db.query("update public.billing_provider_connections set status='active' where company_id=$1",[company_id])
  expect(await guide(company_id,title)).not.toContain(title+' ✓')
  await db.query(`insert into public.price_plan_versions(company_id,price_plan_id,version_number,content_sha256,status,published_at)
    select company_id,id,1,repeat('e',64),'published',now() from public.price_plans where company_id=$1`,[company_id])
  expect(await guide(company_id,title)).toContain(title+' ✓')
  expect(await guide(B.company,title)).not.toContain('Testvillkor A')
}

// De separata besluten på bolagskortet, testmiljön och villkor för mottagen el.
// Här finns varken produktionsrutt, produktionsgodkännande eller aktörstest.
async function prerequisites(db:PGlite) {
  await seed(db,`
    update public.companies set esett_status='ready',operating_environment='production' where id='${A.company}';
    update public.ediel_mailboxes set secret_reference='vault://synthetic',last_successful_poll_at=now() where id='${uid(41)}';
    insert into public.ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name,is_default,is_active)
      values ('${A.company}','production','${BRP.ediel}','Balansansvarig A',true,true);
    insert into gridex_production_settings.term_versions(company_id,kind,terms_text,price_model,valid_from,created_by)
      values ('${A.company}','receipt_terms','Provvillkor','{"model":"prov"}','2026-01-01','${APPROVER}');
    insert into public.ediel_actor_settings(id,company_id,environment,actor_name,role,actor_role,ediel_id,actor_ediel_id,is_active)
      values ('${uid(202)}','${A.company}','test','A','supplier','supplier','${A.supplier}','${A.supplier}',true);
    insert into public.grid_owners(id,company_id,name,owner_code,ediel_id)
      values ('${uid(204)}','${A.company}','Nätbolag','ABC','${GRID.ediel}');
    insert into public.communication_routes(id,company_id,route_name,route_scope,route_type,target_system,is_active,environment_type,grid_owner_id)
      values ('${uid(203)}','${A.company}','Prov','supplier_switch','ediel_partner','ediel',true,'bilateral_test','${uid(204)}');
    insert into public.ediel_route_profiles(company_id,actor_setting_id,communication_route_id,route_name,environment,message_standard,message_family,application_reference,sender_ediel_id,is_enabled,is_active,is_production_route,is_test_route,production_mode,encryption_mode,tls_required,receiver_source,dynamic_receiver_strategy,transport_type,metadata)
      values ('${A.company}','${uid(202)}','${uid(203)}','Prov','test','edifact','PRODAT','PRODAT','${A.supplier}',true,true,false,true,'disabled','smime',true,'selected_metering_point_grid_owner','resolve_from_selected_metering_point_grid_owner','smtp','{}')`)
}

/** Pröva ordinarie köhämtning, manuell kontroll och transportbeslut utan
 * transport. Meddelandena och alla köförsök rullas tillbaka i samma prov. */
async function stopped(db:PGlite, phase:'före'|'paus') {
  const { claimEdielOutboxItemsWithProgress, claimEdielOutboxItem } = await import('@/lib/ediel/outbox/claimOutboxItems')
  const { assertCompanyCanSendProductionEdiel } = await import('@/lib/ediel/productionReadiness.part-3')
  const { resolveSwitchRuntimeEnvironment } = await import('@/lib/ediel/flows/switchEnvironment')
  const { getTenantOperationDecision } = await import('@/lib/tenant/operationPolicy')
  const companyId=A.company
  expect((await db.query("select state from ediel_production_state where company_id=$1",[companyId])).rows)
    .toEqual(phase==='före'?[]:[{state:'paused'}])
  expect((await db.query("select message_family from tenant_message_capabilities where company_id=$1 and is_enabled and environment='production' order by 1",[companyId])).rows)
    .toEqual([{message_family:'PRODAT'},{message_family:'UTILTS'}])
  expect((await getTenantOperationDecision(companyId,'ediel.production.send')).allowed).toBe(false)
  await expect(resolveSwitchRuntimeEnvironment({companyId})).rejects.toThrow(/inte aktiv/)
  const { buildUtiltsOutboundDraft } = await import('@/lib/ediel/utilts')
  const raw = (await buildUtiltsOutboundDraft({
    code:'E73', environment, routeDefaultMessageVersion:'E5SE5A', applicationReference:'23-DDQ-E66-T',
    senderEdielId:A.supplier, receiverEdielId:'91101', gridOwnerDataRequestId:uid(5), externalReference:'E735', transactionReference:'T735',
    payload:{ requestedMessageCode:'E66', legalSenderEdielId:A.supplier, legalReceiverEdielId:'91101', meterPointId:'735999260731000007',
      gridAreaId:GRID.area, periodStart:'2026-11-01T00:00:00+01:00', periodEnd:'2026-11-02T00:00:00+01:00',
      siteType:'consumption', productId:'8716867000030', measurementMethod:'Z04', resolution:'15', readingFrequency:'D' },
  })).rawPayload!
  await db.exec('begin')
  io.db = {
    query: db.query.bind(db),
    transaction: async (run:(tx:PGlite)=>Promise<unknown>) => {
      await db.exec('savepoint request')
      try { const result = await run(db); await db.exec('reset role; release savepoint request'); return result }
      catch (error) { await db.exec('rollback to savepoint request; reset role'); throw error }
    },
  } as unknown as PGlite
  try {
    let n=800
    for (const [family,code] of [['PRODAT','Z03'],['UTILTS','E73']] as const) {
      const [profile] = (await db.query<{id:string;communication_route_id:string}>(`select id,communication_route_id from ediel_route_profiles
        where company_id=$1 and message_family=$2 and environment='production' and is_enabled`,[companyId,family])).rows
      for (const manual of [true,false]) {
        const id = await outboundMessage(db,n++,{company:companyId,sender:A.supplier,family,code,route:profile.id,raw:family==='UTILTS'?raw:undefined})
        await seed(db,`update ediel_messages set communication_route_id='${profile.communication_route_id}' where id='${id}'`)
        const message = (await db.query<EdielMessageRow>('select * from ediel_messages where id=$1',[id])).rows[0]
        const outboxItemId=await queue(db,n++,id)
        expect((await db.query("select gridex_ediel_responses.message_send_open_v1($1,'production',$2) as allowed",[companyId,id])).rows)
          .toEqual([{allowed:false}])
        await expect(assertCompanyCanSendProductionEdiel({companyId,message})).rejects.toThrow(/tenant_operation_blocked:ediel.production.send/)
        if (manual) {
          expect(await claimEdielOutboxItem({outboxItemId,actorUserId:A.registrar,workerId:'manual'})).toBeNull()
        }
      }
    }
    const result = await claimEdielOutboxItemsWithProgress({companyId,environment,workerId:'automation'})
    expect(result.items).toEqual([])
    expect((await db.query("select message_family,status from ediel_outbox order by id")).rows).toEqual(
      ['PRODAT','PRODAT','UTILTS','UTILTS'].map(message_family=>({message_family,status:'blocked_tenant_state'})))
  } finally { io.db=db; await db.exec('rollback') }
}

async function activateTenant(db: PGlite) {
  // De andra delarna av etableringen är klara. Provet skapar ingen API-nyckel
  // och delar aldrig ut ett konto. Den ordinarie bolagskontrollen läser raderna.
  const c = A.company
  await seed(db,`
    insert into integration_api_clients(company_id,name,key_prefix,secret_hash,status,scopes)
      values ('${c}','Prov','test-a','invalid','active',array['integration_context.read','website_contracts.read',
        'website_contracts.diagnostics','website_energy_area.resolve','website_quotes.write','website_quotes.validate',
        'website_applications.write','website_legal.read']);
    insert into tenant_legal_profiles(company_id,completeness_status,review_required,missing_fields)
      values ('${c}','verified',false,'{}') on conflict(company_id) do update set completeness_status='verified',review_required=false,missing_fields='{}';
    insert into contract_products(id,product_code,name,product_category) values ('${uid(301)}','test-a','Exempel','fixed');
    insert into contract_product_versions(id,contract_product_id,version_number,customer_type,contract_type,pricing_model,content_sha256,energy_direction,status,price_areas,required_legal_modules)
      values ('${uid(302)}','${uid(301)}',1,'private','fixed','fixed',repeat('1',64),'consumption','approved','{SE3}','{}');
    insert into tenant_contract_assignments(id,company_id,contract_product_version_id)
      values ('${uid(303)}','${c}','${uid(302)}');
    insert into tenant_contract_channels(assignment_id,channel) values ('${uid(303)}','api');
    insert into contract_publications(id,assignment_id,channel,status) values ('${uid(304)}','${uid(303)}','api','published');
    insert into legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,content_sha256,status,locked_at)
      values ('${uid(305)}','${c}','${uid(302)}',1,'ops_standard',repeat('2',64),'published',now());
    update price_plans set status='active' where company_id='${c}';
    update price_plan_versions set locked_at=now(),snapshot_json='{"price_components":[{"component_code":"invoice_fee","amount":0,"unit":"sek_invoice","calculation_type":"per_invoice"}]}' where company_id='${c}';
    insert into price_books(id,company_id,price_plan_version_id,status,locked_at)
      select '${uid(306)}',company_id,id,'published',now() from price_plan_versions where company_id='${c}';
    insert into contract_publication_versions(contract_publication_id,version_number,contract_product_version_id,legal_bundle_version_id,
      customer_type,channel,content_sha256,energy_direction,status,locked_at,price_plan_id,price_plan_version_id,price_book_id)
      select '${uid(304)}',1,'${uid(302)}','${uid(305)}','private','api',repeat('3',64),'consumption','published',now(),price_plan_id,id,'${uid(306)}'
      from price_plan_versions where company_id='${c}'`)
  const client = pgliteServiceClient(() => db)
  const lifecycle = await client.rpc('canonical_transition_tenant_lifecycle',{
    p_company_id:c,p_target_status:'active',p_expected_state_version:0,
    p_actor_user_id:REGISTRAR,p_idempotency_key:'prov-bolag-a-klart',p_reason:'Avtal och anslutning kontrollerade',
  })
  expect(lifecycle.error).toBeNull()
  expect(lifecycle.data).toMatchObject({changed:true})
}

async function route(db:PGlite) {
  const {createProductionRouteFromWizardAction} = await import('@/app/admin/platform/go-live/[companyId]/route-wizard/actions')
  const fields = {company_id:A.company,message_family:['PRODAT','UTILTS']}
  const outcome = await submit(createProductionRouteFromWizardAction,{...fields,from_onboarding:'true'})
  expect(outcome.get('status'),outcome.get('message') ?? '').toBe('created')
  const rows = await db.query<{id:string}>(`select id from public.ediel_route_profiles
    where company_id=$1 and environment='production' and message_family='PRODAT'`,[A.company])
  expect(rows.rows).toHaveLength(1)
  return rows.rows[0].id
}

async function portal(db:PGlite) {
  for (const family of ['PRODAT','UTILTS']) {
    await saveSystem(db,family)
    for (const t of [own,A]) {
      const change = {legalEdielId:t.supplier,unbEdielId:own.supplier,
        transportAgentEdielId:t===own ? null : own.supplier,evidenceReference:'prov/'+t.company+'/'+family}
      if (t!==own) await expect(register(db,t.company,{family,change:{...change,legalEdielId:own.supplier}}))
        .rejects.toThrow('ediel_portal_evidence_identity_mismatch')
      await register(db,t.company,{family,change})
      await approve(db,t.company,{family})
    }
  }
  expect(await guide(GRIDEX,'Aktörstest')).toContain('Aktörstest ✓')
  expect(await guide(A.company,'Aktörstest')).toContain('Aktörstest ✓')
}

it('följer ONB från tom databas och prövar ett nytt uppdragsbolag fram till godkännandet', async () => {
  io.user = REGISTRAR
  const db = io.db = await createFullCanonicalDatabase()
  try {
    await setup(db)
    const { saveAgentSetting, onboardSupplierAction } = await import('@/app/admin/ediel/ny-elhandlare/actions')
    expect((await submit(saveAgentSetting,{environment,ediel_id:own.supplier})).get('agentSaved')).toBe('1')
    expect(await guide()).toContain('Identitet och roller')
    for (const t of companies) {
      const form = { company_id:t.company,environment,valid_from:'2026-01-19',actor_id:t.legalActor,path:'new',roles:'electricity_supplier' }
      expect((await submit(onboardSupplierAction,{...form,intent:'save'})).get('saved')).toBe('1')
      expect(await guide(t.company)).toContain('2026-01-19')
      expect((await submit(onboardSupplierAction,{...form,intent:'prepare'})).get('prepared')).toBe('1')
    }
    const ownGuide = await guide(GRIDEX,'Identitet och roller')
    expect(ownGuide).toContain('Eget Ediel-id, inget ombud')
    expect(ownGuide).not.toContain('Uppdrag och bevis')
    const siblings = async () => (await db.query(`select to_jsonb(t) as data from public.tenant_counterparty_relations t
      where company_id=any($1::uuid[]) order by id`, [[B.company,GRIDEX]])).rows
    const before = await siblings()
    const scope = await agentProof(db)
    await areas(db)
    expect(await guide(A.company,'Uppdrag och bevis')).not.toMatch(/godkänd balansansvarig/i)
    const {setTransportAgentStatusAction} = await import('@/app/admin/ediel/ombud/actions')
    const activation = await submit(setTransportAgentStatusAction,{...scope,enabled:'true',reason:'Prov av ombudsrelation'})
    expect(activation.get('status'),activation.get('message')??'').toBe('ok')
    await settings(db)
    await prerequisites(db)
    expect(await guide(A.company,'Förbered rutter')).toContain('from_onboarding')
    const prepare = (company:string, actor:string, ids:string[]|null) =>
      db.query('select gridex_prepare_onboarding_routes_v1($1,$2,$3)',[company,actor,ids])
    await expect(prepare(A.company,PLATFORM_ADMIN,null)).rejects.toThrow('supplier_routes_forbidden')
    await expect(prepare(B.company,REGISTRAR,null)).rejects.toThrow('supplier_routes_mandate')
    expect((await db.query("select id from ediel_actor_settings where environment='production'")).rows).toEqual([])
    await prepare(A.company,REGISTRAR,null)
    await expect(prepare(A.company,REGISTRAR,[uid(105),uid(106)])).rejects.toThrow('supplier_routes_incomplete')
    expect((await db.query("select id from tenant_message_capabilities where is_enabled")).rows).toEqual([])
    const routeId = await route(db)
    expect(await guide(A.company,'Förbered rutter')).toContain('Förbered rutter ✓')
    expect(await guide(A.company,'Godkännande för drift')).not.toContain('Godkännande för drift ✓')
    await portal(db)
    const final = await guide(A.company,'Godkännande för drift')
    expect(final).toContain('/admin/platform/go-live/'+A.company)
    io.user = APPROVER
    const { readProductionActivationOptions } = await import('@/lib/ediel/productionActivation')
    const options = await readProductionActivationOptions(A.company, APPROVER)
    expect(options.mayActivate).toBe(true)
    expect(options.capabilities.map(c=>c.messageFamily).sort()).toEqual(['PRODAT','UTILTS'])
    for (const c of options.capabilities) {
      expect(c.actorRole).toBe('supplier')
      expect(c.ready,c.missing.join(',')).toBe(true)
      expect(c.routes).toHaveLength(1)
      expect(c.missing).toEqual([])
    }
    await activateTenant(db)
    await expect(prepare(A.company,REGISTRAR,null)).rejects.toThrow('supplier_routes_not_onboarding')
    await stopped(db,'före')
    const { approveCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
    const result = await submit(approveCompanyProductionAction,{
      company_id:A.company,capability:'supplier|PRODAT|Z03',route_profile_id:routeId,
    })
    expect(result.get('status'),result.get('message') ?? '').toBe('live')
    expect(await siblings()).toEqual(before)
    expect((await db.query("select company_id from public.ediel_production_state where state='live'")).rows).toEqual([{company_id:A.company}])
    expect(await guide(A.company,'Godkännande för drift')).toContain('Godkännande för drift ✓')
    const client = pgliteServiceClient(() => db)
    const pause = await client.rpc('canonical_transition_ediel_production',{
      p_company_id:A.company,p_target_state:'paused',p_expected_state_version:null,
      p_configuration_snapshot_id:null,p_readiness_check_id:null,p_dry_run_id:null,
      p_reason:'Återtag i lokal prövning',p_actor_user_id:APPROVER,p_idempotency_key:'prov-paus-1',
    })
    expect(pause.error).toBeNull()
    await stopped(db,'paus')
    expect(await guide(A.company,'Godkännande för drift')).not.toContain('Godkännande för drift ✓')
    expect((await db.query('select enforcement_enabled from public.ediel_new_business_gate_settings')).rows).toEqual([{enforcement_enabled:false}])
    for (const table of ['ediel_messages','ediel_message_intents','ediel_outbox','outbound_requests','company_invitations']) {
      expect((await db.query(`select count(*)::int as n from public.${table}`)).rows,table).toEqual([{n:0}])
    }
  } finally { vi.unstubAllEnvs(); await db.close() }
}, 240_000)
