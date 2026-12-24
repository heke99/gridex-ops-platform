import { formatAdminDateTime } from '@/lib/ui/format'
import { savePairReview } from './pair-review-actions'

type Point = { id:string; metering_point_id:string; point_type:string; external_supplier?:boolean; valid_from:string; valid_to:string|null }
export type Review = {
  caseId:string; reviewId:string; inputPointId:string; outputPointId:string; share:string|null
  decisionReason:string|null; decidedAt:string; decidedBy:string
  validFrom:string|null; validTo:string|null; revoked:boolean; changed:boolean; evidenceReference:string
}
const checkLabels = [
  'Jag har kontrollerat att delningen inte är överlåtarens huvudsakliga verksamhet.',
  'Jag har prövat kapaciteten och tillämpliga storleksvillkor enligt 14 kap. 2 § elmarknadslagen.',
  'Punkterna ligger i samma elområde. Jag har kontrollerat leveransavtal, balansansvar och skälen till eventuella skillnader i villkor.',
  'Berörda leverantörer har fått de anmälningar som krävs för den aktuella perioden.',
  'Anmälan är komplett och styrker punkterna och den angivna andelen.',
  'Jag har kontrollerat underlaget för varje kvart och att de mätvärden som behövs gäller samma kvart.',
]
const field = 'block rounded border px-2 py-1'
function Scope({companyId,caseId}:{companyId:string;caseId:string}) {
  return <><input type="hidden" name="companyId" value={companyId}/><input type="hidden" name="caseId" value={caseId}/></>
}
export function PairReview({companyId,caseId,points,reviews}:{companyId:string;caseId:string;points:Point[];reviews:Review[]}) {
  const inputs = points.filter(p => p.point_type === 'inmatning'), outputs = points.filter(p => p.point_type === 'uttag')
  if (!inputs.length || !outputs.length) return <p className="text-sm">Registrera både inmatning och uttag före prövning.</p>
  const pointName = (id:string) => points.find(p=>p.id===id)?.metering_point_id
  function selectPoint(label:string,name:string,options:Point[]) {
    return <label>{label}<select name={name} required defaultValue="" className={field}>
      <option disabled value="">Välj registrerad punkt</option>
      {options.map(p=><option key={p.id} value={p.id}>{p.metering_point_id}{p.external_supplier ? ' · annan elhandlare' : ''} · {p.valid_from} – {p.valid_to ?? 'tills vidare'}</option>)}
    </select></label>
  }
  return <details className="space-y-3 rounded border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Pröva andel av uppmätt inmatning</summary>
    {reviews.map(r=><div key={r.reviewId} className="space-y-1 border-b pb-2">
      <p>{pointName(r.inputPointId)} → {pointName(r.outputPointId)} · {r.evidenceReference}</p>
      <p>{r.decisionReason || 'Skäl saknas i det äldre beslutet.'}</p>
      <p className="break-all text-xs">Beslut av {r.decidedBy} · {formatAdminDateTime(r.decidedAt)}</p>
      {r.revoked ? <p>Återkallad</p> : <>
        <p>Andel {r.share?.replace('.',',')} · {r.validFrom} – {r.validTo ?? 'tills vidare'}</p>
        {r.changed && <p role="alert">Ärendet har ändrats. Gör en ny prövning.</p>}
        <form action={savePairReview} className="flex flex-wrap items-end gap-2">
          <Scope companyId={companyId} caseId={caseId}/>
          <input type="hidden" name="revoked" value="true"/>
          <input type="hidden" name="reviewId" value={r.reviewId}/>
          <input type="hidden" name="inputPointId" value={r.inputPointId}/>
          <input type="hidden" name="outputPointId" value={r.outputPointId}/>
          <label>Skäl till återkallelsen<textarea required name="decisionReason" className={field}/></label>
          <label>Referens till återkallelsen<input name="evidenceReference" required className={field}/></label>
          <button type="submit" className={field}>Återkalla prövningen</button>
        </form>
      </>}
    </div>)}
    {outputs.some(p=>p.external_supplier) && <p>När mottagaren har en annan elhandlare dras den anmälda andelen av från inmatningen. Om avtalet ger ersättning för oanvänd delad el behöver en handläggare kontrollera saknade uttagsvärden.</p>}
    <p>Om flera anmälningar tillsammans överstiger uttaget i en kvart stoppas underlaget. Kontrollera alla berörda andelar och dokumentera beslutet.</p>
    <p>Hämta andelen direkt från anmälan. Begär komplettering om andelen saknas. En ny prövning ersätter hela den tidigare prövningen för samma punktpar.</p>
    <form action={savePairReview} className="space-y-3">
      <Scope companyId={companyId} caseId={caseId}/>
      <input type="hidden" name="revoked" value="false"/>
      <div className="flex flex-wrap gap-3">
        {selectPoint('Inmatning','inputPointId',inputs)}
        {selectPoint('Uttag','outputPointId',outputs)}
        <label>Anmäld andel av uppmätt inmatning (0–1)<input name="share" inputMode="decimal" required className={field}/></label>
        <label>Gäller från<input name="validFrom" type="date" required className={field}/></label>
        <label>Gäller till (valfritt)<input name="validTo" type="date" className={field}/></label>
        <label>Nätavtalets startdag<input name="networkStart" type="date" required className={field}/></label>
        <label>Dag för begäran till nätföretaget<input name="requestDay" type="date" required className={field}/></label>
        <label>Skäl till beslutet<textarea required name="decisionReason" className={field}/></label>
        <label>Referens till granskat underlag<input name="evidenceReference" required className={field}/></label>
      </div>
      {checkLabels.map((label,i)=><label key={label} className="block"><input name={'GD'+(i+1)} type="checkbox" required value="yes"/> {label}</label>)}
      <p>Prövningen aktiverar inget och skickar inga meddelanden.</p>
      <button type="submit" className={field}>Spara prövning</button>
    </form>
  </details>
}
