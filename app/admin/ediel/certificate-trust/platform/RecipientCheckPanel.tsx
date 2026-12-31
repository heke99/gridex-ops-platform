'use client'

import { useEffect, useRef, useState } from 'react'
import { prepareRecipientStepsAction, runRecipientStepAction } from './recipient-actions'

type Item = { id:string; key:string }
type Row = { id:string; status:'checked'|'held'|'receipt_unknown'|'recorded_unconfirmed'|'removed' }
type Phase = 'idle'|'preparing'|'unavailable'|'ready'|'running'|'paused'|'stopped'|'done'
const messages = {
  checked:'Kopplingen har sparats och kontrollerats på nytt.',
  held:'Kopplingen kunde inte styrkas. Granska underlaget.',
  receipt_unknown:'Utfallet kunde inte bekräftas.',
  recorded_unconfirmed:'Kopplingen sparades, men efterkontrollen misslyckades.',
  removed:'Mottagaren finns inte kvar i urvalet. Ingen kontroll gjordes.',
}
const button='rounded-md bg-slate-900 px-4 py-2 font-medium text-white'
// Listan gäller i minst tio minuter på servern. Hämta en ny i god tid före det.
const RENEW_AFTER_MS=8*60_000

// Bara Ediel-id för mottagare som redan är klara, i den här fliken. Inga nycklar.
// Uppgiften kan aldrig godkänna något. Den låter bara en avbruten körning fortsätta
// med dem som är kvar när sidan har laddats om.
const storageKey='gridex-certifikatkontroll-klara'
const HOURS_12=12*3_600_000
function readFinished(name:string):Set<string> {
  try {
    const saved=JSON.parse(window.sessionStorage.getItem(storageKey)??'null')
    if(saved?.name===name && Date.now()-saved.at<HOURS_12 && Array.isArray(saved.ids)) return new Set(saved.ids)
  } catch { /* Utan lagring börjar listan från början. */ }
  return new Set()
}
function saveFinished(name:string,ids:Set<string>|null) {
  try {
    if(ids) window.sessionStorage.setItem(storageKey,JSON.stringify({name,at:Date.now(),ids:[...ids]}))
    else window.sessionStorage.removeItem(storageKey)
  } catch { /* Körningen fungerar även utan lagring. */ }
}

function validItems(items:Item[]) {
  return Array.isArray(items) && items.length<=4096 &&
    items.every(item=>typeof item.id==='string' && /^[0-9]{5}$/.test(item.id) &&
      typeof item.key==='string' && /^[0-9a-f]{64}$/.test(item.key)) &&
    new Set(items.map(item=>item.id)).size===items.length &&
    new Set(items.map(item=>item.key)).size===items.length
}

async function readList():Promise<{name:string;items:Item[]}|null> {
  const result=await prepareRecipientStepsAction()
  if(result.status==='unavailable'||result.approved!==false||result.sendAuthorized!==false||
    !result.companyName.trim()) return null
  if(result.status==='empty') return {name:result.companyName,items:[]}
  if(result.status!=='prepared'||!validItems(result.items)||!result.items.length) return null
  return {name:result.companyName,items:result.items}
}

