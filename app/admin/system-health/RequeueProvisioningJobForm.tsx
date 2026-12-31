'use client'

import { useActionState } from 'react'
import { requeueProvisioningJobAction } from './provisioningJobActions'

export function RequeueProvisioningJobForm({ companyId, jobId }: { companyId: string; jobId: string }) {
  const [state, action, pending] = useActionState(requeueProvisioningJobAction, null)
  return (
    <form action={action} className="flex flex-wrap items-center gap-3 py-2">
      <input type="hidden" name="company_id" value={companyId} />
      <input type="hidden" name="job_id" value={jobId} />
      <label>Skäl <input className="rounded border border-slate-400 px-3 py-2" name="reason" required minLength={5} maxLength={500} /></label>
      <button disabled={pending} className="rounded border border-slate-400 px-3 py-2">{pending ? 'Köar om…' : 'Kör om'}</button>
      {state ? <p role={state.ok ? 'status' : 'alert'}>{state.message}</p> : null}
    </form>
  )
}
