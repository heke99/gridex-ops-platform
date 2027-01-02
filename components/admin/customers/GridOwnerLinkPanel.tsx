'use client'

import { useActionState } from 'react'
import { gridOwnerLinkAction } from '@/app/admin/customers/[id]/grid-owner-link-actions'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import type { GridOwnerLinkStatus } from '@/lib/grid-owners/linkStatus'

const STOPPED: Record<string, string> = { revoked: 'Återkallad eller ersatt', expired: 'Har gått ut', used: 'Öppnad', closed: 'Gäller inte längre' }
const EVENTS: Record<string, string> = { issued: 'Länken skickades', code_sent: 'Kod skickades', code_wrong: 'Fel kod', opened: 'Uppgifterna öppnades',
  document_opened: 'Fullmakten hämtades', refused: 'Nekat försök', revoked: 'Länken slutade gälla' }

/** Länken där nätägaren eller elhandlaren hämtar kundens uppgifter: läge, logg, återkallelse och ny länk. */
export function GridOwnerLinkPanel({ companyId, customerId, requestId, supplier, link }: { companyId: string; customerId: string; requestId: string; supplier: boolean; link: GridOwnerLinkStatus }) {
  const [message, act, pending] = useActionState(gridOwnerLinkAction, '')
  return (
    <div className="mt-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800">
      <p><span className="font-semibold text-slate-950">{supplier ? 'Elhandlarens länk:' : 'Nätägarens länk:'}</span> {link.stop ? STOPPED[link.stop] ?? STOPPED.closed : `Gäller till ${formatSwedishTime(link.expiresAt)}`}{link.waiting ? '. En ny länk väntar på att skickas.' : ''}</p>
      <details className="mt-2"><summary className="cursor-pointer font-semibold">Visa händelser</summary>
        <ul className="mt-2 space-y-1">{link.events.map((event, index) => <li key={index}>{formatSwedishTime(event.at)} · {EVENTS[event.event] ?? 'Händelse'}</li>)}</ul>
      </details>
      <form action={act} className="mt-3 flex flex-wrap gap-2">
        <input type="hidden" name="company" value={companyId} /><input type="hidden" name="customer" value={customerId} /><input type="hidden" name="request" value={requestId} />
        {link.revocable ? <button name="step" value="revoke" disabled={pending} className="rounded-xl border border-slate-400 px-3 py-2 font-semibold">Återkalla länken</button> : null}
        <button name="step" value="new" disabled={pending} className="rounded-xl border border-slate-400 px-3 py-2 font-semibold">Skicka en ny länk</button>
      </form>
      <p role="status" aria-live="polite" className="mt-2">{message}</p>
    </div>
  )
}
