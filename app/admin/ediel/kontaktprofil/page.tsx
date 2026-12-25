import Link from 'next/link'
import {requirePlatformAdminAccess} from '@/lib/admin/guards'
import {isPlatformSuperAdminRole} from '@/lib/rbac/roleKeys'
import {supabaseService as db} from '@/lib/supabase/service'
import {isUuid} from '@/lib/validation/uuid'
import {networkDraft} from '@/lib/ediel/tenant/networkDraft'
import {currentStockholmCalendarDate,stockholmDateForInstant} from '@/lib/time/stockholm'
import {saveContact} from './actions'
import {CustomerPreview} from './customer'

export const dynamic = 'force-dynamic'
const input = 'rounded border p-2'
type Platform = {actor_id:string;ediel_id:string}
type Shared = {actor_id:string;contact_name:string;contact_email:string;contact_phone:string;return_email?:never}

function Notice({children}: {children: React.ReactNode}) {
  return <section className="mx-auto max-w-3xl space-y-4 p-6">
    <h1 className="text-2xl font-semibold">Kontaktprofil</h1>
    {children}
  </section>
}

export default async function Contacts({searchParams}:{searchParams:Promise<Record<string,string>>}) {
  const {roles} = await requirePlatformAdminAccess()
  const params = await searchParams
  const id = params.company
  if (!id || !isUuid(id)) return <Notice><Link href="/admin/ediel/ny-elhandlare">Välj bolag för kontaktprofilen</Link></Notice>
  const env = params.environment==='production'?'production':'test'
  const recipient = params.new?'':params.recipient || 'Nätföretag'
  const network = recipient==='Nätföretag'
  const [company,contacts,platform,shared] = await Promise.all([
    db.from('companies').select('id,name,org_number,production_ediel_id,test_ediel_id').eq('id',id).single(),
    db.from('ediel_contact_profiles').select('company_id,recipient_type,contact_name,contact_email,contact_phone,return_email')
      .eq('company_id',id).neq('recipient_type','Nätföretag'),
    network?db.rpc('gridex_platform_agent_v1',{p_environment:env,p_on:currentStockholmCalendarDate()}).single<Platform>():null,
    network?db.rpc('gridex_network_contact_v1',{p_environment:env}).maybeSingle<Shared>():null,
  ])
  if (!company.data || contacts.error) return <Notice><p role="alert">Kunde inte läsa kontaktuppgifterna.</p></Notice>
  const profile = network ? shared?.data : contacts.data?.find(row=>row.recipient_type===recipient)
  const base = '/admin/ediel/kontaktprofil?company='+id+'&environment='+env
  const url = base+'&recipient='
  const canEdit = !network || (!!platform?.data && roles.some(isPlatformSuperAdminRole))
  const ediel = env==='production'?company.data.production_ediel_id:company.data.test_ediel_id
  return <section className="mx-auto max-w-3xl space-y-5 p-6">
    <Link href={'/admin/ediel/ny-elhandlare?company='+id+'&environment='+env}>Till anslutningen</Link>
    <h1 className="text-xl font-semibold">Kontaktprofil · {company.data.name} · {env==='production'?'produktion':'test'}</h1>
    <nav className="flex flex-wrap gap-3">
      {[...new Set(['Nätföretag','Kund',...(contacts.data??[]).map(p=>String(p.recipient_type))])].map(t=>
        <Link key={t} className="underline" href={url+encodeURIComponent(t)}>{t}</Link>)}
      <Link href={base+'&new=1'}>Ny mottagartyp</Link>
    </nav>
    {params.error && <p role="alert">Ändringen kunde inte sparas. Kontrollera kontaktuppgifterna och att du har rätt att ändra profilen.</p>}
    {params.saved && <p role="status">Profilen är sparad.</p>}
    {network && <p>{platform?.data?'Gemensam kontakt för alla bolag i miljön. Bara en superadministratör kan ändra den.':'Ombud saknas för miljön.'}</p>}
    <form key={base+recipient} action={saveContact}>
      <input type="hidden" name="company" value={id}/>
      <input type="hidden" name="environment" value={env}/>
      <input type="hidden" name="actor" value={platform?.data?.actor_id??''}/>
      <fieldset className="grid gap-3" disabled={!canEdit}>
        <label>Mottagartyp <input className={input} required name="recipient" readOnly={!params.new} defaultValue={recipient}/></label>
        <label>Kontaktperson <input className={input} required name="name" defaultValue={profile?.contact_name}/></label>
        <label>E-post <input className={input} required type="email" name="email" defaultValue={profile?.contact_email}/></label>
        <label>Telefon <input className={input} required type="tel" name="phone" defaultValue={profile?.contact_phone}/></label>
        {recipient==='Kund' && <label>Returadress <input className={input} required type="email" name="return_email" defaultValue={profile?.return_email}/></label>}
        {canEdit && <button className="rounded bg-slate-900 p-2 text-white">{network?'Spara för alla bolag i miljön':'Spara för bolaget'}</button>}
      </fieldset>
    </form>
    {recipient==='Kund' && <CustomerPreview company={id}/>}
    {network && platform?.data && <section className="space-y-3">
      <h2 className="font-semibold">Utkast till nätföretag · inget skickas</h2>
      <form className="flex flex-wrap gap-2">
        <input type="hidden" name="company" value={id}/><input type="hidden" name="environment" value={env}/>
        <label>Ärendereferens <input className={input} name="reference" required defaultValue={params.reference}/></label>
        <button className={input}>Visa utkast</button>
      </form>
      {params.reference && <Draft company={{...company.data,ediel}} env={env} agent={platform.data} reference={params.reference} contact={shared?.data??null}/>}
    </section>}
  </section>
}

