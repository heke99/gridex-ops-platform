'use client'

import { useActionState } from 'react'
import { resendRejectedSwitchAction } from '@/app/admin/operations/switches/resend-rejected-action'

/** Varför nätägaren nekade och hur ärendet skickas igen efter rättningen. */
export default function RejectedSwitchPanel({ switchRequestId, reasons, customerHref, startDate, canResend, firstCustomer, superadmin }: {
  switchRequestId: string; reasons: string[]; customerHref: string | null; startDate: string | null; canResend: boolean
  /** Bolagets första kund: en superadmin måste bekräfta en ny anmälan. */
  firstCustomer?: boolean; superadmin?: boolean
}) {
  const [result, action, pending] = useActionState(resendRejectedSwitchAction, null)
  return <section aria-label="Nätägaren nekade anmälan" className="mb-4 rounded-2xl border border-red-200 bg-white p-4 text-sm text-slate-900">
    <h2 className="text-base font-semibold text-slate-950">Nätägaren nekade anmälan</h2>
    {reasons.length ? <ul className="mt-2 list-disc space-y-1 pl-5">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
      : <p className="mt-2">Skälet kunde inte läsas. Kontakta nätägaren innan du skickar igen.</p>}
    {canResend && firstCustomer && !superadmin ? <p className="mt-3">Det här är bolagets första kund. Be en superadmin bekräfta en ny anmälan.</p>
      : canResend ? <form action={action} className="mt-3 space-y-3">
      <input type="hidden" name="switchRequestId" value={switchRequestId} />
      <p>Rätta uppgifterna{customerHref ? <> på <a href={customerHref} className="font-semibold text-emerald-800 underline">kundkortet</a></> : null} först. Sedan skapas ett nytt ärende med de rättade uppgifterna.</p>
      <label className="block">Startdag
        <input type="date" name="requested_start_date" required defaultValue={startDate ?? ''} className="mt-1 block min-h-11 rounded-xl border border-slate-300 px-3" />
      </label>
      {firstCustomer ? <label className="flex items-start gap-2">
        <input type="checkbox" name="confirm_first_resend" value="yes" required className="mt-1 h-5 w-5" />
        <span>Det här är bolagets första kund. Jag bekräftar en ny anmälan för samma avtal. Bekräftelsen gäller en gång och sparas.</span>
      </label> : null}
      <button disabled={pending} className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white">Skicka igen med rättade uppgifter</button>
      {result ? <p role="alert" className="text-red-800">{result.error}</p> : null}
    </form> : null}
  </section>
}
