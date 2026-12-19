'use client'

import { useState } from 'react'

const ARCHIVE_STATUS: Record<string, string> = {
  verified: 'Arkiverat original verifierat',
  original_not_archived: 'Uppladdat original, ännu inte kopierat till arkivet',
  not_archived: 'Inget arkiverat original ännu',
  stored_object_missing: 'Arkivkopplingen finns men filen saknas',
}
const EVIDENCE_STATUS: Record<string, string> = {
  current: 'Underlaget stämmer med arkivet',
  changed_since_archive: 'Godkännandeunderlaget har ändrats efter arkiveringen',
}

export type PoaArchiveStatusView = { archive: string | null; evidence: string | null; httpStatus: number }

/** Swedish text for the status headers of the document route. */
export function poaArchiveStatusText(status: PoaArchiveStatusView): string {
  if (status.httpStatus === 422) return 'Det arkiverade originalet kunde inte verifieras'
  if (status.httpStatus === 403 || (status.httpStatus === 404 && !status.archive)) return 'Status kunde inte hämtas'
  const archive = status.archive ? ARCHIVE_STATUS[status.archive] ?? status.archive : 'Okänd arkivstatus'
  return status.evidence ? `${archive}. ${EVIDENCE_STATUS[status.evidence] ?? status.evidence}.` : `${archive}.`
}

/** Explicit, reasoned staff actions on one fullmakt's private archive. The
 * route authorizes the role, the tenant and the reason, and audits each step. */
export default function PoaArchiveActions({ documentUrl }: { documentUrl: string }) {
  const [reason, setReason] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const reasonOk = reason.trim().length >= 10 && reason.trim().length <= 1000

  async function readStatus() {
    try {
      const response = await fetch(documentUrl, { method: 'HEAD', cache: 'no-store' })
      setStatus(poaArchiveStatusText({ archive: response.headers.get('X-Poa-Archive-Status'),
        evidence: response.headers.get('X-Poa-Evidence-Status'), httpStatus: response.status }))
    } catch {
      setStatus('Status kunde inte hämtas')
    }
  }

  async function submit(decision: 'restore' | 'rebind') {
    if (!reasonOk || busy) return
    setBusy(true)
    setMessage(null)
    try {
      const response = await fetch(documentUrl, { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: reason.trim(), decision }) })
      const json = await response.json().catch(() => null) as { error?: string; data?: { outcome?: string } } | null
      if (response.ok) {
        const outcome = json?.data?.outcome
        setMessage({ tone: 'ok', text: outcome === 'rebound' ? 'Arkivet är omkopplat till aktuellt underlag. Originalet är oförändrat.'
          : outcome === 'already_archived' ? 'Arkivet fanns redan och är oförändrat.' : 'Arkivet är skapat eller återställt.' })
        setReason('')
      } else {
        setMessage({ tone: 'error', text: json?.error ?? 'Åtgärden kunde inte genomföras.' })
      }
    } catch {
      setMessage({ tone: 'error', text: 'Åtgärden kunde inte genomföras.' })
    } finally {
      setBusy(false)
      await readStatus()
    }
  }

  return <details className="rounded-xl border border-slate-200 p-3 text-sm" onToggle={(event) => { if ((event.target as HTMLDetailsElement).open && !status) void readStatus() }}>
    <summary className="cursor-pointer font-semibold">Arkiv</summary>
    <p className="mt-2 text-slate-700" aria-live="polite">{status ?? 'Hämtar arkivstatus…'}</p>
    <label className="mt-3 block">Skäl (10–1000 tecken)
      <textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={10} maxLength={1000} required
        className="mt-1 block w-full rounded-lg border border-slate-300 p-2" />
    </label>
    <div className="mt-2 flex flex-wrap gap-2">
      <button type="button" disabled={!reasonOk || busy} onClick={() => void submit('restore')}
        className="rounded-lg bg-slate-900 px-3 py-2 font-semibold text-white disabled:opacity-50">Skapa/återställ arkiv</button>
      <button type="button" disabled={!reasonOk || busy} onClick={() => void submit('rebind')}
        className="rounded-lg border border-slate-900 px-3 py-2 font-semibold disabled:opacity-50">Koppla om</button>
    </div>
    <p className="mt-2 text-xs text-slate-600">Koppla om används bara när underlaget ändrats i uppgifter som inte syns i PDF:en. Originalet ersätts aldrig.</p>
    {message ? <p role={message.tone === 'error' ? 'alert' : 'status'} className={`mt-2 ${message.tone === 'error' ? 'text-red-700' : 'text-emerald-800'}`}>{message.text}</p> : null}
  </details>
}
