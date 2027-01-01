import 'server-only'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { previewPublishedRecipients } from '@/lib/ediel/security/publishedRecipientPreview'
import { supabaseService } from '@/lib/supabase/service'
import { readIssuerLists } from '@/lib/ediel/security/crl/issuerLists'
import { readRouteReviews } from '@/lib/ediel/security/certificateRouteMoves'
import { readAddressChanges } from '@/lib/ediel/security/recipientAddressChange'
import AddressChanges from './AddressChanges'
import IssuerLists from './IssuerLists'
import RouteMoves from './RouteMoves'
import ReportForm from './ReportForm'

export const dynamic='force-dynamic'
export const runtime='nodejs'
// Rapporten läser hela publikationen sida för sida. Med fullt register tar det ungefär en minut.
export const maxDuration = 300

const platform='/admin/ediel/certificate-trust/platform'
const uuid=z.uuid()
type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
type Inventory=Extract<Awaited<ReturnType<typeof previewPublishedRecipients>>,{status:'inventory_only'}>

// 79244 checks the actual global superadmin, including admin_users-only grants,
// before reading its history. No receipt is used as certificate evidence or
// sent to the browser. 79274 separately repeats authorization on each page.
async function canRead(actor:string) {
  try {
    const {data,error}=await supabaseService.rpc('ediel_list_ca_root_decisions_v1',{
      p_actor_user_id:actor,p_environment:'production',
    })
    return !error && Array.isArray(data)
  } catch { return false }
}

async function selectedName(id:string) {
  try {
    const {data,error}=await supabaseService.from('companies').select('id,legal_name,name,lifecycle_status')
      .eq('id',id).eq('status','active').eq('is_active',true).eq('is_paused',false)
      .not('lifecycle_status','in','(suspended,closing,closed)')
      .is('archived_at',null).is('closed_at',null).is('suspended_at',null).maybeSingle()
    if (error || data?.id!==id || typeof data.lifecycle_status!=='string' ||
        ['suspended','closing','closed'].includes(data.lifecycle_status)) return null
    return data.legal_name?.trim() || data.name?.trim() || null
  } catch { return null }
}

const date=new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Europe/Stockholm',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3,timeZoneName:'short',
})
function Stamp({ms}:{ms:number}) {
  return <time dateTime={new Date(ms).toISOString()}>{date.format(ms)}</time>
}

function InventoryReport({report}:{report:Inventory}) {
  const existing=report.rows.filter(row=>row.reason==='existing').length
  const unchecked=report.rows.filter(row=>row.reason==='unchecked').length
  const refresh=report.rows.filter(row=>row.reason==='refresh').length
  const other=report.total-existing-report.possible
  return <section className="space-y-4" aria-labelledby="results">
    <h2 className="text-xl font-semibold" id="results">Resultat för {report.total} rader</h2>
    <dl className="grid gap-3 sm:grid-cols-3">
      {[
        ['Möjliga kopplingar',report.possible],
        ['Redan kontrollerade',existing],
        ['Övriga att granska',other],
      ].map(([label,count])=><div key={label} className="rounded-lg border p-4">
        <dt>{label}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums">{count}</dd>
      </div>)}
    </dl>
    <p>De möjliga kopplingarna gäller {report.addressGroups} olika adresser.
      {' '}{unchecked} har redan certifikat men är inte kontrollerade än.
      {' '}{refresh} har en sökadress som saknas eller är gammal.</p>
    <p className="rounded border border-amber-400 bg-amber-50 p-3 text-slate-950">
      {report.hasIssuerDecision
        ? 'Det finns en godkänd utfärdare av certifikat.'
        : 'Rapporten kunde inte bekräfta någon godkänd utfärdare av certifikat.'}
      {' '}Katalog, certifikatkedja och spärrlista måste fortfarande kontrolleras för varje mottagare.
      Rapporten ger ingen rätt att skicka.</p>
    {!report.hasPriorPublication &&
      <p>Det här är den första publiceringen. Tidigare adresser är okända.</p>}
    <p>{report.notice} Tiderna anges i svensk tid.</p>
    {report.pages.map(({firstRow,lastRow,startedAtMs,finishedAtMs},index)=>
      <section key={firstRow} className="space-y-2 rounded-lg border p-4">
        <h3 className="font-semibold">Sida {index+1} av {report.pages.length} · rader {firstRow}–{lastRow}</h3>
        <p className="text-sm text-slate-700">Läst <Stamp ms={startedAtMs}/> – <Stamp ms={finishedAtMs}/></p>
        <ul className="divide-y">
          {report.rows.slice(firstRow-1,lastRow).map((row,position)=>
            <li key={firstRow+position} className="grid gap-2 py-3 sm:grid-cols-[9rem_1fr]">
              <strong>Ediel-id {row.receiverEdielId??'okänt'}</strong>
              <div><p>{row.message}</p>
                <p className="mt-1 text-sm text-slate-700">
                  {row.addressChanged===null?'Tidigare adress okänd':row.addressChanged?'Ändrad adress':'Samma adress'}
                  {row.leaves>0 && <> · Antal certifikat i underlaget {row.leaves}</>}
                </p>
              </div>
            </li>)}
        </ul>
      </section>)}
  </section>
}

export default async function RecipientPreviewPage({searchParams}:Props) {
  const user=await requirePlatformAdminAccess()
  if (user.isAdmin!==true || user.isPlatformAdmin!==true || !uuid.safeParse(user.userId).success ||
      !await canRead(user.userId)) notFound()

  const company=user.companyId
  if (!company || !uuid.safeParse(company).success)
    return <main className="p-6"><p role="status">Välj ett bolag i bolagsväljaren för att se rapporten.</p></main>
  const name=await selectedName(company)
  if (!name)
    return <main className="p-6"><p role="alert">Det valda bolaget kunde inte bekräftas. Kontrollera bolagsvalet.</p></main>
  const params=await searchParams
  const requested=Object.keys(params).length===1 && params.visa==='rapport'
  const lists=await readIssuerLists(user.userId).catch(()=>null)
  const moves=requested ? await readRouteReviews(user.userId,company).catch(()=>null) : null
  const addresses=requested ? await readAddressChanges(user.userId,company).catch(()=>null) : null
  const result=requested ? await previewPublishedRecipients(company).catch(()=>null) : null
  return <main className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
    <Link href={platform} prefetch={false} className="underline">Tillbaka till utfärdare och certifikat</Link>
    <div>
      <p className="break-words font-medium text-slate-700">{name} · Produktion</p>
      <h1 className="mt-1 text-2xl font-semibold">Nätägarnas certifikat för avtalsärenden</h1>
    </div>
    <p>Här ser du vilka certifikat som kan höra till nätägarna i det publicerade elregistret.
      Rapporten läser sparade uppgifter. Inget ändras och inga meddelanden skickas.</p>
    <IssuerLists view={lists}/>
    <ReportForm action={platform+'/recipients'} label={requested?'Läs om rapporten':'Visa rapport'}/>
    {requested && (result?.status==='inventory_only'
      ? <><AddressChanges rows={addresses}/><RouteMoves view={moves}/><InventoryReport report={result}/></>
      : <p role="alert">Det gick inte att läsa hela rapporten. Kontrollera att elregistret är publicerat och att bolaget är aktivt.</p>)}
  </main>
}
