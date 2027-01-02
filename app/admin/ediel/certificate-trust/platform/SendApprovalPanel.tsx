import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { readAdminNames } from '@/lib/admin/adminNames'
import { readSendReview, type SendReview } from '@/lib/ediel/registrySendApproval'
import { readUnmovedGridOwnerRoutes } from '@/lib/ediel/verifiedGridOwnerRoutes'
import { readGridOwnerChannels } from '@/lib/ediel/gridOwnerChannels'
import { ApprovedGridOwners, MailGridOwners } from '@/components/admin/go-live/GridOwnerChannelList'
import SendApproval from './SendApproval'

type Item=SendReview['items'][number]
const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',dateStyle:'short',timeStyle:'short'})
const family={PRODAT:'Avtal och leverantörsbyten',UTILTS:'Mätvärden'}
const missing:Record<string,string>={
  register_entry_unclear:'Uppgifterna i registerfilen är oklara. Kontrollera nätägaren i registret.',
  address_not_published:'Adressen i registerfilen är inte publicerad ännu. Publicera registerfilen.',
  address_ambiguous:'Det finns flera adresser för samma sak. Kontrollera vilken som gäller.',
  owner_not_verified:'Nätägaren är inte kontrollerad ännu. Koppla certifikatet och vänta på nästa kontroll.',
  register_changed:'Uppgifterna stämmer inte längre med den senaste registerfilen. Publicera eller granska filen igen.',
  details_missing:'Någon uppgift om nätägaren eller adressen saknas. Kontrollera nätägaren i registret.',
  registration_missing:'Certifikatet är inte kontrollerat ännu. Systemet gör det automatiskt, se läget ovan.',
  certificate_address_changed:'Nätägaren har bytt adress. Certifikatet hör till den gamla adressen och måste granskas för den nya. Inget skickas till den gamla adressen.',
  certificate_missing:'Nätägaren har inget kontrollerat certifikat ännu. Systemet söker automatiskt, se läget ovan.',
  certificate_expired:'Nätägarens certifikat har gått ut. Systemet söker automatiskt efter ett nytt.',
  certificate_revoked:'Nätägarens certifikat är spärrat. Kontakta nätägaren.',
  issuer_not_approved:'Utfärdaren av certifikatet är inte godkänd. Godkänn utfärdaren högst upp på sidan.',
  crl_missing:'Det finns ingen aktuell spärrlista för certifikatet. Vänta på nästa hämtning.',
  issuer_lists_missing:'Vänta tills systemet har hämtat och kontrollerat båda utfärdarnas spärrlistor. Sedan kan du godkänna vägen.',
  route_changed:'Adressen har ändrats sedan certifikatet kopplades. Systemet kontrollerar det igen automatiskt.',
}
const unmovedReason:Record<string,string>={
  new_address_missing:'Den gamla adressen gäller inte längre och registret har ingen ny. Kontrollera nätägaren i registret.',
  new_address_ambiguous:'Registret har flera nya adresser. Kontrollera vilken som gäller.',
  new_address_not_approved_for_sending:'Den nya adressen är inte godkänd för sändning ännu.',
  reply_route_closed:'Öppna vägen för kvittenser på bolagets sida. Först då kan systemet byta adress.',
  closed_by_hand:'Någon har stängt vägen för hand. Den öppnas inte automatiskt.',
  old_address_stopped:'Den gamla adressen är stoppad i registret. Kontrollera nätägaren.',
  closed_by_check:'Kontrollen stängde vägen när uppgifterna inte stämde. Öppna den på bolagets sida när allt är klart.',
  waiting_for_check:'Väntar på nästa automatiska kontroll.',
}
const unknown='Uppgifterna kunde inte bekräftas. Kontrollera nätägaren i registret.'

function Rows({items}:{items:Item[]}) {
  return <ul className="mt-2 space-y-1">{items.map((item,index)=><li key={index} className="break-words">
    {item.name ?? 'Namn saknas'} · Ediel-id {item.receiver} · {family[item.family]}
    {item.state==='held' && <span className="block text-sm">{missing[item.reason ?? ''] ?? unknown}</span>}
  </li>)}</ul>
}

