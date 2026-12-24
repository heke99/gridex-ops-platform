import Link from 'next/link'
import {requirePlatformAdminAccess} from '@/lib/admin/guards'
import {supabaseService as db} from '@/lib/supabase/service'
import {isUuid} from '@/lib/validation/uuid'
import {networkDraft} from '@/lib/ediel/tenant/networkDraft'
import {saveContact} from './actions'

export default async function Contacts({searchParams}:{searchParams:Promise<Record<string,string>>}) {
  await requirePlatformAdminAccess()
  const params = await searchParams
  const id = params.company
  if (!id || !isUuid(id)) return <Link href="/admin/ediel/ny-elhandlare">Välj bolag</Link>
  const recipient = params.recipient || 'Nätföretag'
  const now = new Date().toISOString()
  const [company,contacts,relation] = await Promise.all([
    db.from('companies').select('id,name,org_number,production_ediel_id').eq('id',id).single(),
    db.from('ediel_contact_profiles').select('company_id,recipient_type,contact_name,contact_email').eq('company_id',id),
    db.from('tenant_counterparty_relations').select('company_id,counterparty_actor_id,is_enabled').eq('company_id',id)
      .eq('environment','production').eq('relation_type','ediel_transport_agent').or('valid_to.is.null,valid_to.gt.'+now).maybeSingle(),
  ])
  if (!company.data || contacts.error) return <p role="alert">Kunde inte läsa kontaktuppgifterna.</p>
  const agent = relation.data ? await db.from('platform_actor_identifiers').select('identifier_value')
    .eq('actor_id',relation.data.counterparty_actor_id).eq('identifier_type','EdielId').eq('is_verified',true).maybeSingle() : null
  const profile = contacts.data?.find(row=>row.recipient_type===recipient)
  const draft = relation.error || (relation.data && !agent?.data) ? null : networkDraft(company.data,profile,
    relation.data && agent?.data ? {company_id:relation.data.company_id,ediel:agent.data.identifier_value} : null)
  const url = '/admin/ediel/kontaktprofil?company='+id+'&recipient='
  return <main className="mx-auto max-w-3xl space-y-5 p-6">
    <Link href={'/admin/ediel/ny-elhandlare?company='+id+'&environment=production'}>Till anslutningen</Link>
    <h1 className="text-xl font-semibold">Kontaktprofil · {company.data.name}</h1>
    <nav className="flex flex-wrap gap-3">
      {[...new Set(['Nätföretag',...(contacts.data??[]).map(p=>String(p.recipient_type))])].map(t=>
        <Link key={t} className="underline" href={url+encodeURIComponent(t)}>{t}</Link>)}
      <Link href={url+'&new=1'}>Ny mottagartyp</Link>
    </nav>
    {params.error && <p role="alert">Kontrollera namn, mottagartyp och e-postadress.</p>}
    {params.saved && <p role="status">Profilen är sparad.</p>}
    <form key={id+recipient+params.new} action={saveContact} className="grid gap-3">
      <input type="hidden" name="company" value={id}/>
      <label>Mottagartyp <input required name="recipient" readOnly={!params.new} defaultValue={params.new?'':recipient}/></label>
      <label>Kontaktperson <input required name="name" defaultValue={params.new?'':profile?.contact_name}/></label>
      <label>E-post <input required type="email" name="email" defaultValue={params.new?'':profile?.contact_email}/></label>
      <button className="rounded bg-slate-900 p-2 text-white">Spara kontaktprofil</button>
    </form>
    {!params.new && recipient==='Nätföretag' && <section>
      <h2 className="font-semibold">Utkast till nätföretag · inget skickas</h2>
      {draft?<pre className="whitespace-pre-wrap">{draft}</pre>:<p>Kontrollera bolagsnamn, organisationsnummer, eget Ediel-id, ombud och kontaktprofil.</p>}
    </section>}
  </main>
}
