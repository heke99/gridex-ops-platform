'use client'
import { SourceNotice, sourceFailure, sourceFeedback } from '@/lib/admin/sourceFeedback'
import {useEffect,useState,type FormEvent} from 'react'
export type GroundChoice={customerId:string|null;contractId:string;pointId:string;point:string;label:string}
type Agreement={id:string;environment:string;capability_code:string;source_reference:string|null}
type Artifact={artifactId:string;status:string;sourceHash:string;scopeHash:string;sourceReference:string;sourceVersion:string;byteLength:number;missing:string[];scope:{point:string;startAt:string;kind:string}}
const control='mt-1 w-full rounded border border-gray-400 bg-white p-2 text-black disabled:bg-gray-100',button='rounded bg-blue-700 px-4 py-2 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50'
async function body(response:Response){const value=await response.json();if(!response.ok&&value.status!=='held')throw sourceFailure(response.status,value);return value}
async function encoded(file:File){if(!file.size||file.size>8*1024*1024)throw new SourceNotice('Välj ett original på högst 8 MB.');const bytes=new Uint8Array(await file.arrayBuffer());let value='';for(let i=0;i<bytes.length;i+=8192)value+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(value)}
function missing(m:string[]){return m.some(code=>/issuer|representation/.test(code))?'Ett autentiskt intyg och utfärdarens aktuella rättsliga mandat saknas.':m.some(code=>/separate.*review/.test(code))?'En annan behörig granskare måste pröva originalet.':m.length?'Original, avtal, anläggning, nätägare eller aktuellt mandat behöver kompletteras.':''}
export default function RegulatedSupplyWorkspace({choices,agreements,initialArtifactId,initialMessageId,canArchive,canReview}:{choices:GroundChoice[];agreements:Agreement[];initialArtifactId:string;initialMessageId?:string;canArchive:boolean;canReview:boolean}){
 const [artifactId,setArtifactId]=useState(initialArtifactId),[artifact,setArtifact]=useState<Artifact|null>(null),[feedback,setFeedback]=useState(''),[busy,setBusy]=useState(false)
 async function load(id:string){const value=await body(await fetch(`/api/ediel/regulated-supply-sources/${encodeURIComponent(id)}`,{cache:'no-store'}));setArtifact(value);setArtifactId(id)}
 useEffect(()=>{let current=true;if(initialArtifactId)fetch(`/api/ediel/regulated-supply-sources/${encodeURIComponent(initialArtifactId)}`,{cache:'no-store'}).then(body).then(value=>{if(current)setArtifact(value)}).catch(error=>{if(current)setFeedback(sourceFeedback(error))});return()=>{current=false}},[initialArtifactId])
 async function act(work:()=>Promise<void>){setBusy(true);setFeedback('');try{await work()}catch(error){setFeedback(sourceFeedback(error))}finally{setBusy(false)}}
 async function archive(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=new FormData(event.currentTarget);await act(async()=>{
  const choice=choices.find(c=>c.contractId===form.get('contract')),agreement=agreements.find(a=>a.id===form.get('agreement'));if(!choice||!agreement)throw new SourceNotice('Välj bolagets entydiga avtal, anläggning och dokumenterade överenskommelse.')
  const file=form.get('source') as File;if(!(file instanceof File))throw new SourceNotice('Välj originalunderlaget.');const mimeType=file.type||(/\.pdf$/i.test(file.name)?'application/pdf':/\.json$/i.test(file.name)?'application/json':'text/plain')
  if(!['application/pdf','application/json','text/plain'].includes(mimeType))throw new SourceNotice('Underlaget måste vara PDF, text eller JSON.')
  const issuerFile=form.get('issuer') as File;let issuerReceipt:unknown;if(issuerFile instanceof File&&issuerFile.size){if(issuerFile.size>65536)throw new SourceNotice('Utfärdarintyget är för stort.');issuerReceipt=JSON.parse(await issuerFile.text())}
  const result=await body(await fetch('/api/ediel/regulated-supply-sources',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({environment:agreement.environment,kind:'assigned_supply',contractId:choice.contractId,meteringPointId:choice.pointId,identityAgency:String(form.get('agency')),bilateralAgreementId:agreement.id,startAt:new Date(String(form.get('start'))).toISOString(),source:{bytesBase64:await encoded(file),mimeType,reference:String(form.get('reference')),version:String(form.get('version'))},...(issuerReceipt?{issuerReceipt}: {})})}))
  if(result.status==='held'){setFeedback(missing(result.missing??[]));return}await load(result.artifactId);window.history.replaceState(null,'',`?artifactId=${encodeURIComponent(result.artifactId)}`);setFeedback('Originalet är arkiverat och inväntar en separat granskare.')
 })}
 async function review(event:FormEvent<HTMLFormElement>){event.preventDefault();const form=new FormData(event.currentTarget);await act(async()=>{if(!artifact)throw new SourceNotice('Öppna ett underlag först.');const result=await body(await fetch(`/api/ediel/regulated-supply-sources/${artifact.artifactId}/review`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceHash:artifact.sourceHash,scopeHash:artifact.scopeHash,decision:String(form.get('decision')),reason:String(form.get('reason'))})}));await load(artifact.artifactId);setFeedback(result.status==='authorized'?'Rättsgrunden är källkvalificerad med aktuellt mandat. Nätägarens meddelande prövas separat.':result.status==='rejected'?'Underlaget har avslagits.':missing(result.missing??[]))})}
 async function link(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  const form=new FormData(event.currentTarget)
  if(!artifact || artifact.status!=='authorized')return
  await act(async()=>{
   await body(await fetch(`/api/ediel/regulated-supply-sources/${encodeURIComponent(artifact.artifactId)}/link`,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({messageId:form.get('message'),reason:form.get('reason')})}))
   setFeedback('Underlaget är kopplat och leveransen har registrerats.')
  })
 }
 return <div className="space-y-8" aria-busy={busy}><p role="status" aria-live="polite">{feedback}</p>
  {canArchive&&<section aria-labelledby="archive-title"><h2 id="archive-title" className="text-xl font-semibold">Arkivera rättsligt original</h2><p>Om flera aktuella avtal eller anläggningar har samma identitet måste kopplingen först utredas.</p><form onSubmit={archive} className="mt-3 space-y-4">
   <label className="block">Avtal och anläggning<select aria-label="Avtal och anläggning" name="contract" required defaultValue="" className={control}><option value="">Välj entydigt avtal</option>{choices.map(c=><option key={c.contractId} value={c.contractId}>{c.label}</option>)}</select></label>
   <label className="block">Dokumenterad överenskommelse<select aria-label="Dokumenterad överenskommelse" name="agreement" required className={control}><option value="">Välj bolagets överenskommelse</option>{agreements.map(a=><option key={a.id} value={a.id}>Anvisad leverans · {a.environment==='test'?'Test':'Produktion'} · {a.source_reference}</option>)}</select></label>
   <label className="block">Anläggningsidentitetens kodverk<select aria-label="Anläggningsidentitetens kodverk" name="agency" className={control}><option value="9">GSRN</option><option value="89">Bilateralt avtalad identitet</option></select></label>
   <label className="block">Gäller från<input aria-label="Gäller från" type="datetime-local" name="start" required className={control}/></label>
   <label className="block">Originalunderlag<input aria-label="Originalunderlag" type="file" name="source" required accept="application/pdf,text/plain,application/json,.pdf,.txt,.json" className={control}/><span>Högst 8 MB.</span></label>
   <label className="block">Underlagets beteckning enligt överenskommelsen<input aria-label="Underlagets beteckning enligt överenskommelsen" name="reference" required maxLength={2000} className={control}/></label><label className="block">Version<input aria-label="Version" name="version" required maxLength={200} className={control}/></label>
   <label className="block">Utfärdarens signerade intyg<input aria-label="Utfärdarens signerade intyg" type="file" name="issuer" accept="application/json,.json" className={control}/><span>Saknat eller obehörigt intyg medför att grunden hålls för komplettering.</span></label>
   <button className={button} disabled={busy||!choices.length||!agreements.length}>Arkivera original</button>
  </form></section>}
  <section aria-labelledby="review-title"><h2 id="review-title" className="text-xl font-semibold">Öppna och granska original</h2><form onSubmit={event=>{event.preventDefault();void act(()=>load(artifactId))}} className="mt-3 space-y-3"><label className="block">Underlagsreferens<input aria-label="Underlagsreferens" required value={artifactId} onChange={event=>{setArtifactId(event.target.value);setArtifact(null)}} className={control}/></label><button className={button} disabled={busy}>Öppna underlag</button></form>
   {artifact&&<div className="mt-4 space-y-3"><dl><dt>Status</dt><dd>{artifact.status==='authorized'?'Källkvalificerad rättsgrund':artifact.status==='held'?'Behöver kompletteras':artifact.status==='rejected'?'Avslaget':'Arkiverat, väntar på granskning'}</dd><dt>Anläggning</dt><dd>{artifact.scope.point}</dd><dt>Gäller från</dt><dd>{artifact.scope.startAt}</dd><dt>Original</dt><dd>{artifact.sourceReference} · {artifact.sourceVersion} · {artifact.byteLength} byte</dd><dt>Kontrollsumma för originalet</dt><dd className="break-all font-mono text-sm">{artifact.sourceHash}</dd></dl><p>{missing(artifact.missing)}</p><a className="inline-block text-blue-700 underline" href={`/api/ediel/regulated-supply-sources/${artifact.artifactId}/source`}>Ladda ned arkiverat original</a><p><a className="text-blue-700 underline" href={`?artifactId=${artifact.artifactId}`}>Länk för annan granskare</a></p>
    {canReview&&artifact.status==='authorized'&&<form onSubmit={link} className="space-y-3 rounded border p-4">
     <h3 className="font-semibold">Koppla till en mottagen anvisning</h3>
     <p>För underlag som godkändes efter att Z04A kom in. Kontrollera anläggningen och startdagen ovan. Leveransen registreras om alla kontroller går igenom.</p>
     <label className="block">Meddelandets id<input name="message" required defaultValue={initialMessageId} className={control}/></label>
     <label className="block">Skäl till kopplingen<textarea name="reason" required maxLength={1000} className={control}/></label>
     <button disabled={busy} className={button}>Koppla och pröva leveransen</button>
    </form>}
    {canReview&&<form onSubmit={review} className="space-y-3"><p>Kontrollera original, utfärdarintyg, parter och anläggning. Uppladdaren får inte godkänna sitt eget original.</p><label className="block">Beslut<select aria-label="Beslut" name="decision" className={control}><option value="hold">Begär komplettering</option><option value="approve">Godkänn styrkt rättsgrund</option><option value="reject">Avslå</option></select></label><label className="block">Motivering<textarea aria-label="Motivering" name="reason" required maxLength={4000} className={control}/></label><button className={button} disabled={busy}>Registrera granskning</button></form>}
   </div>}
  </section>
 </div>
}
