'use client'

import { useActionState } from 'react'
import { searchMailPoints } from './actions'

export default function MailPointSearch({ companyId, messageId }: { companyId: string; messageId: string }) {
  const [result, submit, pending] = useActionState(searchMailPoints.bind(null, companyId, messageId), { labels: [], message: '' })
  return <details className="mb-5 rounded-lg border p-3">
    <summary className="cursor-pointer font-semibold">Sök anläggning eller mätpunkt</summary>
    <p className="mt-2 text-sm">Sökningen ändrar inte mottagaren eller texten i ditt svar.</p>
    <form action={submit} className="mt-3 flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1">Anläggnings-id eller mätpunktsnummer
        <input type="search" name="query" minLength={2} maxLength={120} required className="mt-1 block w-full rounded-lg border p-2" />
      </label>
      <button disabled={pending} className="rounded-lg border px-4 py-2">{pending ? 'Söker …' : 'Sök'}</button>
    </form>
    <div role="status" className="mt-2 text-sm">
      {!pending && result.message}
      {!pending && result.labels.length > 0 && <ul className="divide-y">
        {result.labels.map((label, index) => <li className="break-words py-2" key={index}>{label}</li>)}
      </ul>}
    </div>
  </details>
}
