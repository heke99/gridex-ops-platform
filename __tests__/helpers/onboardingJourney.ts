// r4456: NY.53, NY.58, NY.68
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { renderToReadableStream } from 'react-dom/server'
import { expect, vi } from 'vitest'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'
import { BUILD, FINGERPRINT, platformEvidence } from './productionActivationDatabase'
import { applyForwardMigration, topLevelStatements } from './forwardMigration'
import { addProductionConstraints } from './r443ProductionForm'
import { pgliteServiceClient, prepareServiceRole } from './pgliteServiceClient'
import { APPROVER, GRIDEX, GRIDEX_ACTOR, PLATFORM_ADMIN, REGISTRAR, SHARED_ADDRESS, seed, uid } from './newBusinessGateDatabase'
import { A, B, BRP, GRID, OTHER_BRP, loadRetentionCatalogs } from './registeredSupplyBasisFixture'

// Bara gränssnitten mot sessionen, Next och PostgREST ersätts. Guiden, formuläråtgärderna,
// driftprövningen och databasens regler körs i sin helhet i en lokal databas.
const io = vi.hoisted(() => ({ db: null as unknown as PGlite, user: '', companyId: '' }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ unstable_rethrow: (e:{url?:string}) => { if (e?.url) throw e }, redirect: (url: string) => { throw Object.assign(Error(url), { url }) } }))
vi.mock('@/lib/admin/guards', () => {
  const guard = async () => ({ userId: io.user, companyId:io.companyId, roles: ['super_admin'] })
  return { requirePlatformAdminAccess: guard, requirePlatformAdminActionAccess: guard, requireAdminActionAccess: guard }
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
  await applyForwardMigration(db,'20270120679302_ediel_rule_edition_utilts_header')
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
    insert into public.permissions(key,name,is_active) select k,k,true from unnest(array['communication.read','communication.write','customers.read','contracts.read',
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
  for (const t of [A,B,{...A,...own}]) {
    await seed(db, [t.registrar,t.reviewer].map(user=>`
      insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
        values ('${t.company}','${user}','admin','active',true,now());
      insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select '${user}','${t.company}',p.id,p.key,'allow','active',true from public.permissions p where p.is_active`).join(';'))
  }
}

async function guide(company = A.company, step?: string) {
  const page = (await import('@/app/admin/ediel/ny-elhandlare/page')).default
  const stream = await renderToReadableStream(await page({searchParams:Promise.resolve({company,environment,step})}))
  return (await new Response(stream).text()).replaceAll('<!-- -->','')
}

async function settings(db:PGlite, company_id=A.company) {
  const client = pgliteServiceClient(() => db)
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
  const { upsertCompanyEmailSettings } = await import('@/lib/email/companyEmailSettings')
  await upsertCompanyEmailSettings(company_id,{domain:'bolag-a.test',
    senderName:'Elhandel',senderEmail:'post@bolag-a.test',isActive:true,verificationStatus:'pending_dns'})
  expect((await client.from('price_plans').insert({company_id,name:'Prisplan A',plan_code:'PROVA',status:'draft'})).error).toBeNull()
  expect((await client.from('billing_provider_connections').insert({company_id,provider:'manual_export',environment,status:'disabled'})).error).toBeNull()
  const summary = await guide(company_id,title)
  expect(summary).not.toContain(title+' ✓')
  for (const value of ['Verifiera avsändardomänen','Publicera ett pris','Välj faktureringspartner för den här miljön','Testvillkor A']) expect(summary).toContain(value)
  await upsertCompanyEmailSettings(company_id,{verificationStatus:'verified',verifiedAt:new Date().toISOString(),senderMode:'verified_domain'})
  await db.query("update public.billing_provider_connections set status='active' where company_id=$1",[company_id])
  expect(await guide(company_id,title)).not.toContain(title+' ✓')
  await db.query(`insert into public.price_plan_versions(company_id,price_plan_id,version_number,content_sha256,status,published_at)
    select company_id,id,1,repeat('e',64),'published',now() from public.price_plans where company_id=$1`,[company_id])
  // En aktiv men inte vald anslutning får inte göra steget klart.
  expect(await guide(company_id,title)).not.toContain(title+' ✓')
  for (const migration of ['20261002160000_tenant_invoice_provider_selection','20261002180000_invoice_file_export']) {
    const sql = readFileSync('supabase/migrations/'+migration+'.sql','utf8')
    await db.exec(topLevelStatements(sql).find(s=>s.startsWith('INSERT INTO public.invoice_provider_catalog'))!)
  }
  const { selectTenantInvoiceProvider } = await import('@/lib/billing/providers/registry')
  await selectTenantInvoiceProvider({companyId:company_id, provider:'file_export', environment:'test', actorUserId:REGISTRAR})
  expect(await guide(company_id,title)).not.toContain(title+' ✓')
  await selectTenantInvoiceProvider({companyId:company_id, provider:'file_export', environment, actorUserId:REGISTRAR})
  expect(await guide(company_id,title)).toContain(title+' ✓')
  expect(await guide(B.company,title)).not.toContain('Testvillkor A')
}

// De separata besluten på bolagskortet, testmiljön och villkor för mottagen el.
// Här finns varken produktionsrutt, produktionsgodkännande eller aktörstest.
async function prerequisites(db:PGlite, tenant:typeof own=A) {
  await seed(db,`
    update public.companies set esett_status='ready',operating_environment='production' where id='${tenant.company}';
    update public.ediel_mailboxes set secret_reference='vault://synthetic',last_successful_poll_at=now() where id='${uid(41)}';
    insert into public.ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name,is_default,is_active)
      values ('${tenant.company}','production','${BRP.ediel}','Balansansvarig A',true,true);
    insert into gridex_production_settings.term_versions(company_id,kind,terms_text,price_model,valid_from,created_by)
      values ('${tenant.company}','receipt_terms','Provvillkor','{"model":"prov"}','2026-01-01','${APPROVER}');
    insert into public.ediel_actor_settings(id,company_id,environment,actor_name,role,actor_role,ediel_id,actor_ediel_id,is_active)
      values ('${uid(202)}','${tenant.company}','test','A','supplier','supplier','${tenant.supplier}','${tenant.supplier}',true);
    insert into public.grid_owners(id,company_id,name,owner_code,ediel_id)
      values ('${uid(204)}','${tenant.company}','Nätbolag','ABC','${GRID.ediel}');
    insert into public.communication_routes(id,company_id,route_name,route_scope,route_type,target_system,is_active,environment_type,grid_owner_id)
      values ('${uid(203)}','${tenant.company}','Prov','supplier_switch','ediel_partner','ediel',true,'bilateral_test','${uid(204)}');
    insert into public.ediel_route_profiles(company_id,actor_setting_id,communication_route_id,route_name,environment,message_standard,message_family,application_reference,sender_ediel_id,is_enabled,is_active,is_production_route,is_test_route,production_mode,encryption_mode,tls_required,receiver_source,dynamic_receiver_strategy,transport_type,metadata)
      values ('${tenant.company}','${uid(202)}','${uid(203)}','Prov','test','edifact','PRODAT','PRODAT','${tenant.supplier}',true,true,false,true,'disabled','smime',true,'selected_metering_point_grid_owner','resolve_from_selected_metering_point_grid_owner','smtp','{}')`)
}

async function activateTenant(db: PGlite, c=A.company) {
  // De andra delarna av etableringen är klara. Provet skapar ingen API-nyckel
  // och delar aldrig ut ett konto. Den ordinarie bolagskontrollen läser raderna.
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

export { io, own, companies, environment, guide, setup, settings, prerequisites, activateTenant }
