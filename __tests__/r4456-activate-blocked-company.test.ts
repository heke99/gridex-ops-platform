// r4456: 20.1, NY.68, NY.41, TR.11
// Allt körs med syntetiska roller i PGlite. Nätet ersätts av en lokal
// PostgREST-brygga och mottagarens certifikatsvar av ett lokalt provsvar.
import { applyForwardMigration, applyMigrationsAfterCapture } from './helpers/forwardMigration'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { renderToReadableStream } from 'react-dom/server'
import { createNativeRestStack } from './helpers/nativeRestStack'
import * as schema from './helpers/fullCanonicalSchemaDatabase'
import { BUILD, PRODAT_ROUTE, UTILTS_ROUTE, ACTOR_SETTING, createProductionActivationDatabase } from './helpers/productionActivationDatabase'
import { APPROVER, GRIDEX, OUTSIDER, PLATFORM_ADMIN, REGISTRAR, SHARED_ADDRESS, seed } from './helpers/newBusinessGateDatabase'
import { CERTIFICATE, NETWORK, NETWORK_ADDRESS, NETWORK_ACTOR, REGISTRY_ROUTE, registerSource, applyRouteMigrations } from './helpers/quarantinedUtiltsRoutes'

const transport = vi.hoisted(() => ({ trusted: false, send: vi.fn() }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: transport.send }) } }))
const stack = createNativeRestStack()
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(Error('redirect'), {url}) },
  unstable_rethrow: () => undefined,
}))
vi.mock('@/components/admin/AdminHeader', () => ({default: () => null}))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({
  fetchReceiverCertificatesFromExpisoft: async () => ({certificatesFound:0}),
}))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', async original => ({
  ...await original<object>(),
  resolveOutboundRecipientCertificate: async ({ companyId }: { companyId: string }) => {
    if (!transport.trusted) throw Error('certificate_not_trusted')
    return {
      raw: {id:CERTIFICATE[companyId], owner_ediel_id:NETWORK, message_family:'PRODAT', environment:'production', status:'active'},
      fingerprintSha256: 'ab',
    }
  },
}))
vi.mock('@/lib/ediel/ruleEditionReadiness', async original => ({
  ...await original<object>(),
  readEdielRuleEditionReadiness: async () => ({status:'match',message:'ok'}),
}))
const sql = async (q: string) => (await stack.db().query(q)).rows

beforeAll(async () => {
  const smtp = {
    EDIEL_SMTP_FROM: SHARED_ADDRESS, EDIEL_SMTP_HOST: 'smtp.example.invalid',
    EDIEL_SMTP_PORT: '465', EDIEL_SMTP_USER: 'prov', EDIEL_SMTP_PASS: 'prov',
  }
  for (const [k,v] of Object.entries({...BUILD, ...smtp})) vi.stubEnv(k,v)
  const db = await createProductionActivationDatabase()
  await applyRouteMigrations(db)
  await seed(db,`
    update auth.users set email_confirmed_at=now();
    insert into platform_market_actors(id,name,status) values ('${NETWORK_ACTOR}','Syntetiskt nät','active');
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${NETWORK_ACTOR}','EdielId','${NETWORK}',true);
    insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market)
      values ('${REGISTRY_ROUTE}','${NETWORK_ACTOR}','production','UTILTS','active',true,true,'smtp','${NETWORK_ADDRESS}','${NETWORK}','${NETWORK}','EL');
    insert into ediel_certificates(id,company_id,certificate_fingerprint,secret_reference,scope,environment,usage,purpose,owner_ediel_id,status,valid_from,valid_to,source,message_family,message_type)
      values ('${CERTIFICATE[GRIDEX]}','${GRIDEX}','avtryck','','company','production','outbound_recipient','encryption','${NETWORK}','active','2026-01-01',now()+interval '300 days','expisoft_ldap','PRODAT','PRODAT');
    update companies set name='Provhandel',lifecycle_status='active' where id='${GRIDEX}';
    update gridex_ediel_readiness.platform_evidence set valid_until='2026-09-04';
    update communication_routes set target_email='${NETWORK_ADDRESS}',counterparty_ediel_id='${NETWORK}' where company_id='${GRIDEX}' and environment_type='production';
    update ediel_actor_settings set production_send_lock_enabled=true,first_production_send_approved=true where id='${ACTOR_SETTING}';
    update ediel_route_profiles set receiver_ediel_id='${NETWORK}',own_ediel_id='54321',is_production_ready=false,
      receiver_source='fixed_counterparty',dynamic_receiver_strategy=null,receiver_certificate_id='${CERTIFICATE[GRIDEX]}',metadata='{"sender_settings_id":"${ACTOR_SETTING}"}',encryption_mode='smime',
      application_reference=case message_family when 'PRODAT' then '23-DDQ-PRODAT' else '23-DDQ-E66-T' end
      where id in ('${PRODAT_ROUTE}','${UTILTS_ROUTE}');`)
  await registerSource(db)
  await applyForwardMigration(db, '20270120655001_production_attestation')
  await applyForwardMigration(db, '20270120655701_attestation_lock_order')
  await applyForwardMigration(db, '20270120679084_verified_grid_owner_routes')
  await applyForwardMigration(db, '20270120679085_optional_attested_system')
  // Sidorna läser även första mejlet, första anmälan och vem som är utsedd att godkänna dem.
  await applyMigrationsAfterCapture(db)
  // Sessionsbryggan ska använda den befintliga databasen med spärrat bolag.
  vi.spyOn(schema, 'createFullCanonicalDatabase').mockResolvedValueOnce(db)
  await stack.start()
},240000)
afterAll(async () => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await stack.stop()
})