async function Draft({company,env,agent,reference,contact}:{
  company:{id:string;name:string;org_number:string|null;ediel:string|null};env:string;agent:Platform;reference:string
  contact:{actor_id:string;contact_name:string;contact_email:string;contact_phone:string}|null
}) {
  if (!contact) return <p>Gemensam kontakt saknas.</p>
  const now = new Date()
  const [request,relations,actor] = await Promise.all([
    db.from('grid_owner_information_requests').select('company_id,case_reference,grid_owner_id')
      .eq('company_id',company.id).eq('case_reference',reference).in('status',['manual_email_queued','manual_email_sent','waiting_manual_response','manual_response_received','needs_review','ready_to_send_manual_email']).maybeSingle(),
    db.from('tenant_counterparty_relations').select('company_id,environment,counterparty_actor_id,is_enabled,valid_from,valid_to')
      .eq('company_id',company.id).eq('environment',env).eq('relation_type','ediel_transport_agent')
      .or('valid_to.is.null,valid_to.gt.'+now.toISOString()).order('valid_from'),
    db.from('platform_market_actors').select('name').eq('id',agent.actor_id).single(),
  ])
  if (relations.error || !actor.data) return <p>Kan inte kontrollera ombudet.</p>
  const current = relations.data.filter(r=>Date.parse(r.valid_from)<=now.getTime())
  const future = relations.data.find(r=>r.counterparty_actor_id===agent.actor_id && Date.parse(r.valid_from)>now.getTime())
  if (future && !current.some(r=>r.counterparty_actor_id===agent.actor_id)) return <p>Uppdraget börjar {stockholmDateForInstant(future.valid_from)}. Inget utkast kan visas ännu.</p>
  if (current.length>1 || (current.length && !current[0].is_enabled)) return <p>Uppdraget är avstängt eller oklart.</p>
  if (!request.data?.grid_owner_id) return <p>Referensen måste höra till ett öppet ärende för bolaget.</p>
  const owner = await db.from('grid_owners').select('environment').eq('id',request.data.grid_owner_id)
    .eq('environment',env).or('company_id.is.null,company_id.eq.'+company.id).maybeSingle()
  if (!owner.data) return <p>Ärendet saknar en verifierbar koppling till miljön.</p>
  const draft = networkDraft({company,platform:{...agent,name:actor.data.name,ediel:agent.ediel_id,environment:env},
    contact:{...contact,environment:env},relation:current[0],request:{...request.data,environment:owner.data.environment},now:now.getTime()})
  return draft?<pre className="whitespace-pre-wrap">{draft}</pre>:<p>Kontrollera bolagets uppgifter, ombud, kontakt och ärendereferens.</p>
}
