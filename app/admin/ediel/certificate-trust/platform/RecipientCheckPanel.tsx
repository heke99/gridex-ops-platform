'use client'

import { useEffect, useRef, useState } from 'react'
import { prepareRecipientStepsAction, readRecipientReceiptAction, runRecipientStepAction } from './recipient-actions'

type Item = { id:string; key:string }
type Status = 'checked'|'held'|'not_recorded'|'receipt_unknown'|'recorded_unconfirmed'|'saved'|'removed'|'gone'
type Row = { id:string; status:Status }
type Scope = { companyId:string; adminId:string; planId:string|null }
type List = { name:string; scope:Scope; items:Item[] }
type Phase = 'idle'|'preparing'|'unavailable'|'ready'|'running'|'paused'|'stopped'|'done'
const messages:Record<Status,string> = {
  checked:'Kopplingen har sparats och kontrollerats på nytt.',
  held:'Inget sparades. Kopplingen kunde inte styrkas. Granska underlaget.',
  not_recorded:'Inget sparades. Kontrollen kunde inte genomföras.',
  receipt_unknown:'Vi fick inget säkert svar. Kopplingen kan ha sparats. Kvittot läses innan du kan försöka igen.',
  recorded_unconfirmed:'Kopplingen sparades, men efterkontrollen misslyckades.',
  saved:'Kvittot visar att kopplingen sparades. Efterkontrollen är inte bekräftad.',
  gone:'Mottagaren finns inte längre i den publicerade listan och inget kvitto hittades. Därför gjordes inget nytt försök. Kontrollera mottagaren i nästa genomgång.',
  removed:'Mottagaren finns inte kvar i listan. Ingen kontroll gjordes.',
}
const notices = {
  '':'',
  list:'Listan kunde inte hämtas på nytt. Försök igen om en stund.',
  repeated:'Tre mottagare i rad kunde inte kontrolleras. Vänta en stund innan du fortsätter.',
  receipt:'Kvittot kunde inte läsas. Försök igen om en stund.',
  wait:'Den förra kontrollen kan fortfarande pågå. Det är för tidigt att försöka igen.',
}
const button='rounded-md bg-slate-900 px-4 py-2 font-medium text-white'
const MINUTE=60_000
// Listan gäller i minst tio minuter på servern. Hämta en ny i god tid före det.
const RENEW_AFTER_MS=8*MINUTE
// En kontroll vars svar försvann kan fortfarande pågå på servern.
// Servern avbryter ett anrop efter fem minuter, och en databasfråga som redan har
// startat kan sedan pågå i en minut till. Sju minuter ger marginal.
const SETTLED_AFTER_MS=7*MINUTE
const clock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Stockholm',hour:'2-digit',minute:'2-digit'})
const MAX_FAILURES=3

// Sparas i den här fliken: vilka mottagare som är klara och vilka som saknar säkert
// svar, för ett visst bolag, en viss administratör och en viss publicering av registret.
// Inga nycklar. Uppgifterna kan aldrig godkänna något.
const storageKey='gridex-certifikatkontroll'
// first avgör om ett kvitto hör till något av försöken, last hur länge vi måste vänta.
type Attempt = { first:number; last:number }
const sameScope=(a:Scope,b:Scope)=>a.companyId===b.companyId&&a.adminId===b.adminId&&a.planId===b.planId
function readProgress(scope:Scope) {
  const done=new Set<string>(), unknown=new Map<string,Attempt>()
  try {
    const saved=JSON.parse(window.sessionStorage.getItem(storageKey)??'null')
    if(saved && sameScope(saved.scope,scope) && Date.now()-saved.at<12*60*MINUTE) {
      for(const id of saved.done) done.add(String(id))
      for(const [id,at] of Object.entries<Attempt>(saved.unknown))
        if(typeof at?.first==='number'&&typeof at.last==='number') unknown.set(id,{first:at.first,last:at.last})
    }
  } catch { /* Utan lagring börjar listan från början. */ }
  return {done,unknown}
}

function validItems(items:Item[]) {
  return Array.isArray(items) && items.length<=4096 &&
    items.every(item=>typeof item.id==='string' && /^[0-9]{5}$/.test(item.id) &&
      typeof item.key==='string' && /^[0-9a-f]{64}$/.test(item.key)) &&
    new Set(items.map(item=>item.id)).size===items.length &&
    new Set(items.map(item=>item.key)).size===items.length
}

async function readList():Promise<List|null> {
  const result=await prepareRecipientStepsAction()
  if(result.status==='unavailable'||result.approved!==false||result.sendAuthorized!==false||
    !result.companyName.trim()||!result.companyId||!result.adminId) return null
  const {companyName:name,companyId,adminId}=result
  if(result.status==='empty') return {name,scope:{companyId,adminId,planId:null},items:[]}
  if(result.status!=='prepared'||!result.planId||!validItems(result.items)||!result.items.length) return null
  return {name,scope:{companyId,adminId,planId:result.planId},items:result.items}
}

