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
function Notice({children}: {children: React.ReactNode}) {
  return <section className="mx-auto max-w-3xl space-y-4 p-6">
    <h1 className="text-2xl font-semibold">Transportkontroller</h1>
    {children}
  </section>
}

export default async function TransportReviews({searchParams}:{searchParams:Promise<{case?:string}>}) {
  const {companyId,userId} = await requireAdminPageAccess({allOf:['communication.write']})
  if (!companyId) return <Notice><p>Välj ett bolag först.</p></Notice>
  const {data,error} = await reviewRpc('gridex_transport_reviews_v1',{p_company:companyId,p_actor:userId})
  if (error || !Array.isArray(data) || data.some(row=>row?.company_id!==companyId))
    return <Notice><p role="alert">Det gick inte att läsa bolagets kontroller.</p></Notice>
  const rows = data as Observation[]
  const selected = (await searchParams).case
  const prior = rows.find(row=>row.open && row.id===selected)
  if (selected && !prior) return <Notice><p>Ärendet är inte öppet i valt bolag. <Link href={path}>Visa aktuella ärenden</Link></p></Notice>
  const openCount = rows.filter(row=>row.open).length
  return <section className="mx-auto max-w-4xl space-y-5 p-6">
    <h1 className="text-2xl font-bold">Transportkontroller</h1>
    <p>Registrera resultat från en genomförd kontroll. Avvikelser öppnar ärenden här. Kontrollerna ändrar inga sändningsbeslut eller spärrar.</p>
    <p role={openCount ? 'alert' : 'status'} className="font-semibold">{openCount === 1 ? '1 öppet ärende' : openCount + ' öppna ärenden'}</p>
    {prior && <p>Följ upp {prior.rule} i {prior.environment==='test'?'test':'produktion'} med samma typ av kontroll. {prior.warning} <Link href={path}>Avbryt</Link></p>}
    <TransportReviewForm action={registerReview.bind(null,companyId,prior?.id ?? null)} />
    <h2 className="text-xl font-semibold">Öppna ärenden och de 100 senaste övriga kontrollerna</h2>
    {!rows.length && <p>Inga kontroller har registrerats för bolaget.</p>}
    {rows.map(row=><article key={row.id} className="rounded border p-4">
      <h3 className="font-semibold">{row.rule} · {row.environment==='test'?'Test':'Produktion'} · {row.open?'Öppet':row.warning?'Uppföljt':'Utan anmärkning'}</h3>
      <p>{row.warning}</p>
      <p>Källreferens {row.reference} · {new Date(row.recorded_at).toLocaleString('sv-SE',{timeZone:'Europe/Stockholm'})}</p>
      {row.open && <Link className="underline" href={path+'?case='+row.id}>Följ upp ärendet</Link>}
      <details><summary>Kontrolluppgifter</summary>
        <p>Registrerat av {row.actor}</p><p>Kontroll {row.id}</p>{row.prior && <p>Följer upp {row.prior}</p>}
        <dl>{Object.entries(row.facts).map(([field,value])=><div key={field} className="grid gap-1 border-t py-1 sm:grid-cols-2">
          <dt>{labels.get(field) ?? field}</dt><dd>{displayValue(field, value)}</dd>
        </div>)}</dl>
      </details>
    </article>)}
  </section>
}

const labels = new Map<string, string>(Object.entries({
  spfPassed: 'SPF-kontrollen godkänd',
  noticeDate: 'Datum för meddelande', changeDate: 'Bytesdatum', bothAccepted: 'Båda adresserna tar emot meddelanden',
  prodatSingle: 'En enda adress för avtalsärenden', utiltsSingle: 'En enda adress för mätvärden', portalMatched: 'Adresserna stämmer med Edielportalen',
  newestFirst: 'Nyaste nyckeln prövades först', newestPassed: 'Nytt certifikat fungerade', olderPassed: 'Äldre certifikat fungerade',
  logDays: 'Antal dagar som loggen sparas', reconstructed: 'Flödet kunde återskapas', timestampLogged: 'Tidpunkt i loggen',
  partiesLogged: 'Båda parterna i loggen', interchangeLogged: 'Utväxlingens id i loggen', typeLogged: 'Meddelandetyp i loggen',
  receiptLogged: 'Kvittens i loggen', offsetSeconds: 'Avvikelse i sekunder', atomicSource: 'Jämförelse med atomur',
  certContact: 'Certifikatansvarig registrerad', techContact: 'Teknisk kontakt registrerad', addressesCurrent: 'Aktuella adresser',
  certRef: 'Certifikatets publika id', listRef: 'Spärrlistans id', sourceRef: 'Kontrollerad källa, id',
  trustVersion: 'Tillitsversion', party: 'Partens id', listChecksum: 'Spärrlistans kontrollsumma (SHA-256)',
  thisUpdate: 'Listan utfärdades', nextUpdate: 'Nästa uppdatering', fetchedAt: 'Listan hämtades', checkedAt: 'Kontrollen utfördes',
  environment: 'Miljö', outcome: 'Kontrollens utfall',
}))

function displayValue(field: string, value: string | number | boolean) {
  if (typeof value === 'boolean') return value ? 'Ja' : 'Nej'
  if (typeof value === 'number') return String(value).replace('.', ',')
  if (field === 'environment') return value === 'test' ? 'Test' : value === 'production' ? 'Produktion' : value
  if (field === 'outcome') return new Map([
    ['good', 'Inte spärrat'], ['revoked', 'Spärrat'], ['unknown', 'Okänt'], ['error', 'Kontrollen misslyckades'],
  ]).get(value) ?? value
  return value
}
