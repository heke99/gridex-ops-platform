'use client'
// r4456: NY.12, Z03L-SANDFONSTER
import { useActionState } from 'react'
import { confirmSwitchStart } from './start-actions'

export function SwitchStartConfirmation({id,previous,first}:{id:string;previous:string;first:string}) {
  const [message,action,busy] = useActionState(confirmSwitchStart,'')
  return <form action={action} className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
    <h2 className="font-semibold">Bekräfta nytt startdatum</h2>
    <p>Det är för sent att starta {previous}. Första möjliga dag är {first}.</p>
    <input type="hidden" name="id" value={id} />
    <input type="hidden" name="previous" value={previous} />
    <label className="block">Nytt startdatum <input type="date" name="date" min={first} required /></label>
    <label className="block"><input type="checkbox" name="confirmed" required /> Kunden har bekräftat det nya datumet.</label>
    <button className="rounded bg-slate-900 px-4 py-2 text-white" disabled={busy}>Spara på avtal och byte</button>
    <p role="status">{message}</p>
  </form>
}