export default async function SendApprovalPanel() {
  const {userId,roles,isPlatformAdmin,companyId}=await requirePlatformAdminAccess()
  if(isPlatformAdmin!==true && !roles?.some(isPlatformSuperAdminRole)) return null
  const review=await readSendReview(userId).catch(()=>undefined)
  if(review===undefined) return <p role="alert">Det gick inte att läsa vilka nätägare som är klara för sändning. Läs in sidan igen.</p>
  if(!review) return <p>Ingen registerfil är publicerad ännu. När den är publicerad visas nätägarna som är klara för sändning här.</p>
  const unmoved=await readUnmovedGridOwnerRoutes().catch(()=>null)
  const channels=await readGridOwnerChannels(null).catch(()=>undefined)
  const channelOf=new Map(channels?.map(channel=>[channel.edielId,channel]))
  // Gamla poster och en familj som går via mejl saknar ingen elektronisk uppgift. Utan kanallistan visas allt.
  const counts=(item:Item)=>!channels || channelOf.get(item.receiver)?.[item.family==='PRODAT' ? 'agreements' : 'metering']==='electronic'
  const nameOf=new Map(review.items.map(item=>[item.receiver,item.name]))
  const of=(state:Item['state'])=>review.items.filter(item=>item.state===state)
  const ready=of('ready'), approved=of('approved'), held=of('held').filter(counts)
  const last=review.last
  const name=last ? (await readAdminNames([last.approvedBy],companyId,userId))(last.approvedBy) : null
  return <section className="space-y-4 rounded-lg border p-4" aria-labelledby="send-approval">
    <h2 className="text-xl font-semibold" id="send-approval">Nätägare klara för sändning</h2>
    <p>Du godkänner vägarna för alla bolag. Inget skickas nu. Innan ett bolag kan börja skicka behöver du också godkänna bolaget.
      Om nätägarens uppgifter eller certifikat ändras behöver du bara godkänna den berörda vägen igen.</p>
    <dl className="grid gap-3 sm:grid-cols-3">
      {([['Klara att godkänna',ready.length],['Redan godkända',approved.length],['Något saknas',held.length]] as const).map(([label,count])=>
        <div key={label}><dt>{label}</dt><dd className="text-2xl font-semibold">{count}</dd></div>)}
    </dl>
    {channels===undefined ? <p role="alert">Det gick inte att läsa nätägarnas kanaler. Läs in sidan igen.</p> : <>
      <ApprovedGridOwners count={channels?.length ?? 0}/>
      <MailGridOwners channels={channels ?? []}/>
    </>}
    {ready.length>0 ? <>
      <h3 className="font-semibold">Klara att godkänna</h3>
      <Rows items={ready}/>
      <p>Kontrollera alla rader ovan. Knappen godkänner hela listan med nya vägar för alla bolag.</p>
      <SendApproval key={review.listSha256} planId={review.planId} listSha256={review.listSha256}/>
    </> : <p>Det finns inga nya vägar att godkänna just nu.</p>}
    {held.length>0 && <details><summary className="cursor-pointer font-semibold">Visa vad som saknas ({held.length})</summary><Rows items={held}/></details>}
    {approved.length>0 && <details><summary className="cursor-pointer font-semibold">Visa redan godkända ({approved.length})</summary><Rows items={approved}/></details>}
    {unmoved===null && <p role="alert">Det gick inte att läsa vilka vägar som är stängda eller väntar på en ny adress. Läs in sidan igen.</p>}
    {!!unmoved?.opening && <p role="status">{unmoved.opening===1 ? 'En väg väntar' : `${unmoved.opening} vägar väntar`} på att öppnas. Systemet kontrollerar vägarna var tionde minut
      och öppnar dem som är klara. Du behöver inte trycka igen.</p>}
    {!!unmoved?.items.length && <details><summary className="cursor-pointer font-semibold">Visa vägar som är stängda eller väntar på en ny adress ({unmoved.items.length})</summary>
      <ul className="mt-2 space-y-1">{unmoved.items.map((item,index)=><li key={index} className="break-words">
        {nameOf.get(item.receiver) ?? 'Namn saknas'} · Ediel-id {item.receiver} · {family[item.family]} · {item.companies} bolag
        <span className="block text-sm">{unmovedReason[item.reason] ?? unknown}</span>
      </li>)}</ul></details>}
    {last && <p className="text-sm">Senaste godkännandet gjordes av {name} {date.format(new Date(last.approvedAt))} och gällde {last.count} vägar.</p>}
  </section>
}
