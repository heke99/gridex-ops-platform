'use client'

import { useActionState, useState } from 'react'
import Link from 'next/link'
import { reviewProductionProposal, type Target, type State } from './proposalActions'

const NAMES: Record<string, string> = {
  Z03L:'Anmälan om leverantörsbyte', Z03LK:'Anmälan om inflyttning', Z03C:'Återtag av anmälan',
  Z09B:'Byte av balansansvarig', Z09D:'Ändrade uppgifter om produktionen', Z04D:'nätägarens anmälan', Z05L:'Besked om avslut', Z05C:'Återtag av avslut',
}
/** Förslaget sparas med sin kod. Personalen ser vad koden betyder. */
const plain=(text:string)=>text.replace(/Z\d{2}[A-Z]{0,2}/g,code=>NAMES[code]??'Meddelande till nätägaren')

export default function ProductionProposal({target}:{target:Target}) {
  const [state,action,busy]=useActionState(reviewProductionProposal.bind(null,target),{} as State)
  const [kind,choose]=useState('')
  const {options,proposal,selection}=state
  const [dirty,edit]=useState(false)
  const event=options?.events.find(e=>e.id===kind)
  const cancel=kind==='cancel'
  const controls='rounded-lg border border-slate-300 bg-white p-2 text-sm'
  const button='rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50'
  return <section className="my-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
    <h4 className="font-semibold">Meddelandeförslag för produktion {options?.point}</h4>
    <p>Härifrån skickas inga meddelanden. Ett sparat förslag kan bli ett utkast som du granskar och skickar själv.</p>
    <form action={action}><button className={controls} disabled={busy} onClick={()=>{edit(false);choose('')}} name="action" value="open">{options?'Läs om underlaget':'Visa underlag och sparat förslag'}</button></form>
    {options&&<form action={action} onChange={()=>edit(true)} onSubmit={()=>edit(false)} className="grid gap-2">
      <label>Händelse <select className={controls} name="kind" required value={kind} onChange={e=>choose(e.target.value)}>
        <option value="">Välj händelse</option>
        {options.events.map(e=><option key={e.id} value={e.id}>{e.kind==='brp'?'Byte av balansansvarig':e.kind==='signed'?'Avtalsstart':'Avtalsslut'} · {e.day} · {e.id.slice(-6)}</option>)}
        <option value="other">Byte från annan mottagare</option><option value="move">Inflyttning</option>
        <option value="connection">Ny anslutning</option><option value="obligation">Mottagningsplikt</option>
        <option value="cancel">Avslutad mottagningsplikt utan nytt avtal</option>
      </select></label>
      {kind&&!event&&<label>{cancel?'Första dag utan leverans':'Startdatum'} <input className={controls} name="date" type="date" required/></label>}
      {event&&event.kind!=='brp'&&<label>Tidigare anmälan eller grund <select name="origin" required className={controls}>
        <option value="">Välj kontrollerad uppgift</option>
        {event.kind==='signed'&&<><option value="obligation">Mottagningsplikt</option><option value="resumed_obligation">Återupptagen mottagningsplikt</option></>}
        <option value="Z03L">Anmälan om leverantörsbyte</option><option value="Z03LK">Anmälan om inflyttning</option><option value="Z09D">Ändrade uppgifter om produktionen</option></select></label>}
      {event?.kind==='ceased'&&[['z05l','Har nätföretaget meddelat att leveransen upphör?'],['supplies','Fortsätter leveransen till uttaget?']].map(([key,title])=>
        <label key={key}>{title} <select className={controls} name={key} required><option value="">Välj</option><option value="yes">Ja</option><option value="no">Nej</option></select></label>)}
      {cancel&&<>
        <label>Uttag <select required name="consumption" className={controls}><option value="">Välj uttag</option>{options.consumption.map(p=><option key={p}>{p}</option>)}</select></label>
        {[['supply','Uttagets besked om avslut'],['end','Produktionens besked om avslut'],['cancel','Återtag av avslut']].map(([key,title])=>{
          const rows=options.messages.filter(m=>m.code===(key==='cancel'?'Z05C':'Z05L')&&(key==='supply'?m.point!==options.point:m.point===options.point))
          return <label key={key}>{title} <select required name={key} className={controls}><option value="">{rows.length?'Välj original':'Styrkt original saknas'}</option>
            {rows.map(m=><option key={m.id} value={m.id}>{m.point} · {m.day} · {m.id.slice(-6)}</option>)}</select></label>
        })}
      </>}
      <button disabled={busy||!kind} name="action" value="preview" className={button}>Beräkna förslag</button>
    </form>}
    <p role="status">{busy?'Kontrollerar underlaget…':dirty?'Beräkna om efter ändringen.':state.status}</p>
    {!dirty&&state.messageId&&<Link className="font-medium underline" href={`/admin/ediel/messages/${state.messageId}`} prefetch={false}>Öppna meddelandet</Link>}
    {!dirty&&proposal&&<div className="space-y-2 rounded-lg bg-white p-3">
      <p className="font-semibold">{plain(proposal.code)} · {proposal.date}</p><p>{plain(proposal.reason)}</p>
      {proposal.brp&&<p>Balansansvarig {proposal.brp}</p>}
      {proposal.deadline&&<p>Sista dag {proposal.deadline}</p>}
      {proposal.task&&<p className="font-semibold text-amber-900">{proposal.task}</p>}
      {selection&&<form action={action} className="grid gap-2">
        {Object.entries(selection).map(([k,v])=><input type="hidden" name={k} key={k} value={v}/>)}
        <input type="hidden" name="digest" value={state.digest}/><input type="hidden" name="fingerprint" value={state.fingerprint}/>
        <label><input key={state.fingerprint} type="checkbox" name="confirm" required value="yes"/> Jag har granskat original, datum och avtal för det här förslaget.</label>
        <button disabled={busy} name="action" value="save" className={button}>Spara granskat förslag</button>
      </form>}
      {state.draftable&&<form action={action} className="grid gap-2">
        <input type="hidden" name="fingerprint" value={state.draftable}/>
        <p>Utkastet skapas av samma kontroller som andra meddelanden. Inget läggs i kön.</p>
        <button disabled={busy} name="action" value="draft" className={button}>Skapa utkast</button>
      </form>}
    </div>}
  </section>
}
