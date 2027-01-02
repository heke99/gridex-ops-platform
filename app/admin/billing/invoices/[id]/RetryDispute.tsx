'use client'
import { adminProblem } from '@/lib/admin/adminProblem'

import { useState } from 'react'

export default function RetryDispute({ companyId, itemId, requestId }: {
  companyId: string; itemId: string; requestId: string
}) {
  const [checked, setChecked] = useState(false)
  const [state, setState] = useState<'ready' | 'saving' | 'done' | 'unknown'>('ready')
  async function submit() {
    if (!checked || state !== 'ready') return
    setState('saving')
    try {
      const result = await fetch('/api/internal/invoices/' + encodeURIComponent(itemId) + '/dispute', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyId, confirmedNotRegistered: true, requestId }),
      })
      const body = await result.json()
      setState(result.ok && body.data ? 'done' : 'unknown')
    } catch { setState('unknown') }
  }
  return <section className="space-y-3 rounded-xl border border-amber-400 bg-white p-4">
    <h2 className="font-bold">Kontrollera bestridandet hos Capway</h2>
    {state === 'done' ? <p role="status">Bestridandet är registrerat. Läs in sidan igen.</p>
      : state === 'unknown' ? <p role="alert">{adminProblem('GX-CAPWAY-DISPUTE', 'Svaret kunde inte bekräftas. Kontrollera statusen hos Capway.', 'verify')}</p>
        : <>
          <p>Vi saknar ett säkert svar. Om Capway har registrerat bestridandet ska du inte skicka det igen.</p>
          <label className="block"><input type="checkbox" checked={checked} disabled={state !== 'ready'}
            onChange={event => setChecked(event.target.checked)} /> Jag har kontrollerat att Capway inte har registrerat bestridandet för denna faktura.</label>
          <button type="button" className="rounded-lg bg-slate-900 px-4 py-2 text-white disabled:opacity-50"
            disabled={!checked || state !== 'ready'} onClick={submit}>
            {state === 'saving' ? 'Skickar…' : 'Skicka bestridandet på nytt'}
          </button>
        </>}
  </section>
}
