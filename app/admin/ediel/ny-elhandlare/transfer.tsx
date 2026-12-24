'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { transferAgent } from './transfer-action'

export function Transfer({company,env}:{company:string;env:'test'|'production'}) {
  const [result,action,pending] = useActionState(transferAgent,null)
  return <form action={action} className="grid gap-3">
    <h3 className="font-semibold">Byte från annat ombud</h3>
    <p>Den befintliga profilen behålls. Välj en framtida vardag minst 14 kalenderdagar efter anmälan.</p>
    <p>Kontrollera att det tidigare uppdraget gäller fram till bytesdagen.
      {' '}<Link className="underline" href={'/admin/ediel/ombud?company='+encodeURIComponent(company)}>Granska uppdrag och överlämning</Link>
    </p>
    <input type="hidden" name="company_id" value={company}/>
    <input type="hidden" name="environment" value={env}/>
    <label>Anmälningsdag <input className="rounded border p-2" required name="notice_on" type="date"/></label>
    <label>Bytesdag <input className="rounded border p-2" required name="change_on" type="date"/></label>
    <button className="justify-self-start rounded bg-slate-900 px-4 py-2 text-white" disabled={pending}>
      {pending ? 'Sparar…' : 'Registrera avstängt uppdrag'}
    </button>
    {result && <p role={result.ok ? 'status' : 'alert'}>{result.message}</p>}
  </form>
}
