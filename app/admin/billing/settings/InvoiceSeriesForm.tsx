'use client'

import { useActionState } from 'react'
import { saveInvoiceNumberSeriesAction, type InvoiceSeriesActionState } from './series-actions'

const idle: InvoiceSeriesActionState = { status: 'idle', message: '' }
const inputClass = 'mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100'

/** The company's number series for invoices in the chosen environment: set up once, then only raised. */
export default function InvoiceSeriesForm({ companyId, environment, saved, inUse, lowestNext, canWrite }: {
  companyId: string; environment: 'test' | 'production'; saved: { prefix: string; nextNumber: number } | null; inUse: boolean; lowestNext: number; canWrite: boolean
}) {
  const [state, action, saving] = useActionState(saveInvoiceNumberSeriesAction, idle)
  return (
    <form action={action} className="mt-4 space-y-3">
      <input type="hidden" name="expected_company_id" value={companyId} />
      <input type="hidden" name="expected_environment" value={environment} />
      <input type="hidden" name="expected_next" value={saved?.nextNumber ?? ''} />
      <fieldset disabled={!canWrite || saving} className="grid gap-3 sm:grid-cols-2">
        <legend className="sr-only">Nummerserie</legend>
        <div>
          <label htmlFor="invoice-series-prefix" className="font-semibold text-slate-900">Förkortning före numret</label>
          <p id="invoice-series-prefix-hint" className="text-slate-600">2–8 bokstäver, A–Z. KR används för kreditnotor.</p>
          <input key={`prefix-${saved?.prefix ?? ''}`} id="invoice-series-prefix" name="prefix" required pattern="[A-Za-z]{2,8}" maxLength={8} autoCapitalize="characters" defaultValue={saved?.prefix ?? ''} aria-describedby="invoice-series-prefix-hint" className={inputClass} />
        </div>
        <div>
          <label htmlFor="invoice-series-next" className="font-semibold text-slate-900">{saved ? 'Nästa nummer' : 'Första numret'}</label>
          <p id="invoice-series-next-hint" className="text-slate-600">Lägst {lowestNext}. Numret kan höjas men aldrig sänkas.</p>
          <input key={`next-${saved?.nextNumber ?? lowestNext}`} id="invoice-series-next" name="next_number" type="number" required min={lowestNext} max={900000000} step={1} defaultValue={saved?.nextNumber ?? lowestNext} aria-describedby="invoice-series-next-hint" className={inputClass} />
        </div>
      </fieldset>
      {state.status !== 'idle' ? <p role={state.status === 'error' ? 'alert' : 'status'} className={state.status === 'error' ? 'text-rose-800' : 'text-emerald-800'}>{state.message}</p> : null}
      {canWrite
        ? <button disabled={saving} className="rounded-xl bg-slate-950 px-4 py-2 font-semibold text-white disabled:opacity-60">{saving ? 'Sparar …' : inUse ? 'Spara nummerserien' : saved ? 'Använd nummerserien' : 'Lägg upp nummerserien'}</button>
        : <p className="text-slate-600">Du kan se men inte ändra nummerserien. Bolagets administratör kan ändra den.</p>}
    </form>
  )
}