export default function RecipientCheckPanel() {
  const [phase,setPhase]=useState<Phase>('idle')
  const [plan,setPlan]=useState({name:'',count:0,skipped:0})
  const [rows,setRows]=useState<Row[]>([])
  const [pausing,setPausing]=useState(false)
  const [renewFailed,setRenewFailed]=useState(false)
  // Consume each selector synchronously, including on a double click.
  // Never render or persist selectors, or retry a lost response.
  const started=useRef(false)
  const pending=useRef<Item[]>([])
  const closed=useRef(false)
  const running=useRef(false)
  const pause=useRef(false)
  const preparedAt=useRef(0)
  const finished=useRef<Set<string>>(new Set<string>())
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

  async function prepare() {
    if(started.current || closed.current) return
    started.current=true
    setPhase('preparing')
    try {
      preparedAt.current=Date.now()
      const list=await readList()
      if(closed.current) return
      if(!list) throw Error()
      finished.current=readFinished(list.name)
      pending.current=list.items.filter(item=>!finished.current.has(item.id))
      setPlan({name:list.name,count:list.items.length,skipped:list.items.length-pending.current.length})
      setPhase('ready')
    } catch {
      if(!closed.current) setPhase('unavailable')
    }
  }

  // The operator started this list for this company. A renewed list may only
  // replace selectors for what remains, never add a recipient or change company.
  async function renew():Promise<'renewed'|'failed'|'changed'> {
    const at=Date.now()
    const list=await readList().catch(()=>null)
    if(closed.current || !list) return 'failed'
    if(list.name!==plan.name) return 'changed'
    const fresh=new Map(list.items.map(item=>[item.id,item]))
    const gone=pending.current.filter(item=>!fresh.has(item.id))
    pending.current=pending.current.flatMap(item=>fresh.get(item.id)??[])
    preparedAt.current=at
    if(gone.length) setRows(previous=>[...previous,...gone.map(({id})=>({id,status:'removed' as const}))])
    return 'renewed'
  }

  async function run() {
    if(closed.current || running.current || !pending.current.length) return
    running.current=true
    pause.current=false
    setPausing(false)
    setRenewFailed(false)
    setPhase('running')
    try {
      while(pending.current.length) {
        if(pause.current) { setPhase('paused'); return }
        if(Date.now()-preparedAt.current>=RENEW_AFTER_MS) {
          const outcome=await renew()
          if(closed.current) return
          if(outcome==='changed') { pending.current=[]; setPhase('stopped'); return }
          if(outcome==='failed') { setRenewFailed(true); setPhase('paused'); return }
          continue
        }
        const {id,key}=pending.current[0]
        pending.current=pending.current.slice(1)
        let status:Row['status']='receipt_unknown'
        try {
          const result=await runRecipientStepAction({id,key})
          if(result.approved===false && result.sendAuthorized===false &&
            result.status!=='review_required' && result.id===id &&
            (result.status==='checked'||result.status==='held'||result.status==='recorded_unconfirmed')) {
            status=result.status
          }
        } catch {
          // The server may have committed even if the response was lost.
        }
        if(status==='checked') {
          finished.current.add(id)
          saveFinished(plan.name,finished.current)
        }
        if(closed.current) return
        setRows(previous=>[...previous,{id,status}])
        if(status!=='checked' && status!=='held') {
          pending.current=[]
          setPhase('stopped')
          return
        }
      }
      saveFinished(plan.name,null)
      setPhase('done')
    } finally {
      running.current=false
    }
  }
  function requestPause() {
    if(!running.current) return
    pause.current=true
    setPausing(true)
  }

  const position=plan.skipped+rows.length
  const left=plan.count-position
  return <section className="space-y-3 rounded-lg border p-4">
    <h2 className="text-xl font-semibold">Kontrollera nätägarnas certifikat</h2>
    <p>Förbered listan för valt bolag. Mottagarnas certifikat söks först när du startar kontrollen.</p>
    {phase==='idle' && <button className={button} type="button" onClick={prepare}>Förbered certifikatkontroll</button>}
    {phase==='preparing' && <p role="status">Hämtar mottagare för valt bolag… Det kan ta omkring en minut.</p>}
    {phase==='unavailable' && <p role="alert">Listan kunde inte förberedas. Kontrollera valt bolag, behörighet, register och utfärdarbeslut.</p>}
    {plan.name && <p><strong>{plan.name}</strong> · {plan.count} mottagare</p>}
    {plan.skipped>0 && <p>{plan.skipped} är redan klara sedan tidigare och hoppas över.</p>}
    {phase==='ready' && (plan.count===0
      ? <p role="status">Inga nya mottagare kan kontrolleras i det här urvalet. Se rapporten för befintliga och spärrade mottagare.</p>
      : left===0 ? <p role="status">Alla mottagare i urvalet är redan kontrollerade i det här fönstret.</p>
      : <>
        <p>Systemet söker i certifikatkatalogen, kontrollerar utfärdare och spärrlistor och sparar verifierade kopplingar i det gemensamma registret.
          En saknad uppslagsadress kan kompletteras. Det här godkänner inget bolag, öppnar ingen sändväg och skickar inga meddelanden.</p>
        <p>Mottagarna kontrolleras en i taget. Du kan pausa och fortsätta när du vill.</p>
        <button className={button} type="button" onClick={run}>Starta certifikatkontroll</button>
      </>)}
    {(phase==='running'||phase==='paused') && <progress className="w-full" max={plan.count} value={position}
      aria-label="Kontrollerade mottagare">{position} av {plan.count}</progress>}
    {phase==='running' && <>
      <p role="status">Kontrollerar mottagare {Math.min(position+1,plan.count)} av {plan.count}. Låt sidan vara öppen.</p>
      {pausing ? <p>Pausar när den här mottagaren är klar…</p>
        : <button className={button} type="button" onClick={requestPause}>Pausa</button>}
    </>}
    {phase==='paused' && <>
      <p role="status">{renewFailed ? 'Listan kunde inte hämtas på nytt. Försök fortsätta igen om en stund.' : 'Kontrollen är pausad.'}
        {' '}{position} av {plan.count} är klara. {left} är kvar.</p>
      <button className={button} type="button" onClick={run}>Fortsätt</button>
    </>}
    {phase==='done' && <p role="status">Kontrollen är avslutad. {rows.filter(r=>r.status==='checked').length} kopplingar verifierades.
      {' '}{rows.filter(r=>r.status!=='checked').length} behöver granskas. Ingen sändningsrätt har skapats.</p>}
    {phase==='stopped' && <p role="alert">Kontrollen har stoppats. Kontrollera valt bolag och historiken innan du går vidare.
      Ingen ny kontroll startar automatiskt. Ladda om sidan för att fortsätta med de mottagare som är kvar.</p>}
    {rows.length>0 && <ul className="divide-y text-sm">{rows.map(row=>
      <li className="py-2" key={row.id}><strong>Ediel-id {row.id}</strong> · {messages[row.status]}</li>)}</ul>}
  </section>
}
