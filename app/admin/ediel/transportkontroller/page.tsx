import Link from 'next/link'
import TransportReviewForm from '@/components/admin/operations/TransportReviewForm'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { reviewRpc } from '@/lib/ediel/reviews/ruleReviewStore'
import { registerReview } from './actions'

export const dynamic = 'force-dynamic'

type Observation = {
  id:string, company_id:string, environment:string, reference:string, recorded_at:string,
  rule:string, actor:string, warning:string|null, open:boolean, prior:string|null,
  facts:Record<string,string|boolean|number>
}
const path = '/admin/ediel/transportkontroller'
export default async function TransportReviews({searchParams}:{searchParams:Promise<{case?:string}>}) {
  const {companyId,userId} = await requireAdminPageAccess({allOf:['communication.write']})
  if (!companyId) return <p>Välj ett bolag först.</p>
  const {data,error} = await reviewRpc('gridex_transport_reviews_v1',{p_company:companyId,p_actor:userId})
  if (error || !Array.isArray(data) || data.some(row=>row?.company_id!==companyId))
    return <p role="alert">Det gick inte att läsa bolagets kontroller.</p>
  const rows = data as Observation[]
  const selected = (await searchParams).case
  const prior = rows.find(row=>row.open && row.id===selected)
  if (selected && !prior) return <p>Ärendet är inte öppet i valt bolag. <Link href={path}>Visa aktuella ärenden</Link></p>
  const openCount = rows.filter(row=>row.open).length
  return <main className="mx-auto max-w-4xl space-y-5 p-6">
    <h1 className="text-2xl font-bold">Transportkontroller</h1>
    <p>Registrera resultat från en genomförd kontroll. Avvikelser öppnar ärenden här. Kontrollerna ändrar inga sändningsbeslut eller spärrar.</p>
    <p role={openCount ? 'alert' : 'status'} className="font-semibold">{openCount} öppna ärenden</p>
    {prior && <p>Följ upp {prior.rule} i {prior.environment==='test'?'test':'produktion'} med samma typ av kontroll. {prior.warning} <Link href={path}>Avbryt</Link></p>}
    <TransportReviewForm action={registerReview.bind(null,companyId,prior?.id ?? null)} />
    <h2 className="text-xl font-semibold">Öppna ärenden och de 100 senaste övriga kontrollerna</h2>
    {rows.map(row=><article key={row.id} className="rounded border p-4">
      <h3 className="font-semibold">{row.rule} · {row.environment==='test'?'Test':'Produktion'} · {row.open?'Öppet':row.warning?'Uppföljt':'Utan anmärkning'}</h3>
      <p>{row.warning}</p>
      <p>{row.reference} · {new Date(row.recorded_at).toLocaleString('sv-SE',{timeZone:'Europe/Stockholm'})}</p>
      {row.open && <Link className="underline" href={path+'?case='+row.id}>Följ upp ärendet</Link>}
      <details><summary>Kontrolluppgifter</summary>
        <p>Registrerat av {row.actor}</p><p>Kontroll {row.id}</p>{row.prior && <p>Följer upp {row.prior}</p>}
        <dl>{Object.entries(row.facts).map(([field,value])=><div key={field} className="flex gap-2 break-all">
          <dt>{field}</dt><dd>{typeof value==='boolean' ? value?'Ja':'Nej' : value}</dd>
        </div>)}</dl>
      </details>
    </article>)}
  </main>
}
