import type {FormEvent} from 'react'
import type {SupplyRescissionReview} from '@/lib/ediel/production/supplyRescissionIntake'

export type ReviewedOriginal={sourceHash:string;scopeHash:string;mimeType:string;submittedBy:string;/** Null när filens sidantal inte går att läsa säkert. */pageCount?:number|null;registeredBasis?:{termination:{registeredBy:string}|null}|null}
const control='mt-1 w-full rounded border border-gray-400 bg-white p-2 text-black disabled:bg-gray-100'
const button='rounded bg-blue-700 px-4 py-2 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50'

/** Granskningen så som den skickas. Intyget följer bara med när både sidan och kryssrutan är ifyllda. */
export function rescissionReviewBody(form:FormData,artifact:ReviewedOriginal):SupplyRescissionReview{
 const text=(key:string)=>{const value=form.get(key);return typeof value==='string'?value:''}
 const quote=text('quote'),locator=text('locator'),page=text('attestedPage').trim(),confirmed=form.get('attested')==='yes'
 if(confirmed!==Boolean(page))throw Error('Ange sidan och kryssa i intyget, eller lämna båda tomma.')
 if(page&&!/^[1-9]\d{0,3}$/.test(page))throw Error('Ange sidan i originalet som ett heltal från 1 till 9999.')
 if(page&&artifact.pageCount&&Number(page)>artifact.pageCount)throw Error(`Originalet har bara ${artifact.pageCount} ${artifact.pageCount===1?'sida':'sidor'}. Ange rätt sida.`)
 return{sourceHash:artifact.sourceHash,scopeHash:artifact.scopeHash,decision:text('decision') as SupplyRescissionReview['decision'],reason:text('reason'),
  ...(quote?{sourceClauseQuote:quote}:{}),...(locator?{sourceClauseLocator:locator}:{}),...(page?{sourceClauseAttestation:{page:Number(page),confirmed:true as const}}:{})}
}

export default function RescissionReviewForm({artifact,userId,busy,onSubmit}:{artifact:ReviewedOriginal;userId:string;busy:boolean;onSubmit:(event:FormEvent<HTMLFormElement>)=>void}){
 if(artifact.submittedBy===userId)return <p>Du har själv lämnat in originalet. En annan behörig person måste granska det.</p>
 if(artifact.registeredBasis?.termination?.registeredBy===userId)return <p>Du har själv registrerat uppsägningen på avtalet. En annan behörig person måste granska underlaget.</p>
 return <form onSubmit={onSubmit} className="space-y-3"><p>Granska originalets rättsliga stöd och den egna leveransen. Uppladdaren får inte godkänna sitt eget underlag.</p>
  <label className="block">Beslut<select aria-label="Beslut" name="decision" className={control}><option value="hold">Begär komplettering</option><option value="approve">Godkänn styrkt underlag</option><option value="reject">Avslå</option></select></label>
  <label className="block">Motivering<textarea aria-label="Motivering" name="reason" required maxLength={2000} className={control}/></label>
  <label className="block">Var finns det rättsliga stödet?<input aria-label="Var finns det rättsliga stödet?" name="locator" maxLength={2000} className={control}/></label>
  <label className="block">Ordagrant utdrag ur originalet<textarea aria-label="Ordagrant utdrag ur originalet" name="quote" maxLength={2000} className={control}/></label>
  {artifact.mimeType==='application/pdf'&&<fieldset className="space-y-2 rounded border border-gray-400 p-3"><legend>Intyg om utdraget</legend>
   <p>Originalet är en PDF. För att godkänna behöver du öppna det, kontrollera utdraget själv och intyga på vilken sida det står. Intyget sparas med ditt namn, tidpunkten, sidan och filens kontrollsumma.</p>
   {artifact.pageCount?<p>Originalet har {artifact.pageCount} {artifact.pageCount===1?'sida':'sidor'}.</p>:<p>Filens antal sidor går inte att läsa säkert. Systemet kan därför inte kontrollera sidnumret, så kontrollera det extra noga.</p>}
   <label className="block">Sida i originalet<input aria-label="Sida i originalet" type="number" name="attestedPage" min={1} max={artifact.pageCount??9999} step={1} className={control}/></label>
   <label className="flex items-start gap-2"><input type="checkbox" name="attested" value="yes" className="mt-1"/><span>Jag har läst originalet och intygar att utdraget står ordagrant på den angivna sidan.</span></label></fieldset>}
  <button className={button} disabled={busy}>Registrera granskning</button></form>
}
