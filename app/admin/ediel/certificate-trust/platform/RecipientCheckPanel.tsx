'use client'

import { useEffect, useRef, useState } from 'react'
import { prepareRecipientStepsAction, runRecipientStepAction } from './recipient-actions'

type Item = { id:string; key:string }
type Row = { id:string; status:'checked'|'held'|'receipt_unknown'|'recorded_unconfirmed' }
type Phase = 'idle'|'preparing'|'unavailable'|'ready'|'running'|'stopped'|'done'
const messages = {
  checked:'Kopplingen har sparats och kontrollerats på nytt.',
  held:'Kopplingen kunde inte styrkas. Granska underlaget.',
  receipt_unknown:'Utfallet kunde inte bekräftas.',
  recorded_unconfirmed:'Kopplingen sparades, men efterkontrollen misslyckades.',
}
const button='rounded-md bg-slate-900 px-4 py-2 font-medium text-white'

function validItems(items:Item[]) {
  return Array.isArray(items) && items.length<=4096 &&
    items.every(item=>typeof item.id==='string' && /^[0-9]{5}$/.test(item.id) &&
      typeof item.key==='string' && /^[0-9a-f]{64}$/.test(item.key)) &&
    new Set(items.map(item=>item.id)).size===items.length &&
    new Set(items.map(item=>item.key)).size===items.length
}

export default function RecipientCheckPanel() {
  const [phase,setPhase]=useState<Phase>('idle')
  const [plan,setPlan]=useState({name:'',count:0})
  const [rows,setRows]=useState<Row[]>([])
  // Consume the prepared selection synchronously, including on a double click.
  // Never render selectors, persist them or retry a lost response.
  const started=useRef(false)
  const pending=useRef<Item[]>([])
  const closed=useRef(false)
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
      const result=await prepareRecipientStepsAction()
      if(closed.current) return
      if(result.status==='empty' && result.approved===false && result.sendAuthorized===false && result.companyName.trim()) {
        setPlan({name:result.companyName,count:0})
        setPhase('ready')
        return
      }
      if(result.status!=='prepared'||result.approved!==false||result.sendAuthorized!==false||
        !result.companyName.trim()||!validItems(result.items)||!result.items.length) throw Error()
      pending.current=result.items
      setPlan({name:result.companyName,count:result.items.length})
      setPhase('ready')
    } catch {
      if(!closed.current) setPhase('unavailable')
    }
  }

  async function run() {
    const items=pending.current
    if(closed.current || !items.length) return
    pending.current=[]
    setPhase('running')
    for(const {id,key} of items) {
      if(closed.current) return
      let status:Row['status']='receipt_unknown'
      try {
        const result=await runRecipientStepAction(key)
        if(result.approved===false && result.sendAuthorized===false &&
          result.status!=='review_required' && result.id===id &&
          (result.status==='checked'||result.status==='held'||result.status==='recorded_unconfirmed')) {
          status=result.status
        }
      } catch {
        // The server may have committed even if the response was lost.
      }
      if(closed.current) return
      setRows(previous=>[...previous,{id,status}])
      if(status!=='checked' && status!=='held') {
        setPhase('stopped')
        return
      }
    }
    setPhase('done')
  }

  return <section className="space-y-3 rounded-lg border p-4">
    <h2 className="text-xl font-semibold">Kontrollera nätägarnas certifikat</h2>
    <p>Förbered listan för valt bolag. Mottagarnas certifikat söks först när du startar kontrollen.</p>
    {phase==='idle' && <button className={button} type="button" onClick={prepare}>Förbered certifikatkontroll</button>}
    {phase==='preparing' && <p role="status">Hämtar mottagare för valt bolag…</p>}
    {phase==='unavailable' && <p role="alert">Listan kunde inte förberedas. Kontrollera valt bolag, behörighet, register och utfärdarbeslut.</p>}
    {plan.name && <p><strong>{plan.name}</strong> · {plan.count} mottagare</p>}
    {phase==='ready' && (plan.count===0
      ? <p role="status">Inga nya mottagare kan kontrolleras i det här urvalet. Se rapporten för befintliga och spärrade mottagare.</p>
      : <>
        <p>Systemet söker i certifikatkatalogen, kontrollerar utfärdare och spärrlistor och sparar verifierade kopplingar i det gemensamma registret.
          En saknad uppslagsadress kan kompletteras. Det här godkänner inget bolag, öppnar ingen sändväg och skickar inga meddelanden.</p>
        <button className={button} type="button" onClick={run}>Starta certifikatkontroll</button>
      </>)}
    {phase==='running' && <p role="status">Kontrollerar mottagare {rows.length+1} av {plan.count}. Låt sidan vara öppen.</p>}
    {phase==='done' && <p role="status">Kontrollen är avslutad. {rows.filter(r=>r.status==='checked').length} kopplingar verifierades.
      {' '}{rows.filter(r=>r.status==='held').length} behöver granskas. Ingen sändningsrätt har skapats.</p>}
    {phase==='stopped' && <p role="alert">Kontrollen har stoppats. Kontrollera valt bolag och historiken innan du går vidare.
      Ingen ny kontroll startar automatiskt.</p>}
    {rows.length>0 && <ul className="divide-y text-sm">{rows.map(row=>
      <li className="py-2" key={row.id}><strong>Ediel-id {row.id}</strong> · {messages[row.status]}</li>)}</ul>}
  </section>
}
