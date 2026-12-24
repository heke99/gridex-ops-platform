// r4456: 14.4, NY.53, NY.58, NY.68
import type { PGlite } from '@electric-sql/pglite'
import { renderToReadableStream } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'
import { BUILD, FINGERPRINT } from './helpers/productionActivationDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { APPROVER, GRIDEX, GRIDEX_ACTOR, PLATFORM_ADMIN, REGISTRAR, SHARED_ADDRESS, approve, register, saveSystem, seed, uid } from './helpers/newBusinessGateDatabase'
import { A, B, BRP, GRID, OTHER_BRP, loadRetentionCatalogs, registerBrp } from './helpers/registeredSupplyBasisFixture'

// Bara gränssnitten mot sessionen, Next och PostgREST ersätts. Guiden, formuläråtgärderna,
// driftprövningen och databasens regler körs i sin helhet fram till deras faktiska stopp.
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
  for (const migration of ['20261226400000_company_new_business_gate','20261226410000_ediel_rule_edition_agt_retest_window',
    '20261231870000_ediel_portal_proof_super_admin_approval']) await applyForwardMigration(db, migration)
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
    expect(row.error?.message).toBe('company_brp_forbidden')
  }
  await db.exec('rollback')
  expect(await areasReady(A.company,environment)).toBe(false)
  expect(await guide(A.company,'Balansansvar')).toContain(GRID.area)
  expect(await guide(B.company,'Balansansvar')).not.toContain(GRID.area)
}

async function settings(db:PGlite) {
  const client = pgliteServiceClient(() => db)
  const company_id = A.company
  // Ett testcertifikat räcker i dag för bocken i produktionsguiden.
  expect(await guide(company_id,'Gemensamma uppgifter')).toContain('Gemensamma uppgifter ✓')
  expect((await db.query("select id from public.platform_actor_certificates where environment='production'")).rows).toEqual([])
  expect((await client.from('platform_actor_certificates').insert({actor_id:GRIDEX_ACTOR,environment,status:'valid'})).error).toBeNull()
  // Guiden godtar att uppgifter finns. Kontrollera statusen som faktiskt visas.
  const title = 'Bolagets inställningar'
  expect(await guide(company_id,title)).not.toContain(title+' ✓')
  expect((await client.from('companies').update({billing_terms_summary:'Testvillkor A'}).eq('id',company_id)).error).toBeNull()
  expect((await client.from('tenant_email_domains').insert({company_id,domain:'bolag-a.test',status:'pending_dns'})).error).toBeNull()
  expect((await client.from('price_plans').insert({company_id,name:'Prisplan A',plan_code:'PROVA',status:'draft'})).error).toBeNull()
  expect((await client.from('billing_provider_connections').insert({company_id,provider:'manual_export',environment,status:'disabled'})).error).toBeNull()
  const summary = await guide(company_id,title)
  for (const value of [title+' ✓','pending_dns','draft','disabled','Testvillkor A']) expect(summary).toContain(value)
  expect(await guide(B.company,title)).not.toContain('Testvillkor A')
}

async function route(db:PGlite) {
  const {createProductionRouteFromWizardAction} = await import('@/app/admin/platform/go-live/[companyId]/route-wizard/actions')
  const fields = {company_id:A.company,message_family:['PRODAT','UTILTS']}
  const before = await submit(createProductionRouteFromWizardAction,fields)
  expect(before.get('message')).toContain('ediel_actor_settings')
  const actor = await pgliteServiceClient(() => db).rpc('canonical_save_ediel_actor_profile',{p_command:{
    company_id:A.company,company_name:'Elhandel '+A.supplier,actor_role:'supplier',production_ediel_id:A.supplier,
    production_is_active:true,actor_user_id:REGISTRAR,idempotency_key:'prov-profil-a',
  }})
  expect(actor.error).toBeNull()
  const outcome = await submit(createProductionRouteFromWizardAction,fields)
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
      if (t===own) {
        await register(db,t.company,{family,change})
        await approve(db,t.company,{family})
      } else {
        await expect(register(db,t.company,{family,change})).rejects.toThrow('ediel_portal_evidence_identity_mismatch')
      }
    }
  }
  expect(await guide(GRIDEX,'Aktörstest')).toContain('Aktörstest ✓')
  expect(await guide(A.company,'Aktörstest')).toContain('Teststatus saknas')
}

it('följer ONB från tom databas och visar varför ett nytt uppdragsbolag stannar vid driftprövningen', async () => {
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
    expect(await guide(A.company,'Uppdrag och bevis')).toContain('godkänd balansansvarig')
    const {setTransportAgentStatusAction} = await import('@/app/admin/ediel/ombud/actions')
    const stopped = await submit(setTransportAgentStatusAction,{...scope,enabled:'true',reason:'Prov av ombudsrelation'})
    expect(stopped.get('message')).toContain('2.2')
    await settings(db)
    await portal(db)
    const routeId = await route(db)
    const final = await guide(A.company,'Godkännande för drift')
    expect(final).toContain('/admin/platform/go-live/'+A.company)
    io.user = APPROVER
    const { readProductionActivationOptions } = await import('@/lib/ediel/productionActivation')
    // Den andra superadministratören ser båda rutterna. Det återstår tre
    // spärrar för varje familj även efter bolagskortets extra profil.
    const options = await readProductionActivationOptions(A.company, APPROVER)
    expect(options.mayActivate).toBe(true)
    expect(options.capabilities.map(c=>c.messageFamily).sort()).toEqual(['PRODAT','UTILTS'])
    for (const c of options.capabilities) {
      expect(c.actorRole).toBe('supplier')
      expect(c.ready).toBe(false)
      expect(c.routes).toHaveLength(1)
      expect([...c.missing].sort()).toEqual(['actor_test_not_approved','message_code_missing','production_profile_missing'])
    }
    const { approveCompanyProductionAction } = await import('@/app/admin/platform/go-live/approval-actions')
    const result = await submit(approveCompanyProductionAction,{
      company_id:A.company,capability:'supplier|PRODAT|Z03',route_profile_id:routeId,
    })
    // FRÅGA 14.4. Den ordinarie superadminvägen stannar här. Ett direkt ingrepp
    // i profilen eller ombudsrelationen skulle dölja det som ska synas i provet.
    expect(result.get('status'),result.get('message') ?? '').toBe('blocked')
    expect(result.get('message')).toContain('aktiv Ediel-profil för produktion')
    expect(result.get('message')).toContain('Inget skickades.')
    expect(await siblings()).toEqual(before)
    expect((await db.query(`select id from public.companies where live_ediel_enabled or ediel_production_enabled`)).rows).toEqual([])
    expect((await db.query(`select company_id,is_enabled from public.tenant_ediel_profiles
      where environment='production' order by company_id`)).rows).toEqual(companies.map(t=>({company_id:t.company,is_enabled:false})))
    expect((await db.query('select id from public.tenant_counterparty_relations where is_enabled')).rows).toEqual([])
    expect((await db.query('select enforcement_enabled from public.ediel_new_business_gate_settings')).rows).toEqual([{enforcement_enabled:false}])
    for (const table of ['ediel_messages','ediel_message_intents','ediel_outbox','outbound_requests','company_invitations']) {
      expect((await db.query(`select count(*)::int as n from public.${table}`)).rows,table).toEqual([{n:0}])
    }
  } finally { vi.unstubAllEnvs(); await db.close() }
}, 240_000)
