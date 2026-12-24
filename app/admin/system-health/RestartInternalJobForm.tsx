'use client'

import { useActionState } from 'react'
import { restartInternalJob } from './restartInternalJob'

type Props = { companyId: string, job: string, periods: string[] }

export function RestartInternalJobForm({ companyId, job, periods }: Props) {
  const [result, action, pending] = useActionState(restartInternalJob.bind(null,companyId),null)
  return <form className="mt-3 flex flex-wrap items-end gap-3" action={action}>
    <input type="hidden" name="job" value={job}/>
    <label>Planerad kördag
      <select className="block rounded border border-slate-400 px-3 py-2" required name="period" defaultValue="">
        <option value="">Välj dag</option>
        {periods.map(day => <option key={day} value={day}>{day}</option>)}
      </select>
    </label>
    <label className="grow">Skäl för omstart
      <input className="block w-full rounded border border-slate-400 px-3 py-2" name="reason" required maxLength={500}/>
    </label>
    <button className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-60" disabled={pending}>
      {pending ? 'Kör…' : 'Starta om'}
    </button>
    {result && <p className="w-full" role={result.ok ? 'status' : 'alert'}>{result.message}</p>}
  </form>
}
