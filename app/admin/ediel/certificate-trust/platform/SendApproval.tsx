'use client'

import { useRef, useState } from 'react'
import { approveSendingAction } from './send-actions'

type Outcome=Awaited<ReturnType<typeof approveSendingAction>>
export const approvalMessage=(outcome:Outcome)=>outcome.status==='approved'
  ? outcome.repeated ? 'De här vägarna var redan godkända. Inget nytt beslut behövdes.' : `${outcome.count} vägar är godkända för sändning.`
  : outcome.status==='busy' ? 'Det går inte att godkänna just nu. Försök igen om en stund.'
  : outcome.status==='changed' ? 'Listan har ändrats sedan du läste den. Inget godkändes. Läs in sidan igen och granska den nya listan.'
  : 'Vi fick inget säkert svar. Läs in sidan igen och se om vägarna är godkända innan du försöker på nytt.'

export default function SendApproval({planId,listSha256}:{planId:string;listSha256:string}) {
  const busy=useRef(false)
  const [phase,setPhase]=useState<'idle'|'sending'|'done'>('idle')
  const [message,setMessage]=useState('')
  async function approve() {
    if(busy.current) return
    busy.current=true
    setPhase('sending')
    const outcome=await approveSendingAction({planId,listSha256}).catch(()=>({status:'unavailable'} as const))
    setMessage(approvalMessage(outcome))
    busy.current=outcome.status!=='busy'
    setPhase(busy.current ? 'done' : 'idle')
  }
  return <div className="space-y-2">
    {phase!=='done' && <button type="button" onClick={approve} disabled={phase==='sending'}
      className="rounded-md bg-slate-900 px-4 py-2 font-medium text-white disabled:opacity-60">
      {phase==='sending' ? 'Godkänner …' : 'Godkänn vägarna för sändning'}</button>}
    <p role="status">{message}</p>
  </div>
}
