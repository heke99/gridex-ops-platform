import { adminProblem } from '@/lib/admin/adminProblem'
import { createProductionRouteFromWizardAction } from '@/app/admin/platform/go-live/[companyId]/route-wizard/actions'
import { OperationsContact } from '@/components/admin/companies/OperationsContact'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { readAttestedActorTests } from '@/lib/ediel/productionAttestation'
import { supplierTestStatus, withAttestedTests } from '@/lib/ediel/tenant/supplierOnboarding'
import {Areas,areasReady} from './areas'
import {Transfer} from './transfer'
import {isPlatformSuperAdminRole} from '@/lib/rbac/roleKeys'
import { supabaseService as db } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'
import { onboardSupplierAction, saveAgentSetting } from './actions'

export const dynamic = 'force-dynamic'
const page = '/admin/ediel/ny-elhandlare'
const input = 'rounded border border-slate-400 px-3 py-2'
const button = 'rounded bg-slate-900 px-4 py-2 text-white'
const missing = 'Saknas'
type Params = Record<string,string|undefined>

export default async function NyElhandlarePage({searchParams}:{searchParams:Promise<Params>}) {
  const {userId,roles} = await requirePlatformAdminAccess()
  const params = await searchParams
  const company = params.company && isUuid(params.company) ? params.company : null
  const env = params.environment==='production' ? 'production' : 'test'
  const companies = await db.from('companies').select('id,name').order('name').limit(1000)
  return <main className="mx-auto max-w-4xl space-y-6 p-5">
    <AdminHeader workspaceMode="platform" title="Anslut elhandlare" subtitle="Spara arbetet och fortsätt senare. Endast en superadministratör kan godkänna drift."/>
    <Link className="underline" href="/admin/ediel/anslutningsstatus">Visa uppdrag och teststatus</Link>
    <form method="get" className="flex flex-wrap items-end gap-3">
      <label>Bolag <select required name="company" defaultValue={company??''} className={input}>
        <option value="">Välj bolag</option>
        {companies.data?.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
      <label>Miljö <select name="environment" defaultValue={env} className={input}><option value="test">Test</option><option value="production">Produktion</option></select></label>
      <button className={button}>Visa</button>
    </form>
    {roles.some(isPlatformSuperAdminRole) && <details>
      <summary>Inställning för hela plattformen · {env==='production'?'produktion':'test'}</summary>
      <form className="flex flex-wrap gap-3 p-3" action={saveAgentSetting}>
        <input type="hidden" name="environment" value={env}/>
        {company && <input type="hidden" name="company_id" value={company}/>}
        <label>Ombudets verifierade Ediel-id <input name="ediel_id" className={input} required/></label>
        <button className={input}>Spara för alla bolag i miljön</button>
      </form>
    </details>}
    {params.agentError && <p role="alert">Kontrollera att ombudets Ediel-id är verifierat och giltigt.</p>}
    {params.agentSaved && <p role="status">Ombudets inställning har sparats.</p>}
    {companies.error && <p role="alert">{adminProblem('GX-EDIEL-NY-ELHANDLARE-01', 'Bolagslistan kunde inte läsas.')}</p>}
    {company && companies.data?.some(c=>c.id===company) && <Guide key={company+env} company={company} env={env} superAdmin={roles.some(isPlatformSuperAdminRole)} userId={userId} params={params}/>}
  </main>
}

async function Guide({company,env,userId,superAdmin,params}:{superAdmin:boolean;company:string;env:'test'|'production';userId:string;params:Params}) {
  const local = <T extends string,>(table:string, fields:T) => db.from(table).select(fields).eq('company_id',company)
  const scoped = <T extends string,>(table:string,fields:T) => local(table,fields).eq('environment',env)
  const [companyRow,profile,roles,relation,agt,sender,prices,versions,billing,drafts,areaStatus,production] = await Promise.all([
    db.from('companies').select('status,production_ediel_id,test_ediel_id,primary_contact_email,billing_terms_summary,invoice_export_target_system,billing_provider_environment').eq('id',company).single(),
    scoped('tenant_ediel_profiles','is_enabled').is('valid_to',null).maybeSingle(),
    scoped('tenant_actor_roles','role_code').is('valid_to',null),
    scoped('tenant_counterparty_relations','id,counterparty_actor_id,valid_to,is_enabled')
      .eq('relation_type','ediel_transport_agent').order('valid_from',{ascending:false}).limit(1).maybeSingle(),
    db.from('ediel_agt_readiness').select('actor_role,message_family,portal_status,evidence_approved_at,needs_retest').eq('company_id',company),
    local('company_email_settings','domain,sender_email,sender_name,is_active,sender_mode,verification_status,verified_at').maybeSingle(),
    local('price_plans','id,name,status'),
    local('price_plan_versions','price_plan_id,published_at,valid_from,valid_to').eq('status','published'),
    scoped('billing_provider_connections','provider,status'),
    scoped('ediel_supplier_drafts','draft').eq('actor_user_id',userId).maybeSingle(),
    areasReady(company,env),
    local('ediel_production_state','state,first_live_send_approved_at').maybeSingle(),
  ])
  if (!companyRow.data || [profile,roles,relation,agt,sender,prices,versions,billing,drafts,production].some(r=>r.error)) return <p role="alert">{adminProblem('GX-EDIEL-NY-ELHANDLARE-02', 'Alla uppgifter kunde inte läsas. Försök igen.')}</p>
  const attested = await readAttestedActorTests([company]).catch(() => null)
  if (!attested) return <p role="alert">{adminProblem('GX-EDIEL-NY-ELHANDLARE-03', 'Aktörstesterna kunde inte läsas. Försök igen.')}</p>
  const c = companyRow.data
  const id = env==='production' ? c.production_ediel_id : c.test_ediel_id
  const draft = drafts.data?.draft ?? {}
  const instant = new Date()
  const today = stockholmDateForInstant(instant)
  const day = draft.validFrom || today
  const agent = await db.rpc('gridex_platform_agent_v1',{p_environment:env,p_on:day}).single<{ediel_id:string;actor_id:string}>()
  if (!agent.data?.ediel_id || !agent.data.actor_id) return <p role="alert">Giltigt ombud saknas för miljön. Be en superadministratör kontrollera plattformens inställning.</p>
  const own = id===agent.data.ediel_id
  const supplier = id ? await db.from('platform_actor_identifiers').select('actor_id')
    .eq('identifier_type','EdielId').eq('identifier_value',id).eq('is_verified',true)
    .or('valid_from.is.null,valid_from.lte.'+day).or('valid_to.is.null,valid_to.gte.'+day).maybeSingle() : null
  const transport = agent.data.actor_id
  const [routes,certs] = transport ? await Promise.all([
    db.from('platform_actor_routes').select('communication_address,message_family,valid_from,valid_to').eq('status','active').eq('actor_id',transport).eq('environment',env).eq('is_verified',true),
    db.from('platform_actor_certificates').select('status,valid_from,valid_to').eq('environment',env).eq('actor_id',transport).in('status',['valid','expires_soon']),
  ]) : [null,null]
  if (routes?.error || certs?.error) return <p role="alert">{adminProblem('GX-EDIEL-NY-ELHANDLARE-04', 'Det gick inte att läsa adresser och certifikat. Försök igen.')}</p>
  const now = instant.getTime()
  const certificate = certs?.data?.some(row => (!row.valid_from || Date.parse(row.valid_from) <= now)
    && (!row.valid_to || Date.parse(row.valid_to) > now))
  const addresses = ['PRODAT','UTILTS'].map(family => ({
    family, address: routes?.data?.find(row => row.message_family === family && row.communication_address?.trim()
      && (!row.valid_from || row.valid_from <= day) && (!row.valid_to || row.valid_to >= day))?.communication_address,
  }))
  const mail = sender.data
  const domain = mail?.domain?.trim().toLowerCase()
  const verifiedSender = domain && mail?.is_active && mail.sender_mode === 'verified_domain'
    && mail.verification_status === 'verified' && mail.verified_at && mail.sender_name?.trim()
    && mail.sender_email?.trim().toLowerCase().endsWith('@'+domain)
  const selectedProvider = c.billing_provider_environment === env ? c.invoice_export_target_system : null
  const connection = billing.data?.find(row => row.provider === selectedProvider)
  const settings = [
    !c.primary_contact_email?.trim() && 'Ange en kontaktadress.',
    !c.billing_terms_summary?.trim() && 'Ange faktureringsvillkor.',
    !verifiedSender && 'Verifiera avsändardomänen.',
    !versions.data?.some(v => v.published_at && Date.parse(v.published_at)<=now && prices.data?.some(p=>p.id===v.price_plan_id)
      && (!v.valid_from || v.valid_from<=day) && (!v.valid_to || v.valid_to>=day)) && 'Publicera ett pris för startdagen.',
    !selectedProvider ? 'Välj faktureringspartner för den här miljön.'
      : connection?.status !== 'ready' && connection?.status !== 'active' && 'Aktivera faktureringspartnern.',
  ].filter((message): message is string => typeof message === 'string')
  const r = relation.data
  const represented = r?.counterparty_actor_id===transport && (!r.valid_to || Date.parse(r.valid_to)>new Date().getTime())
  const proof = represented ? await db.rpc('gridex_admin_agent_evidence_v1',{p_company_id:company,p_relation_id:r.id}) : null
  // Balansansvar hanteras i ett eget steg. Databasens samtliga villkor gäller fortfarande vid aktivering.
  const agreementGaps = proof?.data?.gaps?.filter((gap:string) => !/^(Godkänd balansansvarig i |Nätområde och godkänd balansansvarig )/.test(gap))
  const url = page+'?company='+company+'&environment='+env
  const tests = supplierTestStatus(withAttestedTests(agt.data ?? [], attested))
  const steps = [
    {title:'Identitet och roller',owner:'Gridex handläggare',done:!!profile.data && !!roles.data?.length,body:<>
      <p>Bolagets Ediel-id · {id || missing}</p>
      {own && <p>Eget Ediel-id, inget ombud</p>}
      {profile.data ? <p>Registrerade roller · {roles.data?.map(x=>x.role_code).join(', ') || missing}</p> :
      <form className="grid gap-4" action={onboardSupplierAction}>
        <input type="hidden" name="company_id" value={company}/><input type="hidden" name="environment" value={env}/>
        <input type="hidden" name="actor_id" value={supplier?.data?.actor_id??''}/>
        {!supplier?.data && <p>Registrera bolagets eget Ediel-id och verifiera aktören innan du fortsätter.</p>}
        {!own && <label>Anslutning <select className={input} name="path" defaultValue={draft.path??'new'}>
          <option value="new">Nytt bolag</option><option value="transfer">Byte från annat ombud</option>
        </select></label>}
        {own && <input type="hidden" name="path" value="new"/>}
        {draft.path==='transfer' && <p>Kontrollera tidigare slutdag och överlämning. Undvik överlappande uppdrag.</p>}
        <label>Startdag <input className={input} type="date" name="valid_from" defaultValue={draft.validFrom}/></label>
        <fieldset><legend>Välj bolagets roller</legend>
          {Object.entries({electricity_supplier:'Elhandlare',energy_service_company:'Energitjänsteföretag'}).map(([v,label])=><label key={v} className="mr-4"><input type="checkbox" name="roles" value={v} defaultChecked={draft.roles?.includes(v)}/> {label}</label>)}
        </fieldset>
        <div className="flex gap-3"><button className={input} name="intent" value="save">Spara utkast</button>
        <button disabled={!supplier?.data} className={button} name="intent" value="prepare">Registrera avstängt</button></div>
      </form>}
    </>},
    ...own ? [] : [{title:'Uppdrag och bevis',owner:'Gridex handläggare',done:!!r?.is_enabled && represented && agreementGaps?.length===0,
      body:<>
        {profile.data && !represented && <Transfer company={company} env={env}/>}
        {represented && !r?.is_enabled && agreementGaps?.length===0 && <p>Uppdraget är avstängt. Kontrollera balansansvaret och låt en superadministratör aktivera uppdraget.</p>}
        {agreementGaps?.map((gap:string)=><p key={gap}>{gap}</p>)}
        <Link className="underline" href={'/admin/ediel/ombud?company='+company}>Kontrollera avtal och bevis eller avsluta uppdrag</Link>
      </>}],
    {title:'Gemensamma uppgifter',owner:'Gridex',done:!!certificate && addresses.every(a=>a.address),body:<>
      <p>UNB-id · {agent.data.ediel_id}</p>
      {addresses.map(({family,address})=><p key={family}>{address ? family+' · '+address : 'Adress saknas för '+family}</p>)}
      <p>Certifikat · {certificate ? 'Finns' : missing}</p>
    </>},
    {title:'Balansansvar',owner:'Bolagets uppgift för Sverige och eventuella undantag granskas av en annan behörig person',done:areaStatus,body:<Areas company={company} env={env}/>},
    {title:'Bolagets inställningar',owner:'Bolagsadministratören',done:settings.length===0,body:<>
      <OperationsContact companyId={company}/>
      {settings.map(message=><p key={message}>{message}</p>)}
      <Link className="underline" href={'/admin/ediel/kontaktprofil?company='+company+'&environment='+env}>Kontaktprofiler och utkast till nätföretag</Link>
      <p>Kontakt · {c.primary_contact_email || missing}</p>
      <p>Avsändardomän · {domain ? domain+' ('+mail?.verification_status+')' : missing}</p>
      {!verifiedSender && <Link className="underline" href={'/admin/companies/'+company}>Kontrollera avsändaren och domänen på bolagskortet</Link>}
      <p>Prisplan · {prices.data?.map(x=>x.name+' ('+x.status+')').join(', ')||missing}</p>
      <p>Faktureringsvillkor · {c.billing_terms_summary||missing}</p>
      <p>Faktureringspartner · {selectedProvider ? selectedProvider+' ('+(connection?.status || missing)+')' : missing}</p>
      <p>Välj rätt bolag innan du öppnar <Link className="underline" href="/admin/billing/integrations">Faktureringspartner</Link>. Utskick godkänns separat.</p>
    </>},
    ...env==='production' ? [{title:'Förbered sändningsvägar',owner:'Superadministratören',done:!!profile.data?.is_enabled,body:<>
      <p>Förbered avtalsärenden och mätvärden för bolagets registrerade roller. Sändning kräver separat godkännande för drift efter provkörningen.</p>
      {profile.data?.is_enabled ? <p>Sändningsvägarna är förberedda.</p>
        : !profile.data ? <p>Registrera identitet och roller först.</p>
        : !own && !(represented && r?.is_enabled) ? <p>Aktivera uppdraget först.</p>
        : superAdmin && <form action={createProductionRouteFromWizardAction}>
          <input type="hidden" name="company_id" value={company}/>
          <input type="hidden" name="from_onboarding" value="true"/>
          <input type="hidden" name="message_family" value="PRODAT"/>
          <input type="hidden" name="message_family" value="UTILTS"/>
          <button className={button}>Förbered sändningsvägar</button>
        </form>}
    </>}] : [],
    {title:'Aktörstest',owner:'Bolaget och superadministratören',done:tests.done,body:<>
      <p>Ange bolagets eget Ediel-id {id || ''} som aktör i portalbeviset. En superadministratör kan i stället intyga testerna i driftprövningen. {own ? '' : 'Ombudets id hör till transporten.'}</p>
      {tests.missing.map(family => <p key={family}>Elleverantör · {family} · Teststatus saknas</p>)}
      <Link className="underline" href="/admin/ediel/anslutningsstatus">Kontrollera bolagets teststatus</Link>
    </>},
    {title:'Godkännande för drift',owner:'Superadministratören',done:env==='production' && production.data?.state==='live' && !!production.data.first_live_send_approved_at,body:<>
      {env==='production' && c.status==='onboarding' && <p>Kontrollera avtalen och <Link className="underline" href="/admin/companies">aktivera bolaget i bolagslistan</Link> före slutgodkännandet.</p>}
      <Link className="underline" href={'/admin/platform/go-live/'+company}>Öppna driftprövningen</Link>
    </>},
  ]
  const selected = steps.find(s=>s.title===params.step) ?? steps.find(s=>!s.done) ?? steps[steps.length-1]
  return <>
    {params.error==='areas' ? <p role="alert">{adminProblem('GX-EDIEL-NY-ELHANDLARE-05', 'Ange minst ett nätområde. Kontrollera koderna och försök igen.', 'input')}</p> : params.error && <p role="alert">Kunde inte spara alla uppgifter. Kontrollera bolagets verifierade aktör, roller och startdag.</p>}
    {params.status==='created' && <p role="status">Sändningsvägarna är förberedda. Fortsätt med aktörstestet.</p>}
    {(params.status==='failed' || params.status==='blocked') && <p role="alert">Sändningsvägarna kunde inte förberedas. Kontrollera uppdrag, roller, adresser och startdag.</p>}
    {params.saved && <p role="status">{params.step==='Balansansvar'?'Nätområdena är sparade.':'Utkastet är sparat.'}</p>}
    {params.prepared && <p role="status">Bolaget är registrerat och avstängt.</p>}
    <nav aria-label="Steg" className="flex flex-wrap gap-3">{steps.map((s,i)=><Link key={s.title} className={selected===s?button:input} aria-current={selected===s?'step':undefined} href={url+'&step='+encodeURIComponent(s.title)}>{i+1}. {s.title}{s.done?' ✓':''}</Link>)}</nav>
    <section className="space-y-4 rounded border p-5"><h2 className="text-xl font-semibold">{selected.title}</h2><p>{selected.owner} · {selected.done?'Uppgifter finns':'Återstår'}</p>{selected.body}</section>
  </>
}
