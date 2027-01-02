// r4456: 14.4, NY.53, NY.58, NY.68
import type { PGlite } from '@electric-sql/pglite'
import { expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { queue } from './helpers/responseStatusDatabase'
import { outboundMessage } from './helpers/productionActivationDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyActorTestMigrations } from './helpers/pendingMigrations'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { APPROVER, GRIDEX, PLATFORM_ADMIN, REGISTRAR, approve, register, saveSystem, seed, uid } from './helpers/newBusinessGateDatabase'
import { A, B, BRP, GRID, OTHER_BRP, registerBrp, reviewBrp, must } from './helpers/registeredSupplyBasisFixture'
import { io, own, companies, environment, guide, setup, settings, prerequisites, activateTenant } from './helpers/onboardingJourney'

async function submit(action: (form: FormData) => Promise<unknown>, fields: Record<string,string | string[]>) {
  const form = new FormData()
  for (const [key,values] of Object.entries(fields)) for (const value of [values].flat()) form.append(key,value)
  try { await action(form) } catch (error) {
    if (!(error as {url?:string}).url) throw error
    return new URL((error as {url:string}).url,'https://prov.test').searchParams
  }
  throw Error('Omdirigeringen saknas')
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
    // Som den schemalagda körningen: nästa hämtning görs tills kön är tom. En motpart får ett affärsmeddelande i taget.
    let blocked=0
    for (let left=5;;left--) {
      expect(left).toBeGreaterThan(0)
      const result = await claimEdielOutboxItemsWithProgress({companyId,environment,workerId:'automation'})
      expect(result.items).toEqual([])
      expect(result.blocked).toBe(result.claimed)
      if (!result.claimed) break
      blocked+=result.blocked
    }
    // De två som togs för hand är redan stoppade.
    expect(blocked).toBe(2)
    expect((await db.query("select message_family,status from ediel_outbox order by id")).rows).toEqual(
      ['PRODAT','PRODAT','UTILTS','UTILTS'].map(message_family=>({message_family,status:'blocked_tenant_state'})))
  } finally { io.db=db; await db.exec('rollback') }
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
  await applyActorTestMigrations(db)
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
    expect(await guide(A.company,'Förbered sändningsvägar')).toContain('from_onboarding')
    const prepare = (company:string, actor:string, ids:string[]|null) =>
      db.query('select gridex_prepare_onboarding_routes_v1($1,$2,$3)',[company,actor,ids])
    await expect(prepare(A.company,PLATFORM_ADMIN,null)).rejects.toThrow('supplier_routes_forbidden')
    await expect(prepare(B.company,REGISTRAR,null)).rejects.toThrow('supplier_routes_mandate')
    expect((await db.query("select id from ediel_actor_settings where environment='production'")).rows).toEqual([])
    await prepare(A.company,REGISTRAR,null)
    await expect(prepare(A.company,REGISTRAR,[uid(105),uid(106)])).rejects.toThrow('supplier_routes_incomplete')
    expect((await db.query("select id from tenant_message_capabilities where is_enabled")).rows).toEqual([])
    const routeId = await route(db)
    expect(await guide(A.company,'Förbered sändningsvägar')).toContain('Förbered sändningsvägar ✓')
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
    // E2E-01: samma övergång som nekades före underlaget ska nu lyckas, och ett upprepat kommando ändrar inget mer.
    const [{version}] = (await db.query<{version:number}>('select lifecycle_state_version::int as version from public.companies where id=$1',[A.company])).rows
    const open = () => client.rpc('canonical_transition_tenant_lifecycle',{
      p_company_id:A.company,p_target_status:'active',p_expected_state_version:version,
      p_actor_user_id:REGISTRAR,p_idempotency_key:'prov-bolag-a-klart',p_reason:'Underlaget är komplett',
    })
    const activated = await open()
    expect(activated.error).toBeNull()
    expect(activated.data).toMatchObject({changed:true})
    expect((await open()).data).toMatchObject({changed:true,idempotent_replay:true})
    expect((await db.query('select lifecycle_status from public.companies where id=$1',[A.company])).rows).toEqual([{lifecycle_status:'active'}])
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
