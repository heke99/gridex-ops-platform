'use client'

import { useState, type FormEvent } from 'react'
import { DOCUMENT_HANDOUT_CHANNEL_LABELS, DOCUMENT_HANDOUT_PURPOSE_LABELS } from './helpers'
import { requestDocumentHandout } from './documentHandout'

type Notice = { tone: 'error' | 'success'; text: string } | null

export default function DocumentHandoutForm({ documentId }: { documentId: string }) {
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const purpose = String(data.get('purpose') ?? '')
    const channel = String(data.get('channel') ?? '')
    setPending(true)
    setNotice(null)
    const result = await requestDocumentHandout((input, init) => fetch(input, init), documentId, purpose, channel)
    setPending(false)
    if (!result.ok) {
      setNotice({ tone: 'error', text: result.message })
      return
    }
    const url = URL.createObjectURL(result.blob)
    const link = document.createElement('a')
    link.href = url
    link.download = result.fileName
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
    setNotice({ tone: 'success', text: 'Kopian är hämtad och utlämnandet är loggat.' })
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2 rounded-2xl border border-slate-200 p-2 text-xs">
      <label className="grid gap-1">
        <span>Syfte</span>
        <select name="purpose" required defaultValue="" className="rounded border border-slate-300 p-1">
          <option value="" disabled>Välj syfte</option>
          {Object.entries(DOCUMENT_HANDOUT_PURPOSE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="grid gap-1">
        <span>Kanal</span>
        <select name="channel" required defaultValue="" className="rounded border border-slate-300 p-1">
          <option value="" disabled>Välj kanal</option>
          {Object.entries(DOCUMENT_HANDOUT_CHANNEL_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <button type="submit" disabled={pending} aria-busy={pending} className="inline-flex items-center rounded-2xl bg-slate-800 px-3 py-2 font-medium text-white hover:bg-slate-700 disabled:opacity-60">
        {pending ? 'Lämnar ut…' : 'Lämna ut kopia'}
      </button>
      <p className="w-full text-slate-600">Till nätägare, elhandlare, myndighet eller i en tvist lämnas kopian bara ut medan dokumentets fullmakt är giltig.</p>
      <p role="status" aria-live="polite" className={`w-full ${notice?.tone === 'error' ? 'font-medium text-red-700' : 'text-emerald-700'}`}>
        {notice?.text ?? ''}
      </p>
    </form>
  )
}