async function page(view: Promise<React.ReactNode>) {
  return new Response(await renderToReadableStream(await view)).text()
}
const ready = async () => page((await import('@/app/admin/ediel/readiness/page')).default({searchParams: Promise.resolve({})}))
const routes = async () => page((await import('@/app/admin/ediel/route-readiness/page')).default({}))
const go = async () => page((await import('@/app/admin/platform/go-live/[companyId]/page')).default({params: Promise.resolve({companyId: GRIDEX})}))

type Fields = Record<string, string>
type Action = (data: FormData) => Promise<unknown>
function form(fields: Fields) {
  const data = new FormData()
  for (const [k,v] of Object.entries(fields)) data.set(k,v)
  return data
}
async function submit(action: Action, fields: Fields) {
  try {
    await action(form(fields))
  } catch (e) {
    if (!(e as {url?: string}).url) throw e
    const params = new URL((e as {url: string}).url, 'https://offline.invalid').searchParams
    return Object.fromEntries(params)
  }
  throw Error('missing_redirect')
}

// Kontrollera att uppgifterna finns i det visade formuläret och att knappen går att använda.
// Dolda värden, inklusive bevisets registreringstid, följer med precis som på sidan.
function inputs(html: string, button: string, fields: Fields = {}, contains = ''): Fields {
  const match = html.replaceAll('<!-- -->','').match(/<form\b[^>]*>[^]*?<\/form>/g)?.find(s => s.includes('>'+button+'</button>') && s.includes(contains))
  expect(match, button).toBeDefined()
  const section = match!
  expect(section.match(/<button[^>]*>/)?.[0], button).not.toContain('disabled=""')
  const hidden = Object.fromEntries([...section.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(([,name,v]) => [name,v]))
  for (const [key,value] of Object.entries(fields)) {
    expect(section.includes('name="'+key+'"'), key).toBe(true)
    if (section.includes('<select name="'+key+'"')) expect(section.includes('value="'+value+'"'), value).toBe(true)
  }
  return {...hidden,...fields}
}

const state = () => sql(`select s.state,s.blocked_reason,c.live_ediel_enabled as live,l.locked
  from ediel_production_state s join companies c on c.id=s.company_id
  join ediel_send_locks l on l.company_id=c.id and l.environment='production' where c.id='${GRIDEX}'`)
const blocked = async () => expect(await state()).toEqual([{state:'blocked',blocked_reason:'configuration_changed',live:false,locked:true}])
const activated = () => sql("select actor_user_id,company_id from canonical_audit_events where event_type='EDIEL_PRODUCTION_ACTIVATED'")
const opened = () => sql(`select message_family from ediel_route_profiles where company_id='${GRIDEX}' and environment='production'
  and message_family in ('PRODAT','UTILTS') and is_production_ready and production_mode='live' order by 1`)
const selection = {capability:'supplier|PRODAT|Z03',route_profile_id:PRODAT_ROUTE}
const choice = {company_id:GRIDEX,...selection}
const commonFields = {external_reference:'prov/TGT',evidence_document_reference:'dokument/TGT',tested_at:'2026-10-01T10:00',confirmation:'APPROVE EVIDENCE'}
const platform = {...commonFields,company_id:GRIDEX,evidence_type:'TGT'}

async function actions() {
  const { saveAgtReadinessAction: prepare } = await import('@/app/admin/ediel/readiness/actions')
  const { registerPortalStatusAction: register, approvePortalStatusAction: approve, savePortalSystemAction: save } = await import('@/app/admin/ediel/readiness/newBusinessActions')
  const { savePlatformEvidenceAction: common } = await import('@/app/admin/platform/go-live/actions')
  const { runProductionDryRunAction: dry } = await import('@/app/admin/platform/actor-testing/actions')
  const { openCompanyProductionRoutesAction: open } = await import('@/app/admin/ediel/route-readiness/actions')
  const { approveCompanyProductionAction: activate } = await import('@/app/admin/platform/go-live/approval-actions')
  return {prepare,register,approve,save,common,dry,open,activate}
}

it('nekar obehörig användare i varje steg, även med giltigt bolags-id', async () => {
  stack.signIn(OUTSIDER)
  const {prepare,register,approve,save,common,dry,open,activate} = await actions()
  const denied: [Action, Fields][] = [
    [prepare,{companyId:GRIDEX}], [register,{company:GRIDEX+'|supplier'}], [approve,{companyId:GRIDEX}],
    [save,{messageFamily:'PRODAT'}], [common,platform], [dry,choice], [open,{companyId:GRIDEX}], [activate,choice],
  ]
  for (const [action,values] of denied) await expect(action(form(values)),action.name).rejects.toThrow(/platform admin|Behörighetskontrollen nekades/)
  for (const view of [ready,routes,go]) await expect(view()).rejects.toThrow('redirect')
  await blocked()
},120000)

it('superadmins intyg via sidans formulär sparas, visar vad som saknas och kan tas tillbaka', async () => {
  const {attestCompanyProductionAction: attest, withdrawProductionAttestationAction: withdraw} = await import('@/app/admin/platform/go-live/approval-actions')
  stack.signIn(PLATFORM_ADMIN)
  expect(await go()).not.toContain('>Godkänn för produktion</button>')
  stack.signIn(APPROVER)
  const fields = inputs(await go(),'Godkänn för produktion',{selection:'supplier|PRODAT',attest:'yes'})
  stack.signIn(PLATFORM_ADMIN)
  expect(await submit(attest,fields)).toMatchObject({status:'blocked',message:expect.stringContaining('superadmin')})
  stack.signIn(APPROVER)
  // Tomma systemuppgifter är tillåtna. Gemensamma prov och giltigt certifikat krävs ändå.
  expect(await submit(attest,fields)).toMatchObject({status:'prepared',message:expect.stringContaining('återstår')})
  const waiting = (await go()).replaceAll('<!-- -->','')
  expect(waiting).toContain('intygat av superadmin utan bilaga')
  expect(waiting).toContain('Det här återstår innan bolaget blir aktivt')
  expect(waiting).toContain('href="/admin/ediel/readiness#nya-affarer"')
  expect(waiting).toContain('System och version är frivilliga här')
  expect(waiting).not.toContain('Saknas: system och version')
  expect(waiting).toContain('Mottagarens certifikat saknas eller gäller inte.')
  expect(waiting).toContain('href="/admin/ediel/certificates"')
  expect(waiting).toContain('Bevis som saknas, har gått ut eller är underkända: TGT')
  expect(await opened()).toEqual([])
  await blocked()
  expect(await submit(withdraw,inputs(waiting,'Ta tillbaka godkännandet',{reason:'Fortsätter med bevis'}))).toMatchObject({status:'prepared'})
  expect(await sql('select 1 from gridex_ediel_readiness.production_attestations where ended_at is null')).toEqual([])
  await blocked()
  expect(stack.unsupported).toEqual([])
},120000)

it('går från ändrad konfiguration till egen produktion utan att aktivera uppdragsbolagen', async () => {
  const {prepare,register,approve,save,common,dry,open,activate} = await actions()
  stack.signIn(APPROVER)
  const initial = await ready()
  expect(initial).toContain(GRIDEX+'|supplier')
  expect(initial).toContain('Provhandel')
  expect(await sql(`select count(*)::int as n from tenant_counterparty_relations r
    join platform_actor_identifiers p on p.actor_id=r.counterparty_actor_id and p.identifier_value='54321'
    where r.relation_type='ediel_transport_agent' and r.is_enabled`)).toEqual([{n:2}])
  await blocked()
  expect(await submit(common,{...platform,confirmation:''})).toMatchObject({status:'error'})
  await expect(prepare(form({companyId:GRIDEX}))).rejects.toThrow('aktörsroll')
  expect(await submit(approve,{companyId:GRIDEX})).toMatchObject({nyaAffarer:'ediel_portal_status_nothing_to_approve'})
  expect(await submit(save,{messageFamily:'PRODAT',systemName:'Provplattform'})).toMatchObject({nyaAffarer:'ediel_portal_system_invalid'})
  expect(await submit(activate,choice)).toMatchObject({status:'blocked',message:expect.stringContaining('aktörstest')})
  expect(await submit(dry,choice)).toMatchObject({status:'blocked',message:expect.stringContaining('AGT')})
  expect(await submit(open,{})).toMatchObject({code:'missing_company'})
  // Utan ett användbart mottagarcertifikat kan sändningsvägar för kvittenser öppna, men inga affärsrutter.
  expect(await submit(open,{companyId:GRIDEX})).toMatchObject({code:'production_routes_some_closed'})
  expect(await opened()).toEqual([])
  await blocked()
  transport.trusted=true

  for (const messageFamily of ['PRODAT','UTILTS']) {
    stack.signIn(PLATFORM_ADMIN)
    const agt = {companyId:GRIDEX,actorRole:'supplier',messageFamily,currentApprovalVersion:'1.0',
      testResourceName:'Provkontakt',testResourceEmail:'prov@exempel.invalid',testResourceConfirmed:'on',
      edielPortalLoginConfirmed:'on',applicationSystemSelected:'on',ediSystemSelected:'on'}
    const saved = () => sql(`select readiness_status from ediel_agt_readiness where company_id='${GRIDEX}' and message_family='${messageFamily}' and actor_role='supplier'`)
    await prepare(form({...agt,ediSystemSelected:''}))
    expect(await saved()).toEqual([{readiness_status:'not_ready'}])
    await prepare(form(inputs(initial,'Spara förberedelserna',agt)))
    expect(await saved()).toEqual([{readiness_status:'portal_ready'}])
    const system = {systemName:'Provplattform',systemVersion:'1.0'}
    expect(await submit(save,inputs(initial,'Spara '+messageFamily,system))).toMatchObject({nyaAffarer:'system_saved'})
    stack.signIn(REGISTRAR)
    const proof = {...system,company:GRIDEX+'|supplier',messageFamily,portalStatus:'approved',portalStatusAt:'2026-10-01T10:00',
      evidenceReference:'prov/'+messageFamily,legalEdielId:'54321',unbEdielId:'54321',transportAgentEdielId:'',edielAddress:SHARED_ADDRESS}
    expect(await submit(register,{...proof,evidenceReference:''})).toMatchObject({nyaAffarer:'ediel_portal_evidence_required'})
    expect(await submit(register,{...proof,legalEdielId:'11001'})).toMatchObject({nyaAffarer:'ediel_portal_evidence_identity_mismatch'})
    expect(await submit(register,inputs(await ready(),'Registrera',proof))).toMatchObject({nyaAffarer:'registered'})
    stack.signIn(APPROVER)
    const approval = inputs(await ready(),'Godkänn beviset',{},'value="'+messageFamily+'"')
    expect(approval).toMatchObject({companyId:GRIDEX,actorRole:'supplier',messageFamily,evidenceRegisteredAt:expect.any(String)})
    stack.signIn(PLATFORM_ADMIN)
    expect(await ready()).not.toContain('Godkänn beviset')
    expect(await submit(approve,approval)).toMatchObject({nyaAffarer:'ediel_portal_approval_requires_super_admin'})
    stack.signIn(APPROVER)
    expect(await submit(approve,approval)).toMatchObject({nyaAffarer:'approved'})
    expect(await submit(approve,approval)).toMatchObject({nyaAffarer:'ediel_portal_status_nothing_to_approve'})
  }
  const first = await go()
  expect(first).toContain('Bolaget är spärrat')
  expect(await submit(activate,choice)).toMatchObject({status:'blocked',message:expect.stringContaining('TGT')})
  expect(await submit(dry,choice)).toMatchObject({status:'blocked',message:expect.stringContaining('RESTORE_REPLAY')})
  expect(await submit(common,{...platform,evidence_document_reference:''})).toMatchObject({status:'error'})
  expect(await submit(common,{...platform,tested_at:'2099-01-01T10:00'})).toMatchObject({status:'error'})
  stack.signIn(PLATFORM_ADMIN)
  expect(await submit(common,platform)).toMatchObject({status:'blocked'})
  stack.signIn(APPROVER)
  for(const type of ['TGT','RESTORE_REPLAY']){
    const fields = {...commonFields,external_reference:'prov/'+type,evidence_document_reference:'dokument/'+type}
    expect(await submit(common,inputs(first,'Godkänn för hela plattformen',fields,'value="'+type+'"'))).toMatchObject({status:'prepared'})
  }
  const available = await go()
  expect(await submit(dry,{...choice,capability:''})).toMatchObject({status:'error'})
  expect(await submit(dry,{...choice,route_profile_id:UTILTS_ROUTE})).toMatchObject({status:'blocked'})
  expect(await submit(dry,inputs(available,'Provkör',selection))).toMatchObject({status:'prepared'})
  await blocked()
  const routePage = await routes()
  expect(routePage).toContain('id="produktionsrutter"')
  expect(routePage).toContain('En öppen sändningsväg räcker inte för att sätta bolaget i drift.')
  expect(await submit(open,inputs(routePage,'Pröva och öppna bolagets sändningsvägar',{},'value="'+GRIDEX+'"'))).toMatchObject({code:'production_routes_opened'})
  expect(await opened()).toEqual([{message_family:'PRODAT'},{message_family:'UTILTS'}])
  await blocked()
  const last = await go()
  const command = inputs(last,'Häv spärren och aktivera',selection)
  stack.signIn(PLATFORM_ADMIN)
  expect(await submit(activate,command)).toMatchObject({status:'blocked',message:expect.stringContaining('superadmin')})
  stack.signIn(APPROVER)
  expect(await submit(activate,{...command,route_profile_id:''})).toMatchObject({status:'blocked'})
  expect(await submit(activate,{...command,capability:'esco|PRODAT|Z03'})).toMatchObject({status:'blocked'})
  await blocked()
  expect(await submit(activate,command)).toMatchObject({status:'live',message:expect.stringContaining('Elhandlare, Avtalsärenden; Elhandlare, Mätvärden')})
  expect(await state()).toMatchObject([{state:'live',live:true,locked:false}])
  expect(await go()).toContain('Bolaget är i drift.')
  expect(await submit(activate,command)).toMatchObject({status:'blocked',message:expect.stringContaining('redan i drift')})
  const {resolveSwitchRuntimeEnvironment} = await import('@/lib/ediel/flows/switchEnvironment')
  expect(await resolveSwitchRuntimeEnvironment({companyId:GRIDEX})).toBe('production')
  const runs = await sql(`select metadata->'previewMetadata'->'approvedCapabilities' as approved
    from ediel_go_live_events where event_type='production_dry_run' and company_id='${GRIDEX}'
    order by created_at desc limit 1`)
  expect(runs).toMatchObject([{approved:[{actorRole:'supplier',messageFamily:'PRODAT'},{actorRole:'supplier',messageFamily:'UTILTS'}]}])
  expect(await activated()).toEqual([{actor_user_id:APPROVER,company_id:GRIDEX}])
  expect(await sql("select company_id from ediel_production_state where state='live'")).toEqual([{company_id:GRIDEX}])
  expect(await sql('select enforcement_enabled from ediel_new_business_gate_settings')).toEqual([{enforcement_enabled:false}])
  for (const table of ['ediel_messages','ediel_message_intents','ediel_outbox','outbound_requests']) expect(await sql('select id from '+table)).toEqual([])
  expect(transport.send).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
  expect(first.includes('href="/admin/ediel/readiness#nya-affarer"')).toBe(true)
  expect(first.includes('href="/admin/ediel/route-readiness#produktionsrutter"')).toBe(true)
},120000)