export default function RecipientCheckPanel() {
  const [phase,setPhase]=useState<Phase>('idle')
  const [plan,setPlan]=useState({name:'',count:0,skipped:0})
  const [rows,setRows]=useState<Row[]>([])
  const [pausing,setPausing]=useState(false)
  const [retryAt,setRetryAt]=useState(0)
  const [notice,setNotice]=useState<keyof typeof notices>('')
  // Consume each selector synchronously, including on a double click.
  // Never render or persist selectors, or retry a lost response by itself.
  const started=useRef(false)
  const pending=useRef<Item[]>([])
  const closed=useRef(false)
  const running=useRef(false)
  const pause=useRef(false)
  const preparedAt=useRef(0)
  const scope=useRef<Scope|null>(null)
  // Set when the server answers for another company, administrator or publication.
  const moved=useRef(false)
  const finished=useRef<Set<string>>(new Set<string>())
  // Recipients with an attempt that has no certain answer.
  const unknown=useRef<Map<string,Attempt>>(new Map<string,Attempt>())
  const notRecorded=useRef<Set<string>>(new Set<string>())
  useEffect(()=>{
    closed.current=false
    const close=()=>{ closed.current=true; pending.current=[] }
    const leave=()=>{
      if(!started.current) return
      close()
      setPhase(value=>value==='done'||value==='unavailable'?value:'stopped')
    }
    window.addEventListener('pagehide',leave)
    return ()=>{ close(); window.removeEventListener('pagehide',leave) }
  },[])

  function persist() {
    try {
      window.sessionStorage.setItem(storageKey,JSON.stringify({scope:scope.current,at:Date.now(),
        done:[...finished.current],unknown:Object.fromEntries(unknown.current)}))
    } catch { /* Körningen fungerar även utan lagring. */ }
  }
  function forget() {
    try { window.sessionStorage.removeItem(storageKey) } catch { /* Inget var sparat. */ }
  }
  function mark(id:string,status:Status) {
    setRows(previous=>[...previous.filter(row=>row.id!==id),{id,status}])
  }

  async function prepare() {
    if(started.current || closed.current) return
    started.current=true
    setPhase('preparing')
    try {
      preparedAt.current=Date.now()
      const list=await readList()
      if(closed.current) return
      if(!list) throw Error()
      scope.current=list.scope
      const saved=readProgress(list.scope)
      finished.current=saved.done
      unknown.current=saved.unknown
      const skipped=list.items.filter(item=>saved.done.has(item.id)).length
      pending.current=list.items.filter(item=>!saved.done.has(item.id)&&!saved.unknown.has(item.id))
      setPlan({name:list.name,count:skipped+saved.unknown.size+pending.current.length,skipped})
      for(const id of saved.unknown.keys()) mark(id,'receipt_unknown')
      await readReceipts()
      if(closed.current) return
      if(moved.current) { halt(); return }
      planRetry()
      setPhase(saved.unknown.size+pending.current.length===0||pending.current.length?'ready':'done')
    } catch {
      if(!closed.current) setPhase('unavailable')
    }
  }

  // Reading a receipt never starts a check. Only a receipt created since the first
  // uncertain attempt answers it. An older one belongs to an earlier check.
  async function readReceipt(id:string,first:number):Promise<'found'|'missing'|'unreadable'> {
    const result=await readRecipientReceiptAction(id).catch(()=>null)
    if(result?.status!=='read'||result.id!==id||!scope.current) return 'unreadable'
    if(!sameScope(result,scope.current)) { moved.current=true; return 'unreadable' }
    return result.ageMs!==null && result.ageMs<=Date.now()-first ? 'found' : 'missing'
  }
  async function readReceipts():Promise<string[]> {
    const missing:string[]=[]
    for(const [id,{first}] of [...unknown.current]) {
      if(closed.current||moved.current) return []
      const outcome=await readReceipt(id,first)
      if(closed.current) return []
      if(outcome==='found') {
        unknown.current.delete(id)
        finished.current.add(id)
        persist()
        mark(id,'saved')
      } else if(outcome==='missing') missing.push(id)
    }
    return missing
  }
  function planRetry() {
    const times=[...unknown.current.values()].map(({last})=>last+SETTLED_AFTER_MS)
    setRetryAt(times.length ? Math.min(...times) : 0)
  }

  // The operator started this list for this company, administrator and
  // publication. A renewed list may only replace selectors for given ids.
  async function renew(ids:string[]):Promise<Item[]|'failed'|'changed'> {
    const at=Date.now()
    const list=await readList().catch(()=>null)
    if(closed.current || !list || !scope.current) return 'failed'
    const planId=list.scope.planId??scope.current.planId
    if(!sameScope({...list.scope,planId},scope.current)) return 'changed'
    preparedAt.current=at
    const wanted=new Set(ids)
    return list.items.filter(item=>wanted.has(item.id))
  }

  function begin() {
    running.current=true
    pause.current=false
    setPausing(false)
    setNotice('')
    setPhase('running')
  }
  // Only reached for a lost answer after the wait and a read without a receipt.
  function leaveOut(id:string) {
    notRecorded.current.delete(id)
    mark(id,unknown.current.delete(id)?'gone':'removed')
  }
  function halt() {
    pending.current=[]
    setPhase('stopped')
  }

  async function run() {
    if(closed.current || running.current || !pending.current.length) return
    begin()
    try { await work() } finally { running.current=false }
  }

  async function retry() {
    if(closed.current || running.current) return
    begin()
    try {
      const missing=await readReceipts()
      if(closed.current) return
      if(moved.current) { halt(); return }
      const settled=missing.filter(id=>Date.now()-(unknown.current.get(id)?.last??Date.now())>=SETTLED_AFTER_MS)
      const ids=[...notRecorded.current,...settled]
      if(!ids.length) {
        planRetry()
        if([...unknown.current.values()].some(({last})=>Date.now()-last<SETTLED_AFTER_MS)) setNotice('wait')
        else if(unknown.current.size) setNotice('receipt')
        setPhase('done')
        return
      }
      const items=await renew(ids)
      if(closed.current) return
      if(items==='changed') { halt(); return }
      if(items==='failed') { setNotice('list'); setPhase('done'); return }
      const fresh=new Set(items.map(item=>item.id))
      for(const id of ids) if(!fresh.has(id)) leaveOut(id)
      persist()
      setRows(previous=>previous.filter(row=>!fresh.has(row.id)))
      pending.current=items
      await work()
    } finally { running.current=false }
  }

  async function work() {
    let failures=0
    while(pending.current.length) {
      if(pause.current) { setPhase('paused'); return }
      if(failures>=MAX_FAILURES) {
        // Fetch the list again before continuing, so that a changed session is noticed.
        preparedAt.current=0
        setNotice('repeated')
        setPhase('paused')
        return
      }
      if(Date.now()-preparedAt.current>=RENEW_AFTER_MS) {
        const before=pending.current.map(item=>item.id)
        const items=await renew(before)
        if(closed.current) return
        if(items==='changed') { halt(); return }
        if(items==='failed') { setNotice('list'); setPhase('paused'); return }
        const fresh=new Set(items.map(item=>item.id))
        for(const id of before) if(!fresh.has(id)) leaveOut(id)
        persist()
        pending.current=items
        continue
      }
      const {id,key}=pending.current[0]
      pending.current=pending.current.slice(1)
      let status:Status='receipt_unknown'
      // Saved before the call. If the page is closed, the answer is unknown.
      notRecorded.current.delete(id)
      const earlier=unknown.current.get(id)
      const now=Date.now()
      unknown.current.set(id,{first:earlier?.first??now,last:now})
      persist()
      try {
        const result=await runRecipientStepAction({id,key})
        if(result.approved===false && result.sendAuthorized===false &&
          result.status!=='review_required' && result.id===id &&
          ['checked','held','not_recorded','recorded_unconfirmed'].includes(result.status)) status=result.status
      } catch {
        // The server may have committed even if the response was lost.
      }
      // The earlier attempt may have saved while this one ran. Then "nothing was
      // saved" would be wrong, and without a readable receipt we cannot say it.
      if(earlier && (status==='held'||status==='not_recorded')) {
        const outcome=await readReceipt(id,earlier.first)
        if(outcome==='found') status='saved'
        else if(outcome==='unreadable') status='receipt_unknown'
      }
      if(status!=='receipt_unknown') unknown.current.delete(id)
      if(status==='checked'||status==='saved'||status==='recorded_unconfirmed') finished.current.add(id)
      if(status==='not_recorded') notRecorded.current.add(id)
      persist()
      if(closed.current) return
      mark(id,status)
      if(moved.current) { halt(); return }
      failures=status==='checked'||status==='saved'||status==='held'?0:failures+1
    }
    if(unknown.current.size) await readReceipts()
    if(closed.current) return
    if(moved.current) { halt(); return }
    planRetry()
    if(!unknown.current.size && !notRecorded.current.size) forget()
    setPhase('done')
  }
  function requestPause() {
    if(!running.current) return
    pause.current=true
    setPausing(true)
  }

  const position=plan.skipped+rows.length
  const left=plan.count-position
  const ready=rows.filter(row=>row.status==='checked'||row.status==='saved')
  const attention=rows.filter(row=>!ready.includes(row))
  const again=attention.filter(row=>row.status==='not_recorded'||row.status==='receipt_unknown').length
  const complete=plan.skipped+ready.length
  return <section className="space-y-3 rounded-lg border p-4">
    <h2 className="text-xl font-semibold">Kontrollera nätägarnas certifikat</h2>
    <p>Välj först Aktivt bolag i bolagsvyn. Förbered sedan listan här och kontrollera bolagets namn. När listan är klar kan du starta kontrollen om det finns mottagare kvar.</p>
    {phase==='idle' && <button className={button} type="button" onClick={prepare}>Förbered certifikatkontroll</button>}
    {phase==='preparing' && <p role="status">Hämtar mottagare för valt bolag… Det kan ta omkring en minut.</p>}
    {phase==='unavailable' && <p role="alert">Listan kunde inte förberedas. Kontrollera valt bolag, din behörighet, att registret är publicerat och att utfärdaren av certifikaten är godkänd.</p>}
    {plan.name && <p><strong>{plan.name}</strong> · {plan.count} mottagare</p>}
    {plan.skipped>0 && <p>{plan.skipped} är redan sparade sedan tidigare och hoppas över.</p>}
    {phase==='ready' && (plan.count===0
      ? <p role="status">Inga nya mottagare kan kontrolleras för det här bolaget. Se rapporten för befintliga och spärrade mottagare.</p>
      : left===0 ? <p role="status">Alla mottagare i listan är redan kontrollerade i det här fönstret.</p>
      : <>
        <p>Systemet söker i certifikatkatalogen, kontrollerar utfärdare och spärrlistor och sparar verifierade kopplingar i det gemensamma registret.
          En saknad uppslagsadress kan kompletteras. Det här godkänner inget bolag, öppnar ingen sändväg och skickar inga meddelanden.</p>
        <p>Mottagarna kontrolleras en i taget. Du kan pausa och fortsätta när du vill.</p>
        <button className={button} type="button" onClick={run}>Starta certifikatkontroll</button>
      </>)}
    {(phase==='running'||phase==='paused') && <progress className="w-full" max={plan.count} value={position}
      aria-label="Genomgångna mottagare">{position} av {plan.count}</progress>}
    {phase==='running' && <>
      <p role="status">Kontrollerar mottagare {Math.min(position+1,plan.count)} av {plan.count}. Låt sidan vara öppen.</p>
      {pausing ? <p>Pausar när den här mottagaren är klar…</p>
        : <button className={button} type="button" onClick={requestPause}>Pausa</button>}
    </>}
    {phase==='paused' && <>
      <p role="status">{notice ? notices[notice] : 'Kontrollen är pausad.'}
        {' '}{complete} av {plan.count} är klara, {attention.length} behöver kontrolleras och {left} är kvar.</p>
      <button className={button} type="button" onClick={run}>Fortsätt</button>
    </>}
    {phase==='done' && <>
      <p role="status">Kontrollen är avslutad. {complete} av {plan.count} är klara och {attention.length} behöver kontrolleras.
        {' '}Ingen sändningsrätt har skapats.</p>
      {notice && <p role="alert">{notices[notice]}</p>}
      {retryAt>0 && <p>Mottagare utan säkert svar kan kontrolleras igen från klockan {clock.format(Math.ceil(retryAt/MINUTE)*MINUTE)}.</p>}
      {again>0 && <button className={button} type="button" onClick={retry}>Försök igen med {again} mottagare</button>}
    </>}
    {phase==='stopped' && <p role="alert">Kontrollen har stoppats. Sidan lämnades, eller så gäller nu ett annat bolag, en annan användare eller ett nyare register.
      Ingen ny kontroll startar automatiskt. Ladda om sidan för att fortsätta med de mottagare som är kvar.</p>}
    {(phase==='done'||(phase==='ready' && left===0)) && <p>Tidigare sparade mottagare visas inte i listan Klara.
      Läs in sidan igen och gå till Nätägare klara för sändning för att hitta nätägare med namn och se tidigare godkännanden.</p>}
    {([['Behöver kontrolleras',attention],['Klara',ready]] as const).map(([title,list])=>list.length>0 && <div key={title}>
      <h3 className="font-semibold">{title} ({list.length})</h3>
      <ul className="divide-y text-sm" aria-label={title}>{list.map(row=>
        <li className="py-2" key={row.id}><strong>Ediel-id {row.id}</strong> · {messages[row.status]}</li>)}</ul>
    </div>)}
  </section>
}
