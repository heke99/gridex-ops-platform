'use client'

import { useId, useState, useTransition } from 'react'
import { approveAreaSeriesAction, type AreaSeriesApproval } from '@/app/admin/ediel/area-series-actions'

export default function ApproveAreaSeriesForm({ companyId, sourceMessageId, transactionId }: { companyId: string; sourceMessageId: string; transactionId: string }) {
  const id = useId()
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<AreaSeriesApproval | null>(null)
  return (
    <form className="mt-3 space-y-2" onSubmit={event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      startTransition(async () => {
        setResult(null)
        try { setResult(await approveAreaSeriesAction(form)) } catch { setResult({ approved: false, message: 'Serien kunde inte godkännas. Försök igen.' }) }
      })
    }}>
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="sourceMessageId" value={sourceMessageId} />
      <input type="hidden" name="transactionId" value={transactionId} />
      <label htmlFor={id} className="block text-sm font-medium text-slate-800">Motivering</label>
      <input id={id} name="reason" required maxLength={500} disabled={pending} autoComplete="off" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
      <button type="submit" disabled={pending} aria-busy={pending} className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">
        {pending ? 'Sparar…' : 'Godkänn serien'}
      </button>
      <p role="status" aria-live="polite" className="text-sm text-slate-700">{result?.message}</p>
    </form>
  )
}
