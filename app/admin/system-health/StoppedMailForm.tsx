'use client'

import { useActionState } from 'react'
import { changeStoppedMailAction } from './stoppedMailActions'

type Props = { companyId: string; channel: string; id: string; canRetry: boolean; canCancel: boolean }

export function StoppedMailForm({ companyId, channel, id, canRetry, canCancel }: Props) {
  const [result, action, pending] = useActionState(changeStoppedMailAction.bind(null, companyId, channel, id), null)
  const button = 'min-h-11 rounded-xl px-4 py-2 font-semibold disabled:opacity-60'
  return <form action={action} className="mt-2 flex flex-wrap items-center gap-3">
    {canRetry ? <button name="action" value="retry" disabled={pending} className={`${button} bg-slate-950 text-white`}>{pending ? 'Sparar' : 'Skicka igen'}</button> : null}
    {canCancel ? <button name="action" value="cancel" disabled={pending} className={`${button} border border-slate-400 text-slate-900`}>{pending ? 'Sparar' : 'Avbryt mejlet'}</button> : null}
    {result ? <p className="w-full" role={result.ok ? 'status' : 'alert'}>{result.message}</p> : null}
  </form>
}
